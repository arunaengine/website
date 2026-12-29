// The live session behind the open notebook: start, attach, the event stream,
// and the cell runs. The browser talks to the node that runs the session, so
// every call uses that node's API base.
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { reportGlobalError } from '@/composables/useGlobalErrors'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useS3 } from '@/composables/useS3'
import type { NotebookStore } from '@/composables/useNotebook'
import { cancelJob, getJob, submitErrorMessage, submitJob } from '@/lib/jobs'
import { ApiError, isRateLimited, type ApiClientOptions } from '@/lib/api'
import {
  endSession,
  getSessionState,
  interruptSession,
  openSessionStream,
  runSessionCell,
  sessionAbsent,
  sessionEnded,
  sessionNotHere,
  type KernelState,
  type SessionCell,
  type SessionEvent,
  type SessionState,
  type SessionStream,
} from '@/lib/notebook/session'
import { executorNode } from '@/lib/notebook/sessions'
import { sessionSubmitRequest, type SessionSubmitDraft } from '@/lib/notebook/submit'
import { clearResumePoint, readResumePoint, writeResumePoint } from '@/lib/notebook/document'
import { trailing } from '@/lib/throttle'
import { errorMessage } from '@/lib/utils'

/** Attempts to learn which node runs the job, before the stream can open. */
const NODE_LOOKUP_TRIES = 20
const NODE_LOOKUP_DELAY_MS = 1_500
/** Wait before resending a cell the node rate limited, without a Retry-After. */
const RATE_LIMIT_WAIT_MS = 2_000
const RUN_INTERRUPTED = 'The run was interrupted, so not every cell may have been sent.'
/** How often the job of a starting kernel is read, so a failed start shows. */
const START_CHECK_MS = 5_000

/** The submit, plus the dependency file the portal writes before it. The
 * idempotency key is the store's, so a retry keeps the same one. */
export interface SessionStartDraft extends Omit<SessionSubmitDraft, 'idempotencyKey'> {
  dependencyText?: string
}

export function createNotebookSession(notebook: NotebookStore) {
  const { apiBaseUrl, authToken, nodeInfo } = useAruna()
  const s3 = useS3()
  const { nodeById } = useRealmNodes()

  const jobId = ref(notebook.meta.value?.job_id ?? '')
  const nodeId = ref(notebook.meta.value?.executor_node_id ?? '')
  const state = ref<SessionState | null>(null)
  const kernel = ref<KernelState>('starting')
  const cellStates = ref<Record<string, SessionCell>>({})
  const starting = ref(false)
  const ending = ref(false)
  const restarting = ref(false)
  const attaching = ref(false)
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)
  /** The session job ended before its kernel came up. */
  const startFailed = ref(false)
  const streamOpen = ref(false)
  watch(state, (next) => {
    kernel.value = next?.state === 'ready' ? 'idle' : next?.state === 'ended' ? 'dead' : next?.state ?? 'starting'
  }, { flush: 'sync' })
  /** A shorter idle timeout than the realm's, picked in the session bar. */
  const idlePickMs = ref<number | null>(null)

  let stream: SessionStream | null = null
  // Stopped work must not keep polling for a node after the page is gone.
  let disposed = false
  let generation = 0
  let runGeneration = 0
  let resumeScope = notebook.scope.value
  let seenEventId = 0
  // Kept until a submit lands, so a retry after a 503 is the same request.
  let pendingKey = ''
  // A busy cell sends many events; the resume point is written on a timer.
  const keepResumePoint = trailing(() => {
    if (!jobId.value || !seenEventId) return
    // The copy must hold the outputs the resume point says were seen.
    notebook.flushCopy()
    writeResumePoint(resumeScope, jobId.value, seenEventId)
  }, 1_000)

  // The node holding the notebook's bucket admits its session; null is the connected node.
  const homeClient = computed<ApiClientOptions>(() => ({
    baseUrl: (notebook.nodeId.value ? nodeById(notebook.nodeId.value)?.apiBase : null) ?? apiBaseUrl.value,
    token: authToken.value,
  }))
  // The session routes are served by the executing node alone.
  const client = computed<ApiClientOptions>(() => ({
    baseUrl: (nodeId.value ? nodeById(nodeId.value)?.apiBase : null) ?? apiBaseUrl.value,
    token: authToken.value,
  }))

  const live = computed(() => state.value?.state === 'ready' || state.value?.state === 'busy')
  const ended = computed(() => state.value?.state === 'ended')
  const running = computed(() => Boolean(jobId.value) && !ended.value)

  function current() {
    const request = generation
    const document = notebook.generation.value
    return () => !disposed && request === generation && document === notebook.generation.value
  }

  function closeStream() {
    stream?.close()
    stream = null
    streamOpen.value = false
  }

  function applyEvent(event: SessionEvent) {
    if (event.id > seenEventId) {
      seenEventId = event.id
      keepResumePoint.schedule()
    }
    if (event.type === 'session') {
      state.value = { cells: state.value?.cells ?? [], ...event.data }
      if (event.data.state === 'ended') dropUnfinished()
      return
    }
    if (event.type === 'kernel') {
      kernel.value = event.data.state
      return
    }
    if (event.type === 'cell') {
      const cell = event.data
      cellStates.value = { ...cellStates.value, [cell.cell_id]: cell }
      if (cell.state === 'done' || cell.state === 'error') {
        notebook.noteCellRun(cell.cell_id, {
          execution_count: cell.execution_count,
          started_at_ms: cell.started_at_ms,
          finished_at_ms: cell.finished_at_ms,
          job_id: jobId.value,
        })
      }
      return
    }
    if (event.type === 'output') {
      notebook.appendOutput(event.data.cell_id, event.data.output)
      return
    }
    if (event.type === 'credential') {
      if (state.value) state.value.credential_expires_at_ms = event.data.expires_at_ms
      return
    }
    if (event.type === 'gap') {
      keepResumePoint.cancel()
      seenEventId = 0
      clearResumePoint(resumeScope, jobId.value)
      notice.value = 'Some output was dropped while this page was away; the cells that were running may be incomplete.'
      void refresh()
      return
    }
    // ended
    notice.value = `The session ended (${event.data.reason}).`
    keepResumePoint.cancel()
    clearResumePoint(resumeScope, jobId.value)
    if (state.value) state.value = { ...state.value, state: 'ended', ended: event.data }
    kernel.value = 'dead'
    dropUnfinished()
    closeStream()
  }

  function openStream() {
    closeStream()
    if (!jobId.value) return
    const active = current()
    stream = openSessionStream({
      jobId: jobId.value,
      client: () => client.value,
      // What this browser saw wins; the node's figure is the fallback.
      lastEventId: readResumePoint(resumeScope, jobId.value) || state.value?.last_event_id,
      onEvent: (event) => { if (active()) applyEvent(event) },
      onOpen: () => {
        if (!active()) return
        streamOpen.value = true
        error.value = null
      },
      onError: (cause) => { if (active()) onStreamError(cause) },
    })
  }

  /** What a broken connection means: gone, moved, refused, or worth retrying. */
  function onStreamError(cause: unknown) {
    streamOpen.value = false
    if (sessionAbsent(cause)) {
      forget()
      return
    }
    const elsewhere = sessionNotHere(cause)
    if (elsewhere) {
      // The stream's own loop reconnects through the client getter, with its
      // backoff; reopening here would spin when the node is not in the list.
      if (elsewhere !== nodeId.value) {
        nodeId.value = elsewhere
        notebook.patchMeta({ executor_node_id: elsewhere })
      }
      return
    }
    if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
      closeStream()
      error.value = 'This session refused the connection. Sign in again and reopen the notebook.'
      return
    }
    error.value = `The session stream stopped: ${errorMessage(cause)}`
  }

  /** Lets go of a session the node does not show, so the bar offers Start again. */
  function forget() {
    // The notebook keeps the id: the running session of somebody else answers the same.
    detach()
    error.value = 'That session has ended or is not yours.'
  }

  /** Reads the state again, following the node that answers for it once. */
  async function refresh(followed = false): Promise<boolean> {
    if (!jobId.value) return false
    const active = current()
    try {
      const next = await getSessionState(jobId.value, client.value)
      if (!active()) return false
      state.value = next
      cellStates.value = Object.fromEntries(next.cells.map((cell) => [cell.cell_id, cell]))
      if (next.state === 'ended') dropUnfinished()
      if (next.executor_node_id && next.executor_node_id !== nodeId.value) {
        nodeId.value = next.executor_node_id
        notebook.patchMeta({ executor_node_id: next.executor_node_id })
      }
      return true
    } catch (cause) {
      if (!active()) return false
      const elsewhere = sessionNotHere(cause)
      if (elsewhere && !followed && elsewhere !== nodeId.value) {
        nodeId.value = elsewhere
        notebook.patchMeta({ executor_node_id: elsewhere })
        return refresh(true)
      }
      if (sessionAbsent(cause)) {
        forget()
        return false
      }
      error.value = errorMessage(cause)
      return false
    }
  }

  // A kernel that never comes up ends with a failed job, which the session stream does not report.
  let startCheck: ReturnType<typeof setTimeout> | undefined
  function stopStartCheck() {
    clearTimeout(startCheck)
    startCheck = undefined
  }
  async function checkStart(): Promise<void> {
    startCheck = undefined
    const active = current()
    const id = jobId.value
    try {
      const job = await getJob(id, homeClient.value)
      if (!active() || id !== jobId.value || state.value?.state !== 'starting') return
      if (['succeeded', 'failed', 'cancelled'].includes(job.state)) {
        closeStream()
        state.value = { ...state.value, state: 'ended', ended: { reason: 'kernel_exit' } }
        kernel.value = 'dead'
        startFailed.value = true
        error.value = `The kernel did not start: ${job.error?.message?.trim() || `the session job is ${job.state}`}.`
        return
      }
    } catch {
      if (!active()) return
    }
    if (!startCheck && state.value?.state === 'starting' && id === jobId.value) {
      startCheck = setTimeout(checkStart, START_CHECK_MS)
    }
  }
  watch(() => (state.value?.state === 'starting' ? jobId.value : ''), (id) => {
    stopStartCheck()
    if (id) startCheck = setTimeout(checkStart, START_CHECK_MS)
  })

  /** Picks up the session the notebook names, once the document is read. */
  async function attachSaved(): Promise<void> {
    const meta = notebook.meta.value
    if (!meta?.job_id) return
    detach()
    jobId.value = meta.job_id
    nodeId.value = meta.executor_node_id ?? ''
    await attach()
  }

  /** Picks up a session that is already running, chosen in the kernel dialog. */
  async function attachTo(id: string, node = ''): Promise<void> {
    if (!id) return
    detach()
    jobId.value = id
    nodeId.value = node
    notebook.patchMeta({ job_id: id, executor_node_id: node || undefined })
    await attach()
  }

  /** Reattaches to the session, after a reload or a node change. */
  async function attach(): Promise<void> {
    if (!jobId.value || attaching.value) return
    const active = current()
    attaching.value = true
    error.value = null
    try {
      if (!nodeId.value) await findNode()
      if (!active()) return
      // A session that already ended has nothing left to stream.
      if (!(await refresh()) || !active() || ended.value) return
      // Without a resume point the stream starts now, so what the cells wrote before is not sent again.
      if (state.value?.cells.length && !readResumePoint(resumeScope, jobId.value)) {
        notice.value = 'Earlier outputs may be missing here.'
      }
      openStream()
    } catch (cause) {
      if (!active()) return
      error.value = errorMessage(cause)
    } finally {
      if (active()) attaching.value = false
    }
  }

  async function findNode(): Promise<void> {
    const active = current()
    const id = jobId.value
    const origin = homeClient.value
    for (let attempt = 0; attempt < NODE_LOOKUP_TRIES && active(); attempt += 1) {
      const job = await getJob(id, origin)
      if (!active()) return
      const found = executorNode(job)
      if (found) {
        nodeId.value = found
        notebook.patchMeta({ executor_node_id: found })
        return
      }
      if (['succeeded', 'failed', 'cancelled'].includes(job.state)) {
        throw new Error('The session job finished before it started a kernel.')
      }
      await new Promise((resolve) => setTimeout(resolve, NODE_LOOKUP_DELAY_MS))
    }
    if (!active()) return
    throw new Error('No node reported that it runs this session yet.')
  }

  async function start(draft: SessionStartDraft): Promise<void> {
    if (starting.value || running.value) return
    const active = current()
    const origin = homeClient.value
    const storageNode = notebook.nodeId.value ?? nodeInfo.value?.node.peer_id ?? null
    starting.value = true
    startFailed.value = false
    error.value = null
    notice.value = null
    // Set once this attempt admitted a job; a job from before is not ours.
    let submitted = ''
    try {
      await notebook.flushSave()
      if (!active()) return
      // The session stages this file from the bucket, so it must exist first.
      if (draft.dependencyKey && draft.dependencyKind && draft.dependencyText?.trim()) {
        await s3.activateContext(storageNode, draft.groupId)
        if (!active()) return
        const reference = s3.referenceForContext(storageNode, draft.groupId)
        if (!reference) throw new Error('The notebook storage session is unavailable.')
        await s3.putTextObject(
          draft.workspaceBucket,
          draft.dependencyKey,
          draft.dependencyText,
          'text/plain',
          storageNode,
          reference,
        )
        if (!active()) return
      }
      pendingKey ||= crypto.randomUUID()
      const request = sessionSubmitRequest({
        ...draft,
        idempotencyKey: pendingKey,
        ...(idlePickMs.value ? { idleAfterMs: idlePickMs.value } : {}),
      })
      const created = await submitJob(request, origin)
      submitted = created.job_id
      if (!active()) {
        await cancelLeft(submitted, origin)
        return
      }
      pendingKey = ''
      // The new job counts its events from one again.
      keepResumePoint.cancel()
      seenEventId = 0
      jobId.value = created.job_id
      nodeId.value = ''
      state.value = null
      kernel.value = 'starting'
      cellStates.value = {}
      notebook.patchMeta({ job_id: created.job_id })
      await findNode()
      if (!active()) return
      if ((await refresh()) && active() && !ended.value) openStream()
    } catch (cause) {
      if (!active()) return
      // A session refused with 403 most often lacks write access to its folder.
      const message = cause instanceof ApiError && cause.status === 403
        ? 'You may not start a session for this group, or may not write the bucket folder this notebook mounts.'
        : submitErrorMessage(cause)
      // A job that was admitted but cannot be followed must not block Start,
      // and must not keep a quota slot either.
      if (submitted) {
        await stopUnfollowed(submitted, client.value, origin)
        if (!active()) return
        detach()
        notebook.patchMeta({ job_id: undefined, executor_node_id: undefined })
      }
      error.value = message
    } finally {
      if (active()) starting.value = false
    }
  }

  /** Cancels a job whose page went away while it was submitted; a job still there is named. */
  async function cancelLeft(id: string, origin: ApiClientOptions): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await cancelJob(id, origin)
        return
      } catch {
        // The second answer decides.
      }
    }
    reportGlobalError(`Job ${id} of a notebook session you left could not be cancelled, so it runs until its time limit.`)
  }

  /** Best effort: end the session, and cancel the job when that fails. */
  async function stopUnfollowed(id: string, executor: ApiClientOptions, origin: ApiClientOptions): Promise<void> {
    try {
      await endSession(id, executor)
      return
    } catch {
      // The node may not serve the session routes for this job at all.
    }
    try {
      await cancelJob(id, origin)
    } catch {
      // Nothing else to try; the walltime ends it.
    }
  }

  async function end(): Promise<void> {
    if (!jobId.value || ending.value) return
    runGeneration += 1
    const active = current()
    ending.value = true
    try {
      try {
        await endSession(jobId.value, client.value)
      } catch (cause) {
        // A session the node already dropped is stopped, not an error to show.
        if (!sessionEnded(cause)) throw cause
      }
      if (!active()) return
      closeStream()
      keepResumePoint.cancel()
      clearResumePoint(resumeScope, jobId.value)
      if (state.value) state.value = { ...state.value, state: 'ended', ended: { reason: 'ended' } }
      kernel.value = 'dead'
      dropUnfinished()
    } catch (cause) {
      if (!active()) return
      error.value = errorMessage(cause)
    } finally {
      if (active()) ending.value = false
    }
  }

  async function restart(draft: SessionStartDraft): Promise<void> {
    if (restarting.value || starting.value || ending.value || !running.value) return
    const active = current()
    const previous = jobId.value
    restarting.value = true
    error.value = null
    try {
      await end()
      if (!active() || jobId.value !== previous || !ended.value) return
      await start(draft)
    } finally {
      if (active()) restarting.value = false
    }
  }

  async function interrupt(): Promise<void> {
    if (!jobId.value) return
    runGeneration += 1
    const active = current()
    try {
      await interruptSession(jobId.value, client.value)
    } catch (cause) {
      if (!active()) return
      error.value = errorMessage(cause)
    }
  }

  function setCellState(cellId: string, cell: SessionCell | undefined) {
    const next = { ...cellStates.value }
    if (cell) next[cellId] = cell
    else delete next[cellId]
    cellStates.value = next
  }

  /** The node tells of an ended session, but not of the cells that ended with it. The cells of a
   * run that were not sent yet must not go to the next session. */
  function dropUnfinished() {
    runGeneration += 1
    const finished = Object.entries(cellStates.value).filter(([, cell]) => cell.state !== 'queued' && cell.state !== 'running')
    cellStates.value = Object.fromEntries(finished)
  }

  /** Sends one cell; answers the reason it was refused, or null. */
  async function sendCell(cellId: string, code: string): Promise<unknown | null> {
    if (!jobId.value || !live.value) return new Error('The session is not running.')
    const active = current()
    const before = cellStates.value[cellId]
    if (before?.state === 'queued' || before?.state === 'running') {
      return new Error('That cell is already running.')
    }
    const cell = notebook.cellById(cellId)
    const outputs = cell?.outputs ?? []
    const count = cell?.execution_count ?? null
    notebook.clearOutputs(cellId)
    setCellState(cellId, { cell_id: cellId, state: 'queued' })
    try {
      await runSessionCell(jobId.value, { cell_id: cellId, code }, client.value)
      return null
    } catch (cause) {
      if (!active()) return cause
      if (cause instanceof ApiError && cause.status < 500 && cell && !cell.outputs.length) {
        cell.outputs = outputs
        cell.execution_count = count
        // The cleared cell may be saved already.
        notebook.markChanged()
        notebook.flushCopy()
      }
      setCellState(cellId, before)
      return cause
    }
  }

  /** Sends one cell to the kernel; its outputs arrive on the stream. */
  async function runCell(cellId: string, code: string): Promise<boolean> {
    const active = current()
    const cause = await sendCell(cellId, code)
    if (!active()) return false
    if (cause) error.value = errorMessage(cause)
    return cause === null
  }

  /** Sends the cells in order; the node keeps the queue. */
  async function runCells(cells: { id: string; source: string }[]): Promise<string | null> {
    const documentActive = current()
    const request = ++runGeneration
    const active = () => documentActive() && request === runGeneration
    for (const [index, cell] of cells.entries()) {
      if (!active()) return RUN_INTERRUPTED
      let cause = await sendCell(cell.id, cell.source)
      if (!active()) return RUN_INTERRUPTED
      if (cause && isRateLimited(cause)) {
        const wait = cause instanceof ApiError ? (cause.retryAfter ?? RATE_LIMIT_WAIT_MS) : RATE_LIMIT_WAIT_MS
        await new Promise((resolve) => setTimeout(resolve, wait))
        if (!active()) return RUN_INTERRUPTED
        cause = await sendCell(cell.id, cell.source)
        if (!active()) return RUN_INTERRUPTED
      }
      if (!cause) continue
      error.value = `The run stopped at cell ${index + 1}: ${errorMessage(cause)}`
      return error.value
    }
    return null
  }

  function detach(): void {
    keepResumePoint.flush()
    stopStartCheck()
    generation += 1
    closeStream()
    resumeScope = notebook.scope.value
    pendingKey = ''
    seenEventId = 0
    jobId.value = ''
    nodeId.value = ''
    state.value = null
    cellStates.value = {}
    starting.value = false
    ending.value = false
    restarting.value = false
    attaching.value = false
    error.value = null
    notice.value = null
    startFailed.value = false
  }

  watch(notebook.generation, detach, { flush: 'sync' })

  onScopeDispose(() => {
    disposed = true
    detach()
  })

  return {
    jobId,
    nodeId,
    state,
    kernel,
    cellStates,
    starting,
    ending,
    restarting,
    attaching,
    error,
    notice,
    startFailed,
    streamOpen,
    idlePickMs,
    client,
    live,
    ended,
    running,
    attach,
    attachSaved,
    attachTo,
    refresh,
    start,
    end,
    restart,
    interrupt,
    runCell,
    runCells,
    detach,
  }
}

export type NotebookSessionStore = ReturnType<typeof createNotebookSession>
