import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ sessionEpoch: { value: 1 }, nodeClientReady: vi.fn() }))
const api = vi.hoisted(() => ({ listNamespaces: vi.fn(), listTables: vi.fn() }))
vi.mock('@/composables/aruna/state', () => state)
vi.mock('@/lib/api/tables', () => api)

const { useTableCounts } = await import('./useTableCounts')

describe('table counts', () => {
  beforeEach(() => {
    state.sessionEpoch.value += 1
    state.nodeClientReady.mockReset().mockImplementation(async (nodeId: string | null) => ({ baseUrl: nodeId ?? 'here' }))
    api.listNamespaces.mockReset()
    api.listTables.mockReset()
  })

  it('counts the tables of every namespace on the node of the bucket, once while fresh', async () => {
    api.listNamespaces.mockResolvedValue(['soil', 'field'])
    api.listTables.mockImplementation(async (_bucket: string, name: string) => (name === 'soil' ? ['a', 'b'] : ['c']))
    let at = 0
    const counts = useTableCounts(() => at)
    counts.ensure('lake', 'node-2')
    counts.ensure('lake', 'node-2')
    expect(counts.countOf('lake', 'node-2')).toBeUndefined()
    await vi.waitFor(() => expect(counts.countOf('lake', 'node-2')).toBe(3))
    expect(state.nodeClientReady).toHaveBeenCalledTimes(1)
    expect(state.nodeClientReady.mock.calls[0][0]).toBe('node-2')
    at = 20_000
    counts.ensure('lake', 'node-2')
    expect(state.nodeClientReady).toHaveBeenCalledTimes(2)
  })

  it('has no count when a namespace did not answer, and drops an answer of another session', async () => {
    api.listNamespaces.mockResolvedValue(['soil', 'field'])
    api.listTables.mockResolvedValueOnce(['a']).mockRejectedValueOnce(new Error('down'))
    const counts = useTableCounts()
    counts.ensure('lake', null)
    await vi.waitFor(() => expect(counts.countOf('lake', null)).toBeNull())

    let answer!: (names: string[]) => void
    api.listNamespaces.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    counts.ensure('sensors', null)
    state.sessionEpoch.value += 1
    answer([])
    await new Promise((resolve) => setTimeout(resolve))
    expect(counts.countOf('sensors', null)).toBeUndefined()
  })
})
