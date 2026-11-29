import { effectScope, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ sessionEpoch: { value: 1 }, nodeClientReady: vi.fn() }))
const search = vi.hoisted(() => ({ searchBuckets: vi.fn() }))
const api = vi.hoisted(() => ({
  listNamespaces: vi.fn(),
  listTables: vi.fn(),
  loadTable: vi.fn(),
  inspectTable: vi.fn(),
  ingestTable: vi.fn(),
  compactTable: vi.fn(),
  collectTable: vi.fn(),
  releaseTable: vi.fn(),
  listTableBuckets: vi.fn(),
  createTableBucket: vi.fn(),
}))
vi.mock('@/composables/aruna/state', async () => {
  const { ref: vueRef } = await import('vue')
  const epoch = vueRef(1)
  state.sessionEpoch = epoch
  return { sessionEpoch: epoch, nodeInfo: vueRef({ node: { peer_id: 'node-1' } }), nodeClientReady: state.nodeClientReady }
})
vi.mock('@/composables/aruna/search', () => search)
vi.mock('@/lib/api/tables', () => api)

const { runTableAction, useNodeBuckets, useTableDetails, useTableExplorer } = await import('./useTableExplorer')
const { ApiError } = await import('@/lib/api/client')

const clientOf = (nodeId: string | null) => ({ baseUrl: `https://${nodeId ?? 'node-1'}/api/v1`, token: 't' })
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

describe('table explorer', () => {
  beforeEach(() => {
    state.sessionEpoch.value += 1
    state.nodeClientReady.mockReset().mockImplementation(async (nodeId: string | null) => clientOf(nodeId))
    for (const mock of Object.values(api)) mock.mockReset()
    search.searchBuckets.mockReset()
  })

  it('lists every namespace and its tables on the node that holds the bucket', async () => {
    api.listNamespaces.mockResolvedValueOnce(['lab', 'raw', 'old'])
    api.listTables.mockImplementation(async (_bucket: string, namespace: string) => {
      if (namespace === 'old') throw new ApiError(403, 'No READ on the namespace')
      return namespace === 'lab' ? ['samples', 'sites'] : []
    })
    const scope = effectScope()
    const explorer = scope.run(() => useTableExplorer(ref('lake'), ref('node-2')))!
    await vi.waitFor(() => expect(explorer.state.value).toBe('ready'))

    expect(explorer.tables.value).toEqual([{ namespace: 'lab', table: 'samples' }, { namespace: 'lab', table: 'sites' }])
    // A namespace that could not be read keeps the list partial, never complete.
    expect(explorer.partial.value).toBe(true)
    expect(explorer.namespaces.value.find((entry) => entry.name === 'old')).toEqual({ name: 'old', tables: null, error: 'No READ on the namespace' })
    expect(api.listNamespaces).toHaveBeenCalledWith('lake', clientOf('node-2'))
    expect(api.listTables.mock.calls.every((call) => call[2].baseUrl === 'https://node-2/api/v1')).toBe(true)
    scope.stop()
  })

  it('drops the tables of a bucket that is no longer open', async () => {
    const first = deferred<string[]>()
    api.listNamespaces.mockReturnValueOnce(first.promise).mockResolvedValueOnce(['other'])
    api.listTables.mockResolvedValue(['t'])
    const bucket = ref('lake')
    const scope = effectScope()
    const explorer = scope.run(() => useTableExplorer(bucket, ref('node-2')))!
    await vi.waitFor(() => expect(api.listNamespaces).toHaveBeenCalledTimes(1))

    bucket.value = 'sensors'
    await vi.waitFor(() => expect(explorer.state.value).toBe('ready'))
    first.resolve(['lab'])
    await settle()

    expect(explorer.tables.value).toEqual([{ namespace: 'other', table: 't' }])
    scope.stop()
  })

  it('names a catalog failure and keeps no tables', async () => {
    api.listNamespaces.mockRejectedValueOnce(new ApiError(400, 'the warehouse names the table bucket'))
    const scope = effectScope()
    const explorer = scope.run(() => useTableExplorer(ref('raw'), ref(null)))!
    await vi.waitFor(() => expect(explorer.state.value).toBe('failed'))

    expect(explorer.error.value).toBe('the warehouse names the table bucket')
    expect(explorer.tables.value).toEqual([])
    scope.stop()
  })
})

describe('table details', () => {
  beforeEach(() => {
    state.nodeClientReady.mockReset().mockImplementation(async (nodeId: string | null) => clientOf(nodeId))
    for (const mock of Object.values(api)) mock.mockReset()
  })

  it('shows no sample of the table that was open before', async () => {
    api.loadTable.mockResolvedValue({ metadataLocation: 'm', metadata: {} })
    const late = deferred<unknown>()
    api.inspectTable.mockReturnValueOnce(late.promise)
    const target = ref<{ namespace: string; table: string } | null>({ namespace: 'lab', table: 'samples' })
    const scope = effectScope()
    const details = scope.run(() => useTableDetails(ref('lake'), ref('node-2'), target))!

    void details.inspect({ snapshotId: '3051729675574597004' })
    await vi.waitFor(() => expect(api.inspectTable).toHaveBeenCalled())
    target.value = { namespace: 'lab', table: 'sites' }
    await nextTick()
    late.resolve({ metadata_location: 'm', snapshot_id: '1', columns: [], rows: [], row_count: 0, truncated: false })
    await settle()

    expect(details.sample.value).toBeNull()
    expect(details.sampling.value).toBe(false)
    expect(api.inspectTable).toHaveBeenCalledWith('lake', 'lab', 'samples', { rows: 50, snapshotId: '3051729675574597004' }, clientOf('node-2'))
    scope.stop()
  })
})

describe('table actions', () => {
  beforeEach(() => {
    state.nodeClientReady.mockReset().mockImplementation(async (nodeId: string | null) => clientOf(nodeId))
    for (const mock of Object.values(api)) mock.mockReset()
  })

  it('sends each step once to the table node', async () => {
    api.ingestTable.mockResolvedValueOnce({ job_id: 'j1' })
    api.collectTable.mockRejectedValueOnce(new ApiError(502, 'Bad gateway'))
    const scope = { bucket: 'lake', nodeId: 'node-3' }
    const table = { namespace: 'lab', table: 'samples' }
    const body = { source_bucket: 'raw', source: { prefix: 'in/', format: 'parquet' as const }, workspace: 'scratch' }

    await runTableAction(scope, table, { kind: 'ingest', body })
    await expect(runTableAction(scope, table, { kind: 'collect', body: { grace_hours: 72 } })).rejects.toThrow('Bad gateway')

    expect(api.ingestTable).toHaveBeenCalledWith('lake', 'lab', 'samples', body, clientOf('node-3'))
    expect(api.collectTable).toHaveBeenCalledTimes(1)
  })
})

describe('node buckets', () => {
  beforeEach(() => {
    state.sessionEpoch.value += 1
    state.nodeClientReady.mockReset().mockImplementation(async (nodeId: string | null) => clientOf(nodeId))
    for (const mock of Object.values(api)) mock.mockReset()
    search.searchBuckets.mockReset()
  })

  it('offers the ordinary buckets of the group on the table node, every page of them', async () => {
    const hit = (bucket: string, node_id: string, group_id = 'g1') => ({ bucket, node_id, group_id })
    search.searchBuckets
      .mockResolvedValueOnce({ hits: [hit('raw', 'node-2'), hit('raw', 'node-3'), hit('lake', 'node-2')], next_cursor: 'c2' })
      .mockResolvedValueOnce({ hits: [hit('scratch', 'node-2'), hit('theirs', 'node-2', 'g2')], next_cursor: null })
    api.listTableBuckets.mockResolvedValueOnce({ buckets: [{ name: 'lake' }] })
    const scope = effectScope()
    const buckets = scope.run(() => useNodeBuckets(ref('g1'), ref('node-2'), ref(true)))!

    await vi.waitFor(() => expect(buckets.names.value).toEqual(['raw', 'scratch']))
    expect(search.searchBuckets.mock.calls.map((call) => call[1].cursor)).toEqual([undefined, 'c2'])
    expect(api.listTableBuckets).toHaveBeenCalledWith('g1', null, clientOf('node-2'))
    scope.stop()
  })

  it('reads nothing while the dialog that needs it is closed', async () => {
    const scope = effectScope()
    const buckets = scope.run(() => useNodeBuckets(ref('g1'), ref('node-2'), ref(false)))!
    await settle()

    expect(search.searchBuckets).not.toHaveBeenCalled()
    expect(buckets.names.value).toBeNull()
    scope.stop()
  })
})
