import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  sessionEpoch: { value: 1 },
  nodeClientReady: vi.fn(),
}))
const api = vi.hoisted(() => ({ listTableBuckets: vi.fn(), createTableBucket: vi.fn() }))
vi.mock('@/composables/aruna/state', () => ({
  sessionEpoch: state.sessionEpoch,
  nodeInfo: ref({ node: { peer_id: 'node-1' } }),
  nodeClientReady: state.nodeClientReady,
}))
vi.mock('@/lib/api/tables', () => api)

const { useTableBuckets } = await import('./useTableBuckets')

const view = (name: string) => ({ name, group_id: 'g1', created_at_ms: 1, created_by: 'u1' })
const clientOf = (nodeId: string | null) => ({ baseUrl: `https://${nodeId ?? 'node-1'}/api/v1`, token: 't' })

describe('table bucket kinds', () => {
  beforeEach(() => {
    state.sessionEpoch.value += 1
    state.nodeClientReady.mockReset().mockImplementation(async (nodeId: string | null) => clientOf(nodeId))
    api.listTableBuckets.mockReset()
    api.createTableBucket.mockReset()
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

  it('keeps a failed node unknown, says why and asks again', async () => {
    api.listTableBuckets.mockRejectedValueOnce(new Error('node-2 did not answer')).mockResolvedValueOnce({ buckets: [] })
    const tables = useTableBuckets()

    tables.ensure('g1', 'node-2')
    await vi.waitFor(() => expect(tables.failure('g1', 'node-2')).toBe('node-2 did not answer'))
    expect(tables.kindOf('lake', 'g1', 'node-2')).toBeNull()

    tables.ensure('g1', 'node-2')
    await vi.waitFor(() => expect(tables.kindOf('lake', 'g1', 'node-2')).toBe('ordinary'))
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
