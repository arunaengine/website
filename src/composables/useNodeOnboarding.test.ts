import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ apiRequest: vi.fn() }))
vi.mock('@/lib/api', async (actual) => ({ ...(await actual<object>()), apiRequest: api.apiRequest }))
vi.mock('@/composables/useAruna', () => ({
  useAruna: () => ({ apiBaseUrl: ref('https://node.test/api/v1'), authToken: ref('t'), realmInfo: ref(null), loadInfo: vi.fn() }),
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
