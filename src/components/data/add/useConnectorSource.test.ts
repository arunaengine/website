import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import type { SourceConnectorSummary } from '@/lib/api'

// The answer for each cursor; the first page has none.
let pages: Record<string, unknown> = {}
const request = vi.fn(async (_path: string, options: { query?: { cursor?: string } }, _nodeId?: string | null) => pages[options.query?.cursor ?? ''])
const myGroups = ref([{ id: 'g1', name: 'Reef' }])
const searchBuckets = vi.fn(async (): Promise<unknown> => ({ hits: [] }))

vi.mock('@/composables/aruna/state', async () => ({ request, saving: (await import('vue')).ref(false) }))
vi.mock('@/composables/useAruna', async () => {
  const { listGroupConnectors } = await import('@/composables/aruna/connectors')
  return { useAruna: () => ({ myGroups, listGroupConnectors, searchBuckets }) }
})

vi.mock('@/composables/useRealmNodes', () => ({ useRealmNodes: () => ({ isLocalNode: (id: string) => id === 'node-1' }) }))

const { useConnectorSource } = await import('./useConnectorSource')
const { checkConnectorConfig, createGroupConnector, listConnectorEntries } = await import('@/composables/aruna/connectors')

function connector(id: string): SourceConnectorSummary {
  return { connector_id: id, group_id: 'g1', name: id, kind: 's3', public_config: {}, created_at: '', updated_at: '', created_by: 'u1', has_secret_config: false }
}

let scope = effectScope()

async function opened(nodeId = ref<string | null>(null)) {
  const source = scope.run(() => useConnectorSource({ open: ref(true), bucket: ref('reads'), groupId: ref('g1'), nodeId, prefix: ref(''), existingReferences: ref(undefined) }))!
  await vi.waitFor(() => expect(source.connectorsLoading.value).toBe(false))
  await nextTick()
  return source
}

beforeEach(() => {
  pages = { '': { connectors: [connector('c1')] } }
  request.mockClear()
})

afterEach(() => {
  scope.stop()
  scope = effectScope()
})

describe('connector source of the add data dialog', () => {
  it('lists the connectors of the node that holds the bucket, also after it changes', async () => {
    const nodeId = ref<string | null>('node-2')
    const source = await opened(nodeId)
    expect(new Set(request.mock.calls.map((call) => call[2]))).toEqual(new Set(['node-2']))

    request.mockClear()
    pages = { '': { connectors: [connector('c3')] } }
    nodeId.value = 'node-3'
    await vi.waitFor(() => expect(source.connectorSel.value).toBe('c3'))
    expect(request.mock.calls.map((call) => call[2])).toEqual(['node-3'])
  })

  it('offers only the group that owns the bucket, and every group while the owner is not known', async () => {
    myGroups.value = [{ id: 'g1', name: 'Reef' }, { id: 'g2', name: 'Soil' }]
    const groups = (source: Awaited<ReturnType<typeof opened>>) => [source.groupSel.value, ...source.groupOptions.value.map((option) => option.value)]
    try {
      expect(groups(await opened())).toEqual(['g1', 'g1', 'g2'])

      searchBuckets.mockResolvedValue({ hits: [{ bucket: 'reads', node_id: 'node-1', group_id: 'g2' }, { bucket: 'reads', node_id: 'node-2', group_id: 'g1' }, { bucket: 'reads-old', node_id: 'node-1', group_id: 'g1' }] })
      expect(groups(await opened())).toEqual(['g2', 'g2'])
      searchBuckets.mockResolvedValue({ hits: [{ bucket: 'reads', node_id: 'node-1', group_id: 'g9' }] })
      expect(groups(await opened())).toEqual([''])
      searchBuckets.mockRejectedValue(new Error('offline'))
      expect(groups(await opened())).toEqual(['g1', 'g1', 'g2'])
    } finally {
      searchBuckets.mockReset().mockResolvedValue({ hits: [] })
      myGroups.value = [{ id: 'g1', name: 'Reef' }]
    }
  })

  it('reads, checks and registers a connector on the node it is asked for', async () => {
    const input = { name: 'refs', kind: 'http' as const, public_config: {}, secret_config: {} }
    await listConnectorEntries('g1', 'c1', undefined, 500, undefined, 'node-2')
    await checkConnectorConfig('g1', input, 'node-2')
    await createGroupConnector('g1', input, 'node-2')
    expect(request.mock.calls.map((call) => call[2])).toEqual(['node-2', 'node-2', 'node-2'])
  })

  it('keeps a connector registered here picked when the reload lists it on a later page', async () => {
    const source = await opened()
    expect(source.connectorSel.value).toBe('c1')

    pages = { '': { connectors: [connector('c1')], next_cursor: 'p2' }, p2: { connectors: [], next_cursor: 'p3' }, p3: { connectors: [connector('c2')] } }
    request.mockClear()
    source.onConnectorSaved(connector('c2'))
    await vi.waitFor(() => expect(source.connectors.value).toHaveLength(2))
    await nextTick()

    expect(source.connectorSel.value).toBe('c2')
    expect(source.connectorOptions.value.map((option) => option.value)).toEqual(['c1', 'c2'])
    expect(request.mock.calls.map((call) => call[1].query?.cursor)).toEqual([undefined, 'p2', 'p3'])
  })

  it('keeps the connector it saved picked while the reload does not list it yet', async () => {
    const source = await opened()

    source.onConnectorSaved(connector('c2'))
    await vi.waitFor(() => expect(source.connectors.value).toHaveLength(2))
    await nextTick()

    expect(source.connectorSel.value).toBe('c2')
  })

  it('names a node that repeats a page of connectors instead of reading it forever', async () => {
    pages = { '': { connectors: [connector('c1')], next_cursor: 'p2' }, p2: { connectors: [], next_cursor: 'p2' } }
    const source = await opened()

    expect(source.connectorsError.value).toBe('The node repeated a page of the storage list.')
    expect(source.connectors.value).toEqual([])
    const cursors = request.mock.calls.map((call) => call[1].query?.cursor)
    expect(cursors.filter((cursor) => cursor === 'p2')).toHaveLength(cursors.filter((cursor) => cursor === undefined).length)
  })
})
