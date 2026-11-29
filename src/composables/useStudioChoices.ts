// What the Studio's forms offer for one group: its workflows (every page) and its buckets with the
// node that holds each, and the scope path of a bucket folder. Answers stay bound to the session
// and the group they were asked for; loading and failed lists never read as empty.
import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { listBuckets } from '@/composables/useBucketCount'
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
  const { searchBuckets, sessionEpoch } = useAruna()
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
    try {
      const listing = await listBuckets(searchBuckets, group, current)
      if (!current()) return
      buckets.value = listing.hits.filter((hit) => !isHiddenBucket(hit.bucket))
      bucketState.value = 'ready'
    } catch {
      if (current()) bucketState.value = 'failed'
    }
  }

  watch([groupId, sessionEpoch], () => void load(), { immediate: true })

  const bucketNames = computed(() => [...new Set(buckets.value.map((hit) => hit.bucket))].sort())
  /** A bucket folder as the node's scope names it; null while the bucket's node is not known. */
  const pathOf = computed<PathOf>(() => (bucket, prefix) => {
    const hit = buckets.value.find((entry) => entry.bucket === bucket)
    if (!hit || !realmId.value) return null
    return `/${realmId.value}/g/${groupId.value}/data/${hit.node_id}/${bucket}/${prefix}**`
  })
  const workflowName = (id: string) => workflows.value.find((entry) => entry.workflow_id === id)?.name ?? null

  return { workflows, workflowState, automations, automationState, missingNodes, buckets, bucketNames, bucketState, pathOf, workflowName, reload: load }
}
