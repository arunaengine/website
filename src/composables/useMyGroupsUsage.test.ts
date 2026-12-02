import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UsageResponse } from '@/lib/api'
import type { GroupUsageEntry } from './useMyGroupsUsage'

const aruna = vi.hoisted(() => ({
  myGroups: { value: [] as Array<{ id: string; name: string }> },
  getGroupUsage: vi.fn<(groupId: string) => Promise<UsageResponse>>(),
  sessionEpoch: null as unknown as { value: number },
}))
// A real ref, so the composable sees a session change.
aruna.sessionEpoch = (await import('vue')).ref(1)
vi.mock('@/composables/useAruna', () => ({ useAruna: () => aruna }))

const { aggregateGroupUsage, useMyGroupsUsage } = await import('./useMyGroupsUsage')

function entry(overrides: Partial<GroupUsageEntry> = {}): GroupUsageEntry {
  return {
    groupId: 'group-1',
    name: 'Research group',
    status: 'ready',
    quota: { quota_bytes: 1_000, ceiling_bytes: 2_000, warn_threshold_percent: 80, warning: false },
    usedBytes: 100,
    referencedBytes: 10,
    datasetCount: 2,
    profileCount: 1,
    processRunCount: 3,
    buckets: 4,
    objects: 5,
    ...overrides,
  }
}

function usage(overrides: Partial<UsageResponse> = {}): UsageResponse {
  return {
    buckets: 1,
    objects: 2,
    stored_blobs: 3,
    stored_bytes: 999,
    logical_bytes: 4,
    referenced_bytes: 5,
    realm: {
      buckets: 7,
      objects: 8,
      stored_blobs: 3,
      stored_bytes: 999,
      logical_bytes: 100,
      referenced_bytes: 5,
    },
    dataset_count: 1,
    profile_count: 1,
    process_run_count: 1,
    ...overrides,
  }
}

beforeEach(() => {
  aruna.getGroupUsage.mockReset()
})

describe('my groups aggregate', () => {
  it('sums the counts of every membership', () => {
    const totals = aggregateGroupUsage([
      entry(),
      entry({ groupId: 'group-2', name: 'Ocean lab', usedBytes: 400, datasetCount: 8, buckets: 1, objects: 6 }),
    ])

    expect(totals.groups).toBe(2)
    expect(totals.datasets).toBe(10)
    expect(totals.buckets).toBe(5)
    expect(totals.objects).toBe(11)
    expect(totals.usedBytes).toBe(500)
    expect(totals.failed).toEqual([])
  })

  it('reports the worst quota state across the memberships', () => {
    const totals = aggregateGroupUsage([
      entry(),
      entry({
        groupId: 'group-2',
        name: 'Ocean lab',
        usedBytes: 2_500,
        quota: { quota_bytes: 1_000, ceiling_bytes: 2_000, warn_threshold_percent: 80, warning: true },
      }),
    ])

    expect(totals.worstState).toBe('over-ceiling')
  })

  it('answers unknown instead of zero when a group could not be read', () => {
    const totals = aggregateGroupUsage([
      entry(),
      entry({ groupId: 'group-2', name: 'Ocean lab', status: 'error', error: 'boom' }),
    ])

    expect(totals.datasets).toBeNull()
    expect(totals.buckets).toBeNull()
    expect(totals.objects).toBeNull()
    expect(totals.usedBytes).toBeNull()
    // The unread group may hold the worst state, so no badge is claimed.
    expect(totals.worstState).toBeNull()
    expect(totals.failed).toEqual(['Ocean lab'])
  })

  it('keeps an unreported purpose count out of the dataset total only', () => {
    const totals = aggregateGroupUsage([entry(), entry({ groupId: 'group-2', datasetCount: null })])

    expect(totals.datasets).toBeNull()
    expect(totals.buckets).toBe(8)
    expect(totals.usedBytes).toBe(200)
  })
})

describe('shared my groups usage', () => {
  it('counts logical bytes and never the physical ones', async () => {
    aruna.myGroups.value = [{ id: 'physical-1', name: 'Genomics' }]
    aruna.getGroupUsage.mockResolvedValue(usage())
    const { aggregate, load } = useMyGroupsUsage()

    await load()

    expect(aggregate.value.usedBytes).toBe(100)
    expect(aggregate.value.buckets).toBe(7)
    expect(aggregate.value.objects).toBe(8)
    expect(JSON.stringify(aggregate.value)).not.toContain('999')
    expect(Object.keys(aggregate.value)).not.toContain('storedBytes')
  })

  it('sums the referenced bytes and says whether every group reported them for the realm', async () => {
    aruna.myGroups.value = [
      { id: 'ref-1', name: 'Alpha' },
      { id: 'ref-2', name: 'Beta' },
    ]
    aruna.getGroupUsage.mockResolvedValue(usage())
    const { aggregate, refresh } = useMyGroupsUsage()

    await refresh()
    expect(aggregate.value.referencedBytes).toBe(10)
    expect(aggregate.value.referencedComplete).toBe(true)

    // An older node reports only its own share, so the sum is a lower bound.
    aruna.getGroupUsage.mockImplementation(async (groupId) => (groupId === 'ref-2' ? usage({ realm: undefined }) : usage()))
    await refresh()
    expect(aggregate.value.referencedBytes).toBe(10)
    expect(aggregate.value.referencedComplete).toBe(false)
  })

  it('leaves the referenced bytes unknown while a group could not be read', () => {
    const totals = aggregateGroupUsage([entry(), entry({ groupId: 'group-2', name: 'Ocean lab', status: 'error' })])
    expect(totals.referencedBytes).toBeNull()
    expect(totals.referencedComplete).toBe(false)
  })

  it('counts what the quota charges, replicas included', async () => {
    aruna.myGroups.value = [{ id: 'charged-1', name: 'Charged' }]
    const quota = { quota_bytes: 100, ceiling_bytes: 110, warn_threshold_percent: 80, warning: true, used_bytes: 95 }
    aruna.getGroupUsage.mockResolvedValue(usage({ realm: { buckets: 1, objects: 1, logical_bytes: 60, referenced_bytes: 0 }, quota }))
    const { aggregate, entries, load } = useMyGroupsUsage()

    await load()

    expect(entries.value[0]?.usedBytes).toBe(95)
    expect(aggregate.value.usedBytes).toBe(95)
    expect(aggregate.value.worstState).toBe('warning')
  })

  it('serves concurrent consumers from one round of requests', async () => {
    aruna.myGroups.value = [
      { id: 'shared-1', name: 'Alpha' },
      { id: 'shared-2', name: 'Beta' },
    ]
    aruna.getGroupUsage.mockResolvedValue(usage())
    const { load } = useMyGroupsUsage()

    await Promise.all([load(), load()])
    await load()

    expect(aruna.getGroupUsage).toHaveBeenCalledTimes(2)
  })
})

describe('group usage across accounts', () => {
  it('drops the totals of the last account at once and ignores its late answers', async () => {
    const { useMyGroupsUsage: shared } = await import('./useMyGroupsUsage')
    const usageState = shared()
    let answer!: (value: UsageResponse) => void
    aruna.myGroups.value = [{ id: 'g-a', name: 'Account A group' }]
    aruna.getGroupUsage.mockReset().mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const loading = usageState.refresh()
    expect(usageState.entries.value.map((entry) => entry.groupId)).toEqual(['g-a'])

    aruna.myGroups.value = []
    aruna.sessionEpoch.value++
    expect(usageState.entries.value).toEqual([])
    expect(usageState.aggregate.value.processRuns).toBe(0)

    answer(usage({ process_run_count: 4 }))
    await loading
    expect(usageState.entries.value).toEqual([])
    expect(usageState.aggregate.value.processRuns).toBe(0)
  })
})

describe('group usage after a change elsewhere', () => {
  it('reads the figures again once someone looked at them, and only then', async () => {
    const { emitPortalEvent, PORTAL_EVENT_DELAY_MS } = await import('./usePortalEvents')
    vi.useFakeTimers()
    try {
      aruna.sessionEpoch.value++
      aruna.myGroups.value = [{ id: 'group-live', name: 'Live group' }]
      aruna.getGroupUsage.mockResolvedValue(usage())

      emitPortalEvent('objects')
      await vi.advanceTimersByTimeAsync(PORTAL_EVENT_DELAY_MS)
      expect(aruna.getGroupUsage).not.toHaveBeenCalled()

      const shared = useMyGroupsUsage()
      await shared.load()
      expect(aruna.getGroupUsage).toHaveBeenCalledTimes(1)

      aruna.getGroupUsage.mockResolvedValue(usage({ dataset_count: 9 }))
      emitPortalEvent(['objects', 'usage'])
      emitPortalEvent('datasets')
      await vi.advanceTimersByTimeAsync(PORTAL_EVENT_DELAY_MS)
      await vi.waitFor(() => expect(shared.entries.value[0]?.datasetCount).toBe(9))
      expect(aruna.getGroupUsage).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
