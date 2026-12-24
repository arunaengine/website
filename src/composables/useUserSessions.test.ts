import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UserSession } from '@/lib/api'
import { authToken, sessionEpoch } from './aruna/state'
import { useUserSessions } from './useUserSessions'

const mocks = vi.hoisted(() => ({ listSessions: vi.fn(), revokeSession: vi.fn() }))

vi.mock('@/lib/api', async (actual) => ({
  ...(await actual<typeof import('@/lib/api')>()),
  listSessions: mocks.listSessions,
  revokeSession: mocks.revokeSession,
  createSession: vi.fn(),
  apiErrorMessage: (cause: unknown) => String(cause),
}))

const session = (session_id: string, current: boolean): UserSession => ({
  session_id,
  kind: 'portal',
  label: 'Portal',
  created_at: '2026-10-29T10:00:00Z',
  expires_at: '2099-01-01T00:00:00Z',
  revoked: false,
  current,
})

afterEach(() => {
  vi.unstubAllGlobals()
  mocks.listSessions.mockReset()
  mocks.revokeSession.mockReset()
})

describe('useUserSessions', () => {
  it('shows a list only for the session epoch that listed it', async () => {
    authToken.value = 'first'
    mocks.listSessions.mockResolvedValueOnce({ sessions: [session('old', true), session('new', false)] })
    const { sessions, listed, load } = useUserSessions()
    await load()
    expect(listed.value).toBe(true)

    // Another token is applied: its own session must never be offered as one of the others.
    authToken.value = 'second'
    sessionEpoch.value++
    expect(listed.value).toBe(false)
    expect(sessions.value).toEqual([])
  })

  it('counts a session that no node holds any more as ended, and only once its node lists it no longer', async () => {
    const api = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
    mocks.revokeSession.mockImplementation(api.revokeSession)
    mocks.listSessions.mockResolvedValueOnce({ sessions: [session('here', true), session('gone', false), session('kept', false), session('unknown', false)] })
    // The list the node answers after each 404: without the session, still with it, not at all.
    const lists = [Response.json({ sessions: [session('here', true)] }), Response.json({ sessions: [session('kept', false)] }), new Response(null, { status: 503 })]
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    vi.stubGlobal('fetch', vi.fn(async (_url: URL, init: RequestInit) => (init.method === 'DELETE' ? Response.json({ error: 'Not found' }, { status: 404 }) : lists.shift())))
    authToken.value = 'first'
    const { sessions, error, load, revoke } = useUserSessions()
    await load()
    const revoked = (id: string) => sessions.value.find((entry) => entry.session_id === id)?.revoked

    await revoke('gone')
    expect(error.value).toBeNull()
    expect(revoked('gone')).toBe(true)
    for (const id of ['kept', 'unknown']) {
      await revoke(id)
      expect(error.value).toContain('Not found')
      expect(revoked(id)).toBe(false)
    }
  })

  it('drops a list that answers after the session epoch changed', async () => {
    authToken.value = 'first'
    let answer: (value: unknown) => void = () => undefined
    mocks.listSessions.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    const { sessions, listed, loading, load } = useUserSessions()
    const pending = load()
    sessionEpoch.value++
    answer({ sessions: [session('old', true), session('new', false)] })
    await pending

    expect(listed.value).toBe(false)
    expect(sessions.value).toEqual([])
    expect(loading.value).toBe(false)
  })
})
