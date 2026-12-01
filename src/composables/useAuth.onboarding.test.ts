import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const authToken = ref('')
const apiBaseUrl = ref('https://api.test')
const sessionEpoch = ref(0)
const currentUser = ref<{ id: string } | null>(null)
const isRealmAdmin = ref(false)
const setAuthToken = vi.fn((token: string) => {
  authToken.value = token
  sessionEpoch.value++
})
const refresh = vi.fn(async () => {
  currentUser.value = authToken.value ? { id: 'a1@R' } : null
})

vi.mock('./useAruna', () => ({
  useAruna: () => ({
    apiBaseUrl,
    sessionEpoch,
    realmInfo: ref(null),
    authToken,
    authError: ref(null),
    currentUser,
    isRealmAdmin,
    setAuthToken,
    refresh,
  }),
}))

const { loadPortalConfig } = await import('@/lib/config')
const { accountMatch, useAuth } = await import('./useAuth')

const ISSUER = 'https://idp.test'
const ID_TOKEN = 'h.e30.s'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

interface Call {
  path: string
  bearer: string
  body: unknown
}

let storage: Map<string, string>
let calls: Call[]
let register: () => Response

// A callback of a sign-in that started with the given secret and target.
async function setup(stored: Record<string, string>) {
  vi.stubGlobal('fetch', vi.fn(async () => json({})))
  await loadPortalConfig()
  storage = new Map(Object.entries({ 'aruna.oidc.state': 's1', 'aruna.oidc.verifier': 'v1', ...stored }))
  vi.stubGlobal('window', {
    location: { origin: 'https://portal.test', assign: vi.fn() },
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  })
  const discoveryUrl = `${ISSUER}/${Math.random()}/.well-known/openid-configuration`
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/system/realm')) {
      return json({ oidc_providers: [{ audience: 'portal', issuer: ISSUER, discovery_url: discoveryUrl }] })
    }
    if (String(input) === discoveryUrl) {
      return json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/auth`, token_endpoint: `${ISSUER}/token` })
    }
    if (String(input) === `${ISSUER}/token`) return json({ access_token: 'access-1', id_token: ID_TOKEN, token_type: 'Bearer' })
    const bearer = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '') ?? ''
    calls.push({ path: url.pathname, bearer, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.pathname === '/access/users/register') return register()
    if (url.pathname === '/access/token') return json({ token: 'realm-token' })
    return json({ error: 'unexpected' }, 500)
  }))
}

const complete = () => useAuth().completeSignIn(new URLSearchParams({ state: 's1', code: 'c1' }))

beforeEach(() => {
  calls = []
  authToken.value = ''
  currentUser.value = null
  isRealmAdmin.value = false
  register = () => json({ id: 'a1@R', name: 'Ada' }, 201)
})

afterEach(async () => {
  await useAuth().signOut()
  accountMatch.value = null
  vi.unstubAllGlobals()
})

describe('a first-admin sign-in', () => {
  it('sends the secret and the access token with the ID token as bearer', async () => {
    await setup({ 'aruna.oidc.onboardingSecret': 'secret-1', 'aruna.oidc.redirect': '/app/settings' })
    isRealmAdmin.value = true
    await expect(complete()).resolves.toBe('/app/settings')
    const [registered] = calls
    expect(registered.path).toBe('/access/users/register')
    expect(registered.bearer).toBe(ID_TOKEN)
    expect(registered.body).toEqual({ onboarding_secret: 'secret-1', access_token: 'access-1' })
    expect(useAuth().stage.value).toBe('done')
  })

  it('sends the access token on an ordinary registration', async () => {
    await setup({})
    await expect(complete()).resolves.toBe('/app')
    expect(calls[0].body).toEqual({ access_token: 'access-1' })
  })

  it('reports a sign-in that did not claim the administrator role', async () => {
    await setup({ 'aruna.oidc.onboardingSecret': 'secret-1', 'aruna.oidc.redirect': '/app/settings' })
    const auth = useAuth()
    await expect(complete()).resolves.toBeNull()
    expect(auth.stage.value).toBe('error')
    expect(auth.stageError.value).toContain('signed in as an ordinary user')
    expect(authToken.value).toBe('realm-token')
  })

  it.each([
    [409, 'account_match'],
    [500, 'internal'],
  ])('names a refused claim (%i) instead of offering an account match', async (status, code) => {
    await setup({ 'aruna.oidc.onboardingSecret': 'secret-1' })
    register = () => json({ error: 'refused here', code }, status)
    const auth = useAuth()
    await expect(complete()).rejects.toThrow()
    expect(auth.stage.value).toBe('error')
    expect(auth.stageError.value).toBe(`Claiming the administrator role failed (${status}): refused here`)
    expect(accountMatch.value).toBeNull()
    expect(calls.map((call) => call.path)).toEqual(['/access/users/register'])
  })
})

describe('trying a failed sign-in again', () => {
  it('keeps the secret and target of the failed attempt', async () => {
    await setup({ 'aruna.oidc.onboardingSecret': 'secret-1', 'aruna.oidc.redirect': '/app/settings' })
    register = () => json({ error: 'down' }, 503)
    const auth = useAuth()
    await expect(complete()).rejects.toThrow()
    expect(storage.has('aruna.oidc.onboardingSecret')).toBe(false)
    expect(auth.retryOptions()).toEqual({ onboardingSecret: 'secret-1', redirectTo: '/app/settings' })
  })

  it('forgets them after a sign-out', async () => {
    await setup({ 'aruna.oidc.onboardingSecret': 'secret-1', 'aruna.oidc.redirect': '/app/settings' })
    register = () => json({ error: 'down' }, 503)
    const auth = useAuth()
    await expect(complete()).rejects.toThrow()
    await auth.signOut()
    expect(auth.retryOptions()).toEqual({ redirectTo: '/app' })
  })

  it('forgets them after a successful sign-in', async () => {
    await setup({ 'aruna.oidc.onboardingSecret': 'secret-1', 'aruna.oidc.redirect': '/app/settings' })
    isRealmAdmin.value = true
    const auth = useAuth()
    await expect(complete()).resolves.toBe('/app/settings')
    expect(auth.retryOptions()).toEqual({ redirectTo: '/app' })
  })
})
