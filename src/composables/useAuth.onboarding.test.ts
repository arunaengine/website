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
  refresh.mockClear()
  calls = []
  authToken.value = ''
  currentUser.value = null
  isRealmAdmin.value = false
  register = () => json({ id: 'a1@R', name: 'Ada' }, 201)
})

afterEach(async () => {
  vi.useRealTimers()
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

  it('reports a sign-in whose administrator role does not show after a few reads', async () => {
    await setup({ 'aruna.oidc.onboardingSecret': 'secret-1', 'aruna.oidc.redirect': '/app/settings' })
    const auth = useAuth()
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const signingIn = complete()
    await vi.advanceTimersByTimeAsync(3_500)
    await expect(signingIn).resolves.toBeNull()
    vi.useRealTimers()
    expect(refresh).toHaveBeenCalledTimes(4)
    expect(auth.stage.value).toBe('error')
    expect(auth.stageError.value).toContain('signed in as an ordinary user')
    expect(auth.stageError.value).toContain('has not reached this node yet')
    expect(auth.claimOutcome.value).toBe('ordinary')
    expect(authToken.value).toBe('realm-token')
    // The secret cannot claim the role on a second try.
    expect(auth.retryOptions()).toEqual({ redirectTo: '/app/settings' })
  })

  it.each([
    [409, 'claimed', 'blocked', false],
    [401, 'unauthorized', 'refused', false],
    [403, 'forbidden', 'refused', false],
    [500, 'internal', 'failed', true],
    [502, 'relay_failed', 'failed', true],
    [503, 'no_management_node', 'failed', false],
  ])('names a refused claim (%i) by its kind', async (status, code, outcome, consumed) => {
    await setup({ 'aruna.oidc.onboardingSecret': 'secret-1' })
    register = () => json({ error: 'refused here', code }, status)
    const auth = useAuth()
    await expect(complete()).rejects.toThrow()
    expect(auth.stage.value).toBe('error')
    expect(auth.stageError.value).toBe(`Claiming the administrator role failed (${status}): refused here`)
    expect(auth.claimOutcome.value).toBe(outcome)
    expect(auth.claimConsumed.value).toBe(consumed)
    expect(accountMatch.value).toBeNull()
    expect(authToken.value).toBe('')
    expect(calls.map((call) => call.path)).toEqual(['/access/users/register'])
  })

  it('waits for the claimed role to reach this node before it reports an ordinary user', async () => {
    await setup({ 'aruna.oidc.onboardingSecret': 'secret-1', 'aruna.oidc.redirect': '/app/settings' })
    refresh.mockImplementationOnce(async () => {
      currentUser.value = { id: 'a1@R' }
    })
    refresh.mockImplementationOnce(async () => {
      isRealmAdmin.value = true
    })
    const auth = useAuth()
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const signingIn = complete()
    await vi.advanceTimersByTimeAsync(500)
    await expect(signingIn).resolves.toBe('/app/settings')
    vi.useRealTimers()
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(auth.stage.value).toBe('done')
    expect(auth.claimOutcome.value).toBeNull()
  })

  it('offers the account match of a 409 account_match, which is no claim answer', async () => {
    await setup({ 'aruna.oidc.onboardingSecret': 'secret-1' })
    register = () => json({ error: 'matches', code: 'account_match' }, 409)
    const auth = useAuth()
    await expect(complete()).resolves.toBeNull()
    expect(auth.stage.value).toBe('match')
    expect(auth.claimOutcome.value).toBeNull()
    expect(accountMatch.value).toMatchObject({ oidcToken: ID_TOKEN, redirectTo: '/app' })
    expect(auth.retryOptions().onboardingSecret).toBe('secret-1')
  })

  it('clears the claim outcome on the next callback and on sign-out', async () => {
    await setup({ 'aruna.oidc.onboardingSecret': 'secret-1' })
    register = () => json({ error: 'broke', code: 'internal' }, 500)
    const auth = useAuth()
    await expect(complete()).rejects.toThrow()
    expect(auth.claimConsumed.value).toBe(true)
    await auth.signOut()
    expect(auth.claimOutcome.value).toBeNull()
    expect(auth.claimConsumed.value).toBe(false)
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
