import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SyncRelationship } from '@/lib/api'

const REMOTE = 'https://api.node-b.test/api/v1'
const listSyncRelationships = vi.fn()

vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ listSyncRelationships }) }))
vi.mock('@/composables/useRealmNodes', () => ({
  useRealmNodes: () => ({
    nodeById: (id: string) => (id === 'node-b' ? { nodeId: 'node-b', apiBase: REMOTE } : null),
    isLocalNode: (id: string | null) => !id || id === 'node-a',
    displayName: (id: string | null) => (id === 'node-b' ? 'Node B' : 'This node'),
  }),
}))

const { useBucketSyncs } = await import('./useBucketSyncs')

function relationship(id: string, node: string): SyncRelationship {
  return { id, source: `arn:aruna:r-1:${node}:s3/reef-survey`, target: `arn:aruna:r-1:${node}:s3/reef-mirror` } as SyncRelationship
}

// The connected node holds its own bucket named reef-survey; node-b holds the one shown.
function answers(connected: () => Promise<unknown>) {
  listSyncRelationships.mockImplementation((_query: unknown, opts: { baseUrl?: string } = {}) =>
    opts.baseUrl === REMOTE ? Promise.resolve({ outgoing: [relationship('remote-1', 'node-b')], incoming: [] }) : connected())
}

beforeEach(() => {
  listSyncRelationships.mockReset()
})

describe('the syncs of a bucket on another node', () => {
  it('lists only what the node holding the bucket answers', async () => {
    answers(() => Promise.resolve({ outgoing: [relationship('local-1', 'node-a')], incoming: [relationship('local-2', 'node-a')] }))
    const syncs = useBucketSyncs(ref('reef-survey'), ref<string | null>('node-b'))
    await syncs.load()
    expect(syncs.rows.value.map((row) => row.relationship.id)).toEqual(['remote-1'])
    expect(listSyncRelationships).toHaveBeenCalledTimes(1)
    expect(listSyncRelationships).toHaveBeenCalledWith({ bucket: 'reef-survey', direction: 'both' }, { baseUrl: REMOTE })
    expect(syncs.hostOpts('remote-1')).toEqual({ baseUrl: REMOTE })
  })

  it('shows the answer of that node while the connected node fails', async () => {
    answers(() => Promise.reject(new TypeError('Failed to fetch')))
    const syncs = useBucketSyncs(ref('reef-survey'), ref<string | null>('node-b'))
    await syncs.load()
    expect(syncs.error.value).toBeNull()
    expect(syncs.rows.value.map((row) => row.relationship.id)).toEqual(['remote-1'])
  })

  it('names that node when it does not answer, without the connected node\'s list', async () => {
    listSyncRelationships.mockImplementation((_query: unknown, opts: { baseUrl?: string } = {}) =>
      opts.baseUrl === REMOTE ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve({ outgoing: [relationship('local-1', 'node-a')], incoming: [] }))
    const syncs = useBucketSyncs(ref('reef-survey'), ref<string | null>('node-b'))
    await syncs.load()
    expect(syncs.error.value).toBe('Could not ask Node B for its sync relationships')
    expect(syncs.rows.value).toEqual([])
  })

  it('asks the connected node for its own bucket', async () => {
    answers(() => Promise.resolve({ outgoing: [relationship('local-1', 'node-a')], incoming: [] }))
    const syncs = useBucketSyncs(ref('reef-survey'), ref<string | null>(null))
    await syncs.load()
    expect(syncs.rows.value.map((row) => row.relationship.id)).toEqual(['local-1'])
    expect(listSyncRelationships.mock.calls.map(([, opts]) => opts?.baseUrl)).toEqual([undefined])
    expect(syncs.hostOpts('local-1')).toEqual({})
  })
})
