// What the Studio's forms offer for one group: its workflows (every page), the buckets it knows
// with the node that holds each (the first page, the chosen ones and the looked up names) and the
// scope path of a bucket folder. Answers stay bound to the session and the group they were asked for.
import { computed, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { exactBuckets } from '@/composables/useBucketCount'
import { useRealm } from '@/composables/useRealm'
import { useHostedWorkflows } from '@/components/compute/starts/hosted'
import type { BucketSearchHit } from '@/lib/api'
import type { Automation } from '@/lib/api/automations'
import { listWorkflows, type WorkflowSummary } from '@/lib/api/workflows'
import type { PathOf } from '@/lib/automations/plan'
import { isHiddenBucket } from '@/lib/workspaces'

export type ChoiceState = 'loading' | 'ready' | 'failed'

/** A workflow to copy: by its workflow, or by its automation on the node that holds it. */
export interface CopySource {
  id: string
  name: string
  automation: boolean
  /** The node that holds an automation; null asks the node the page reads. */
  node: string | null
}

/**
 * The workflows a copy may start from: with tools of their own, or with triggers and steps only.
 * An automation that belongs to a listed workflow shows once, as that workflow.
 */
export function copySources(workflows: readonly WorkflowSummary[], automations: readonly Automation[], own: string | null): CopySource[] {
  const listed = workflows.filter((entry) => entry.workflow_id !== own && (Number(entry.latest_version ?? 0) > 0 || Boolean(entry.automation_id)))
  const covered = new Set(workflows.flatMap((entry) => [entry.workflow_id, entry.automation_id ?? '']))
  return [
    ...listed.map((entry) => ({ id: entry.workflow_id, name: entry.name, automation: false, node: null })),
    ...automations
      .filter((entry) => !covered.has(entry.automation_id) && !(entry.workflow_id && covered.has(entry.workflow_id)))
      .map((entry) => ({ id: entry.automation_id, name: entry.name, automation: true, node: entry.host_node || null })),
  ]
}

export function useStudioChoices(groupId: Ref<string>, node: () => string | null) {
  const { searchBuckets, sessionEpoch, nodeInfo } = useAruna()
  const { realmId } = useRealm()
  const workflows = shallowRef<WorkflowSummary[]>([])
  const workflowState = ref<ChoiceState>('loading')
  const buckets = shallowRef<BucketSearchHit[]>([])
  const bucketState = ref<ChoiceState>('loading')
  // Automations without a workflow of tools are copy sources too; each node lists the ones it holds.
  const hosted = useHostedWorkflows(groupId)
  const automations = computed(() => hosted.items.value)
  const automationState = computed<ChoiceState>(() => (hosted.loaded.value ? 'ready' : 'loading'))
  const missingNodes = computed(() => hosted.failed.value.map((node) => node.name))
  let generation = 0

  async function load() {
    const id = ++generation
    const epoch = sessionEpoch.value
    const group = groupId.value
    const current = () => id === generation && epoch === sessionEpoch.value && group === groupId.value
    workflowState.value = 'loading'
    bucketState.value = 'loading'
    if (!group) return
    void (async () => {
      try {
        const client = await nodeClientReady(node(), epoch)
        const found: WorkflowSummary[] = []
        let cursor: string | undefined
        do {
          const page = await listWorkflows({ group_id: group, cursor }, client)
          if (!current()) return
          found.push(...page.items)
          cursor = page.next_cursor ?? undefined
        } while (cursor)
        workflows.value = found
        workflowState.value = 'ready'
      } catch {
        if (current()) workflowState.value = 'failed'
      }
    })()
    chosen.clear()
    pending.value = null
    buckets.value = []
    try {
      const page = await searchBuckets('', { limit: 50, groupId: group })
      if (!current()) return
      know(page.hits.filter((hit) => hit.group_id === group && !isHiddenBucket(hit.bucket)))
      bucketState.value = 'ready'
    } catch {
      if (current()) bucketState.value = 'failed'
    }
  }

  // The node a form chose for a bucket name, so its folder's path names that node.
  const chosen = reactive(new Map<string, string>())
  // The choice of an open form, shown there and taken over once the form is applied.
  const pending = ref<{ bucket: string; nodeId: string } | null>(null)
  function know(hits: BucketSearchHit[]) {
    const known = new Set(buckets.value.map((hit) => `${hit.node_id}/${hit.bucket}`))
    const added = hits.filter((hit) => !known.has(`${hit.node_id}/${hit.bucket}`))
    if (added.length) buckets.value = [...buckets.value, ...added]
  }
  /** Keeps the node a form chose for a bucket. */
  function remember(choice: { bucket: string; nodeId: string; groupId: string }) {
    if (choice.groupId !== groupId.value) return
    pending.value = { bucket: choice.bucket, nodeId: choice.nodeId }
    know([{ bucket: choice.bucket, node_id: choice.nodeId, group_id: choice.groupId } as BucketSearchHit])
  }
  /** The group's buckets of exactly this name, asked of the nodes and kept. */
  async function find(name: string): Promise<BucketSearchHit[]> {
    const group = groupId.value
    const hits = await exactBuckets(searchBuckets, name, { groupId: group, keep: (hit) => !isHiddenBucket(hit.bucket) })
    if (group === groupId.value) know(hits)
    return hits
  }

  watch([groupId, sessionEpoch], () => void load(), { immediate: true })

  const bucketNames = computed(() => [...new Set(buckets.value.map((hit) => hit.bucket))].sort())
  /** A bucket folder as the node's scope names it; null while the bucket's node is not known. */
  // A name on several nodes takes the node a form chose; without a choice it stays unknown.
  const nodeOf = (bucket: string): string | null => {
    const nodes = [...new Set(buckets.value.filter((entry) => entry.bucket === bucket).map((entry) => entry.node_id))]
    if (pending.value?.bucket === bucket) return pending.value.nodeId
    return chosen.get(bucket) ?? (nodes.length === 1 ? nodes[0]! : null)
  }
  /** The node that keeps the workflow. It runs there, so its results go to buckets of this node. */
  const host = computed(() => node() || nodeInfo.value?.node.peer_id || null)
  const hostBuckets = computed(() => (host.value ? bucketNames.value.filter((name) => nodeOf(name) === host.value) : bucketNames.value))
  const pathOf = computed<PathOf>(() => (bucket, prefix) => {
    const node = nodeOf(bucket)
    if (!node || !realmId.value) return null
    return `/${realmId.value}/g/${groupId.value}/data/${node}/${bucket}/${prefix}**`
  })
  /** Whether an applied form chose the node of the bucket; a list that shows only one node is no choice. */
  const picked = (bucket: string) => chosen.has(bucket)
  /** Takes over the choice of a form, or drops it when the form was closed without it. */
  function settle(taken: boolean) {
    if (taken && pending.value) chosen.set(pending.value.bucket, pending.value.nodeId)
    pending.value = null
  }
  const workflowName = (id: string) => workflows.value.find((entry) => entry.workflow_id === id)?.name ?? null

  return { workflows, workflowState, automations, automationState, missingNodes, buckets, bucketNames, bucketState, pathOf, picked, settle, nodeOf, host, hostBuckets, remember, find, workflowName, reload: load }
}
