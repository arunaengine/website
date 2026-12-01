import { effectScope, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { BucketSearchHit, UsageTotals } from '@/lib/api'

const aruna = vi.hoisted(() => ({ sessionEpoch: { value: 1 }, searchBuckets: vi.fn() }))
vi.mock('@/composables/useAruna', () => ({ useAruna: () => aruna }))

const { countText, distinctHolders, listBuckets, lookupBuckets, useRealmBucketCount } = await import('./useBucketCount')

const hit = (bucket: string, node: string, group = 'g1', set?: string): BucketSearchHit => ({
  arn: `${node}/${bucket}`, bucket, node_id: node, group_id: group, created_at: '', set_id: set ?? null,
})

describe('bucket counts', () => {
  it('lists every page of a group and says whether every node answered', async () => {
    aruna.searchBuckets
      .mockResolvedValueOnce({ hits: [hit('a', 'n1'), hit('x', 'n1', 'g2')], nodes_queried: 2, nodes_failed: 0, failed_nodes: [], next_cursor: 'c1' })
      .mockResolvedValueOnce({ hits: [hit('b', 'n2')], nodes_queried: 2, nodes_failed: 1, failed_nodes: ['n3'] })
    const listing = await listBuckets(aruna.searchBuckets, 'g1', () => true)

    expect(listing.hits.map((entry) => entry.bucket)).toEqual(['a', 'b'])
    expect(listing.complete).toBe(false)
    expect(listing.failed).toEqual(['n3'])
    expect(aruna.searchBuckets).toHaveBeenLastCalledWith('', { limit: 50, groupId: 'g1', cursor: 'c1' })
  })

  it('reads every page however many there are, and stops on a repeated cursor', async () => {
    aruna.searchBuckets.mockReset()
    for (let page = 0; page < 25; page++) aruna.searchBuckets.mockResolvedValueOnce({ hits: [hit(`b${page}`, 'n1')], nodes_queried: 1, nodes_failed: 0, failed_nodes: [], next_cursor: page < 24 ? `c${page}` : null })
    const all = await listBuckets(aruna.searchBuckets, undefined, () => true)
    expect(all.hits).toHaveLength(25)
    expect(all.complete).toBe(true)

    aruna.searchBuckets.mockReset().mockResolvedValue({ hits: [hit('a', 'n1')], nodes_queried: 1, nodes_failed: 0, failed_nodes: [], next_cursor: 'same' })
    const looped = await listBuckets(aruna.searchBuckets, undefined, () => true)
    expect(looped.complete).toBe(false)
    expect(aruna.searchBuckets).toHaveBeenCalledTimes(2)
  })

  it('corrects the realm total by the distributed buckets it can list', async () => {
    aruna.searchBuckets.mockReset().mockResolvedValue({
      hits: [hit('bakrep', 'n1', 'g1', 's1'), hit('bakrep', 'n2', 'g1', 's1'), hit('bakrep', 'n3', 'g1', 's1'), hit('raw', 'n1'), hit('notes', 'n2')],
      nodes_queried: 3, nodes_failed: 0, failed_nodes: [],
    })
    const totals = ref<UsageTotals>({ buckets: 5, objects: 0, logical_bytes: 0, referenced_bytes: 0 })
    const scope = effectScope()
    const counted = scope.run(() => useRealmBucketCount(totals))!
    await vi.waitFor(() => expect(counted.value).toEqual({ count: 3, exact: true }))

    totals.value = { ...totals.value, buckets: 6 }
    expect(counted.value).toEqual({ count: 4, exact: false })
    scope.stop()
  })

  it('takes the node\'s distinct count as exact and lists nothing for it', async () => {
    aruna.searchBuckets.mockReset()
    aruna.sessionEpoch.value += 1
    const totals = ref<UsageTotals>({ buckets: 5, distinct_buckets: 3, objects: 0, logical_bytes: 0, referenced_bytes: 0 })
    const scope = effectScope()
    const counted = scope.run(() => useRealmBucketCount(totals))!

    expect(counted.value).toEqual({ count: 3, exact: true })
    expect(aruna.searchBuckets).not.toHaveBeenCalled()
    scope.stop()
  })
})

describe('bucket count text', () => {
  it('reads an upper bound as up to and an exact count as the number', () => {
    expect(countText({ count: 15, exact: false }, String)).toBe('up to 15')
    expect(countText({ count: 14, exact: true }, String)).toBe('14')
  })
})

describe('exact bucket lookup', () => {
  it('keeps the nodes that did not answer on any page', async () => {
    const search = vi.fn()
      .mockResolvedValueOnce({ hits: [hit('reef', 'n1'), hit('reef-old', 'n1')], nodes_queried: 3, nodes_failed: 1, failed_nodes: ['n3'], next_cursor: 'c1' })
      .mockResolvedValueOnce({ hits: [hit('reef', 'n2')], nodes_queried: 3, nodes_failed: 0, failed_nodes: [] })

    const found = await lookupBuckets(search, 'reef', { groupId: 'g1' })

    expect(found.hits.map((entry) => entry.node_id)).toEqual(['n1', 'n2'])
    expect(found.complete).toBe(false)
    expect(found.failed).toEqual(['n3'])
  })

  it('calls a list whose cursor repeats incomplete', async () => {
    const search = vi.fn()
      .mockResolvedValueOnce({ hits: [hit('reef', 'n1')], nodes_queried: 1, nodes_failed: 0, failed_nodes: [], next_cursor: 'c1' })
      .mockResolvedValueOnce({ hits: [], nodes_queried: 1, nodes_failed: 0, failed_nodes: [], next_cursor: 'c2' })
      .mockResolvedValueOnce({ hits: [], nodes_queried: 1, nodes_failed: 0, failed_nodes: [], next_cursor: 'c1' })

    const found = await lookupBuckets(search, 'reef')

    expect(search).toHaveBeenCalledTimes(3)
    expect(found.complete).toBe(false)
  })

  it('answers complete when every node answered every page', async () => {
    const search = vi.fn().mockResolvedValueOnce({ hits: [hit('reef', 'n1')], nodes_queried: 1, nodes_failed: 0, failed_nodes: [] })

    expect(await lookupBuckets(search, 'reef')).toEqual({ hits: [hit('reef', 'n1')], complete: true, failed: [] })
  })
})

describe('distinct bucket holders', () => {
  const local = (node: string) => node === 'n-local'

  it('names a distributed bucket once, on the connected node when it is a member', () => {
    const holders = distinctHolders([hit('reef', 'n2', 'g1', 's1'), hit('reef', 'n-local', 'g1', 's1'), hit('reef', 'n3', 'g1', 's1')], local)

    expect(holders.map((entry) => entry.node_id)).toEqual(['n-local'])
  })

  it('keeps two ordinary buckets of one name apart', () => {
    const holders = distinctHolders([hit('reef', 'n-local'), hit('reef', 'n2'), hit('reef', 'n3', 'g1', 's1')], local)

    expect(holders.map((entry) => entry.node_id)).toEqual(['n-local', 'n2', 'n3'])
  })
})
