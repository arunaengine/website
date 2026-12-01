import { effectScope, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ sessionEpoch: { value: 1 }, nodeClientReady: vi.fn() }))
const api = vi.hoisted(() => ({
  runSql: vi.fn(),
  runSqlDownload: vi.fn(),
  submitSqlJob: vi.fn(),
  isStored: (answer: { query_id?: unknown }) => typeof answer.query_id === 'string',
}))
vi.mock('@/composables/aruna/state', async () => {
  const { ref: vueRef } = await import('vue')
  const epoch = vueRef(1)
  state.sessionEpoch = epoch
  return { sessionEpoch: epoch, nodeInfo: vueRef(null), nodeClientReady: state.nodeClientReady }
})
vi.mock('@/composables/aruna/search', () => ({ searchBuckets: vi.fn() }))
vi.mock('@/lib/api/tables', () => api)

const { useSqlQuery } = await import('./useSqlQuery')
const { ApiError } = await import('@/lib/api/client')

const clientOf = (nodeId: string | null) => ({ baseUrl: `https://${nodeId ?? 'node-1'}/api/v1`, token: 't' })
const rows = (n: number) => ({ columns: [{ name: 'n', data_type: 'Int64', nullable: false }], rows: [{ n }], row_count: 1, truncated: false })
const request = { sql: 'SELECT count(*) AS n FROM r', tables: { r: { table: 'lab.samples' } } }

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

function start(bucket = ref('lake'), nodeId = ref<string | null>('node-2'), now = () => 0) {
  const scope = effectScope()
  return { query: scope.run(() => useSqlQuery(bucket, nodeId, now))!, scope, bucket }
}

describe('inline SQL', () => {
  beforeEach(() => {
    state.nodeClientReady.mockReset().mockImplementation(async (nodeId: string | null) => clientOf(nodeId))
    api.runSql.mockReset()
    api.submitSqlJob.mockReset()
  })

  it('runs on the node that holds the bucket and says how long it took', async () => {
    api.runSql.mockResolvedValueOnce(rows(3))
    let clock = 1000
    const { query, scope } = start(undefined, undefined, () => (clock += 1500))

    await query.run(request)

    expect(api.runSql).toHaveBeenCalledWith('lake', request, clientOf('node-2'), expect.any(AbortSignal))
    expect(query.rows.value?.rows).toEqual([{ n: 3 }])
    expect(query.elapsedMs.value).toBe(1500)
    expect(query.running.value).toBe(false)
    scope.stop()
  })

  it('shows only the answer of the latest run', async () => {
    const first = deferred<unknown>()
    api.runSql.mockReturnValueOnce(first.promise).mockResolvedValueOnce(rows(2))
    const { query, scope } = start()

    const older = query.run(request)
    await vi.waitFor(() => expect(api.runSql).toHaveBeenCalledTimes(1))
    await query.run(request)
    first.resolve(rows(1))
    await older

    expect(query.rows.value?.rows).toEqual([{ n: 2 }])
    // The older request was told to stop.
    expect((api.runSql.mock.calls[0][3] as AbortSignal).aborted).toBe(true)
    scope.stop()
  })

  it('cancels without an error and without rows', async () => {
    api.runSql.mockImplementationOnce((_b: string, _r: unknown, _c: unknown, signal: AbortSignal) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))))
    const { query, scope } = start()

    const running = query.run(request)
    await vi.waitFor(() => expect(api.runSql).toHaveBeenCalled())
    query.cancel()
    await running

    expect(query.canceled.value).toBe(true)
    expect(query.error.value).toBeNull()
    expect(query.rows.value).toBeNull()
    scope.stop()
  })

  it('runs nothing on the old bucket once the bucket changes while the address resolves', async () => {
    let resolveClient: (value: unknown) => void = () => {}
    state.nodeClientReady.mockReturnValueOnce(new Promise((resolve) => (resolveClient = resolve)))
    const { query, scope, bucket } = start()

    const running = query.run({ ...request, output: { bucket: 'results', format: 'parquet' } })
    bucket.value = 'sensors'
    resolveClient(clientOf('node-2'))
    await running

    expect(api.runSql).not.toHaveBeenCalled()
    scope.stop()
  })

  it('treats a stored result without an answer as an unknown outcome', async () => {
    api.runSql.mockRejectedValueOnce(new DOMException('Request timed out.', 'TimeoutError'))
    const { query, scope } = start()

    await query.run({ ...request, output: { bucket: 'results', format: 'parquet' } })

    expect(query.error.value).toBe('The node did not answer in time. It may have taken effect.\nCheck the result bucket before you run it again.')
    scope.stop()
  })

  it('takes no answer once its owner is disposed', async () => {
    const late = deferred<unknown>()
    api.runSql.mockReturnValueOnce(late.promise)
    const { query, scope } = start()

    const running = query.run(request)
    await vi.waitFor(() => expect(api.runSql).toHaveBeenCalled())
    scope.stop()
    late.resolve(rows(5))
    await running

    expect(query.rows.value).toBeNull()
    expect((api.runSql.mock.calls[0][3] as AbortSignal).aborted).toBe(true)
  })

  it('drops every answer and the request on its way on a reset', async () => {
    const late = deferred<unknown>()
    api.runSql.mockResolvedValueOnce(rows(1)).mockReturnValueOnce(late.promise)
    const { query, scope } = start()
    await query.run(request)

    const running = query.run(request)
    await vi.waitFor(() => expect(api.runSql).toHaveBeenCalledTimes(2))
    query.reset()
    late.resolve(rows(2))
    await running

    expect(query.rows.value).toBeNull()
    expect(query.running.value).toBe(false)
    expect((api.runSql.mock.calls[1][3] as AbortSignal).aborted).toBe(true)
    scope.stop()
  })

  it('drops an answer for a bucket that is no longer open', async () => {
    const late = deferred<unknown>()
    api.runSql.mockReturnValueOnce(late.promise)
    const { query, scope, bucket } = start()

    const running = query.run(request)
    await vi.waitFor(() => expect(api.runSql).toHaveBeenCalled())
    bucket.value = 'sensors'
    late.resolve(rows(9))
    await running

    expect(query.rows.value).toBeNull()
    expect(query.running.value).toBe(false)
    scope.stop()
  })

  it('tells a stored result from rows and words a busy worker pool', async () => {
    api.runSql
      .mockResolvedValueOnce({ query_id: 'q1', bucket: 'results', key: 'r.parquet', row_count: 3, bytes: 10 })
      .mockRejectedValueOnce(new ApiError(503, 'every query worker slot is busy', undefined, { message: 'every query worker slot is busy' }))
      .mockRejectedValueOnce(new ApiError(503, 'Service Unavailable'))
    const { query, scope } = start()

    await query.run({ ...request, output: { bucket: 'results', format: 'parquet' } })
    expect(query.stored.value?.key).toBe('r.parquet')
    expect(query.rows.value).toBeNull()

    await query.run(request)
    expect(query.error.value).toBe('every query worker slot is busy')
    expect(query.stored.value).toBeNull()
    await query.run(request)
    expect(query.error.value).toBe('Every query worker of the node is busy, or none runs.')
    scope.stop()
  })

  it('downloads the whole answer as a file and words one too large for it', async () => {
    const file = { blob: new Blob(['n\n3\n']), filename: 'result.csv' }
    api.runSqlDownload.mockReset().mockResolvedValueOnce(file).mockRejectedValueOnce(new ApiError(413, 'too large'))
    const { query, scope } = start()

    expect(await query.download(request, 'csv')).toBe(file)
    expect(api.runSqlDownload).toHaveBeenCalledWith('lake', { ...request, format: 'csv' }, clientOf('node-2'), expect.any(AbortSignal))
    expect(query.running.value).toBe(false)

    expect(await query.download(request, 'xlsx')).toBeNull()
    expect(query.error.value).toBe('The answer is larger than the inline limit. Query it with the result stored as a file instead.')
    scope.stop()
  })

  it('hands back no file once the bucket changes while it is on its way', async () => {
    const answer = deferred<unknown>()
    api.runSqlDownload.mockReset().mockReturnValueOnce(answer.promise)
    const { query, scope, bucket } = start()

    const pending = query.download(request, 'parquet')
    await new Promise((resolve) => setTimeout(resolve, 0))
    bucket.value = 'other'
    answer.resolve({ blob: new Blob([]), filename: 'result.parquet' })

    expect(await pending).toBeNull()
    scope.stop()
  })

  it('words a statement that changes tables instead of the engine plan name', async () => {
    api.runSql.mockRejectedValueOnce(new ApiError(400, 'DDL not supported: CreateMemoryTable'))
    const { query, scope } = start()

    await query.run(request)
    expect(query.error.value).toBe('Only statements that read run here. Creating, changing or dropping tables is refused; use SELECT.')
    scope.stop()
  })
})

describe('SQL jobs', () => {
  beforeEach(() => {
    state.nodeClientReady.mockReset().mockImplementation(async (nodeId: string | null) => clientOf(nodeId))
    api.submitSqlJob.mockReset()
  })

  it('submits the job to the bucket node with the bucket it reads', async () => {
    api.submitSqlJob.mockResolvedValueOnce({ job_id: 'j1', state: 'queued', output_bucket: 'results', output_prefix: '_query_results/x/' })
    const { query, scope } = start()

    await query.submit({ ...request, output_bucket: 'results' })

    expect(api.submitSqlJob).toHaveBeenCalledWith({ ...request, output_bucket: 'results', bucket: 'lake' }, clientOf('node-2'))
    expect(query.job.value?.job_id).toBe('j1')
    scope.stop()
  })

  it('keeps a refusal in the node\'s words and never sends an unanswered job again', async () => {
    api.submitSqlJob
      .mockRejectedValueOnce(new ApiError(403, 'No WRITE on the output bucket'))
      .mockRejectedValueOnce(new ApiError(502, 'Bad gateway'))
    const { query, scope } = start()

    await query.submit({ ...request, output_bucket: 'results' })
    expect(query.error.value).toBe('No WRITE on the output bucket')

    await query.submit({ ...request, output_bucket: 'results' })
    expect(query.error.value).toBe('The node answered 502 before it finished. It may have taken effect.\nCheck the runs before you submit it again.')
    expect(api.submitSqlJob).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('counts a timeout as an unknown outcome and keeps the node\'s reason for a 503', async () => {
    api.submitSqlJob
      .mockRejectedValueOnce(new ApiError(408, 'Request Timeout'))
      .mockRejectedValueOnce(new DOMException('Request timed out.', 'TimeoutError'))
      .mockRejectedValueOnce(new ApiError(503, 'this node has no query job image', undefined, { message: 'this node has no query job image' }))
    const { query, scope } = start()

    await query.submit({ ...request, output_bucket: 'results' })
    expect(query.error.value).toBe('The node answered 408 before it finished. It may have taken effect.\nCheck the runs before you submit it again.')
    await query.submit({ ...request, output_bucket: 'results' })
    expect(query.error.value).toBe('The node did not answer in time. It may have taken effect.\nCheck the runs before you submit it again.')
    await query.submit({ ...request, output_bucket: 'results' })
    expect(query.error.value).toBe('this node has no query job image')
    scope.stop()
  })

  it('sends no job when the bucket changes while the node address resolves', async () => {
    let resolveClient: (value: unknown) => void = () => {}
    state.nodeClientReady.mockReturnValueOnce(new Promise((resolve) => (resolveClient = resolve)))
    const { query, scope, bucket } = start()

    const submitting = query.submit({ ...request, output_bucket: 'results' })
    bucket.value = 'sensors'
    resolveClient(clientOf('node-2'))
    await submitting

    expect(api.submitSqlJob).not.toHaveBeenCalled()
    expect(query.job.value).toBeNull()
    scope.stop()
  })
})
