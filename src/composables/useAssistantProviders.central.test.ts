import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { CentralAssistant } from '@/lib/api'

const own = {
  provider_id: '01JCNCTR0123456789ABCDEFGH',
  kind: 'openai' as const,
  label: 'My OpenAI key',
  models: [{ id: 'gpt-5' }],
  status: 'ready' as const,
  created_at: '2026-01-01T00:00:00Z',
}
const setup: CentralAssistant = {
  kind: 'openai_compatible',
  label: 'Realm assistant',
  models: [{ id: 'deepseek-v4.1' }],
  default_model: 'deepseek-v4.1',
  daily_limit: 50,
  used_today: 12,
  resets_at: '2026-11-03T00:00:00Z',
}
const getCentralAssistant = vi.fn(async (): Promise<CentralAssistant | null> => setup)
const listAssistantProviders = vi.fn(async () => ({ providers: [own] }))

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listAssistantProviders,
  getCentralAssistant,
}))
vi.mock('./useUserVault', () => ({
  useUserVault: () => ({ state: ref('locked'), providers: ref([]), load: vi.fn(async () => {}) }),
}))

const { apiBaseUrl, authToken, sessionEpoch, userInfo } = await import('./aruna/state')
const { useAssistantProviders } = await import('./useAssistantProviders')

function ids() {
  return useAssistantProviders().providers.value.map((provider) => provider.provider_id)
}

// A tab's session storage; CI runs on a Node without one, so each test brings its own.
let stored = new Map<string, string>()
const storage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
}

beforeEach(() => {
  stored = new Map()
  vi.stubGlobal('sessionStorage', storage)
  authToken.value = 'token'
  userInfo.value = { user: { user_id: `user-${Math.random()}` } } as unknown as typeof userInfo.value
  getCentralAssistant.mockClear()
})

describe('central assistant entry', () => {
  it('comes first when an admin set it up', async () => {
    await useAssistantProviders().load()

    expect(ids()).toEqual(['central', own.provider_id])
    expect(useAssistantProviders().central.value?.used_today).toBe(12)
  })

  it('is absent without a setup', async () => {
    getCentralAssistant.mockResolvedValueOnce(null)

    await useAssistantProviders().load()

    expect(ids()).toEqual([own.provider_id])
  })

  it('is asked once while it is absent, and again once it was set up here', async () => {
    getCentralAssistant.mockResolvedValueOnce(null)
    const providers = useAssistantProviders()
    await providers.load()
    await providers.load()
    expect(getCentralAssistant).toHaveBeenCalledTimes(1)

    await providers.centralChanged()
    expect(getCentralAssistant).toHaveBeenCalledTimes(2)
    expect(ids()).toEqual(['central', own.provider_id])
  })

  it('stays hidden until the admin allows a model', async () => {
    getCentralAssistant.mockResolvedValueOnce({ ...setup, models: [] })

    await useAssistantProviders().load()

    expect(ids()).toEqual([own.provider_id])
  })

  it('marks the realm assistant unreachable instead of absent', async () => {
    const providers = useAssistantProviders()
    getCentralAssistant.mockRejectedValueOnce(new Error('503'))

    await providers.load()

    expect(ids()).toEqual(['central', own.provider_id])
    expect(providers.ready.value.map((provider) => provider.provider_id)).toEqual([own.provider_id])
    expect(providers.centralUnavailable.value).toBe(true)
    await providers.refreshCentral()
    expect(providers.centralUnavailable.value).toBe(false)
    expect(providers.ready.value[0]?.provider_id).toBe('central')
  })

  it('keeps the realm assistant state when the own list fails too', async () => {
    const providers = useAssistantProviders()
    listAssistantProviders.mockRejectedValueOnce(new Error('503'))
    getCentralAssistant.mockRejectedValueOnce(new Error('503'))

    await providers.load()

    expect(ids()).toEqual(['central'])
    expect(providers.centralUnavailable.value).toBe(true)
    expect(providers.error.value).toBeTruthy()
  })

  it('lists the realm assistant when only the own list fails', async () => {
    const providers = useAssistantProviders()
    listAssistantProviders.mockRejectedValueOnce(new Error('503'))

    await providers.load()

    expect(ids()).toEqual(['central'])
    expect(providers.ready.value[0]?.provider_id).toBe('central')
  })

  it('reads the usage again after a turn', async () => {
    const providers = useAssistantProviders()
    await providers.load()
    getCentralAssistant.mockResolvedValueOnce({ ...setup, used_today: 13 })

    await providers.refreshCentral()

    expect(providers.central.value?.used_today).toBe(13)
  })
})

describe('an unconfigured realm assistant', () => {
  it('is asked once per tab session, also after the page loads again', async () => {
    getCentralAssistant.mockResolvedValueOnce(null)
    await useAssistantProviders().load()
    expect(getCentralAssistant).toHaveBeenCalledTimes(1)

    // A page load starts with fresh modules but the same tab storage, node and account.
    const user = userInfo.value
    vi.resetModules()
    const state = await import('./aruna/state')
    const loaded = await import('./useAssistantProviders')
    state.apiBaseUrl.value = apiBaseUrl.value
    state.authToken.value = 'token'
    state.userInfo.value = user
    await nextTick()
    await loaded.useAssistantProviders().load()

    expect(getCentralAssistant).toHaveBeenCalledTimes(1)
    expect(loaded.useAssistantProviders().providers.value.map((provider) => provider.provider_id)).toEqual([own.provider_id])
  })

  it('is asked again by another account or a new session', async () => {
    getCentralAssistant.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(null)
    await useAssistantProviders().load()
    userInfo.value = { user: { user_id: 'someone-else' } } as unknown as typeof userInfo.value
    await nextTick()
    await useAssistantProviders().load()
    expect(getCentralAssistant).toHaveBeenCalledTimes(2)

    sessionEpoch.value++
    await useAssistantProviders().load()
    expect(getCentralAssistant).toHaveBeenCalledTimes(3)
  })

  it('is asked again once it was set up or removed here', async () => {
    getCentralAssistant.mockResolvedValueOnce(null)
    const providers = useAssistantProviders()
    await providers.load()
    expect([...stored.values()]).toHaveLength(1)

    await providers.centralChanged()

    expect(stored.size).toBe(0)
    expect(getCentralAssistant).toHaveBeenCalledTimes(2)
    expect(ids()).toEqual(['central', own.provider_id])
  })

  it('still loads when the tab storage is blocked', async () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    })
    getCentralAssistant.mockResolvedValueOnce(null)

    await useAssistantProviders().load()

    expect(ids()).toEqual([own.provider_id])
  })
})
