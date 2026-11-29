// What the Studio's forms offer for one group: its workflows (every page) and its buckets with the
// node that holds each, and the scope path of a bucket folder. Answers stay bound to the session
// and the group they were asked for; loading and failed lists never read as empty.
import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { listBuckets } from '@/composables/useBucketCount'
import { useRealm } from '@/composables/useRealm'
import type { BucketSearchHit } from '@/lib/api'
import { listWorkflows, type WorkflowSummary } from '@/lib/api/workflows'
import type { PathOf } from '@/lib/automations/plan'
import { isHiddenBucket } from '@/lib/workspaces'

export type ChoiceState = 'loading' | 'ready' | 'failed'

/** The workflows a copy may start from: with tools of their own, or with triggers and steps only. */
export function copySources(workflows: readonly WorkflowSummary[], own: string | null): WorkflowSummary[] {
  return workflows.filter((entry) => entry.workflow_id !== own && (Number(entry.latest_version ?? 0) > 0 || Boolean(entry.automation_id)))
}

export function useStudioChoices(groupId: Ref<string>, node: () => string | null) {
  const { searchBuckets, sessionEpoch } = useAruna()
  const { realmId } = useRealm()
  const workflows = shallowRef<WorkflowSummary[]>([])
  const workflowState = ref<ChoiceState>('loading')
  const buckets = shallowRef<BucketSearchHit[]>([])
  const bucketState = ref<ChoiceState>('loading')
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

  return { workflows, workflowState, buckets, bucketNames, bucketState, pathOf, workflowName, reload: load }
}
