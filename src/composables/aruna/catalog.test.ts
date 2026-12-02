import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn() }))
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiRequest: mocks.apiRequest,
}))

const state = await import('./state')
await import('./catalog')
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
