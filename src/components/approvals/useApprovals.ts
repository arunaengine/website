// Everything that waits for approval in one group, read where each kind lives: workflows and their
// waiting runs on every node that hosts them, plugin updates on the connected node, which only a
// group admin may read. A node that does not answer leaves its kind unknown, never empty.
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { useStartAccess } from '@/components/compute/starts/access'
import { useHostedWorkflows } from '@/components/compute/starts/hosted'
import { askNodes, useHostNodes, type AskedNode } from '@/components/compute/starts/nodes'
import { useLoaded } from '@/components/plugins/usePlugins'
import { featureAnswer, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { sessionEpoch } from '@/composables/aruna/state'
import { listAutomationRuns, type Automation } from '@/lib/api/automations'
import type { FeatureReason } from '@/lib/api/effectiveFeatures'
import { listInstalls, type InstallView } from '@/lib/api/plugins'
import { approvalCount, byAge, DECIDES, KINDS, pluginRow, stepRows, workflowRow, type ApprovalKind, type ApprovalRow, type HeldRun, type PartState } from '@/lib/approvals/rules'
import { waitsForApproval } from '@/lib/plugins/rules'

export interface ApprovalScope {
  /** Empty while the person may not read the group. */
  groupId: string
  /** An admin of the group, who alone may read its plugin installs. */
  groupAdmin: boolean
}

export interface ApprovalPart {
  state: PartState
  /** The nodes that did not answer, while the state is unknown. */
  failed: string[]
  /** Where the feature is off, while the state is off. */
  offBy: FeatureReason | null
}

const PAGE = 200

/** The runs of a group that wait at a step, from every node that hosts workflows. */
function useWaitingRuns(groupId: Ref<string>) {
  const nodes = useHostNodes()
  const items = shallowRef<HeldRun[]>([])
  const failed = ref<AskedNode[]>([])
  const loaded = ref(false)
  let generation = 0
  let controller: AbortController | null = null

  async function reload() {
    controller?.abort()
    const id = ++generation
    const group = groupId.value
    if (!group) return
    const active = new AbortController()
    controller = active
    try {
      const found = await askNodes(nodes.value, (client, cursor, signal) => listAutomationRuns({ group_id: group, state: 'waiting_for_approval', cursor, limit: PAGE }, client, signal), { epoch: sessionEpoch.value, signal: active.signal, pages: null })
      if (id !== generation) return
      const seen = new Set<string>()
      items.value = found.items.filter((entry) => !seen.has(entry.item.firing_id) && Boolean(seen.add(entry.item.firing_id))).map((entry) => ({ ...entry.item, holder: entry.nodeId }))
      failed.value = found.failed
      loaded.value = true
    } catch {
      // The session ended or a newer read took over.
    }
  }

  watch([groupId, sessionEpoch, () => nodes.value.map((node) => node.nodeId).join()], () => {
    items.value = []
    failed.value = []
    loaded.value = false
    void reload()
  }, { immediate: true })

  onScopeDispose(() => {
    generation++
    controller?.abort()
  })

  return { items, failed, loaded, reload }
}

export function useApprovals(scope: () => ApprovalScope) {
  const groupId = computed(() => scope().groupId)
  const { access, features } = useStartAccess()
  watch(groupId, (id) => void (id && loadFeatures(id)), { immediate: true })
  const offBy = (key: ApprovalKind): FeatureReason | null => {
    const kind = KINDS.find((entry) => entry.key === key)!
    const found = groupId.value ? featureAnswer(groupId.value)?.features?.[kind.feature] : null
    return found?.state === 'off' ? found.reason : null
  }

  // A kind whose feature is off for the group is not asked for.
  const workflowGroup = computed(() => (offBy('workflow') ? '' : groupId.value))
  const hosted = useHostedWorkflows(workflowGroup)
  const runs = useWaitingRuns(workflowGroup)
  const pluginKey = () => (groupId.value && scope().groupAdmin && !offBy('plugin') ? [groupId.value] as const : null)
  const installs = useLoaded(pluginKey, ([id], client) => listInstalls(id, client))

  const parts = computed<Record<ApprovalKind, ApprovalPart>>(() => {
    const workflowOff = offBy('workflow')
    const pluginOff = offBy('plugin')
    const failed = [...hosted.failed.value, ...runs.failed.value].map((node) => node.name)
    const workflow: PartState = workflowOff ? 'off' : !hosted.loaded.value || !runs.loaded.value ? 'loading' : failed.length ? 'unknown' : 'ready'
    const plugin: PartState = pluginOff ? 'off' : !scope().groupAdmin ? 'refused' : installs.state.value === 'error' ? 'unknown' : installs.state.value
    return {
      workflow: { state: workflow, failed: [...new Set(failed)], offBy: workflowOff },
      plugin: { state: plugin, failed: plugin === 'unknown' ? [installs.error.value] : [], offBy: pluginOff },
    }
  })

  const rows = computed<ApprovalRow[]>(() => {
    const group = groupId.value
    if (!group) return []
    const now = new Date()
    const rights = access(group)
    const found: ApprovalRow[] = []
    if (parts.value.workflow.state !== 'off') {
      for (const automation of hosted.items.value) {
        const row = workflowRow(automation, DECIDES.workflow(automation, rights, features(group, automation.host_node)), now)
        if (row) found.push(row)
      }
      const names = new Map(hosted.items.value.map((automation) => [automation.automation_id, automation.name]))
      for (const run of runs.items.value) {
        const host = features(group, run.holder)
        found.push(...stepRows(run, names.get(run.automation_id) ?? null, (stage) => DECIDES.step(run, stage, rights, host, now.getTime()), now))
      }
    }
    if (parts.value.plugin.state === 'ready') {
      for (const install of installs.value.value ?? []) if (waitsForApproval(install)) found.push(pluginRow(install, DECIDES.plugin(scope().groupAdmin)))
    }
    return byAge(found)
  })

  const count = computed(() => approvalCount(Object.values(parts.value).map((part) => part.state), rows.value.length))

  function reload() {
    void hosted.reload()
    void runs.reload()
    void installs.reload()
  }

  /** Takes the node's answer to a decision at once, then reads every kind again. */
  function settle(answer: Automation | InstallView | null) {
    if (answer && 'automation_id' in answer) hosted.items.value = hosted.items.value.map((item) => (item.automation_id === answer.automation_id ? answer : item))
    else if (answer && installs.value.value) installs.value.value = installs.value.value.map((item) => (item.id === answer.id ? answer : item))
    reload()
  }

  return { rows, parts, count, reload, settle }
}

export type Approvals = ReturnType<typeof useApprovals>
