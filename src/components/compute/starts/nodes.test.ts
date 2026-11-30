import { describe, expect, it, vi } from 'vitest'

vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async (nodeId: string | null) => ({ baseUrl: nodeId ?? 'here' }) }))
vi.mock('@/composables/useRealmNodes', () => ({ useRealmNodes: () => ({}) }))

const { askNodes } = await import('./nodes')

const nodes = [{ nodeId: null, name: 'Giessen main' }, { nodeId: 'n3', name: 'Frankfurt compute' }, { nodeId: 'n2', name: 'Marburg storage' }]

describe('asking every node that hosts workflows', () => {
  it('reads every page, and keeps a node that did not answer as unknown', async () => {
    const read = vi.fn(async (client: { baseUrl?: string }, cursor: string | undefined) => {
      if (client.baseUrl === 'n2') throw new TypeError('Failed to fetch')
      if (client.baseUrl === 'n3') return cursor ? { items: ['c'], next_cursor: null, total: null } : { items: ['b'], next_cursor: 'x', total: null }
      return { items: ['a'], next_cursor: null, total: null }
    })
    const found = await askNodes(nodes, read, { epoch: 0, signal: new AbortController().signal, pages: null })
    expect(found.items).toEqual([{ item: 'a', nodeId: null }, { item: 'b', nodeId: 'n3' }, { item: 'c', nodeId: 'n3' }])
    expect(found.failed).toEqual([nodes[2]])
    expect(found.truncated).toEqual([])
  })

  it('says which nodes hold more than the pages it read', async () => {
    const read = async () => ({ items: [1], next_cursor: 'more', total: null })
    const found = await askNodes(nodes.slice(0, 1), read, { epoch: 0, signal: new AbortController().signal, pages: 1 })
    expect(found.truncated).toEqual([nodes[0]])
    expect(found.items).toHaveLength(1)
  })

  it('hands back each node cursor and reads on from it, asking only the nodes that hold more', async () => {
    const read = vi.fn(async (client: { baseUrl?: string }, cursor: string | undefined) => {
      if (client.baseUrl === 'n3') return cursor === 'x' ? { items: ['c'], next_cursor: null, total: null } : { items: ['b'], next_cursor: 'x', total: null }
      return { items: ['a'], next_cursor: null, total: null }
    })
    const first = await askNodes(nodes.slice(0, 2), read, { epoch: 0, signal: new AbortController().signal, pages: 1 })
    expect([...first.cursors]).toEqual([['n3', 'x']])

    read.mockClear()
    const next = await askNodes(nodes.slice(0, 2), read, { epoch: 0, signal: new AbortController().signal, pages: 1, from: first.cursors })
    expect(read).toHaveBeenCalledOnce()
    expect(next.items).toEqual([{ item: 'c', nodeId: 'n3' }])
    expect(next.cursors.size).toBe(0)
  })

  it('gives up as a whole when the read was aborted', async () => {
    const controller = new AbortController()
    const read = async () => {
      controller.abort()
      throw new DOMException('aborted', 'AbortError')
    }
    await expect(askNodes(nodes.slice(0, 1), read, { epoch: 0, signal: controller.signal, pages: 1 })).rejects.toThrow()
  })
})
