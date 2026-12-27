import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watch } from 'vue'
import { ApiError, apiRequest } from '@/lib/api'
import { nodeStatus } from '@/lib/desktopBridge'

vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), apiRequest: vi.fn() }))
vi.mock('@/lib/desktopBridge', () => ({ nodeStatus: vi.fn() }))

const A = 'https://api.a.example'
const B = 'https://api.b.example'

const written: Array<[key: string, value: string]> = []
// Like the browser's storage: entries are own keys, the methods are not.
function memoryStorage(entries: Record<string, string>) {
  const storage = { ...entries }
  Object.defineProperties(storage, {
    getItem: { value: (key: string) => (key in storage ? storage[key] : null) },
    setItem: {
      value: (key: string, value: string) => {
        written.push([key, value])
        storage[key] = value
      },
    },
    removeItem: { value: (key: string) => void delete storage[key] },
  })
  return storage as Record<string, string>
}

function serveRealm(realmId: string) {
  vi.mocked(apiRequest).mockImplementation(async (path) =>
    path === '/system/realm' ? { realm_id: realmId, nodes: [], oidc_providers: [] } : {},
  )
}

const state = await import('./state')
const { refresh, setApiBaseUrl, setAuthToken } = await import('./session')
const { bootRestoring, bootstrapGate } = await import('./restoreGate')
const { adoptSession, useAuth } = await import('@/composables/useAuth')

let storage: Record<string, string>

beforeEach(() => {
  // A sign-in without a named account, so no test inherits the account of the one before.
  setAuthToken('ANY')
  vi.mocked(apiRequest).mockReset()
  vi.mocked(nodeStatus).mockReset().mockRejectedValue(new Error('No desktop shell.'))
  storage = memoryStorage({
    [`aruna.authToken:REALM-A@${A}`]: 'TOKEN-A',
    [`aruna.authToken:REALM-OLD@${A}`]: 'TOKEN-OLD',
  })
  vi.stubGlobal('window', { location: { origin: 'https://portal.example' }, localStorage: storage })
  state.sessionEpoch.value++
  state.apiBaseUrl.value = `${A}/api/v1`
  state.authToken.value = ''
  state.realmInfo.value = null
})

afterEach(() => vi.unstubAllGlobals())

describe('token restore', () => {
  it('asks for the realm first and restores only its token', async () => {
    serveRealm('REALM-A')
    await refresh()
    const calls = vi.mocked(apiRequest).mock.calls
    expect(calls[0]).toEqual(['/system/realm', {}, { baseUrl: `${A}/api/v1` }])
    expect(state.authToken.value).toBe('TOKEN-A')
    const tokens = calls.map(([, , client]) => client?.token).filter(Boolean)
    expect(new Set(tokens)).toEqual(new Set(['TOKEN-A']))
  })

  it('shares its load with a page that the restore lets start', async () => {
    serveRealm('REALM-A')
    let second: Promise<void> | undefined
    // Like a page that mounts once the gate opened.
    const stop = watch(bootRestoring, (open) => void (open || (second = refresh())))
    bootstrapGate()
    const first = refresh()
    await first
    stop()
    expect(second).toBe(first)
    expect(vi.mocked(apiRequest).mock.calls.filter(([path]) => path === '/access/users/me')).toHaveLength(1)
  })

  it('marks only the startup restore as a restored session', async () => {
    serveRealm('REALM-A')
    await refresh()
    expect(state.authToken.value).toBe('TOKEN-A')
    expect(state.sessionRestored()).toBe(true)

    setAuthToken('TOKEN-B')
    expect(state.sessionRestored()).toBe(false)
    setAuthToken('')
    expect(state.sessionRestored()).toBe(false)
  })

  it('counts a restore over a live token as a switch', () => {
    setAuthToken('TOKEN-LIVE')
    setAuthToken('TOKEN-OTHER', { restoring: true })
    expect(state.sessionRestored()).toBe(false)
  })

  it('ends the restored session with an API base change', async () => {
    serveRealm('REALM-A')
    await refresh()
    expect(state.sessionRestored()).toBe(true)
    setApiBaseUrl(`${B}/api/v1`)
    expect(state.sessionRestored()).toBe(false)
  })

  it('restores nothing when the API base serves another realm now', async () => {
    serveRealm('REALM-NEW')
    await refresh()
    expect(state.authToken.value).toBe('')
    expect(vi.mocked(apiRequest).mock.calls.every(([, , client]) => !client?.token)).toBe(true)
  })

  it('sends no stored token to another API origin', async () => {
    state.apiBaseUrl.value = `${B}/api/v1`
    serveRealm('REALM-A')
    await refresh()
    expect(state.authToken.value).toBe('')
    expect(vi.mocked(apiRequest).mock.calls.every(([, , client]) => !client?.token)).toBe(true)
  })

  it('stores a login under its realm and API origin and keeps it when the base changes', () => {
    state.realmInfo.value = { realm_id: 'REALM-A' } as never
    setAuthToken('TOKEN-NEW')
    expect(storage[`aruna.authToken:REALM-A@${A}`]).toBe('TOKEN-NEW')
    setApiBaseUrl(`${B}/api/v1`)
    expect(state.authToken.value).toBe('')
    expect(storage[`aruna.authToken:REALM-A@${A}`]).toBe('TOKEN-NEW')
  })

  it('forgets only this realm token on sign out', () => {
    state.realmInfo.value = { realm_id: 'REALM-A' } as never
    state.authToken.value = 'TOKEN-A'
    setAuthToken('')
    expect(storage[`aruna.authToken:REALM-A@${A}`]).toBeUndefined()
    expect(storage[`aruna.authToken:REALM-OLD@${A}`]).toBe('TOKEN-OLD')
  })
})

describe('a tab whose account ended', () => {
  const KEY = `aruna.authToken:REALM-A@${A}`
  const jwt = (sub: string, iat = 1) => `x.${btoa(JSON.stringify({ sub, iat, exp: 4_000_000_000 }))}.x`
  const [ada, bob] = [jwt('ada'), jwt('bob')]
  const notes = () => written.filter(([key]) => key.endsWith(':signed-out')).map(([, account]) => account)

  function refuse(status: number) {
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === '/access/users/me') throw new ApiError(status, 'No answer')
      return path === '/system/realm' ? { realm_id: 'REALM-A', nodes: [], oidc_providers: [] } : {}
    })
  }

  beforeEach(() => {
    vi.stubGlobal('window', { ...window, sessionStorage: memoryStorage({}) })
    serveRealm('REALM-A')
    state.realmInfo.value = { realm_id: 'REALM-A' } as never
    setAuthToken(ada)
    written.length = 0
  })

  it('takes up no stored token after its own sign-out until somebody signs in', async () => {
    storage[KEY] = bob
    await useAuth().signOut()
    expect(state.authToken.value).toBe('')
    storage[KEY] = jwt('ada', 2)
    await refresh()
    expect(state.authToken.value).toBe('')
    expect(storage[KEY]).toBe(jwt('ada', 2))

    setAuthToken(ada)
    refuse(401)
    await refresh()
    storage[KEY] = jwt('ada', 2)
    serveRealm('REALM-A')
    await refresh()
    expect(state.authToken.value).toBe(jwt('ada', 2))
  })

  it('takes up only a token of the same account after the realm refused its own', async () => {
    storage[KEY] = bob
    refuse(401)
    await refresh()
    expect(state.authToken.value).toBe('')
    serveRealm('REALM-A')
    await refresh()
    expect(state.authToken.value).toBe('')
    expect(storage[KEY]).toBe(bob)
  })

  it('closes the open page when another account signs in after it, not for the same one', () => {
    const before = state.accountChanges.value
    setAuthToken('')
    setAuthToken(jwt('ada', 2))
    expect(state.accountChanges.value).toBe(before)
    setAuthToken('')
    setAuthToken(bob)
    expect(state.accountChanges.value).toBe(before + 1)
  })

  it('takes up the token stored for a base that the person changed to', async () => {
    storage[`aruna.authToken:REALM-A@${B}`] = bob
    setApiBaseUrl(`${B}/api/v1`)
    await refresh()
    expect(state.authToken.value).toBe(bob)
  })

  it('tells the other tabs of a sign-out, not of a sign-in that failed', async () => {
    refuse(503)
    await expect(adoptSession(jwt('ada', 2))).rejects.toThrow('No answer')
    expect(state.authToken.value).toBe('')
    expect(notes()).toEqual([])

    setAuthToken(ada)
    await useAuth().signOut()
    expect(notes()).toEqual(['ada'])
  })
})

describe('desktop base switch', () => {
  const LOCAL = 'http://127.0.0.1:47713/api/v1'

  const NODE = 'https://node.a.example/api/v1'

  beforeEach(() => {
    const nodes = [{ configured: true, info: { urls: { api: 'https://node.a.example' } } }]
    state.realmInfo.value = { realm_id: 'REALM-A', nodes } as never
    state.authToken.value = 'TOKEN-LIVE'
  })

  it('sends the token to the new base only after it named the same realm', async () => {
    vi.mocked(nodeStatus).mockResolvedValue({ enrolled: true, apiBaseUrl: LOCAL } as never)
    const seen: string[][] = []
    const stop = watch([state.apiBaseUrl, state.authToken], (pair) => void seen.push(pair), { flush: 'sync' })
    setApiBaseUrl(LOCAL, { keepToken: true })
    stop()
    expect(seen).not.toContainEqual([LOCAL, 'TOKEN-LIVE'])
    serveRealm('REALM-A')
    await refresh()
    expect(vi.mocked(apiRequest).mock.calls[0]).toEqual(['/system/realm', {}, { baseUrl: LOCAL }])
    expect(state.authToken.value).toBe('TOKEN-LIVE')
  })

  it('sends the token to a node API the realm listed before the switch', async () => {
    setApiBaseUrl(NODE, { keepToken: true })
    serveRealm('REALM-A')
    await refresh()
    expect(state.authToken.value).toBe('TOKEN-LIVE')
  })

  it('drops the token at a base that only claims the realm', async () => {
    vi.mocked(nodeStatus).mockResolvedValue({ enrolled: true, apiBaseUrl: LOCAL } as never)
    setApiBaseUrl('https://evil.example/api/v1', { keepToken: true })
    serveRealm('REALM-A')
    await refresh()
    expect(state.authToken.value).toBe('')
    expect(vi.mocked(apiRequest).mock.calls.every(([, , client]) => !client?.token)).toBe(true)
  })

  it('drops the token at a local node the shell has not enrolled', async () => {
    vi.mocked(nodeStatus).mockResolvedValue({ enrolled: false, apiBaseUrl: LOCAL } as never)
    setApiBaseUrl(LOCAL, { keepToken: true })
    serveRealm('REALM-A')
    await refresh()
    expect(state.authToken.value).toBe('')
  })

  it('drops the token when another realm on the same origin answers', async () => {
    setApiBaseUrl(`${A}/other/api/v1`, { keepToken: true })
    serveRealm('REALM-B')
    await refresh()
    expect(state.authToken.value).toBe('')
    expect(vi.mocked(apiRequest).mock.calls.every(([, , client]) => !client?.token)).toBe(true)
  })
})

describe('saved API base', () => {
  it('ignores the override another realm portal on this origin saved', async () => {
    storage[`aruna.apiBaseUrl:${A}/api/v1`] = `${A}/api/v1`
    storage['aruna.apiBaseUrl'] = `${A}/api/v1`
    vi.resetModules()
    const fresh = await import('./state')
    const freshSession = await import('./session')
    expect(fresh.apiBaseUrl.value).toBe('/api/v1')
    serveRealm('REALM-A')
    await freshSession.refresh()
    expect(fresh.authToken.value).toBe('')
    expect(vi.mocked(apiRequest).mock.calls.every(([, , client]) => client?.baseUrl === '/api/v1' && !client.token)).toBe(true)
  })

  it('keeps the override this portal saved', async () => {
    setApiBaseUrl(`${B}/api/v1`)
    expect(storage['aruna.apiBaseUrl:/api/v1']).toBe(`${B}/api/v1`)
    expect(storage['aruna.apiBaseUrl']).toBeUndefined()
    vi.resetModules()
    expect((await import('./state')).apiBaseUrl.value).toBe(`${B}/api/v1`)
  })
})

describe('a login that could not be checked', () => {
  it('keeps the person signed in after a 503 and signs out after a 401', async () => {
    const answer = (status: number) => vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === '/system/realm') return { realm_id: 'REALM-A', nodes: [], oidc_providers: [] }
      if (path === '/access/users/me') throw new ApiError(status, 'the login could not be checked right now; try again')
      return {}
    })
    answer(503)
    await refresh()
    expect(state.authToken.value).toBe('TOKEN-A')
    expect(storage[`aruna.authToken:REALM-A@${A}`]).toBe('TOKEN-A')
    expect(state.authError.value).toContain('could not be checked')

    answer(401)
    await refresh()
    expect(state.authToken.value).toBe('')
  })
})

describe('partial account reads', () => {
  it('keeps known credentials and records an error when /access/credentials fails', async () => {
    state.authToken.value = 'TOKEN-A'
    state.credentials.value = [{ access_key_id: 'AK1', group_id: 'g1', status: 'active', expires_at: null } as never]
    state.apiGroups.value = [{ group_id: 'g1', display_name: 'Lab', realm_id: 'REALM-A' } as never]
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === '/system/realm') return { realm_id: 'REALM-A', nodes: [], oidc_providers: [] }
      if (path === '/access/users/me') {
        return { user: { user_id: 'u1', name: 'Ada', attributes: {} }, realm: { realm_id: 'REALM-A', roles: [] }, groups: [], preferences: { favourite_metadata_ids: [] } }
      }
      if (path === '/access/credentials') throw new ApiError(503, 'Credentials unavailable')
      if (path === '/access/groups') throw new ApiError(503, 'Groups unavailable')
      return {}
    })

    await refresh()

    expect(state.credentials.value.map((key) => key.access_key_id)).toEqual(['AK1'])
    expect(state.apiGroups.value.map((group) => group.group_id)).toEqual(['g1'])
    expect(state.credentialsError.value).toBe('Credentials unavailable')
  })
})
