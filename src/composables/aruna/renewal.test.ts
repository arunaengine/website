import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { ApiError, apiRequest, revokeSession } from '@/lib/api'
import { announceSignOut, refresh, setAuthToken } from './session'

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  apiRequest: vi.fn(),
  revokeSession: vi.fn(),
}))
vi.mock('./session', async (original) => ({ ...(await original<typeof import('./session')>()), refresh: vi.fn() }))

const BASE = 'https://api.a.example/api/v1'
const KEY = 'aruna.authToken:REALM-A@https://api.a.example'
const HOUR = 60 * 60_000

const state = await import('./state')
const { startRenewal } = await import('./renewal')

function jwt(claims: Record<string, unknown>) {
  const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '')
  return `${part({ alg: 'EdDSA' })}.${part(claims)}.signature`
}

let issued = 0
function mint(sub = 'USER@REALM', extra: Record<string, unknown> = {}) {
  const iat = Math.floor(Date.now() / 1000)
  return jwt({ sub, iat, exp: iat + 24 * 3600, sid: `SID-${++issued}`, ...extra })
}

function sid(token: string) {
  return JSON.parse(atob(token.split('.')[1])).sid as string
}

let storage: Record<string, string>
let stop: () => void = () => undefined

async function settle() {
  for (let turn = 0; turn < 5; turn++) await nextTick()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.mocked(apiRequest).mockReset().mockImplementation(async (path) => (path === '/access/token' ? { token: mint() } : {}))
  vi.mocked(revokeSession).mockReset().mockResolvedValue(undefined)
  vi.mocked(refresh).mockReset().mockResolvedValue(undefined)
  storage = {}
  const listeners = { addEventListener: vi.fn(), removeEventListener: vi.fn() }
  vi.stubGlobal('window', {
    ...listeners,
    location: { origin: 'https://portal.example' },
    localStorage: {
      getItem: (key: string) => storage[key] ?? null,
      setItem: (key: string, value: string) => void (storage[key] = value),
      removeItem: (key: string) => void delete storage[key],
    },
  })
  vi.stubGlobal('document', listeners)
  state.apiBaseUrl.value = BASE
  state.realmInfo.value = { realm_id: 'REALM-A' } as never
  state.authToken.value = ''
})

afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function signIn(token: string) {
  state.authToken.value = token
  storage[KEY] = token
  stop = startRenewal()
}

const renewals = () => vi.mocked(apiRequest).mock.calls.filter(([path]) => path === '/access/token')

describe('token renewal', () => {
  it('keeps a signed-in user past the token lifetime and revokes each replaced session', async () => {
    const first = mint()
    signIn(first)
    const held: string[] = [first]
    for (let hour = 0; hour < 30; hour++) {
      await vi.advanceTimersByTimeAsync(HOUR)
      await settle()
      if (state.authToken.value !== held.at(-1)) held.push(state.authToken.value)
    }
    expect(refresh).not.toHaveBeenCalled()
    expect(renewals()).toHaveLength(7)
    expect(held).toHaveLength(8)
    expect(renewals()[0][2]).toEqual({ baseUrl: BASE, token: first })
    expect(storage[KEY]).toBe(state.authToken.value)
    // Every replaced session is revoked with its successor; only the live one remains.
    const revoked = vi.mocked(revokeSession).mock.calls
    expect(revoked.map(([id]) => id)).toEqual(held.slice(0, -1).map(sid))
    expect(revoked.every(([, client], index) => client?.token === held[index + 1])).toBe(true)
  })

  it('revokes the new session when the user signs out while it is issued', async () => {
    let answer: (value: { token: string }) => void = () => undefined
    vi.mocked(apiRequest).mockImplementation(() => new Promise((resolve) => (answer = resolve as never)))
    signIn(mint())
    await vi.advanceTimersByTimeAsync(4 * HOUR)
    state.authToken.value = ''
    const next = mint()
    answer({ token: next })
    await settle()
    expect(state.authToken.value).toBe('')
    expect(revokeSession).toHaveBeenCalledWith(sid(next), { baseUrl: BASE, token: next })
  })

  it('takes over a token another tab renewed instead of issuing one more', async () => {
    signIn(mint())
    await vi.advanceTimersByTimeAsync(3 * HOUR)
    const other = mint()
    storage[KEY] = other
    await vi.advanceTimersByTimeAsync(HOUR)
    await settle()
    expect(renewals()).toHaveLength(0)
    expect(state.authToken.value).toBe(other)
  })

  const deliver = (event: unknown) => {
    const [, listener] = vi.mocked(window.addEventListener).mock.calls.find(([type]) => type === 'storage')!
    ;(listener as (event: unknown) => void)(event)
  }

  /** Signs `token` out as another tab does and returns what every further tab hears of it. */
  function signOutElsewhere(token: string) {
    const messages: unknown[] = []
    const write = (key: string, newValue: string | null) => {
      messages.push({ key, oldValue: storage[key] ?? null, newValue })
      if (newValue === null) delete storage[key]
      else storage[key] = newValue
    }
    Object.assign(window.localStorage, { setItem: write, removeItem: (key: string) => write(key, null) })
    const here = state.authToken.value
    state.authToken.value = token
    setAuthToken('')
    announceSignOut(token)
    state.authToken.value = here
    return messages
  }

  it('leaves a later sign-in stored when the message about an earlier renewal comes late', () => {
    const token = mint()
    signIn(token)
    const renewed = mint('USER@REALM', { iat: Math.floor(Date.now() / 1000) + 60 })
    const later = mint('OTHER@REALM')
    storage[KEY] = later
    deliver({ key: KEY, oldValue: token, newValue: renewed })
    expect(storage[KEY]).toBe(later)
    expect(state.authToken.value).toBe(token)

    storage[KEY] = renewed
    deliver({ key: KEY, oldValue: token, newValue: renewed })
    expect(state.authToken.value).toBe(renewed)
  })

  it('signs out only its own account while another tab has stored the token of another', () => {
    const own = mint()
    const other = mint('OTHER@REALM')
    signIn(other)
    const messages = signOutElsewhere(own)
    expect(storage).toEqual({ [KEY]: other })

    // The tab of the other account stays signed in, a second tab of this one does not.
    messages.forEach(deliver)
    expect(state.authToken.value).toBe(other)
    expect(refresh).not.toHaveBeenCalled()
    state.authToken.value = own
    messages.forEach(deliver)
    expect(state.authToken.value).toBe(other)
  })

  it('stays when another tab only drops a token that the realm refused', () => {
    const token = mint()
    signIn(token)
    delete storage[KEY]
    deliver({ key: KEY, oldValue: token, newValue: null })
    expect(state.authToken.value).toBe(token)
  })

  it('signs out with the account that another tab signed out, and with no other', async () => {
    const token = mint()
    signIn(token)
    state.apiGroups.value = [{ group_id: 'G1' }] as never
    signOutElsewhere(mint('OTHER@REALM')).forEach(deliver)
    expect(state.authToken.value).toBe(token)

    const messages = signOutElsewhere(token)
    state.apiGroups.value = [{ group_id: 'G1' }] as never
    messages.forEach(deliver)
    expect(state.authToken.value).toBe('')
    expect(state.apiGroups.value).toEqual([])
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('takes over the account another tab signed in after the sign-out and keeps it stored', async () => {
    const token = mint()
    signIn(token)
    const next = mint('OTHER@REALM')
    const messages = signOutElsewhere(token)
    storage[KEY] = next
    messages.forEach(deliver)
    expect(state.authToken.value).toBe(next)
    expect(storage[KEY]).toBe(next)
  })

  it('asks again later when the login could not be checked', async () => {
    vi.mocked(apiRequest).mockRejectedValue(new ApiError(503, 'the login could not be checked right now; try again'))
    const token = mint()
    signIn(token)
    await vi.advanceTimersByTimeAsync(4 * HOUR)
    await settle()
    expect(refresh).not.toHaveBeenCalled()
    expect(state.authToken.value).toBe(token)
    const asked = renewals().length
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(renewals().length).toBeGreaterThan(asked)
  })

  it('signs out once the realm refuses the token and never renews another realm session', async () => {
    vi.mocked(apiRequest).mockRejectedValue(new ApiError(401, 'Unauthorized'))
    signIn(mint())
    await vi.advanceTimersByTimeAsync(4 * HOUR)
    await settle()
    expect(refresh).toHaveBeenCalledTimes(1)

    stop()
    vi.mocked(apiRequest).mockClear()
    signIn(mint('GUEST@OTHER', { session_kind: 'federated' }))
    await vi.advanceTimersByTimeAsync(12 * HOUR)
    expect(renewals()).toHaveLength(0)
  })
})
