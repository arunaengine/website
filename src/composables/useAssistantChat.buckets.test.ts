// The bucket names an answer may link are read over REST; opening the assistant opens no S3 session.
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

const s3 = vi.hoisted(() => ({ hasActiveKey: { value: false }, ensureSession: vi.fn(async () => {}) }))
const search = vi.hoisted(() => ({ searchBuckets: vi.fn() }))

vi.mock('@/composables/useS3', () => ({ useS3: () => s3, s3ErrorMessage: (err: unknown) => String(err) }))
vi.mock('@/composables/aruna/search', async (actual) => ({ ...(await actual<object>()), searchBuckets: search.searchBuckets }))
vi.mock('@/composables/useGroupSelection', () => ({ activeGroupId: ref('g1') }))

vi.stubGlobal('window', {
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {}, length: 0, key: () => null },
})

const { ensureKnownBuckets } = await import('@/composables/useAssistantChat')
const { isKnownBucket } = await import('@/lib/knownBuckets')

describe('the bucket names an answer may link', () => {
  it('come from the REST bucket search of the group, every page, with no S3 session', async () => {
    search.searchBuckets
      .mockResolvedValueOnce({ hits: [{ bucket: 'reads', node_id: 'node-2', group_id: 'g1' }], nodes_failed: 0, next_cursor: 'c2' })
      .mockResolvedValueOnce({ hits: [{ bucket: 'tables', node_id: 'node-3', group_id: 'g1' }], nodes_failed: 0, next_cursor: null })

    ensureKnownBuckets()
    await vi.waitFor(() => expect(isKnownBucket('tables')).toBe(true))

    expect(isKnownBucket('reads')).toBe(true)
    expect(search.searchBuckets.mock.calls.map((call) => call[1])).toEqual([
      expect.objectContaining({ groupId: 'g1', cursor: undefined }),
      expect.objectContaining({ groupId: 'g1', cursor: 'c2' }),
    ])
    expect(s3.ensureSession).not.toHaveBeenCalled()
  })
})
