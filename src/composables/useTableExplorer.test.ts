import { effectScope, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ sessionEpoch: { value: 1 }, nodeClientReady: vi.fn() }))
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
vi.mock('@/lib/api/tables', () => api)

const { runTableAction, stepFailure, StaleStep, useTableDetails, useTableExplorer } = await import('./useTableExplorer')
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
    const details = scope.run(() => useTableDetails(ref('lake'), ref('node-2'), target, ref(true)))!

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

  it('keeps what a sample was asked for beside its rows', async () => {
    api.loadTable.mockResolvedValue({ metadataLocation: 'm', metadata: {} })
    api.inspectTable.mockResolvedValueOnce({ metadata_location: 'm', snapshot_id: null, columns: [], rows: [], row_count: 0, truncated: false })
    const scope = effectScope()
    const details = scope.run(() => useTableDetails(ref('lake'), ref('node-2'), ref({ namespace: 'lab', table: 'samples' }), ref(true)))!

    await details.inspect({ release: 'v1' })

    expect(details.sampledFrom.value).toEqual({ release: 'v1' })
    scope.stop()
  })

  it('reads nothing while closed and drops the rows of a dialog that closed', async () => {
    api.loadTable.mockResolvedValue({ metadataLocation: 'm', metadata: {} })
    const late = deferred<unknown>()
    api.inspectTable.mockReturnValueOnce(late.promise)
    const open = ref(false)
    const scope = effectScope()
    const details = scope.run(() => useTableDetails(ref('lake'), ref('node-2'), ref({ namespace: 'lab', table: 'samples' }), open))!
    await settle()
    expect(api.loadTable).not.toHaveBeenCalled()

    open.value = true
    await vi.waitFor(() => expect(details.loaded.value).not.toBeNull())
    void details.inspect()
    await vi.waitFor(() => expect(api.inspectTable).toHaveBeenCalled())
    open.value = false
    await nextTick()
    late.resolve({ metadata_location: 'm', snapshot_id: null, columns: [], rows: [{}], row_count: 1, truncated: false })
    await settle()
    open.value = true
    await nextTick()

    expect(details.sample.value).toBeNull()
    expect(api.loadTable).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('reads the table it was asked for, even when another opens while the address resolves', async () => {
    let resolveClient: (value: unknown) => void = () => {}
    state.nodeClientReady.mockReturnValueOnce(new Promise((resolve) => (resolveClient = resolve)))
    api.loadTable.mockResolvedValue({ metadataLocation: 'm', metadata: {} })
    const bucket = ref('lake')
    const scope = effectScope()
    scope.run(() => useTableDetails(bucket, ref('node-2'), ref({ namespace: 'lab', table: 'samples' }), ref(true)))
    await vi.waitFor(() => expect(state.nodeClientReady).toHaveBeenCalled())
    bucket.value = 'sensors'
    resolveClient(clientOf('node-2'))
    await settle()

    expect(api.loadTable.mock.calls.map((call) => call[0])).toEqual(['sensors'])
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

  it('sends no step once its scope changed while the node address resolved', async () => {
    const step = runTableAction({ bucket: 'lake', nodeId: 'node-3' }, { namespace: 'lab', table: 'samples' }, { kind: 'release', label: 'v1' }, () => false)

    await expect(step).rejects.toBeInstanceOf(StaleStep)
    expect(api.releaseTable).not.toHaveBeenCalled()
  })

  it('words a refusal in the node\'s words and an unknown outcome as unknown', () => {
    const check = 'Check the table before you send it again.'
    expect(stepFailure(new ApiError(403, 'No WRITE on the table'), check)).toBe('No WRITE on the table')
    expect(stepFailure(new ApiError(503, 'no executor', undefined, { message: 'no executor' }), check)).toBe('no executor')
    // A collect may have expired snapshots before a refusal, so it asks to check, keeping the reason.
    const busy = new ApiError(503, 'storage cleanup capacity exhausted; retry', undefined, { message: 'storage cleanup capacity exhausted; retry' })
    expect(stepFailure(busy, check, true)).toBe(`storage cleanup capacity exhausted; retry\n${check}`)
    expect(stepFailure(new ApiError(409, 'The table changed during the collection'), check, true)).toBe(`The table changed during the collection\n${check}`)
    expect(stepFailure(new ApiError(403, 'No WRITE on the table'), check, true)).toBe('No WRITE on the table')
    for (const unknown of [new ApiError(408, 'Request Timeout'), new ApiError(503, 'Service Unavailable'), new ApiError(500, 'oops'), new TypeError('Failed to fetch'), new DOMException('Request timed out.', 'TimeoutError')]) {
      expect(stepFailure(unknown, check)).toMatch(/It may have taken effect\.\nCheck the table before you send it again\.$/)
    }
  })
})
