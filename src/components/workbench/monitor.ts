// The Monitor's shared figures: which sections a group shows, the person's notebook sessions joined
// with their files, and what is in progress for the count on the Monitor tab.
import { computed, onScopeDispose, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import { askNodes, useHostNodes, type AskedNode } from '@/components/compute/starts/nodes'
import { useHostedStarts } from '@/components/compute/starts/started'
import { sessionEpoch } from '@/composables/aruna/state'
import { useJobs } from '@/composables/useJobs'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { useTes } from '@/composables/useTes'
import { listWorkflowRuns, type WorkflowRun } from '@/lib/api/workflows'
import { startGroup } from '@/lib/automations/listing'
import { runEnded } from '@/lib/automations/states'
import { featureEnabled } from '@/lib/config'
import { notebookName } from '@/lib/notebook/document'
import type { FoundNotebook } from '@/lib/notebook/finder'
import { sessionRuntime } from '@/lib/notebook/submit'
import { follow, onWake } from '@/lib/poll'
import { isActiveTesState, TES_GROUP_TAG, TES_NODE_TAG, type TesState, type TesTask } from '@/lib/tes'
import { isActiveRun, isEndedRun } from '@/lib/workflows/runState'

/** The figures of the Runs section as TasksPanel hands them up. */
export interface RunTally {
  total: number
  active: number
  failed: number
  completed: number
  canceled: number
  /** Starts in progress that wait for an approval, and those a person has to look at. */
  waiting: number
  attention: number
  /** Runs in no part above, by their state, so the parts add up to the total. */
  other: Array<{ label: string; count: number }>
  /** Nodes that did not answer, so the figures are not known. */
  missing: string[]
  /** A node holds more runs than the list read. */
  partial: boolean
}

/** The figures of the Notebooks section; `active` counts what is in progress. */
export interface SessionTally {
  total: number
  running: number
  starting: number
  stopped: number
  active: number
  missing: string[]
}

/** The sections the group of the top bar shows, by the rules of the Compute page's tabs. */
/** Whether workflows may be started here: off for the group or hidden by the person takes every way to start. */
export function useWorkflowStarts(): ComputedRef<boolean> {
  const { shown, optedIn } = usePortalFeatures()
  return computed(() => (featureEnabled('workflows') && shown('workflows')) || optedIn('workflows'))
}

/** Where Run again of a workflow run leads, or null: it must have ended, be repeatable here, and starts allowed. */
export function againRun(run: Pick<WorkflowRun, 'workflow_id' | 'run_id' | 'state' | 'writable' | 'local_only'>, nodeId: string | null, starts: boolean) {
  if (!starts || !isEndedRun(run.state) || run.writable === false || run.local_only) return null
  return { name: 'workflow-launch', params: { workflowId: run.workflow_id }, query: { again: run.run_id, ...(nodeId ? { node: nodeId } : {}) } }
}

export function useMonitorShown() {
  const { tesEnabled } = useTes()
  const { jobsEnabled } = useJobs()
  const { shown } = usePortalFeatures()
  const workflows = useWorkflowStarts()
  // Workflow runs stay listed while the portal has workflows at all; off or hidden takes only the ways to start.
  const workflowRuns = computed(() => featureEnabled('workflows'))
  return {
    tes: tesEnabled,
    workflows,
    workflowRuns,
    runs: computed(() => tesEnabled.value || workflowRuns.value),
    notebooks: computed(() => tesEnabled.value && shown('notebooks')),
    applets: computed(() => shown('applets')),
    jobs: jobsEnabled,
  }
}

/** A run of the person and the node that listed it. */
export interface HeldTask {
  task: TesTask
  nodeId: string | null
}

/**
 * The person's own runs of one group from every node, read to the last page. Each answer is bound
 * to the session, the group and the read; a node that does not answer is named in `failed`.
 */
export function useGroupTasks(groupId: Ref<string>) {
  const { listTasks } = useTes()
  const nodes = useHostNodes()
  const items = shallowRef<HeldTask[]>([])
  const failed = ref<AskedNode[]>([])
  const loaded = ref(false)
  let generation = 0
  let controller: AbortController | null = null

  async function reload() {
    controller?.abort()
    const id = ++generation
    const group = groupId.value
    if (!group) {
      items.value = []
      failed.value = []
      loaded.value = false
      return
    }
    const active = new AbortController()
    controller = active
    try {
      const found = await askNodes(nodes.value, async (client, cursor) => {
        const page = await listTasks({ view: 'BASIC', page_size: 256, page_token: cursor, tag_key: TES_GROUP_TAG, tag_value: group }, client.baseUrl)
        return { items: page.tasks, next_cursor: page.next_page_token ?? null }
      }, { epoch: sessionEpoch.value, signal: active.signal, pages: null })
      if (id !== generation) return
      const seen = new Set<string>()
      items.value = found.items
        .filter((entry) => entry.item.tags?.[TES_GROUP_TAG] === group && !seen.has(entry.item.id ?? '') && Boolean(seen.add(entry.item.id ?? '')))
        .map((entry) => ({ task: entry.item, nodeId: entry.nodeId }))
      failed.value = found.failed
      loaded.value = true
    } catch {
      // The session ended or a newer read took over; that read decides what shows.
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

/** A notebook session as the Monitor words it. */
export type SessionState = 'starting' | 'running' | 'stopping' | 'stopped' | 'unknown'

const SESSION_STATES: Partial<Record<TesState, SessionState>> = {
  QUEUED: 'starting',
  INITIALIZING: 'starting',
  PAUSED: 'starting',
  RUNNING: 'running',
  CANCELING: 'stopping',
  UNKNOWN: 'unknown',
}

export function sessionState(task: Pick<TesTask, 'state'>): SessionState {
  return SESSION_STATES[task.state ?? 'UNKNOWN'] ?? 'stopped'
}

/** One session of a notebook; `file` stays null unless exactly one notebook of the group has its name. */
export interface SessionRow {
  key: string
  name: string
  state: SessionState
  task: TesTask
  /** The node that runs the session, which alone stops it; null is the connected node. */
  nodeId: string | null
  file: FoundNotebook | null
}

/**
 * The latest session per notebook name and every session that still works, newest first. A session
 * names its notebook, not its folder, so a name that two notebooks share leaves it without a file.
 */
export function sessionRows(held: HeldTask[], files: FoundNotebook[] | null): SessionRow[] {
  const sessions = held
    .filter((entry) => sessionRuntime(entry.task.tags) !== null)
    .sort((left, right) => (right.task.creation_time ?? '').localeCompare(left.task.creation_time ?? ''))
  const named = new Set<string>()
  return sessions.filter((entry) => {
    const name = notebookName(entry.task.name ?? '')
    return isActiveTesState(entry.task.state) || !named.has(name) ? Boolean(named.add(name)) : false
  }).map((entry) => {
    const name = notebookName(entry.task.name ?? '')
    const matches = (files ?? []).filter((file) => notebookName(file.key) === name)
    return {
      key: entry.task.id ?? name,
      name: name || 'Untitled notebook',
      state: sessionState(entry.task),
      task: entry.task,
      nodeId: entry.task.tags?.[TES_NODE_TAG] || entry.nodeId,
      file: matches.length === 1 ? matches[0]! : null,
    }
  })
}

// The figure the open Monitor counted from its sections, so the tab and the overview never differ.
const reported = shallowRef<{ groupId: string; epoch: number; value: number | null } | null>(null)

/** The open Monitor hands its count of what is in progress to the tab; null is not known. */
export function reportProgress(groupId: string, value: number | null) {
  reported.value = { groupId, epoch: sessionEpoch.value, value }
}

export function clearProgress() {
  reported.value = null
}

/**
 * Runs in progress in a group, for the count on the Monitor tab: the open Monitor's own figure, else
 * a read of the same lists. Notebook sessions count under Notebooks only. Null while not known, also
 * while a node holds more than the pages read.
 */
export function useInProgress(groupId: Ref<string>): ComputedRef<number | null> {
  const shown = useMonitorShown()
  const nodes = useHostNodes()
  const tasks = useGroupTasks(computed(() => (shown.tes.value ? groupId.value : '')))
  const starts = useHostedStarts(computed(() => (shown.workflowRuns.value ? groupId.value : '')))
  const flows = shallowRef<WorkflowRun[] | null>(null)
  let generation = 0

  async function readFlows() {
    const id = ++generation
    const group = groupId.value
    flows.value = null
    if (!group || !shown.workflowRuns.value) return
    try {
      const found = await askNodes(nodes.value, (client, cursor, signal) => listWorkflowRuns({ group_id: group, limit: 50, cursor }, client, signal), { epoch: sessionEpoch.value, signal: new AbortController().signal, pages: 1 })
      const seen = new Set<string>()
      if (id === generation) flows.value = found.failed.length || found.truncated.length ? null : found.items.map((entry) => entry.item).filter((run) => !seen.has(run.run_id) && Boolean(seen.add(run.run_id)))
    } catch {
      // The session ended; the next read decides.
    }
  }
  function reload() {
    void tasks.reload()
    void starts.reload()
    void readFlows()
  }
  watch([groupId, sessionEpoch, shown.workflowRuns, () => nodes.value.map((node) => node.nodeId).join()], () => void readFlows(), { immediate: true })
  const open = () => Boolean(reported.value)
  const stopFollow = follow(async () => reload(), () => 30_000, open)
  const stopWake = onWake(() => (open() ? undefined : reload()))
  // When the Monitor closes, its last figure gives way to a fresh read.
  watch(reported, (value) => (value ? undefined : reload()))
  onScopeDispose(() => {
    generation++
    stopFollow()
    stopWake()
  })

  const own = computed<number | null>(() => {
    if (!groupId.value || !shown.runs.value) return null
    let count = 0
    if (shown.tes.value) {
      if (!tasks.loaded.value || tasks.failed.value.length) return null
      if (shown.runs.value) count += tasks.items.value.filter(({ task }) => sessionRuntime(task.tags) === null && isActiveTesState(task.state) && task.state !== undefined && task.state !== 'UNKNOWN').length
    }
    if (shown.workflowRuns.value) {
      if (!flows.value || !starts.loaded.value || starts.failed.value.length || starts.truncated.value.length) return null
      const fired = new Set(starts.items.value.map((run) => run.firing_id))
      count += flows.value.filter((run) => isActiveRun(run.state) && !fired.has((run as WorkflowRun & { firing_id?: string }).firing_id ?? '')).length
      count += starts.items.value.filter((run) => !runEnded(run.state) && startGroup(run.state) !== 'unknown').length
    }
    return count
  })

  return computed(() => {
    const figure = reported.value
    return figure && figure.groupId === groupId.value && figure.epoch === sessionEpoch.value ? figure.value : own.value
  })
}
