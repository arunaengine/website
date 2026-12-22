// When each workflow of the Catalog last ran, from the newest runs and starts every node lists. A
// workflow found in none of them has never run only when every node answered and held no more pages.
import { computed, onScopeDispose, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import { askNodes, useHostNodes } from '@/components/compute/starts/nodes'
import { useHostedStarts } from '@/components/compute/starts/started'
import { sessionEpoch } from '@/composables/aruna/state'
import { listWorkflowRuns, type WorkflowRun } from '@/lib/api/workflows'
import type { CatalogItem } from './catalog'

/** An ISO time, `never` when no node knows a run, or null while that is not known. */
export type LastRun = string | 'never' | null

type RunTime = Pick<WorkflowRun, 'workflow_id' | 'created_at'>
type StartTime = { automation_id: string; created_at: string }

/** The last run of one workflow; undefined for a kind the node keeps no runs of. */
export function lastRunOf(item: CatalogItem, runs: readonly RunTime[], starts: readonly StartTime[], complete: boolean): LastRun | undefined {
  if (item.kind !== 'workflow') return undefined
  const workflow = item.workflow?.workflow_id
  const automation = item.automation?.automation_id
  const times = [
    ...runs.filter((run) => workflow && run.workflow_id === workflow).map((run) => run.created_at),
    ...starts.filter((start) => automation && start.automation_id === automation).map((start) => start.created_at),
  ].filter((time): time is string => Boolean(time) && Number.isFinite(Date.parse(time!)))
  if (times.length) return times.reduce((latest, time) => (Date.parse(time) > Date.parse(latest) ? time : latest))
  return complete ? 'never' : null
}

/** Reads the newest page of runs of each node, bound to the session, the group and the read. */
export function useLastRuns(groupId: Ref<string>): { of: ComputedRef<(item: CatalogItem) => LastRun | undefined>; reload: () => void } {
  const nodes = useHostNodes()
  const starts = useHostedStarts(groupId)
  const runs = shallowRef<WorkflowRun[]>([])
  const whole = ref(false)
  let generation = 0
  let controller: AbortController | null = null

  async function read() {
    controller?.abort()
    const id = ++generation
    const group = groupId.value
    if (!group) return
    const active = new AbortController()
    controller = active
    try {
      const found = await askNodes(nodes.value, (client, cursor, signal) => listWorkflowRuns({ group_id: group, limit: 50, cursor }, client, signal), { epoch: sessionEpoch.value, signal: active.signal, pages: 1 })
      if (id !== generation) return
      runs.value = found.items.map((entry) => entry.item)
      whole.value = !found.failed.length && !found.truncated.length
    } catch {
      // The session ended or a newer read took over; that read decides what shows.
    }
  }

  watch([groupId, sessionEpoch, () => nodes.value.map((node) => node.nodeId).join()], () => {
    runs.value = []
    whole.value = false
    void read()
  }, { immediate: true })
  onScopeDispose(() => {
    generation++
    controller?.abort()
  })

  const complete = computed(() => whole.value && starts.loaded.value && !starts.failed.value.length && !starts.truncated.value.length)
  const of = computed(() => {
    const [known, begun, all] = [runs.value, starts.items.value, complete.value]
    return (item: CatalogItem) => lastRunOf(item, known, begun, all)
  })
  function reload() {
    void read()
    void starts.reload()
  }
  return { of, reload }
}
