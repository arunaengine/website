import { effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'

const api = vi.hoisted(() => ({
  createStagingJob: vi.fn(async (): Promise<{ job_id: string; coordinator_jobs?: Array<{ node_id: string; job_id?: string; error?: string }> }> => ({ job_id: 'job-1' })),
  getStagingJob: vi.fn(async () => ({ job_id: 'job-1', state: 'done', items: [] })),
  stageBatch: vi.fn(),
}))
vi.mock('./useAruna', () => ({ useAruna: () => api }))
vi.mock('./useRealmNodes', () => ({ useRealmNodes: () => ({ displayName: (id: string) => `Node ${id}` }) }))
vi.mock('./useStaging', () => ({ useStaging: () => ({}), stagingErrorMessage: (err: unknown) => String(err) }))
const queue = await vi.hoisted(async () => {
  const { ref } = await import('vue')
  return { items: ref<Array<Record<string, unknown> & { id: number; state: string }>>([]), enqueue: vi.fn(), start: vi.fn(), retry: vi.fn() }
})
const enqueue = queue.enqueue
vi.mock('./useUploadQueue', () => ({ useUploadQueue: () => queue }))
vi.mock('@/lib/config', () => ({ portalConfig: () => ({ features: {} }) }))

import { useBuilderBasket } from './useBuilderBasket'

describe('connector staging', () => {
  it('starts and follows the job on the node chosen when the batch started', async () => {
    const nodeId = ref<string | null>('node-b')
    const scope = effectScope()
    const basket = scope.run(() =>
      useBuilderBasket({ bucket: ref('reads'), prefix: ref(''), groupId: ref('group-1'), nodeId }),
    )!
    basket.addStaging('connector', [
      { source: 'runs/a.fastq', strategy: 'reference', groupId: 'group-1', connectorId: 'conn-1', connectorName: 'NCBI' },
    ] as never)

    const submitted = basket.submit()
    nodeId.value = 'node-c'
    await submitted

    expect(api.createStagingJob).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'reads' }), 'node-b')
    expect(api.getStagingJob).toHaveBeenCalledWith('job-1', 'node-b')
    scope.stop()
  })
})

describe('file uploads', () => {
  it('uploads to the node that holds the bucket', async () => {
    const scope = effectScope()
    const basket = scope.run(() =>
      useBuilderBasket({ bucket: ref('reads'), prefix: ref('raw/'), groupId: ref('group-1'), nodeId: ref('node-b') }),
    )!
    const file = new File(['x'], 'a.fastq')
    basket.addUploads([file])

    await basket.submit()

    expect(enqueue).toHaveBeenCalledWith([file], expect.objectContaining({ bucket: 'reads', nodeId: 'node-b' }))
    scope.stop()
  })
})

function mountBasket(bucket = ref('reads'), nodeId = ref<string | null>('node-b'), groupId = ref<string | null>('group-1')) {
  const scope = effectScope()
  const basket = scope.run(() => useBuilderBasket({ bucket, prefix: ref('raw/'), groupId, nodeId }))!
  return { basket, scope, bucket, nodeId, groupId }
}

beforeEach(() => {
  queue.items.value = []
  queue.enqueue.mockReset().mockImplementation((_, target) => void queue.items.value.push({ ...target, id: queue.items.value.length + 1, state: 'queued', progress: 0 }))
  queue.retry.mockReset()
  queue.start.mockReset()
})

it('starts the queue once for all files of a submit', async () => {
  const { basket, scope } = mountBasket()
  basket.addUploads(['a', 'b', 'c'].map((name) => new File(['x'], `${name}.fastq`)))
  await basket.submit()
  expect(queue.enqueue).toHaveBeenCalledTimes(3)
  expect(queue.start).toHaveBeenCalledTimes(1)
  expect(basket.rows.value.map((row) => row.uploadId)).toEqual([1, 2, 3])
  scope.stop()
})

it('drops the warning of a late cancel once the file is stored', async () => {
  const { basket, scope } = mountBasket()
  basket.addUploads([new File(['x'], 'a.fastq')])
  await basket.submit()
  Object.assign(queue.items.value[0]!, { state: 'error', error: 'The file may be stored.' })
  await nextTick()
  expect(basket.rows.value[0]).toMatchObject({ state: 'error', error: 'The file may be stored.' })

  Object.assign(queue.items.value[0]!, { state: 'done', error: undefined })
  await nextTick()
  expect(basket.rows.value[0]).toMatchObject({ state: 'done', error: null })
  scope.stop()
})

describe('retrying an upload row', () => {
  it.each([
    ['paused for its session', { state: 'error', pausedForSession: true, error: 'Upload paused: the session expired.' }],
    ['failed with parts kept on the node', { state: 'error', uploadId: 'mp-1', error: 'Network error' }],
    ['canceled', { state: 'canceled' }],
  ])('retries the queue item it started: %s', async (_, failed) => {
    const { basket, scope } = mountBasket()
    basket.addUploads([new File(['x'], 'a.fastq')])
    await basket.submit()
    Object.assign(queue.items.value[0]!, failed)
    await nextTick()
    expect(basket.rows.value[0]!.state).toBe('error')

    await basket.retryRow(basket.rows.value[0]!.id)
    expect(queue.retry).toHaveBeenCalledWith(queue.items.value[0])
    expect(queue.enqueue).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('starts the file again once its queue item is gone', async () => {
    const { basket, scope } = mountBasket()
    basket.addUploads([new File(['x'], 'a.fastq')])
    await basket.submit()
    queue.items.value[0]!.state = 'error'
    await nextTick()
    queue.items.value = []
    await basket.retryRow(basket.rows.value[0]!.id)
    expect(queue.retry).not.toHaveBeenCalled()
    expect(queue.enqueue).toHaveBeenCalledTimes(2)
    scope.stop()
  })
})

describe('files of one target', () => {
  it('holds back a file of the same name from another folder until its key changes', async () => {
    const { basket, scope } = mountBasket()
    basket.addUploads([new File(['x'], 'report.html')])
    basket.addUploads([new File(['yy'], 'report.html')])
    expect(basket.rows.value.map((row) => [row.targetKey, row.state])).toEqual([['raw/report.html', 'ready'], ['raw/report.html', 'blocked']])

    await basket.submit()
    expect(queue.enqueue).toHaveBeenCalledTimes(1)
    queue.items.value[0]!.state = 'done'
    await nextTick()
    const held = basket.rows.value[1]!
    basket.addUploads([new File(['z'], 'other.html')])
    await basket.retryRow(held.id)
    expect([held.state, queue.enqueue.mock.calls.length]).toEqual(['blocked', 1])

    basket.editKey(held.id, 'raw/b/report.html')
    expect([held.state, held.blockedReason]).toEqual(['ready', null])
    await basket.submit()
    expect(queue.enqueue).toHaveBeenCalledWith([expect.any(File)], expect.objectContaining({ key: 'raw/b/report.html' }))
    scope.stop()
  })

  it('holds back a file added after another one arrived at its target, until that row is gone', async () => {
    const { basket, scope } = mountBasket()
    basket.addUploads([new File(['x'], 'report.html')])
    await basket.submit()
    queue.items.value[0]!.state = 'done'
    await nextTick()
    basket.addUploads([new File(['yy'], 'report.html')])
    expect(basket.rows.value.map((row) => row.state)).toEqual(['done', 'blocked'])
    basket.clearDone()
    expect(basket.rows.value.map((row) => row.state)).toEqual(['ready'])
    scope.stop()
  })

  it('frees the row once the other one is removed', () => {
    const { basket, scope } = mountBasket()
    basket.addUploads([new File(['x'], 'report.html'), new File(['yy'], 'report.html')])
    expect(basket.summary.value).toMatchObject({ ready: 1, blocked: 1 })
    basket.removeRow(basket.rows.value[0]!.id)
    expect(basket.summary.value).toMatchObject({ ready: 1, blocked: 0 })
    scope.stop()
  })

  it.each([
    ['runs', { state: 'uploading' }],
    ['is paused for its session', { state: 'error', pausedForSession: true }],
  ])('keeps the target of a removed row taken while its upload %s', async (_, running) => {
    const { basket, scope } = mountBasket()
    basket.addUploads([new File(['x'], 'report.html'), new File(['yy'], 'report.html')])
    await basket.submit()
    Object.assign(queue.items.value[0]!, running)
    await nextTick()
    basket.removeRow(basket.rows.value[0]!.id)
    expect(basket.rows.value.map((row) => row.state)).toEqual(['blocked'])
    Object.assign(queue.items.value[0]!, { state: 'done', pausedForSession: undefined })
    await nextTick()
    expect(basket.rows.value.map((row) => row.state)).toEqual(['ready'])
    scope.stop()
  })

  it('keeps two files of one name and size, and leaves out the same file picked twice', () => {
    const { basket, scope } = mountBasket()
    basket.addUploads([new File(['x'], 'report.html', { lastModified: 1 })])
    basket.addUploads([new File(['y'], 'report.html', { lastModified: 2 })])
    basket.addUploads([new File(['x'], 'report.html', { lastModified: 1 })])
    expect(basket.rows.value.map((row) => row.state)).toEqual(['ready', 'blocked'])
    scope.stop()
  })

  it('holds back a connector file of the same name from another folder', async () => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', [seed('a/data.csv'), seed('b/data.csv')])
    expect(basket.rows.value.map((row) => row.state)).toEqual(['ready', 'blocked'])
    api.createStagingJob.mockClear()
    await basket.submit()
    expect(api.createStagingJob).toHaveBeenCalledWith(
      expect.objectContaining({ items: [{ source_path: 'a/data.csv', target_key: 'raw/data.csv' }] }), 'node-b',
    )
    scope.stop()
  })

  it('keeps a file of the same path from another connector, and leaves out the same one picked twice', () => {
    const { basket, scope } = mountBasket()
    const file = seed('reports/data.csv')
    expect(basket.addStaging('connector', [file, { ...file, connectorId: 'conn-2' }, file])).toBe(2)
    expect(basket.rows.value.map((row) => [row.connectorId, row.state])).toEqual([['conn-1', 'ready'], ['conn-2', 'blocked']])
    scope.stop()
  })

  it('sends no row that came to share a target while an earlier import ran', async () => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', [seed('a.csv'), { ...seed('b.csv'), connectorId: 'conn-2' }])
    api.createStagingJob.mockClear()
    const submitted = basket.submit()
    basket.editKey(basket.rows.value[1]!.id, 'raw/a.csv')
    await submitted
    expect(basket.rows.value[1]!.state).toBe('blocked')
    expect(api.createStagingJob).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('sends no row that was removed while an earlier import ran', async () => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', ['a', 'b', 'c'].map((name) => ({ ...seed(`${name}.csv`), connectorId: `conn-${name}` })))
    api.createStagingJob.mockClear()
    const submitted = basket.submit()
    const [, removed, renamed] = basket.rows.value
    basket.removeRow(removed!.id)
    basket.editKey(renamed!.id, 'raw/b.csv')
    await submitted
    const sent = (api.createStagingJob.mock.calls as unknown as Array<[{ items: unknown[] }]>).flatMap(([body]) => body.items)
    expect(sent).toEqual([{ source_path: 'a.csv', target_key: 'raw/a.csv' }, { source_path: 'c.csv', target_key: 'raw/b.csv' }])
    scope.stop()
  })

  it('still imports two folders into one target folder', () => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', [
      { ...seed('a/'), isPrefix: true, targetKey: 'raw/' },
      { ...seed('b/'), isPrefix: true, targetKey: 'raw/' },
    ])
    expect(basket.rows.value.map((row) => row.state)).toEqual(['ready', 'ready'])
    scope.stop()
  })
})

const seed = (source: string) => ({ source, strategy: 'snapshot' as const, groupId: 'group-1', connectorId: 'conn-1', connectorName: 'NCBI' })
const job = (state: string, errors: Array<{ source_path: string; target_key: string; error: string }> = []) => ({
  job_id: 'job-1', state, phase: 'writing', strategy: 'snapshot', errors, error: null, items: [],
  progress: { items_current: 1, items_total: 1, bytes_current: 0, bytes_total: null, current_path: null },
})

describe('the end of a connector import', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', globalThis)
    api.createStagingJob.mockReset()
    api.getStagingJob.mockReset()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  const failures = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ source_path: `runs/${index}.csv`, target_key: `raw/${index}.csv`, error: 'refused' }))

  it.each([
    [99, 'done', null],
    [100, 'error', expect.stringContaining('Not confirmed')],
  ])('with %i named errors a file without one is %s', async (count, state, message) => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', Array.from({ length: 101 }, (_, index) => seed(`runs/${index}.csv`)))
    api.getStagingJob.mockResolvedValueOnce(job('done', failures(count)))
    await basket.submit()
    expect(basket.rows.value[0]).toMatchObject({ state: 'error', error: 'refused' })
    expect(basket.rows.value[100]).toMatchObject({ state, error: message })
    scope.stop()
  })

  it.each([
    ['no answer', new TypeError('Failed to fetch')],
    ['a timeout', new DOMException('Request timed out.', 'TimeoutError')],
    ['a busy node', new ApiError(503, 'starting')],
  ])('keeps following the job after %s', async (_, failure) => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', [seed('runs/a.csv')])
    api.getStagingJob.mockRejectedValueOnce(failure).mockResolvedValueOnce(job('done'))
    const submitted = basket.submit()
    await vi.advanceTimersByTimeAsync(0)
    expect(basket.rows.value[0]!.state).toBe('submitting')
    await vi.advanceTimersByTimeAsync(1_000)
    await submitted
    expect(basket.rows.value[0]).toMatchObject({ state: 'done', error: null })
    expect(api.createStagingJob).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it.each([
    ['whose end nobody saw', new ApiError(401, 'expired'), 'expired'],
    ['that the node did not show', new ApiError(404, 'not found'), 'its end is not known'],
  ])('on Retry follows the job %s', async (_, failure, message) => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', [seed('runs/a.csv')])
    api.getStagingJob.mockRejectedValueOnce(failure).mockResolvedValueOnce(job('done'))
    await basket.submit()
    expect(basket.rows.value[0]).toMatchObject({ state: 'error', error: expect.stringContaining(message) })
    await basket.retryRow(basket.rows.value[0]!.id)
    expect(basket.rows.value[0]!.state).toBe('done')
    expect(api.createStagingJob).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('keeps the target of a removed row taken until its import has ended', async () => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', [seed('a/data.csv'), seed('b/data.csv')])
    api.getStagingJob.mockResolvedValueOnce(job('running')).mockResolvedValueOnce(job('done'))
    const submitted = basket.submit()
    await vi.advanceTimersByTimeAsync(0)
    basket.removeRow(basket.rows.value[0]!.id)
    expect(basket.rows.value.map((row) => row.state)).toEqual(['blocked'])
    await vi.advanceTimersByTimeAsync(1_000)
    await submitted
    expect(basket.rows.value.map((row) => row.state)).toEqual(['ready'])
    scope.stop()
  })

  it('stops asking a silent node once the rows are removed, and keeps their target taken', async () => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', [seed('a/data.csv'), seed('b/data.csv')])
    api.getStagingJob.mockRejectedValue(new TypeError('Failed to fetch'))
    const ended = vi.fn()
    void basket.submit().then(ended)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(ended).not.toHaveBeenCalled()
    basket.removeRow(basket.rows.value[0]!.id)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(ended).toHaveBeenCalled()
    expect(basket.rows.value.map((row) => row.state)).toEqual(['blocked'])
    scope.stop()
  })

  it('keeps the target of a removed row taken when the node does not show its import', async () => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', [seed('a/data.csv'), seed('b/data.csv')])
    api.getStagingJob.mockResolvedValueOnce(job('running')).mockRejectedValueOnce(new ApiError(404, 'not found'))
    const submitted = basket.submit()
    await vi.advanceTimersByTimeAsync(0)
    basket.removeRow(basket.rows.value[0]!.id)
    await vi.advanceTimersByTimeAsync(1_000)
    await submitted
    expect(basket.rows.value.map((row) => row.state)).toEqual(['blocked'])
    scope.stop()
  })

  it('starts a new import on Retry once the job ended with an error', async () => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', [seed('runs/0.csv')])
    api.getStagingJob.mockResolvedValueOnce(job('done', failures(1))).mockResolvedValueOnce(job('done'))
    await basket.submit()
    await basket.retryRow(basket.rows.value[0]!.id)
    expect(api.createStagingJob).toHaveBeenCalledTimes(2)
    expect(basket.rows.value[0]!.state).toBe('done')
    scope.stop()
  })

  // The jobs the nodes answer with in turn; the asked node imports nothing itself when its id is listed.
  const byNode = (answers: Record<string, unknown[]>) =>
    api.getStagingJob.mockImplementation((async (id: string, node: string) => {
      const next = answers[`${id}@${node}`]!
      return next.length > 1 ? next.shift() : next[0]
    }) as never)

  it('is done once the job of every node of the bucket is done', async () => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', [seed('runs/a.csv')])
    api.createStagingJob.mockResolvedValueOnce({ job_id: 'job-1', coordinator_jobs: [{ node_id: 'node-c', job_id: 'job-2' }] })
    byNode({ 'job-1@node-b': [job('done')], 'job-2@node-c': [job('running'), job('done')] })
    const submitted = basket.submit()
    await vi.advanceTimersByTimeAsync(0)
    expect(basket.rows.value[0]!.state).toBe('submitting')
    await vi.advanceTimersByTimeAsync(1_000)
    await submitted
    expect(basket.rows.value[0]!.state).toBe('done')
    scope.stop()
  })

  it('follows the first listed job on its own node when the asked node imports nothing itself', async () => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', [seed('runs/a.csv')])
    api.createStagingJob.mockResolvedValueOnce({ job_id: 'job-2', coordinator_jobs: [{ node_id: 'node-c', job_id: 'job-2' }, { node_id: 'node-d', job_id: 'job-3' }] })
    byNode({ 'job-2@node-c': [job('done')], 'job-3@node-d': [job('done', [{ source_path: 'runs/a.csv', target_key: 'raw/a.csv', error: 'refused' }])] })
    await basket.submit()
    expect(basket.rows.value[0]).toMatchObject({ state: 'error', error: 'refused' })
    expect(api.getStagingJob).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('names a node that started no job, and starts nothing again while another one runs', async () => {
    const { basket, scope } = mountBasket()
    basket.addStaging('connector', [seed('runs/a.csv')])
    api.createStagingJob.mockResolvedValue({ job_id: 'job-1', coordinator_jobs: [{ node_id: 'node-c', error: 'range moving' }] })
    api.getStagingJob.mockRejectedValueOnce(new ApiError(401, 'expired')).mockResolvedValue(job('done') as never)
    const refused = { state: 'error', error: 'Node node-c did not start its part of the import: range moving' }
    await basket.submit()
    await basket.retryRow(basket.rows.value[0]!.id)
    expect(basket.rows.value[0]).toMatchObject(refused)
    expect(api.createStagingJob).toHaveBeenCalledTimes(1)
    await basket.retryRow(basket.rows.value[0]!.id)
    expect(api.createStagingJob).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it.each([
    ['cancelled', 'canceled'],
    ['not_run', 'not run'],
    ['indeterminate', 'unknown'],
  ])('settles as an error when the node reports %s', async (state, words) => {
    const { basket, scope } = mountBasket()
    try {
      basket.addStaging('connector', [seed('runs/a.csv')])
      api.getStagingJob.mockResolvedValueOnce(job(state))
      const settled = vi.fn()
      const submitted = basket.submit().then(settled)
      await vi.advanceTimersByTimeAsync(0)
      expect(settled).toHaveBeenCalledTimes(1)
      await submitted
      expect(basket.rows.value[0]).toMatchObject({ state: 'error', error: expect.stringContaining(words) })
      expect(basket.summary.value.submitting).toBe(0)
    } finally {
      scope.stop()
    }
  })
})

describe('another bucket', () => {
  it('drops the rows not sent yet when the bucket, node or group changes', async () => {
    const { basket, scope, bucket, nodeId, groupId } = mountBasket()
    const seed = { source: 'runs/a.fastq', strategy: 'reference', groupId: 'group-1', connectorId: 'conn-1', connectorName: 'NCBI' }
    for (const change of [() => (bucket.value = 'other'), () => (nodeId.value = 'node-c'), () => (groupId.value = 'group-2')]) {
      basket.addUploads([new File(['x'], 'a.fastq')])
      basket.addStaging('connector', [seed] as never)
      expect(basket.rows.value).toHaveLength(2)
      change()
      await nextTick()
      expect(basket.rows.value).toEqual([])
    }
    await basket.submit()
    expect(queue.enqueue).not.toHaveBeenCalled()
    scope.stop()
  })

  it('keeps a row that already runs', async () => {
    const { basket, scope, bucket } = mountBasket()
    basket.addUploads([new File(['x'], 'a.fastq')])
    await basket.submit()
    await nextTick()
    basket.addUploads([new File(['y'], 'b.fastq')])
    bucket.value = 'other'
    await nextTick()
    expect(basket.rows.value.map((row) => [row.source, row.state])).toEqual([['a.fastq', 'submitting']])
    expect(queue.enqueue).toHaveBeenCalledWith([expect.any(File)], expect.objectContaining({ bucket: 'reads', groupId: 'group-1', nodeId: 'node-b' }))
    scope.stop()
  })

  it('retries a staging row that failed after a switch on the bucket and node it was added for', async () => {
    const { basket, scope, bucket, nodeId } = mountBasket()
    basket.addStaging('connector', [{ source: 'runs/a.fastq', strategy: 'reference', groupId: 'group-1', connectorId: 'conn-1', connectorName: 'NCBI' }] as never)
    let fail: (reason: unknown) => void = () => {}
    api.createStagingJob.mockImplementationOnce(() => new Promise<{ job_id: string }>((_, reject) => (fail = reject)))
    const submitted = basket.submit()
    bucket.value = 'other'
    nodeId.value = 'node-c'
    await nextTick()
    expect(basket.rows.value.map((row) => row.state)).toEqual(['submitting'])
    fail(new Error('offline'))
    await submitted
    expect(basket.rows.value[0]!.state).toBe('error')

    api.createStagingJob.mockClear()
    await basket.retryRow(basket.rows.value[0]!.id)
    expect(api.createStagingJob).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'reads' }), 'node-b')
    expect(api.getStagingJob).toHaveBeenLastCalledWith('job-1', 'node-b')
    scope.stop()
  })

  it('starts an upload again on its own bucket once its queue item is gone after a switch', async () => {
    const { basket, scope, bucket, nodeId } = mountBasket()
    basket.addUploads([new File(['x'], 'a.fastq')])
    await basket.submit()
    bucket.value = 'other'
    nodeId.value = 'node-c'
    await nextTick()
    queue.items.value[0]!.state = 'error'
    await nextTick()
    queue.items.value = []
    await basket.retryRow(basket.rows.value[0]!.id)
    expect(queue.enqueue).toHaveBeenCalledTimes(2)
    expect(queue.enqueue).toHaveBeenLastCalledWith([expect.any(File)], expect.objectContaining({ bucket: 'reads', nodeId: 'node-b' }))
    scope.stop()
  })
})

describe('large folders', () => {
  it('matches upload progress in linear time and lets a removed file be added again', async () => {
    const { basket, scope } = mountBasket()
    const count = 2000
    const files = Array.from({ length: count }, (_, index) => new File(['x'], `reads-${index}.fastq`))
    expect(basket.addUploads(files)).toBe(count)
    const removed = basket.rows.value[0]!
    basket.removeRow(removed.id)
    expect(basket.addUploads([files[0]!])).toBe(1)

    await basket.submit()
    let idReads = 0
    queue.items.value = queue.items.value.map((item) => {
      const value = item.id
      return Object.defineProperty({ ...item, progress: 50 }, 'id', {
        enumerable: true,
        get: () => {
          idReads++
          return value
        },
      })
    })
    await nextTick()

    expect(idReads).toBeLessThan(count * 10)
    expect(basket.rows.value.every((row) => row.progress === 50)).toBe(true)
    scope.stop()
  })
})
