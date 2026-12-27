import { effectScope, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api/client'
import type { RunEventsOptions, WorkflowRunSnapshot } from '@/lib/api/workflows'

const sessionEpoch = ref(1)
const currentUser = ref<{ id: string } | null>({ id: 'admin@r' })
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ sessionEpoch, currentUser }) }))
vi.mock('@/composables/aruna/state', () => ({
  nodeClientReady: vi.fn(async (nodeId?: string | null) => ({ baseUrl: `https://${nodeId ?? 'serving'}.test/api/v1`, token: 't' })),
  readStored: () => null,
  storeValue: () => {},
}))
vi.mock('@/composables/useDeviceStatus', () => ({ useDeviceStatus: () => ({ deviceClient: ref(null) }) }))
vi.mock('@/lib/api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/workflows')>()),
  getWorkflowRunSnapshot: vi.fn(),
  getRunGraph: vi.fn(async () => ({ nodes: [], edges: [], complete: true })),
  readRunEvents: vi.fn(),
  deleteWorkflowRun: vi.fn(),
  controlWorkflowRun: vi.fn(),
  listWorkflowTasks: vi.fn(),
}))

const Api = await import('@/lib/api/workflows')
const { nodeClientReady } = await import('@/composables/aruna/state')
const { reconnectDelay, runError, useWorkflowRun } = await import('./useWorkflowRun')

const snapshot = (runId: string, state: WorkflowRunSnapshot['state'] = 'running'): WorkflowRunSnapshot => ({
  run_id: runId,
  group_id: 'g1',
  workflow_id: 'wf-1',
  version: '1',
  state,
  last_event_id: 4,
  steps: [{ step: 'align', state: 'running', total: 2, counts: { running: 2 } }],
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

const settle = async () => {
  for (let index = 0; index < 20; index++) await Promise.resolve()
}

// Each connection waits until the test ends it, and hands the test its options.
const streams: Array<{ options: RunEventsOptions; end: (last: number) => void; fail: (cause: unknown) => void }> = []
function openStreams() {
  vi.mocked(Api.readRunEvents).mockImplementation((_runId, options) => {
    const done = deferred<number>()
    streams.push({ options, end: done.resolve, fail: done.reject })
    return done.promise
  })
}

function mount(runId = 'R1', node: string | null = 'node-2') {
  const id = ref(runId)
  const holder = ref<string | null>(node)
  const scope = effectScope()
  const run = scope.run(() => useWorkflowRun({ runId: id, node: holder }))!
  return { run, id, holder, scope }
}

beforeEach(() => {
  streams.length = 0
  sessionEpoch.value = 1
  vi.mocked(Api.getWorkflowRunSnapshot).mockReset().mockImplementation(async (runId) => snapshot(runId))
  openStreams()
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('the live run', () => {
  it('reads the run and its events on the node that holds it, from the last event of the snapshot', async () => {
    const { run, scope } = mount()
    await settle()

    expect(nodeClientReady).toHaveBeenCalledWith('node-2', 1, expect.any(AbortSignal))
    expect(Api.readRunEvents).toHaveBeenCalledWith('R1', expect.objectContaining({ lastEventId: 4 }))
    expect(streams[0].options.client.baseUrl).toBe('https://node-2.test/api/v1')

    streams[0].options.onEvent({ id: 5, type: 'step', data: { step: 'align', state: 'succeeded', total: 2, counts: { succeeded: 2 } } })
    streams[0].options.onEvent({ id: 6, type: 'run', data: { run_id: 'R1', state: 'succeeded' } })
    expect(run.snapshot.value?.steps?.[0].state).toBe('succeeded')
    expect(run.snapshot.value?.state).toBe('succeeded')
    expect(run.lastEventId.value).toBe(6)
    scope.stop()
  })

  it('is live once the stream answers, before the first event', async () => {
    const { run, scope } = mount()
    await settle()
    expect(run.live.value).toBe('connecting')

    streams[0].options.onOpen?.()
    expect(run.live.value).toBe('live')
    scope.stop()
  })

  it('drops a frame of another run, and frames and snapshots of a session or run that changed', async () => {
    const { run, id, scope } = mount()
    await settle()
    const first = streams[0].options

    first.onEvent({ id: 5, type: 'run', data: { run_id: 'R9', state: 'failed' } })
    expect(run.snapshot.value?.state).toBe('running')

    // Another account signs in: the old stream's late frames never land.
    const late = deferred<WorkflowRunSnapshot>()
    vi.mocked(Api.getWorkflowRunSnapshot).mockImplementationOnce(() => late.promise)
    sessionEpoch.value = 2
    await settle()
    first.onEvent({ id: 7, type: 'run', data: { state: 'failed' } })
    expect(first.signal?.aborted).toBe(true)
    expect(run.snapshot.value).toBeNull()

    // The page moves to another run while the first answer is still out.
    id.value = 'R2'
    await settle()
    late.resolve(snapshot('R1', 'failed'))
    await settle()
    expect(run.snapshot.value?.run_id).toBe('R2')
    expect(run.snapshot.value?.state).toBe('running')
    scope.stop()
  })

  it('connects again from the last event seen, pausing longer after each failure', async () => {
    vi.useFakeTimers()
    const { run, scope } = mount()
    await settle()

    streams[0].options.onEvent({ id: 8, type: 'task', data: { task_id: 't1', step: 'align', state: 'running' } })
    streams[0].fail(new TypeError('network'))
    await settle()
    expect(run.live.value).toBe('reconnecting')
    // A connection that delivered frames tries again after the shortest pause.
    await vi.advanceTimersByTimeAsync(999)
    expect(streams).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(streams).toHaveLength(2)
    expect(streams[1].options.lastEventId).toBe(8)

    streams[1].fail(new TypeError('network'))
    await settle()
    await vi.advanceTimersByTimeAsync(1999)
    expect(streams).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(streams).toHaveLength(3)

    expect([1, 2, 3, 4, 9].map(reconnectDelay)).toEqual([1000, 2000, 4000, 8000, 30_000])
    scope.stop()
  })

  it('stops after a refusal instead of asking again', async () => {
    vi.useFakeTimers()
    const { run, scope } = mount()
    await settle()

    streams[0].fail(new ApiError(403, 'forbidden'))
    await settle()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(streams).toHaveLength(1)
    expect(run.live.value).toBe('failed')
    scope.stop()
  })

  it('aborts the stream and any pending reconnect when the page goes away', async () => {
    vi.useFakeTimers()
    const { scope } = mount()
    await settle()
    const signal = streams[0].options.signal

    streams[0].fail(new TypeError('network'))
    await settle()
    scope.stop()
    expect(signal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(streams).toHaveLength(1)
  })

  it('reads a renewed token when reconnecting the stream', async () => {
    vi.useFakeTimers()
    const original = vi.mocked(nodeClientReady).getMockImplementation()!
    let token = 'token-a'
    vi.mocked(nodeClientReady).mockImplementation(async (nodeId?: string | null) => ({
      baseUrl: `https://${nodeId ?? 'serving'}.test/api/v1`,
      token,
    }))
    try {
      const { scope } = mount()
      await settle()
      expect(streams[0].options.client.token).toBe('token-a')

      token = 'token-b'
      streams[0].fail(new TypeError('network'))
      await settle()
      await vi.advanceTimersByTimeAsync(1000)
      expect(streams).toHaveLength(2)
      expect(streams[1].options.client.token).toBe('token-b')
      scope.stop()
    } finally {
      vi.mocked(nodeClientReady).mockImplementation(original)
    }
  })

  it('keeps listed tasks and appends new ones across step events', async () => {
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValueOnce({
      ...snapshot('R1'),
      steps: [{
        step: 'align',
        state: 'running',
        total: 1,
        counts: { running: 1 },
        started_at: '2026-12-01T10:00:00Z',
        tasks: [{ task_id: 't1', state: 'running', index: 0, cached: false }],
      }],
    })
    const { run, scope } = mount()
    await settle()

    streams[0].options.onEvent({ id: 5, type: 'task', data: { task_id: 't2', step: 'align', state: 'queued', index: 1, cached: false } })
    streams[0].options.onEvent({ id: 6, type: 'step', data: { step: 'align', state: 'running', total: 2, counts: { running: 1, queued: 1 } } })

    expect(run.snapshot.value?.steps?.[0].started_at).toBe('2026-12-01T10:00:00Z')
    expect(run.snapshot.value?.steps?.[0].tasks).toEqual([
      { task_id: 't1', state: 'running', index: 0, cached: false },
      { task_id: 't2', state: 'queued', index: 1, cached: false },
    ])
    scope.stop()
  })

  it('lists the tasks of a small step that starts while the page is open', async () => {
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValueOnce({ ...snapshot('R1'), steps: [] })
    const { run, scope } = mount()
    await settle()

    streams[0].options.onEvent({ id: 5, type: 'task', data: { task_id: 't1', step: 'sort', state: 'running', index: null, cached: false } })
    streams[0].options.onEvent({ id: 6, type: 'step', data: { step: 'sort', state: 'running', total: 1, counts: { running: 1 } } })
    expect(run.snapshot.value?.steps?.[0].tasks).toEqual([{ task_id: 't1', state: 'running', index: null, cached: false }])

    streams[0].options.onEvent({ id: 7, type: 'step', data: { step: 'sort', state: 'running', total: 26, counts: { running: 26 } } })
    expect(run.snapshot.value?.steps?.[0].tasks).toBeUndefined()
    scope.stop()
  })

  it('reads the snapshot again after the run ends until provenance lands', async () => {
    vi.useFakeTimers()
    vi.mocked(Api.getWorkflowRunSnapshot)
      .mockResolvedValueOnce({ ...snapshot('R1', 'running'), provenance: { document_id: null, status: null } })
      .mockResolvedValueOnce({ ...snapshot('R1', 'succeeded'), provenance: { document_id: null, status: null } })
      .mockResolvedValueOnce({ ...snapshot('R1', 'succeeded'), provenance: { document_id: 'doc-prov-1', status: 'written' } })
    const { run, scope } = mount()
    await settle()

    streams[0].options.onEvent({ id: 5, type: 'state', data: { run_id: 'R1', state: 'succeeded' } })
    streams[0].end(5)
    await settle()
    expect(run.live.value).toBe('ended')
    await vi.advanceTimersByTimeAsync(1000)
    expect(Api.getWorkflowRunSnapshot).toHaveBeenCalledTimes(2)
    expect(run.snapshot.value?.provenance?.document_id).toBeNull()

    await vi.advanceTimersByTimeAsync(2000)
    expect(run.snapshot.value?.provenance?.document_id).toBe('doc-prov-1')

    await vi.advanceTimersByTimeAsync(30_000)
    expect(Api.getWorkflowRunSnapshot).toHaveBeenCalledTimes(3)
    scope.stop()
  })
})

describe('the results of a live run', () => {
  it('reads the snapshot once more after the end of a run without a run record', async () => {
    vi.useFakeTimers()
    vi.mocked(Api.getWorkflowRunSnapshot)
      .mockResolvedValueOnce(snapshot('R1', 'running'))
      .mockResolvedValueOnce({ ...snapshot('R1', 'succeeded'), result_values: { samples_passed: 22 } })
    const { run, scope } = mount()
    await settle()

    streams[0].options.onEvent({ id: 5, type: 'state', data: { run_id: 'R1', state: 'succeeded' } })
    streams[0].end(5)
    await settle()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(run.snapshot.value?.result_values).toEqual({ samples_passed: 22 })
    expect(Api.getWorkflowRunSnapshot).toHaveBeenCalledTimes(2)
    scope.stop()
  })
})

describe('the task list of a live run', () => {
  const task = (id: string, state: 'queued' | 'running' | 'failed', step = 'align') => ({ task_id: id, step, state })
  const started = (id: number, data: ReturnType<typeof task>) => streams[0].options.onEvent({ id, type: 'task', data })
  const page = (...items: ReturnType<typeof task>[]) => ({ items, next_cursor: null, total: items.length })

  it('reads its page again for tasks it does not list yet, at most once a second', async () => {
    vi.useFakeTimers()
    vi.mocked(Api.listWorkflowTasks).mockResolvedValue(page())
    const { run, scope } = mount()
    await settle()
    // Nobody asked for the tasks yet, so an event reads none.
    started(5, task('t0', 'running'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(Api.listWorkflowTasks).not.toHaveBeenCalled()

    await run.loadTasks()
    expect(run.tasks.value).toEqual([])
    vi.mocked(Api.listWorkflowTasks).mockResolvedValue(page(task('t1', 'queued'), task('t2', 'queued')))
    started(6, task('t1', 'queued'))
    started(7, task('t2', 'queued'))
    started(8, task('t1', 'running'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(Api.listWorkflowTasks).toHaveBeenCalledTimes(2)
    expect(run.tasks.value.map((entry) => `${entry.task_id} ${entry.state}`)).toEqual(['t1 running', 't2 queued'])

    // A listed task changes in place.
    started(9, task('t2', 'running'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(Api.listWorkflowTasks).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('reads a filtered page again only for a task that comes to fit it', async () => {
    vi.useFakeTimers()
    vi.mocked(Api.listWorkflowTasks).mockResolvedValue(page())
    const { run, scope } = mount()
    await settle()
    run.taskState.value = 'failed'
    await settle()
    expect(Api.listWorkflowTasks).toHaveBeenCalledTimes(1)
    started(5, task('t1', 'running'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(Api.listWorkflowTasks).toHaveBeenCalledTimes(1)
    started(6, task('t1', 'failed'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(Api.listWorkflowTasks).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('drops a task that leaves the filtered state and fills the page again', async () => {
    vi.useFakeTimers()
    vi.mocked(Api.listWorkflowTasks).mockResolvedValue(page(task('t1', 'running'), task('t2', 'running')))
    const { run, scope } = mount()
    await settle()
    run.taskState.value = 'running'
    await settle()
    expect(run.tasks.value.map((entry) => entry.task_id)).toEqual(['t1', 't2'])

    vi.mocked(Api.listWorkflowTasks).mockResolvedValue(page(task('t2', 'running'), task('t3', 'running')))
    started(5, task('t1', 'failed'))
    expect(run.tasks.value.map((entry) => entry.task_id)).toEqual(['t2'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(run.tasks.value.map((entry) => entry.task_id)).toEqual(['t2', 't3'])
    expect(run.taskTotal.value).toBe(2)
    scope.stop()
  })

  it('shows no task or time of an earlier attempt once a restart sets a step back', async () => {
    vi.useFakeTimers()
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue({
      ...snapshot('R1'),
      steps: [{ step: 'align', state: 'failed', total: 1, counts: { failed: 1 }, started_at: '2026-12-01T10:00:00Z', finished_at: '2026-12-01T10:05:00Z', tasks: [{ task_id: 't1', state: 'failed', index: 0, cached: false }] }],
    })
    vi.mocked(Api.listWorkflowTasks).mockResolvedValue(page(task('t1', 'failed')))
    const { run, scope } = mount()
    await settle()
    await run.loadTasks()
    started(5, task('t1', 'failed'))

    vi.mocked(Api.listWorkflowTasks).mockResolvedValue(page(task('t7', 'queued')))
    streams[0].options.onEvent({ id: 6, type: 'step', data: { run_id: 'R1', step: 'align', state: 'queued', total: 0, counts: { queued: 0, running: 0, succeeded: 0, failed: 0, cancelled: 0, cached: 0 }, node_id: null, mode: null } })
    const step = run.snapshot.value!.steps![0]!
    expect(step).toMatchObject({ state: 'queued', total: 0, tasks: [] })
    expect([step.started_at, step.finished_at]).toEqual([undefined, undefined])
    expect(run.tasks.value).toEqual([])
    expect(run.taskUpdates.value.size).toBe(0)
    await vi.advanceTimersByTimeAsync(1000)
    expect(run.tasks.value.map((entry) => entry.task_id)).toEqual(['t7'])
    scope.stop()
  })

  it('waits for a slow answer before it asks again, and asks no more once the page is gone', async () => {
    vi.useFakeTimers()
    const { run, scope } = mount()
    await settle()
    const slow = deferred<Awaited<ReturnType<typeof Api.listWorkflowTasks>>>()
    vi.mocked(Api.listWorkflowTasks).mockReturnValueOnce(slow.promise).mockResolvedValue(page(task('t1', 'running')))
    void run.loadTasks()
    await settle()
    started(5, task('t1', 'running'))
    await vi.advanceTimersByTimeAsync(3000)
    expect(Api.listWorkflowTasks).toHaveBeenCalledTimes(1)
    slow.resolve(page())
    await vi.advanceTimersByTimeAsync(1000)
    expect(run.tasks.value.map((entry) => entry.task_id)).toEqual(['t1'])

    started(6, task('t2', 'running'))
    scope.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(Api.listWorkflowTasks).toHaveBeenCalledTimes(2)
  })
})

describe('run actions', () => {
  it('keeps a run that still works when its delete is refused with 409', async () => {
    vi.mocked(Api.deleteWorkflowRun).mockRejectedValue(new ApiError(409, 'conflict'))
    const { run, scope } = mount()
    await settle()

    await expect(run.remove()).resolves.toBe(false)
    expect(run.actionError.value).toBe('The run still works. Cancel it first, then delete it.')
    expect(run.actionFailed.value).toBe('delete')
    expect(Api.deleteWorkflowRun).toHaveBeenCalledWith('R1', { baseUrl: 'https://node-2.test/api/v1', token: 't' })
    expect(run.snapshot.value?.run_id).toBe('R1')
    scope.stop()
  })

  it('marks the run cancelling and keeps following it', async () => {
    vi.mocked(Api.controlWorkflowRun).mockResolvedValue({ ...snapshot('R1'), state: 'cancelling' })
    const { run, scope } = mount()
    await settle()

    await expect(run.cancel()).resolves.toBe(true)
    expect(Api.controlWorkflowRun).toHaveBeenCalledWith('R1', 'cancel', expect.objectContaining({ baseUrl: 'https://node-2.test/api/v1' }))
    expect(run.snapshot.value?.state).toBe('cancelling')
    expect(streams[0].options.signal?.aborted).toBe(false)
    scope.stop()
  })
})

describe('cancelling a copy of a run', () => {
  it('asks the node that coordinates the run and calls only an ended run ended', async () => {
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue({ ...snapshot('R1'), node_id: 'node-3' })
    vi.mocked(Api.controlWorkflowRun).mockReset().mockRejectedValueOnce(new ApiError(409, 'the run already ended as succeeded'))
      .mockRejectedValueOnce(new ApiError(409, 'the run is coordinated on node n4; cancel it there'))
    const { run, scope } = mount()
    await settle()

    await expect(run.cancel()).resolves.toBe(false)
    expect(Api.controlWorkflowRun).toHaveBeenCalledWith('R1', 'cancel', expect.objectContaining({ baseUrl: 'https://node-3.test/api/v1' }))
    expect(run.actionError.value).toBe('The run has already ended.')
    await run.cancel()
    expect(run.actionError.value).toBe('the run is coordinated on node n4; cancel it there')
    scope.stop()
  })
})

describe('resuming a run', () => {
  it('says that the run still works only when that is the reason', async () => {
    vi.mocked(Api.controlWorkflowRun).mockReset().mockRejectedValueOnce(new ApiError(409, 'the run is still running'))
      .mockRejectedValueOnce(new ApiError(409, 'the output is a table bucket'))
    const { run, scope } = mount()
    await settle()
    await run.again('resume')
    expect(run.actionError.value).toBe('The run still works, so it cannot start again yet.')
    await run.again('resume')
    expect(run.actionError.value).toBe('the output is a table bucket')
    scope.stop()
  })

  it('explains a bare 403 refusal on another user run in one sentence and keeps specific server reasons', async () => {
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValueOnce({ ...snapshot('R1', 'running'), created_by: 'tom@r', notice: 'coordinator node unreachable' })
    vi.mocked(Api.controlWorkflowRun).mockReset()
      .mockRejectedValueOnce(new ApiError(403, 'Forbidden', 'Forbidden'))
      .mockRejectedValueOnce(new ApiError(403, 'Runs with personal secrets can only be resumed by their owner.'))
    const { run, scope } = mount()
    await settle()

    await expect(run.again('resume')).resolves.toBeNull()
    expect(run.actionFailed.value).toBe('resume')
    expect(run.actionError.value).not.toBe('Forbidden')
    expect(run.actionError.value).toContain('personal secrets')
    expect(run.acting.value).toBe('')
    expect(run.snapshot.value?.run_id).toBe('R1')

    await expect(run.again('resume')).resolves.toBeNull()
    expect(run.actionError.value).toBe('Runs with personal secrets can only be resumed by their owner.')
    scope.stop()
  })
})

describe('the words for a run page error', () => {
  it('says that the node did not answer instead of the browser error', () => {
    expect(runError(new TypeError('Failed to fetch'))).toBe('The node that holds this run did not answer.')
    expect(runError(new ApiError(503, 'Service Unavailable'))).toBe('The node that holds this run did not answer.')
  })

  it('keeps the message of a node that answered with a refusal', () => {
    expect(runError(new ApiError(403, 'You may not read this run.'))).toBe('You may not read this run.')
  })
})
