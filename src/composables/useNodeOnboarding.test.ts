import { ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'

const api = vi.hoisted(() => ({ apiRequest: vi.fn() }))
vi.mock('@/lib/api', async (actual) => ({ ...(await actual<object>()), apiRequest: api.apiRequest }))
const realmInfo = ref<{ nodes: object[] } | null>(null)
vi.mock('@/composables/useAruna', () => ({
  useAruna: () => ({ apiBaseUrl: ref('https://node.test/api/v1'), authToken: ref('t'), realmInfo, loadInfo: vi.fn() }),
}))

const { useNodeOnboarding } = await import('./useNodeOnboarding')

const secret = (id: string) => ({ enrollment_id: id, mode: 'Server', expires_at: 10, claimed_node_id: null })

describe('onboarding secrets', () => {
  beforeEach(() => api.apiRequest.mockReset())

  it('lists every page of the outstanding secrets', async () => {
    api.apiRequest
      .mockResolvedValueOnce({ secrets: [secret('e1')], next_cursor: 'c2' })
      .mockResolvedValueOnce({ secrets: [secret('e2')], next_cursor: null })
    const onboarding = useNodeOnboarding()

    await onboarding.refreshSecrets()

    expect(onboarding.secrets.value.map((entry) => entry.enrollment_id)).toEqual(['e1', 'e2'])
    expect(api.apiRequest.mock.calls.map((call) => call[1].query.cursor)).toEqual([undefined, 'c2'])
  })

  it('takes the enrollment id the node names for a new secret', async () => {
    api.apiRequest.mockImplementation(async (_path: string, options?: { method?: string }) =>
      options?.method === 'POST'
        ? { onboarding_secret: 's', enrollment_id: 'e-new', mode: 'Server', expires_at: 20, enroll_url: null }
        : { secrets: [secret('e-other')], next_cursor: null })
    const onboarding = useNodeOnboarding()

    const made = await onboarding.mint({ mode: 'Server' } as never)

    expect(made.enrollmentId).toBe('e-new')
  })
})

describe('the watch on one enrollment', () => {
  const other = { node_id: 'other', kind: 'server', connection_status: 'connected', present: true }
  let claims: () => unknown

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', globalThis)
    realmInfo.value = { nodes: [other] }
    claims = () => ({ status: 'pending', claimed_node_id: null })
    api.apiRequest.mockReset().mockImplementation(async (path: string) =>
      path.endsWith('/secrets') ? { secrets: [], next_cursor: null } : claims())
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function watched(id: string | null) {
    const onboarding = useNodeOnboarding()
    ;(onboarding.startWatch as (id: string | null, ...rest: unknown[]) => void)(id, 0, [])
    await vi.advanceTimersByTimeAsync(0)
    return onboarding
  }

  it('follows the node its own record names, not another one that joined', async () => {
    const onboarding = await watched('e1')
    expect(api.apiRequest.mock.calls[0]![0]).toBe('/access/onboarding/secrets/e1/status')
    expect(onboarding.watch.value).toMatchObject({ phase: 'waiting-claim', claimedBy: null })

    claims = () => ({ status: 'claimed', claimed_node_id: 'mine' })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(onboarding.watch.value).toMatchObject({ phase: 'waiting-presence', claimedBy: 'mine' })

    realmInfo.value = { nodes: [other, { ...other, node_id: 'mine' }] }
    await vi.advanceTimersByTimeAsync(5_000)
    expect(onboarding.watch.value).toMatchObject({ phase: 'connected', claimedBy: 'mine' })
    onboarding.stopWatch()
  })

  it('ends unconfirmed when the record is gone or has no id, and keeps waiting on an error', async () => {
    claims = () => { throw new ApiError(502, 'relay failed') }
    const onboarding = await watched('e1')
    expect(onboarding.watch.value).toMatchObject({ phase: 'waiting-claim', lastError: 'relay failed' })
    claims = () => { throw new ApiError(404, 'Not found') }
    await vi.advanceTimersByTimeAsync(5_000)
    expect(onboarding.watch.value).toMatchObject({ phase: 'unconfirmed', claimedBy: null, lastError: null })

    expect((await watched(null)).watch.value).toMatchObject({ phase: 'unconfirmed', claimedBy: null })
  })

  it('takes no secret of somebody else for the new one on a node that names none', async () => {
    let listed: object[] = []
    api.apiRequest.mockImplementation(async (_path: string, options?: { method?: string }) => {
      if (options?.method !== 'POST') return { secrets: listed, next_cursor: null }
      listed = [secret('foreign')]
      return { onboarding_secret: 's', mode: 'Server', expires_at: 20 }
    })
    expect((await useNodeOnboarding().mint({ mode: 'Server' } as never)).enrollmentId).toBeNull()
  })
})
