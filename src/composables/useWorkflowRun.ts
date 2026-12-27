// One workflow run, live: its snapshot and graph, then its events over an authenticated fetch
// stream that connects again from the last event seen, with a growing pause after failures.
// Every answer and frame is bound to the session, the run and the load that asked for it.
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { useDeviceStatus } from '@/composables/useDeviceStatus'
import { useListPages } from '@/composables/useListPages'
import { ApiError, apiErrorMessage, type ApiClientOptions } from '@/lib/api'
import {
  controlWorkflowRun,
  deleteWorkflowRun,
  downloadRunReport,
  getRunFacet,
  getRunGraph,
  getTaskLogs,
  getTaskWhyReport,
  getWorkflowRunSnapshot,
  getWorkflowTask,
  listWorkflowTasks,
  publishLocalWorkflowRun,
  readRunEvents,
  type CursorPage,
  type PublishRunRequest,
  type TaskLogChunk,
  type WorkflowGraph,
  type WorkflowRun,
  type WorkflowRunEvent,
  type WorkflowRunSnapshot,
  type WorkflowRunState,
  type WorkflowStepSummary,
  type WorkflowTask,
  type WorkflowWhyReport,
} from '@/lib/api/workflows'
import { requireDevice } from '@/lib/deviceApi'
import { isActiveRun } from '@/lib/workflows/runState'

/** The pause before connecting again: 1 s, doubling per failed try, at most 30 s. */

/** A node that does not answer is said in words; a refusal keeps the node's own message. */
export function runError(cause: unknown): string {
  return cause instanceof ApiError && cause.status < 500 ? apiErrorMessage(cause) : 'The node that holds this run did not answer.'
}

export function reconnectDelay(attempt: number): number {
  return Math.min(1000 * 2 ** Math.max(0, attempt - 1), 30_000)
}

/** The least time between two reads of the task list that events ask for. */
const TASKS_AGAIN_MS = 1000
/** The most tasks a step lists one by one (events.rs `LISTED_TASKS`). */
const LISTED_TASKS = 25
const listedTask = ({ task_id, state, index, cached }: WorkflowTask) => ({ task_id, state, index, cached })
/** The pauses before a finished run is read again while its provenance record is written. */
const RECORD_AGAIN_MS = [1000, 2000, 4000, 8000]

export type LiveState = 'off' | 'connecting' | 'live' | 'reconnecting' | 'ended' | 'failed'

export interface WorkflowRunOptions {
  runId: Ref<string>
  /** The node that holds the run; null is the connected node. */
  node: Ref<string | null>
  /** The run is on this computer, so the device API answers for it. */
  local?: Ref<boolean>
  fetchImpl?: typeof fetch
}

/** What the task dialog reads, bound to this run; a call for a run that is gone fails. */
export interface TaskSource {
  task(taskId: string, signal?: AbortSignal): Promise<WorkflowTask>
  why(taskId: string, signal?: AbortSignal): Promise<WorkflowWhyReport>
  logs(taskId: string, stream: 'stdout' | 'stderr', offset: number, signal?: AbortSignal): Promise<TaskLogChunk>
}

/** What the time panel reads, bound to this run: the time facet and pages of all tasks. */
export interface TimeSource {
  time(signal?: AbortSignal): Promise<Record<string, unknown>>
  tasks(cursor: string | undefined, signal?: AbortSignal, state?: WorkflowRunState): Promise<CursorPage<WorkflowTask>>
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

function stale(): DOMException {
  return new DOMException('The run or session changed.', 'AbortError')
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export function useWorkflowRun(options: WorkflowRunOptions) {
  const { sessionEpoch, currentUser } = useAruna()
  const { deviceClient } = useDeviceStatus()
  const local = options.local ?? ref(false)

  const snapshot = shallowRef<WorkflowRunSnapshot | null>(null)
  const graph = shallowRef<WorkflowGraph | null>(null)
  const loadState = ref<'loading' | 'ready' | 'error'>('loading')
  const error = ref<string | null>(null)
  const live = ref<LiveState>('off')
  const streamError = ref<string | null>(null)
  const lastEventId = ref(0)
  /** The newest state of each task the events named. */
  const taskUpdates = shallowRef(new Map<string, WorkflowTask>())

  let generation = 0
  let controller: AbortController | null = null

  async function clientFor(epoch: number, signal?: AbortSignal, node = options.node.value): Promise<ApiClientOptions> {
    if (local.value) return requireDevice(deviceClient.value, 'this run')
    return nodeClientReady(node, epoch, signal)
  }

  /** A guard for one load: the same load, session and run, not aborted. */
  function fence() {
    const id = generation
    const epoch = sessionEpoch.value
    const runId = options.runId.value
    const signal = controller?.signal
    return {
      epoch,
      runId,
      current: () => id === generation && epoch === sessionEpoch.value && runId === options.runId.value && !signal?.aborted,
    }
  }

  function apply(event: WorkflowRunEvent, runId: string) {
    const data = event.data
    if (!isRecord(data)) return
    // A frame of another run never lands on this one.
    if (typeof data.run_id === 'string' && data.run_id !== runId) return
    const shown = snapshot.value
    if (!shown) return
    if (event.type === 'run' || event.type === 'state') {
      snapshot.value = { ...shown, ...(data as Partial<WorkflowRunSnapshot>), run_id: shown.run_id }
    } else if (event.type === 'step' && typeof data.step === 'string') {
      const step = data as unknown as WorkflowStepSummary
      // A restart sets every step back to no tasks before its new tasks come (tasks/aside.rs).
      if (step.total === 0) forgetTasks(step.step)
      const steps = shown.steps ?? []
      const found = steps.find((entry) => entry.step === step.step)
      // The event names no tasks; those of a step that is new here came with events before it.
      const tasks = step.total === 0 ? [] : found ? found.tasks : [...taskUpdates.value.values()].filter((task) => task.step === step.step).map(listedTask)
      const next = { ...(step.total === 0 ? {} : found), tasks: (step.total ?? 0) > LISTED_TASKS ? undefined : tasks, ...step }
      snapshot.value = { ...shown, steps: found ? steps.map((entry) => (entry === found ? next : entry)) : [...steps, next] }
    } else if (event.type === 'task' && typeof data.task_id === 'string') {
      const task = data as unknown as WorkflowTask
      noteTask(task, taskUpdates.value.get(task.task_id))
      const next = new Map(taskUpdates.value)
      next.set(task.task_id, { ...next.get(task.task_id), ...task })
      taskUpdates.value = next
      // A small step lists its tasks; their cards follow the task.
      const steps = shown.steps?.map((entry) => {
        if (entry.step !== task.step || !entry.tasks) return entry
        if (!entry.tasks.some((item) => item.task_id === task.task_id)) {
          return { ...entry, tasks: [...entry.tasks, listedTask(task)] }
        }
        return {
          ...entry,
          tasks: entry.tasks.map((item) => (item.task_id === task.task_id ? { ...item, state: task.state, cached: task.cached ?? item.cached } : item)),
        }
      })
      if (steps) snapshot.value = { ...shown, steps }
    }
  }

  async function follow(guard: ReturnType<typeof fence>, signal: AbortSignal) {
    let attempt = 0
    const watched = isActiveRun(snapshot.value?.state)
    streamError.value = null
    while (guard.current() && isActiveRun(snapshot.value?.state)) {
      live.value = attempt ? 'reconnecting' : 'connecting'
      let delivered = false
      try {
        const client = await clientFor(guard.epoch, signal)
        if (!guard.current()) return
        const last = await readRunEvents(guard.runId, {
          client,
          lastEventId: lastEventId.value,
          signal,
          fetchImpl: options.fetchImpl,
          onOpen: () => {
            if (guard.current()) live.value = 'live'
          },
          onEvent: (event) => {
            if (!guard.current()) return
            delivered = true
            live.value = 'live'
            if (event.id > lastEventId.value) lastEventId.value = event.id
            apply(event, guard.runId)
          },
        })
        if (!guard.current()) return
        if (last > lastEventId.value) lastEventId.value = last
      } catch (cause) {
        if (!guard.current()) return
        // A refusal does not change by asking again; a lost connection may.
        if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500 && cause.status !== 408 && cause.status !== 429) {
          live.value = 'failed'
          streamError.value = runError(cause)
          return
        }
      }
      if (!guard.current() || !isActiveRun(snapshot.value?.state)) break
      attempt = delivered ? 1 : attempt + 1
      live.value = 'reconnecting'
      await pause(reconnectDelay(attempt), signal)
    }
    if (!guard.current()) return
    live.value = 'ended'
    if (watched) await readRecord(guard, signal)
  }

  // The node writes the record after the run has ended, and no event names it or the results.
  async function readRecord(guard: ReturnType<typeof fence>, signal: AbortSignal) {
    let results = false
    for (const wait of RECORD_AGAIN_MS) {
      const record = snapshot.value?.provenance
      if (results && (!record || record.document_id || record.status)) return
      await pause(wait, signal)
      if (!guard.current()) return
      const fresh = await clientFor(guard.epoch, signal).then((client) => getWorkflowRunSnapshot(guard.runId, client, signal)).catch(() => null)
      if (!guard.current()) return
      if (fresh) snapshot.value = fresh
      results ||= Boolean(fresh)
    }
  }

  function stop() {
    generation++
    controller?.abort()
    controller = null
  }

  async function load() {
    stop()
    controller = new AbortController()
    const active = controller
    const guard = fence()
    snapshot.value = null
    graph.value = null
    taskUpdates.value = new Map()
    lastEventId.value = 0
    error.value = null
    streamError.value = null
    live.value = 'off'
    loadState.value = 'loading'
    if (!guard.runId) return
    try {
      const api = await clientFor(guard.epoch, active.signal)
      const [run, shape] = await Promise.all([
        getWorkflowRunSnapshot(guard.runId, api, active.signal),
        // The graph is a picture of the run; without it the tasks and outputs still show.
        getRunGraph(guard.runId, api, active.signal).catch(() => null),
      ])
      if (!guard.current()) return
      snapshot.value = run
      graph.value = shape
      lastEventId.value = run.last_event_id ?? 0
      loadState.value = 'ready'
      await follow(guard, active.signal)
    } catch (cause) {
      if (!guard.current()) return
      loadState.value = 'error'
      error.value = runError(cause)
    }
  }

  watch([options.runId, options.node, local, sessionEpoch], () => void load(), { immediate: true })
  onScopeDispose(stop)

  // ── Tasks ──────────────────────────────────────────────────────────────────

  const pages = useListPages()
  const taskStep = ref('')
  const taskState = ref<'' | WorkflowRunState>('')
  const taskItems = shallowRef<WorkflowTask[]>([])
  const taskTotal = ref<number | null>(null)
  const tasksLoading = ref(false)
  const tasksError = ref<string | null>(null)
  let taskGeneration = 0
  let tasksAsked = false
  let tasksTimer: ReturnType<typeof setTimeout> | undefined

  async function loadTasks() {
    tasksAsked = true
    const id = ++taskGeneration
    const guard = fence()
    const asked = `${taskStep.value}|${taskState.value}`
    tasksLoading.value = true
    tasksError.value = null
    try {
      const api = await clientFor(guard.epoch)
      const page = await listWorkflowTasks(guard.runId, {
        cursor: pages.token.value,
        limit: pages.pageSize.value,
        step: taskStep.value || undefined,
        state: taskState.value || undefined,
      }, api)
      if (id !== taskGeneration || !guard.current() || asked !== `${taskStep.value}|${taskState.value}`) return
      taskItems.value = page.items
      taskTotal.value = page.total ?? null
      pages.nextToken.value = page.next_cursor ?? undefined
    } catch (cause) {
      if (id !== taskGeneration || !guard.current()) return
      tasksError.value = apiErrorMessage(cause)
    } finally {
      if (id === taskGeneration) tasksLoading.value = false
    }
  }

  /** Reads the shown page again for a task that is new to it, or that comes to fit or leaves its filter. */
  function noteTask(task: WorkflowTask, before: WorkflowTask | undefined) {
    if (!tasksAsked) return
    if (taskItems.value.some((item) => item.task_id === task.task_id)) {
      if (taskState.value && taskState.value !== task.state) readTasksSoon()
      return
    }
    if ((taskStep.value && taskStep.value !== task.step) || (taskState.value && taskState.value !== task.state)) return
    // After a failed read any event of a task that is not listed asks again.
    if (before && !tasksError.value && (!taskState.value || before.state === task.state)) return
    readTasksSoon()
  }
  /** Drops the tasks an earlier attempt of the step left behind, and reads the shown page anew. */
  function forgetTasks(step: string) {
    taskUpdates.value = new Map([...taskUpdates.value].filter(([, task]) => task.step !== step))
    taskItems.value = taskItems.value.filter((task) => task.step !== step)
    if (!tasksAsked) return
    pages.reset()
    readTasksSoon()
  }
  function readTasksSoon() {
    tasksTimer ??= setTimeout(() => {
      tasksTimer = undefined
      if (tasksLoading.value) readTasksSoon()
      else void loadTasks()
    }, TASKS_AGAIN_MS)
  }
  function forgetTasksTimer() {
    clearTimeout(tasksTimer)
    tasksTimer = undefined
  }
  onScopeDispose(forgetTasksTimer)

  function firstTasks() {
    pages.reset()
    taskItems.value = []
    taskTotal.value = null
    void loadTasks()
  }
  watch([taskStep, taskState], firstTasks)
  watch([options.runId, sessionEpoch], () => {
    taskGeneration++
    tasksAsked = false
    forgetTasksTimer()
    pages.reset()
    taskItems.value = []
    taskTotal.value = null
  })

  /** The listed tasks with the newest state the events gave them; one that left the asked state is gone. */
  const tasks = computed(() => taskItems.value.map((task) => {
    const update = taskUpdates.value.get(task.task_id)
    return update ? { ...task, ...update } : task
  }).filter((task) => !taskState.value || task.state === taskState.value))

  // ── The task dialog's reads ────────────────────────────────────────────────

  function bound<T>(read: (api: ApiClientOptions, runId: string) => Promise<T>): Promise<T> {
    const guard = fence()
    return clientFor(guard.epoch).then(async (api) => {
      const answer = await read(api, guard.runId)
      if (!guard.current()) throw stale()
      return answer
    })
  }

  const taskSource: TaskSource = {
    task: (taskId, signal) => bound((api, runId) => getWorkflowTask(runId, taskId, api, signal)),
    why: (taskId, signal) => bound((api, runId) => getTaskWhyReport(runId, taskId, api, signal)),
    logs: (taskId, stream, offset, signal) => bound((api, runId) => getTaskLogs(runId, taskId, { stream, offset }, api, signal)),
  }

  const timeSource: TimeSource = {
    time: (signal) => bound((api, runId) => getRunFacet(runId, 'time', api, signal)),
    tasks: (cursor, signal, state) => bound((api, runId) => listWorkflowTasks(runId, { cursor, limit: 100, ...(state ? { state } : {}) }, api, signal)),
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  const acting = ref<'' | 'cancel' | 'resume' | 'repeat' | 'delete' | 'report' | 'crate' | 'publish'>('')
  const actionError = ref<string | null>(null)
  /** The action the failure belongs to, so a dialog shows only its own. */
  const actionFailed = ref<Exclude<typeof acting.value, ''> | null>(null)

  async function act<T>(name: Exclude<typeof acting.value, ''>, run: (api: ApiClientOptions, runId: string) => Promise<T>, refused: (status: number, message: string) => string | null = () => null, node = options.node.value): Promise<T | null> {
    const guard = fence()
    acting.value = name
    actionError.value = null
    actionFailed.value = null
    try {
      const answer = await run(await clientFor(guard.epoch, undefined, node), guard.runId)
      return guard.current() ? answer : null
    } catch (cause) {
      if (!guard.current()) return null
      const status = cause instanceof ApiError ? cause.status : 0
      actionError.value = refused(status, apiErrorMessage(cause)) ?? runError(cause)
      actionFailed.value = name
      return null
    } finally {
      if (acting.value === name) acting.value = ''
    }
  }

  /** Cancels the run on the node that coordinates it, as a copy refuses, and keeps following it until it ends. */
  async function cancel(): Promise<boolean> {
    const answer = await act('cancel', (api, runId) => controlWorkflowRun(runId, 'cancel', api),
      (status, message) => (status === 409 && message.includes('already ended') ? 'The run has already ended.' : null),
      snapshot.value?.node_id ?? options.node.value)
    if (!answer || !snapshot.value) return false
    snapshot.value = { ...snapshot.value, state: answer.state ?? 'cancelling' }
    return true
  }

  /** Resumes or repeats the run; the answer is a new run of the same lineage. */
  function again(action: 'resume' | 'repeat'): Promise<WorkflowRun | null> {
    return act(action, (api, runId) => controlWorkflowRun(runId, action, api), (status, message) => {
      if (status === 409 && message.includes('the run is still')) return 'The run still works, so it cannot start again yet.'
      if (status === 403 && message.trim().toLowerCase() === 'forbidden') {
        const other = Boolean(snapshot.value?.created_by && currentUser?.value && snapshot.value.created_by !== currentUser.value.id)
        if (action === 'resume' && other) return 'Only its owner can resume a run that uses personal secrets, or you lack permission on this run.'
        return action === 'resume' ? 'You do not have permission to resume this run.' : 'You do not have permission to start this run again.'
      }
      return null
    })
  }

  /** Deletes a finished run; a run that still works is refused with 409 and stays. */
  async function remove(): Promise<boolean> {
    const done = await act('delete', async (api, runId) => {
      await deleteWorkflowRun(runId, api)
      return true
    }, (status) => (status === 409 ? 'The run still works. Cancel it first, then delete it.' : null))
    return done === true
  }

  /** The report as a file to save; it is never shown in the page. */
  function report(): Promise<{ blob: Blob; filename: string } | null> {
    return act('report', (api, runId) => downloadRunReport(runId, api, options.fetchImpl))
  }

  /** The RO-Crate metadata of the run as JSON-LD. */
  async function crate(): Promise<{ blob: Blob; filename: string } | null> {
    return act('crate', async (api, runId) => {
      const document = await getRunFacet(runId, 'crate', api)
      return { blob: new Blob([JSON.stringify(document, null, 2)], { type: 'application/ld+json' }), filename: `run-${runId}-ro-crate-metadata.json` }
    })
  }

  /** Copies a run of this computer into a realm bucket, then reads the run again. */
  async function publish(target: PublishRunRequest): Promise<boolean> {
    const guard = fence()
    const answer = await act('publish', (_, runId) => publishLocalWorkflowRun(runId, target, requireDevice(deviceClient.value, 'this run')), (status) =>
      status === 409 ? 'The run has not finished, or it was published to another bucket already.' : null)
    if (!answer || !guard.current()) return false
    if (snapshot.value) snapshot.value = { ...snapshot.value, local_only: false }
    return true
  }

  return {
    snapshot,
    graph,
    loadState,
    error,
    live,
    streamError,
    lastEventId,
    taskUpdates,
    reload: load,
    stop,
    tasks,
    taskStep,
    taskState,
    taskTotal,
    tasksLoading,
    tasksError,
    taskPage: pages.page,
    taskPageSize: pages.pageSize,
    tasksHaveNext: computed(() => Boolean(pages.nextToken.value)),
    loadTasks,
    reloadTasks: firstTasks,
    nextTasks() {
      if (pages.next()) void loadTasks()
    },
    previousTasks() {
      if (pages.previous()) void loadTasks()
    },
    setTaskPageSize(size: number) {
      pages.setPageSize(size)
      void loadTasks()
    },
    taskSource,
    timeSource,
    acting,
    actionError,
    actionFailed,
    cancel,
    again,
    remove,
    report,
    crate,
    publish,
  }
}
