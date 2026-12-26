import { effectScope, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { BucketSearchHit, BucketSearchResponse, BucketUsageResponse } from '@/lib/api'

const aruna = vi.hoisted(() => ({
  myGroups: { value: [{ id: 'g1', name: 'Genome Lab' }, { id: 'g2', name: 'Broken' }] },
  sessionEpoch: { value: 1 },
  searchBuckets: vi.fn(),
  getBucketUsage: vi.fn(),
}))
vi.mock('@/composables/useAruna', () => ({ useAruna: () => aruna }))
vi.mock('@/composables/aruna/state', () => ({ nodeInfo: ref({ node: { peer_id: 'n1' } }) }))

const { addUsage, emptySum, useReachableUsage } = await import('./useReachableUsage')

const hit = (bucket: string, node: string, set?: string): BucketSearchHit => ({
  arn: `${node}/${bucket}`, bucket, node_id: node, group_id: 'g1', created_at: '', set_id: set ?? null,
})
const usage = (extra: Partial<BucketUsageResponse> = {}): BucketUsageResponse => ({
  bucket: 'b', objects: 10, versions: 10, delete_markers: 0, open_multipart_uploads: 0, logical_bytes: 100, referenced_bytes: 1000, complete: true, ...extra,
})
const page = (hits: BucketSearchHit[], extra: Partial<BucketSearchResponse> = {}): BucketSearchResponse => ({
  hits, nodes_queried: 3, nodes_failed: 0, failed_nodes: [], ...extra,
})

describe('reachable usage', () => {
  it('keeps an unread bucket and an unknown referenced size apart from zero', () => {
    const sum = [usage(), null, usage({ referenced_bytes: undefined, complete: false })].reduce(addUsage, emptySum())
    expect(sum).toEqual({ stored: 200, referenced: 1000, objects: 20, buckets: 3, unread: 1, referencedUnknown: 1, partial: true, fromCopy: 0 })
  })

  it('counts the buckets whose numbers came from a copy that may be behind', () => {
    const sum = [usage(), usage({ ranges: 2, current: true }), usage({ ranges: 2 }), usage({ ranges: 2, complete: false })].reduce(addUsage, emptySum())
    expect(sum).toMatchObject({ buckets: 4, fromCopy: 1, partial: true })
  })

  it('counts a distributed bucket once, asks buckets of other nodes there, and keeps a failed group apart', async () => {
    aruna.searchBuckets.mockImplementation(async (_q: string, options: { groupId: string; cursor?: string }) => {
      if (options.groupId === 'g2') throw new Error('no node answered')
      return options.cursor
        ? page([hit('bakrep', 'n3', 's1'), hit('raw', 'n2')], { nodes_failed: 1 })
        : page([hit('bakrep', 'n1', 's1'), hit('bakrep', 'n2', 's1'), hit('ws-run', 'n1')], { next_cursor: 'c1' })
    })
    aruna.getBucketUsage.mockImplementation(async (bucket: string, node: string | null) =>
      bucket === 'bakrep' ? usage({ logical_bytes: 0, referenced_bytes: 10_294_602, objects: 18 }) : usage({ referenced_bytes: 0 }),
    )
    const scope = effectScope()
    const reach = scope.run(() => useReachableUsage())!
    await reach.load()

    expect(aruna.getBucketUsage.mock.calls).toEqual([['bakrep', null], ['ws-run', null], ['raw', 'n2']])
    const lab = reach.groups.value.find((group) => group.groupId === 'g1')!
    expect(lab).toMatchObject({ stored: 200, referenced: 10_294_602, objects: 38, buckets: 3, copies: 5, missing: true, error: null })
    expect(reach.groups.value.find((group) => group.groupId === 'g2')).toMatchObject({ error: 'no node answered', buckets: 0 })
    expect(reach.total.value).toMatchObject({ stored: 200, referenced: 10_294_602, buckets: 3 })
    expect(reach.listedAll.value).toBe(false)
    scope.stop()
  })

  it('asks each bucket once more, not once per refresh, when refreshes come while it counts', async () => {
    let release: () => void = () => {}
    aruna.myGroups.value = [{ id: 'g1', name: 'Genome Lab' }]
    aruna.searchBuckets.mockReset().mockResolvedValue(page([hit('raw', 'n1')]))
    aruna.getBucketUsage.mockReset().mockImplementation(() => new Promise((resolve) => (release = () => resolve(usage()))))
    const scope = effectScope()
    const reach = scope.run(() => useReachableUsage())!
    const first = reach.load()
    await vi.waitFor(() => expect(aruna.getBucketUsage).toHaveBeenCalledTimes(1))
    void reach.load()
    void reach.load(true)
    void reach.load(true)
    release()
    await first
    await vi.waitFor(() => expect(aruna.getBucketUsage).toHaveBeenCalledTimes(2))
    release()
    await vi.waitFor(() => expect(reach.loading.value).toBe(false))

    expect(aruna.getBucketUsage).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('reads at most four bucket usages at once across all groups', async () => {
    aruna.myGroups.value = Array.from({ length: 5 }, (_, index) => ({ id: `g${index}`, name: `Lab ${index}` }))
    aruna.searchBuckets.mockReset().mockImplementation(async (_q: string, options: { groupId: string }) =>
      page(Array.from({ length: 4 }, (_, index) => ({ ...hit(`b${index}`, 'n1'), group_id: options.groupId }))))
    let open = 0
    let most = 0
    aruna.getBucketUsage.mockReset().mockImplementation(async () => {
      most = Math.max(most, ++open)
      for (let tick = 0; tick < 5; tick++) await Promise.resolve()
      open--
      return usage()
    })
    const scope = effectScope()
    const reach = scope.run(() => useReachableUsage())!
    await reach.load(true)

    expect(aruna.getBucketUsage).toHaveBeenCalledTimes(20)
    expect(most).toBe(4)
    scope.stop()
  })
})
