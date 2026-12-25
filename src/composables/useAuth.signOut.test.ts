import { ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

const DISCOVERY = {
  issuer: 'https://idp.test',
  authorization_endpoint: 'https://idp.test/authorize',
  token_endpoint: 'https://idp.test/token',
  end_session_endpoint: 'https://idp.test/logout',
}

const authToken = ref('')
const setAuthToken = vi.fn()
const refresh = vi.fn(async () => undefined)

vi.mock('@/composables/useAruna', () => ({
  useAruna: () => ({
    setAuthToken,
    refresh,
    apiBaseUrl: ref('/api/v1'),
    authToken,
    bootstrapped: ref(true),
    currentUser: ref(null),
    realmInfo: ref({
      oidc_providers: [{ audience: 'portal', discovery_url: 'https://idp.test/config' }],
    }),
  }),
}))

// The runtime config, the discovery cache and the opener are module singletons,
// so every case builds a graph of its own.
async function load(desktop: boolean, idToken: string | null = 'id-token', bridged = false) {
  vi.resetModules()
  vi.clearAllMocks()
  const assign = vi.fn()
  const session = new Map<string, string>(idToken ? [['aruna.oidc.idToken', idToken]] : [])
  if (bridged) session.set('aruna.oidc.bridged', '1')
  vi.stubGlobal('window', {
    location: { origin: 'http://127.0.0.1:47713', assign },
    sessionStorage: {
      getItem: (key: string) => session.get(key) ?? null,
      setItem: (key: string, value: string) => void session.set(key, value),
      removeItem: (key: string) => void session.delete(key),
    },
  })
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    String(url).includes('/access/sessions/')
      ? new Response('{"message":"node unavailable"}', { status: 500 })
      : new Response(JSON.stringify(DISCOVERY))))
  const config = await import('@/lib/config')
  config.applyPortalConfig({ features: { desktop, systemBrowserAuth: desktop } })
  return { auth: await import('./useAuth'), assign }
}

afterEach(() => {
  authToken.value = ''
  vi.unstubAllGlobals()
})

function jwt(claims: Record<string, unknown>) {
  const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '')
  return `${part({ alg: 'EdDSA' })}.${part(claims)}.signature`
}

describe('signing out', () => {
  it('ends the sso session in the system browser', async () => {
    // The shell keeps its own window on the app; only the browser logs out.
    const { auth, assign } = await load(true)
    const opener = vi.fn()
    auth.setAuthOpener(opener)

    await auth.useAuth().signOut()

    expect(setAuthToken).toHaveBeenCalledWith('')
    expect(opener).toHaveBeenCalledWith(expect.stringContaining('https://idp.test/logout'))
    // The shell's own origin is no registered redirect target, so it names none.
    expect(opener).toHaveBeenCalledWith(expect.not.stringContaining('post_logout_redirect_uri'))
    expect(assign).not.toHaveBeenCalled()
    expect(refresh).toHaveBeenCalled()
  })

  it('navigates the tab to the provider on the web', async () => {
    const { auth, assign } = await load(false)

    await auth.useAuth().signOut()

    expect(assign).toHaveBeenCalledWith(expect.stringContaining('post_logout_redirect_uri'))
    expect(refresh).not.toHaveBeenCalled()
  })

  it('revokes the current session and still signs out when the revoke fails', async () => {
    const { auth, assign } = await load(false)
    const token = jwt({ sub: 'USER@REALM', iat: 1, exp: 2, sid: 'SID-1' })
    authToken.value = token

    await auth.useAuth().signOut()

    const revoke = vi.mocked(fetch).mock.calls.find(([url]) => String(url).includes('/access/sessions/'))
    expect(String(revoke?.[0])).toContain('/api/v1/access/sessions/SID-1')
    const init = revoke?.[1] as RequestInit
    expect(init.method).toBe('DELETE')
    expect(init.keepalive).toBe(true)
    expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${token}`)
    expect(setAuthToken).toHaveBeenCalledWith('')
    expect(assign).toHaveBeenCalledWith(expect.stringContaining('https://idp.test/logout'))
  })

  it('ends the provider session without an id token hint in another tab', async () => {
    const { auth, assign } = await load(false, null)
    authToken.value = jwt({ sub: 'USER@REALM', iat: 1, exp: 2, sid: 'SID-1', session_kind: 'portal' })

    await auth.useAuth().signOut()

    expect(assign).toHaveBeenCalledWith(expect.stringContaining('https://idp.test/logout'))
    expect(assign).toHaveBeenCalledWith(expect.not.stringContaining('id_token_hint'))
    expect(refresh).not.toHaveBeenCalled()
  })

  it('ends no login at the provider after one through another provider in this tab', async () => {
    const { auth, assign } = await load(false, null, true)
    authToken.value = jwt({ sub: 'USER@REALM', iat: 1, exp: 2, session_kind: 'portal' })

    await auth.useAuth().signOut()

    expect(assign).not.toHaveBeenCalled()
    expect(refresh).toHaveBeenCalled()
  })

  it('does not redirect a non-portal session without an id token to the provider', async () => {
    const { auth, assign } = await load(false, null)
    authToken.value = jwt({ sub: 'USER@REALM', iat: 1, exp: 2, session_kind: 'api' })

    await auth.useAuth().signOut()

    expect(assign).not.toHaveBeenCalled()
    expect(refresh).toHaveBeenCalled()
  })
})
