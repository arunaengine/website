import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import type { SourceConnectorSummary } from '@/lib/api'

// The answer for each cursor; the first page has none.
let pages: Record<string, unknown> = {}
const request = vi.fn(async (_path: string, options: { query: { cursor?: string } }) => pages[options.query.cursor ?? ''])
const myGroups = ref([{ id: 'g1', name: 'Reef' }])

vi.mock('@/composables/aruna/state', async () => ({ request, saving: (await import('vue')).ref(false) }))
vi.mock('@/composables/useAruna', async () => {
  const { listGroupConnectors } = await import('@/composables/aruna/connectors')
  return { useAruna: () => ({ myGroups, listGroupConnectors }) }
})

const { useConnectorSource } = await import('./useConnectorSource')

function connector(id: string): SourceConnectorSummary {
  return { connector_id: id, group_id: 'g1', name: id, kind: 's3', public_config: {}, created_at: '', updated_at: '', created_by: 'u1', has_secret_config: false }
}

let scope = effectScope()

async function opened() {
  const source = scope.run(() => useConnectorSource({ open: ref(true), groupId: ref('g1'), prefix: ref(''), existingReferences: ref(undefined) }))!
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
    expect(request.mock.calls.map((call) => call[1].query.cursor)).toEqual([undefined, 'p2', 'p3'])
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
    const cursors = request.mock.calls.map((call) => call[1].query.cursor)
    expect(cursors.filter((cursor) => cursor === 'p2')).toHaveLength(cursors.filter((cursor) => cursor === undefined).length)
  })
})
