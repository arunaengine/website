import { nextTick, ref, watch } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  sessionEpoch: { value: 1 },
  nodeClientReady: vi.fn(),
}))
const api = vi.hoisted(() => ({ listTableBuckets: vi.fn(), createTableBucket: vi.fn(), probeBucketKind: vi.fn() }))
vi.mock('@/composables/aruna/state', () => ({
  sessionEpoch: state.sessionEpoch,
  nodeInfo: ref({ node: { peer_id: 'node-1' } }),
  nodeClientReady: state.nodeClientReady,
}))
vi.mock('@/lib/api/tables', () => api)

const { useTableBuckets, KIND_FRESH_MS } = await import('./useTableBuckets')
const { ApiError } = await import('@/lib/api/client')

const view = (name: string) => ({ name, group_id: 'g1', created_at_ms: 1, created_by: 'u1' })
const clientOf = (nodeId: string | null) => ({ baseUrl: `https://${nodeId ?? 'node-1'}/api/v1`, token: 't' })

describe('table bucket kinds', () => {
  beforeEach(() => {
    state.sessionEpoch.value += 1
    state.nodeClientReady.mockReset().mockImplementation(async (nodeId: string | null) => clientOf(nodeId))
    api.listTableBuckets.mockReset()
    api.createTableBucket.mockReset()
    api.probeBucketKind.mockReset()
  })

  it('asks the node that holds the bucket for every page of the group', async () => {
    api.listTableBuckets
      .mockResolvedValueOnce({ buckets: [view('lake')], next_cursor: 'c2' })
      .mockResolvedValueOnce({ buckets: [view('sensors')], next_cursor: null })
    const tables = useTableBuckets()

    tables.ensure('g1', 'node-2')
    expect(tables.kindOf('lake', 'g1', 'node-2')).toBeNull()
    await vi.waitFor(() => expect(tables.kindOf('sensors', 'g1', 'node-2')).toBe('table'))

    expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('table')
    expect(tables.kindOf('raw', 'g1', 'node-2')).toBe('ordinary')
    // Another node has not answered, so its buckets have no kind yet.
    expect(tables.kindOf('lake', 'g1', 'node-3')).toBeNull()
    expect(api.listTableBuckets.mock.calls.map((call) => [call[0], call[1], call[2].baseUrl])).toEqual([
      ['g1', null, 'https://node-2/api/v1'],
      ['g1', 'c2', 'https://node-2/api/v1'],
    ])
  })

  it('treats the connected node by id and by null as one node', async () => {
    api.listTableBuckets.mockResolvedValueOnce({ buckets: [view('lake')] })
    const tables = useTableBuckets()

    tables.ensure('g1', 'node-1')
    tables.ensure('g1', null)
    await vi.waitFor(() => expect(tables.kindOf('lake', 'g1', null)).toBe('table'))

    expect(api.listTableBuckets).toHaveBeenCalledTimes(1)
  })

  it('keeps a failed node unknown, says why and asks again once the answer is old', async () => {
    api.listTableBuckets.mockRejectedValueOnce(new Error('node-2 did not answer')).mockResolvedValueOnce({ buckets: [] })
    let clock = 0
    const tables = useTableBuckets(() => clock)

    tables.ensure('g1', 'node-2')
    await vi.waitFor(() => expect(tables.failure('g1', 'node-2')).toBe('node-2 did not answer'))
    expect(tables.kindOf('lake', 'g1', 'node-2')).toBeNull()
    tables.ensure('g1', 'node-2')
    expect(api.listTableBuckets).toHaveBeenCalledTimes(1)

    clock = KIND_FRESH_MS
    tables.ensure('g1', 'node-2')
    await vi.waitFor(() => expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('ordinary'))
  })

  it('reads a node again once its answer is older than the bucket list keeps one', async () => {
    api.listTableBuckets.mockResolvedValueOnce({ buckets: [] }).mockResolvedValueOnce({ buckets: [view('lake')] })
    let clock = 0
    const tables = useTableBuckets(() => clock)
    tables.ensure('g1', 'node-2')
    await vi.waitFor(() => expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('ordinary'))

    clock = KIND_FRESH_MS - 1
    tables.ensure('g1', 'node-2')
    clock = KIND_FRESH_MS
    tables.ensure('g1', 'node-2')
    await vi.waitFor(() => expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('table'))
    expect(api.listTableBuckets).toHaveBeenCalledTimes(2)
  })

  it('asks once when an old answer is watched, and never re-enters the read', async () => {
    api.listTableBuckets.mockResolvedValue({ buckets: [] })
    let clock = 0
    const tables = useTableBuckets(() => clock)
    await tables.reload('g1', 'node-2')
    clock = KIND_FRESH_MS
    let asked = 0
    // The Data Manager watches the answer it asks for; an old answer kept on screen asks once.
    const stop = watch(
      () => [tables.failure('g1', 'node-2'), tables.kindOf('raw', 'g1', 'node-2')],
      () => {
        asked += 1
        tables.ensureBucket('raw', 'g1', 'node-2')
      },
      { immediate: true },
    )
    for (let tick = 0; tick < 5; tick += 1) await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
    stop()

    expect(api.listTableBuckets).toHaveBeenCalledTimes(2)
    expect(asked).toBeLessThan(4)
    expect(tables.kindOf('raw', 'g1', 'node-2')).toBe('ordinary')
  })

  it('asks an old bucket question once while its answer is on its way', async () => {
    api.listTableBuckets.mockRejectedValue(new ApiError(403, 'Forbidden'))
    let answer: (value: unknown) => void = () => {}
    api.probeBucketKind.mockResolvedValueOnce('ordinary').mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    let clock = 0
    const tables = useTableBuckets(() => clock)
    await tables.reloadBucket('raw', 'g1', 'node-2')
    clock = KIND_FRESH_MS

    // The group list is read again first; once it is refused again, the bucket is asked.
    tables.ensureBucket('raw', 'g1', 'node-2')
    await vi.waitFor(() => expect(api.listTableBuckets).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(tables.failure('g1', 'node-2')).toBe('Forbidden'))
    tables.ensureBucket('raw', 'g1', 'node-2')
    await vi.waitFor(() => expect(api.probeBucketKind).toHaveBeenCalledTimes(2))
    tables.ensureBucket('raw', 'g1', 'node-2')
    tables.ensureBucket('raw', 'g1', 'node-2')
    answer('table')
    await vi.waitFor(() => expect(tables.kindOf('raw', 'g1', 'node-2')).toBe('table'))

    expect(api.probeBucketKind).toHaveBeenCalledTimes(2)
  })

  it('lets only the newest read of a node land, so an older one never turns a table ordinary', async () => {
    let older: (value: unknown) => void = () => {}
    api.listTableBuckets
      .mockReturnValueOnce(new Promise((resolve) => (older = resolve)))
      .mockResolvedValueOnce({ buckets: [view('lake')] })
    const tables = useTableBuckets()

    tables.ensure('g1', 'node-2')
    await vi.waitFor(() => expect(api.listTableBuckets).toHaveBeenCalledTimes(1))
    await tables.reload('g1', 'node-2')
    older({ buckets: [] })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('table')
  })

  it('keeps a bucket created during a read a table bucket, whatever that read answers', async () => {
    let older: (value: unknown) => void = () => {}
    let newer: (value: unknown) => void = () => {}
    api.listTableBuckets
      .mockReturnValueOnce(new Promise((resolve) => (older = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (newer = resolve)))
    api.createTableBucket.mockResolvedValueOnce(view('lake'))
    const tables = useTableBuckets()

    tables.ensure('g1', 'node-2')
    await vi.waitFor(() => expect(api.listTableBuckets).toHaveBeenCalledTimes(1))
    await tables.create('g1', 'node-2', 'lake')
    await vi.waitFor(() => expect(api.listTableBuckets).toHaveBeenCalledTimes(2))
    older({ buckets: [] })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('table')

    newer({ buckets: [view('lake')] })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('table')
    expect(tables.kindOf('raw', 'g1', 'node-2')).toBe('ordinary')
  })

  it('keeps a bare 404 unknown, and refuses a stuck cursor', async () => {
    api.listTableBuckets
      .mockRejectedValueOnce(new ApiError(404, 'Not Found'))
      .mockResolvedValueOnce({ buckets: [], next_cursor: 'c1' })
      .mockResolvedValueOnce({ buckets: [], next_cursor: 'c1' })
    const tables = useTableBuckets()

    await tables.reload('g1', 'node-2')
    expect(tables.kindOf('raw', 'g1', 'node-2')).toBeNull()
    expect(tables.failure('g1', 'node-2')).toBe('Not Found')
    await tables.reload('g1', 'node-3')
    expect(tables.kindOf('raw', 'g1', 'node-3')).toBeNull()
    expect(tables.failure('g1', 'node-3')).toBe('The node answered the same page of table buckets twice.')
  })

  it('retires a created bucket once a later read no longer names it', async () => {
    api.createTableBucket.mockResolvedValueOnce(view('lake'))
    api.listTableBuckets.mockResolvedValueOnce({ buckets: [view('lake')] }).mockResolvedValueOnce({ buckets: [] })
    const tables = useTableBuckets()

    await tables.create('g1', 'node-2', 'lake')
    await vi.waitFor(() => expect(api.listTableBuckets).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('table')

    // Deleted elsewhere and made again as an ordinary bucket: the node's list is the truth.
    await tables.reload('g1', 'node-2')
    expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('ordinary')
  })

  it('asks the catalog about one bucket when the group list is refused', async () => {
    api.listTableBuckets.mockRejectedValue(new ApiError(403, 'Forbidden'))
    api.probeBucketKind.mockResolvedValueOnce('ordinary').mockRejectedValueOnce(new ApiError(403, 'No READ on the bucket'))
    const tables = useTableBuckets()

    tables.ensureBucket('raw', 'g1', 'node-2')
    await vi.waitFor(() => expect(tables.failure('g1', 'node-2')).toBe('Forbidden'))
    expect(tables.failure('g1', 'node-2', 'raw')).toBeNull()
    tables.ensureBucket('raw', 'g1', 'node-2')
    await vi.waitFor(() => expect(tables.kindOf('raw', 'g1', 'node-2')).toBe('ordinary'))
    expect(api.probeBucketKind).toHaveBeenCalledWith('raw', clientOf('node-2'))

    tables.ensureBucket('other', 'g1', 'node-2')
    await vi.waitFor(() => expect(tables.failure('g1', 'node-2', 'other')).toBe('No READ on the bucket'))
    expect(tables.kindOf('other', 'g1', 'node-2')).toBeNull()
  })

  it('lets a bucket question after the create retire it when the group list is refused', async () => {
    api.listTableBuckets.mockRejectedValue(new ApiError(403, 'Forbidden'))
    api.createTableBucket.mockResolvedValueOnce(view('lake'))
    api.probeBucketKind.mockResolvedValueOnce('ordinary')
    const tables = useTableBuckets()

    await tables.create('g1', 'node-2', 'lake')
    expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('table')
    // Deleted elsewhere and made again as an ordinary bucket: a check before a write asks again.
    await tables.reloadBucket('lake', 'g1', 'node-2')

    expect(api.probeBucketKind).toHaveBeenCalledWith('lake', clientOf('node-2'))
    expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('ordinary')
  })

  it('asks a refused group\'s bucket again on a refresh, and waits for it', async () => {
    api.listTableBuckets.mockRejectedValue(new ApiError(403, 'Forbidden'))
    api.probeBucketKind.mockResolvedValueOnce('table').mockResolvedValueOnce('ordinary')
    const tables = useTableBuckets()
    await tables.reloadBucket('raw', 'g1', 'node-2')
    expect(tables.kindOf('raw', 'g1', 'node-2')).toBe('table')

    await tables.reloadAll()

    expect(api.probeBucketKind).toHaveBeenCalledTimes(2)
    expect(tables.kindOf('raw', 'g1', 'node-2')).toBe('ordinary')
  })

  it('sends no create once its owner is gone while the node address resolves', async () => {
    let open = true
    let resolveClient: (value: unknown) => void = () => {}
    state.nodeClientReady.mockReturnValueOnce(new Promise((resolve) => (resolveClient = resolve)))
    const tables = useTableBuckets()

    const creating = tables.create('g1', 'node-2', 'lake', () => open)
    open = false
    resolveClient(clientOf('node-2'))

    await expect(creating).rejects.toThrow('was not sent')
    expect(api.createTableBucket).not.toHaveBeenCalled()
  })

  it('answers a check before a write with the kind of the read that landed', async () => {
    let first: (value: unknown) => void = () => {}
    let second: (value: unknown) => void = () => {}
    api.listTableBuckets
      .mockReturnValueOnce(new Promise((resolve) => (first = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (second = resolve)))
    const tables = useTableBuckets()

    const checking = tables.reloadBucket('lake', 'g1', 'node-2')
    await vi.waitFor(() => expect(api.listTableBuckets).toHaveBeenCalledTimes(1))
    // A refresh elsewhere starts a newer read, which supersedes the check's own.
    const refresh = tables.reload('g1', 'node-2')
    await vi.waitFor(() => expect(api.listTableBuckets).toHaveBeenCalledTimes(2))
    first({ buckets: [] })
    await new Promise((resolve) => setTimeout(resolve, 0))
    second({ buckets: [view('lake')] })

    expect(await checking).toBe('table')
    await refresh
    expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('table')
  })

  it('answers a check with the bucket question when the group list is refused, or null', async () => {
    api.listTableBuckets.mockRejectedValue(new ApiError(403, 'Forbidden'))
    api.probeBucketKind.mockResolvedValueOnce('ordinary').mockRejectedValueOnce(new Error('node-2 did not answer'))
    const tables = useTableBuckets()

    expect(await tables.reloadBucket('raw', 'g1', 'node-2')).toBe('ordinary')
    expect(await tables.reloadBucket('raw', 'g1', 'node-2')).toBeNull()
  })

  it('reads every known node again on a refresh', async () => {
    api.listTableBuckets.mockResolvedValue({ buckets: [] })
    const tables = useTableBuckets()
    await tables.reload('g1', 'node-2')
    await tables.reload('g1', null)
    api.listTableBuckets.mockClear()

    await tables.reloadAll()

    expect(api.listTableBuckets.mock.calls.map((call) => call[2].baseUrl).sort()).toEqual(['https://node-1/api/v1', 'https://node-2/api/v1'])
  })

  it('drops an answer that arrives after the session changed', async () => {
    let answer: (value: unknown) => void = () => {}
    api.listTableBuckets.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const tables = useTableBuckets()

    tables.ensure('g1', 'node-2')
    await vi.waitFor(() => expect(api.listTableBuckets).toHaveBeenCalled())
    state.sessionEpoch.value += 1
    answer({ buckets: [view('lake')] })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(tables.kindOf('lake', 'g1', 'node-2')).toBeNull()
  })

  it('creates a table bucket on the chosen node and counts it at once', async () => {
    api.listTableBuckets.mockResolvedValueOnce({ buckets: [] })
    api.createTableBucket.mockResolvedValueOnce(view('lake'))
    const tables = useTableBuckets()
    tables.ensure('g1', 'node-3')
    await vi.waitFor(() => expect(tables.kindOf('lake', 'g1', 'node-3')).toBe('ordinary'))

    await tables.create('g1', 'node-3', 'lake')

    expect(api.createTableBucket).toHaveBeenCalledWith('g1', 'lake', clientOf('node-3'))
    expect(tables.kindOf('lake', 'g1', 'node-3')).toBe('table')
  })
})
