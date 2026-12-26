import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn() }))
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiRequest: mocks.apiRequest,
}))

const state = await import('./state')
const { listMetadataPage } = await import('./catalog')
const { emitPortalEvent, PORTAL_EVENT_DELAY_MS } = await import('../usePortalEvents')

const paths = () => mocks.apiRequest.mock.calls.map(([path, init]) => `${path} ${JSON.stringify((init as { query?: object }).query ?? {})}`)

beforeEach(() => {
  vi.useFakeTimers()
  mocks.apiRequest.mockReset().mockResolvedValue({ documents: [], offset: 0, limit: 100, total_returned: 0 })
  state.bootstrapped.value = false
  state.authToken.value = ''
})

afterEach(() => vi.useRealTimers())

describe('the catalog after a change elsewhere', () => {
  it('reads nothing for a visitor or a session still starting', async () => {
    emitPortalEvent(['datasets', 'profiles'])
    await vi.advanceTimersByTimeAsync(PORTAL_EVENT_DELAY_MS)
    state.bootstrapped.value = true
    emitPortalEvent('profiles')
    await vi.advanceTimersByTimeAsync(PORTAL_EVENT_DELAY_MS)

    expect(mocks.apiRequest).not.toHaveBeenCalled()
  })

  it('reads the profiles again on a profile signal, and the catalog window too on a Dataset signal', async () => {
    state.bootstrapped.value = true
    state.authToken.value = 'token'

    emitPortalEvent('profiles')
    await vi.advanceTimersByTimeAsync(PORTAL_EVENT_DELAY_MS)
    expect(paths()).toEqual(['/metadata {"include":"summary","limit":100,"path_prefix":"profiles/","offset":0}'])

    mocks.apiRequest.mockClear()
    emitPortalEvent(['datasets', 'usage'])
    emitPortalEvent('profiles')
    await vi.advanceTimersByTimeAsync(PORTAL_EVENT_DELAY_MS)
    expect(paths()).toEqual([
      '/metadata {"include":"summary","limit":48,"offset":0}',
      '/metadata {"include":"summary","limit":100,"path_prefix":"profiles/","offset":0}',
    ])
  })
})

describe('a page of the catalog', () => {
  const page = (ids: string[], limit: number, next_cursor?: string) => ({
    documents: ids.map((document_id) => ({ document_id })), offset: 0, limit, total_returned: ids.length, next_cursor,
  })

  it('is filled up while the node names a next one, as a short page counts as the last', async () => {
    mocks.apiRequest
      .mockResolvedValueOnce({ ...page(['a'], 3, 'created.a'), total_estimate: 9 })
      .mockResolvedValueOnce(page([], 2, 'created.k'))
      .mockResolvedValueOnce(page(['m', 'n'], 2, 'created.n'))
    const filled = await listMetadataPage({ group_id: 'G1', limit: 3, offset: 6 })

    expect(filled.documents.map((entry) => entry.document_id)).toEqual(['a', 'm', 'n'])
    expect(filled).toMatchObject({ limit: 3, offset: 0, total_returned: 3, total_estimate: 9 })
    expect(paths()).toEqual([
      '/metadata {"group_id":"G1","limit":3,"offset":6}',
      '/metadata {"group_id":"G1","limit":2,"cursor":"created.a"}',
      '/metadata {"group_id":"G1","limit":2,"cursor":"created.k"}',
    ])
  })

  it('stays as it is when the node names no next one', async () => {
    mocks.apiRequest.mockResolvedValueOnce(page(['a'], 3))
    expect((await listMetadataPage({ limit: 3 })).documents).toHaveLength(1)
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1)
  })
})
