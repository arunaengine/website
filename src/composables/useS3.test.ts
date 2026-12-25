import { nextTick, ref } from 'vue'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { S3SessionResponse } from '@/lib/api'

const authToken = ref('bearer-a')
const apiBaseUrl = ref('https://api.node-a.test/api/v1')
const currentUser = ref<{ id: string } | null>({ id: 'user-a' })
const nodeInfo = ref({
  node: { peer_id: 'node-a', realm_id: 'realm-a' },
  services: { interfaces: { s3: { url: 'https://s3.node-a.test' } } },
})
const realmInfo = ref({
  realm_id: 'realm-a',
  interfaces: { s3: { url: 'https://s3.node-a.test' } },
  nodes: [
    {
      node_id: 'node-b',
      info: { urls: { api: 'https://api.node-b.test', s3: 'https://s3.node-b.test' } },
    },
  ],
})
const userInfo = ref({ groups: [{ group_id: 'group-a', roles: [{ role_id: 'user', name: 'user', permissions: { '/realm-a/g/group-a/data/**': 'Write' } as Record<string, string> }] }] })
const apiRequest = vi.fn()
const fetchMock = vi.fn(async () => new Response(null, { status: 204 }))
let pageHide: (() => void) | undefined

let sessionModule: typeof import('./useS3')
let s3: ReturnType<typeof import('./useS3').useS3>

function sessionResponse(
  overrides: Partial<S3SessionResponse> = {},
): S3SessionResponse {
  return {
    access_key_id: 'session-key-a',
    secret_access_key: 'secret-a',
    session_token: 'token-a',
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    group: { id: 'group-a' },
    restrictions: [],
    issuer_node: { node_id: 'node-a', s3_endpoint: 'https://s3.node-a.test' },
    ...overrides,
  }
}

class MemoryStorage implements Storage {
  readonly values = new Map<string, string>()

  get length(): number {
    return this.values.size
  }

  clear(): void {
    this.values.clear()
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

let startupLocal: MemoryStorage
let startupSession: MemoryStorage

beforeAll(async () => {
  startupLocal = new MemoryStorage()
  startupSession = new MemoryStorage()
  startupLocal.setItem('aruna.s3Key', 'legacy-local')
  startupSession.setItem('aruna.s3Key', 'legacy-session')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: startupLocal,
      sessionStorage: startupSession,
      addEventListener: (type: string, listener: () => void) => {
        if (type === 'pagehide') pageHide = listener
      },
    },
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.doMock('./useAruna', () => ({
    useAruna: () => ({ nodeInfo, realmInfo, authToken, apiBaseUrl, currentUser, userInfo, myGroups: ref([]) }),
  }))
  vi.doMock('@/lib/api', () => ({ apiRequest, defaultApiBaseUrl: () => '' }))
  sessionModule = await import('./useS3')
  s3 = sessionModule.useS3()
  Reflect.deleteProperty(globalThis, 'window')
})

beforeEach(async () => {
  vi.useRealTimers()
  authToken.value = 'bearer-a'
  apiBaseUrl.value = 'https://api.node-a.test/api/v1'
  currentUser.value = { id: 'user-a' }
  await nextTick()
  s3.clearSessions()
  apiRequest.mockReset().mockResolvedValue(sessionResponse())
  fetchMock.mockClear()
})

afterEach(() => {
  s3.clearSessions()
  vi.useRealTimers()
  Reflect.deleteProperty(globalThis, 'window')
})

afterAll(() => {
  vi.unstubAllGlobals()
  vi.doUnmock('./useAruna')
  vi.doUnmock('@/lib/api')
})

describe('portal S3 session migration and selection', () => {
  it('purges the legacy key from both browser storages without writing session material', async () => {
    expect(startupLocal.getItem('aruna.s3Key')).toBeNull()
    expect(startupSession.getItem('aruna.s3Key')).toBeNull()

    const local = new MemoryStorage()
    const session = new MemoryStorage()
    local.setItem('aruna.s3Key', 'legacy-local')
    session.setItem('aruna.s3Key', 'legacy-session')
    const localSet = vi.spyOn(local, 'setItem')
    const sessionSet = vi.spyOn(session, 'setItem')
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { localStorage: local, sessionStorage: session },
    })

    sessionModule.purgeLegacyS3KeyStorage()
    await s3.activateContext(null, 'group-a')

    expect(local.getItem('aruna.s3Key')).toBeNull()
    expect(session.getItem('aruna.s3Key')).toBeNull()
    expect(localSet).not.toHaveBeenCalled()
    expect(sessionSet).not.toHaveBeenCalled()
  })

  it('loads also when the browser blocks its storage', () => {
    const blocked = { configurable: true, get: () => { throw new Error('SecurityError') } }
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: Object.defineProperties({}, { localStorage: blocked, sessionStorage: blocked }),
    })
    expect(() => sessionModule.purgeLegacyS3KeyStorage()).not.toThrow()
  })

  it('opens a session of another node for one read without changing the active one', async () => {
    await s3.activateContext(null, 'group-a')
    apiRequest.mockResolvedValueOnce(sessionResponse({
      access_key_id: 'session-key-b',
      issuer_node: { node_id: 'node-b', s3_endpoint: 'https://s3.node-b.test' },
    }))

    const reference = await s3.referenceForNode('node-b', 'group-a')
    expect(reference).toEqual({ nodeId: 'node-b', groupId: 'group-a', accessKeyId: 'session-key-b' })
    expect(apiRequest.mock.calls.at(-1)?.[2]).toMatchObject({ baseUrl: 'https://api.node-b.test/api/v1' })
    expect(s3.activeContext.value?.nodeId).toBe('node-a')
    expect(await s3.referenceForNode('node-b', 'group-a')).toEqual(reference)
    expect(apiRequest).toHaveBeenCalledTimes(2)
  })

  it('explains a refused mint', async () => {
    // The node answers a bare 403 when the caller's roles reach none of the group data.
    apiRequest.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { name: 'ApiError', status: 403 }))

    const failure = await s3.activateContext(null, 'group-a').catch((error: unknown) => error)

    expect(sessionModule.s3ErrorMessage(failure)).toBe(sessionModule.SESSION_REFUSED_MESSAGE)
    expect(s3.hasActiveKey.value).toBe(false)
  })

  it('requires an explicit group before minting', async () => {
    await expect(s3.activateContext(null, '   ')).rejects.toThrow(
      'Select a group before opening S3 storage.',
    )
    expect(apiRequest).not.toHaveBeenCalled()
  })
})

describe('portal S3 session signing and refresh', () => {
  it('signs requests with the temporary session token', async () => {
    await s3.activateContext(null, 'group-a')

    const signed = new URL(await s3.downloadUrl('bucket-a', 'object.txt', null))

    expect(signed.searchParams.get('X-Amz-Security-Token')).toBe('token-a')
  })

  it('signs with rotated credentials and re-arms refresh after provider use', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-19T10:00:00.000Z'))
    const minted = sessionResponse()
    const refreshed = sessionResponse({
      secret_access_key: 'secret-b',
      session_token: 'token-b',
      expires_at: new Date(Date.now() + 115 * 60 * 1000).toISOString(),
    })
    const refreshedAgain = sessionResponse({
      secret_access_key: 'secret-c',
      session_token: 'token-c',
      expires_at: new Date(Date.now() + 170 * 60 * 1000).toISOString(),
    })
    apiRequest
      .mockResolvedValueOnce(minted)
      .mockResolvedValueOnce(refreshed)
      .mockResolvedValueOnce(refreshedAgain)
    await s3.activateContext(null, 'group-a')
    await s3.downloadUrl('bucket-a', 'object.txt', null)
    const boundary =
      60 * 60 * 1000 -
      sessionModule.S3_SESSION_REFRESH_WINDOW_MS +
      sessionModule.s3SessionRefreshJitterMs(minted.access_key_id)

    await vi.advanceTimersByTimeAsync(boundary - 1)
    expect(apiRequest).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1)
    expect(apiRequest).toHaveBeenCalledTimes(2)
    expect(apiRequest.mock.calls[1]?.[0]).toBe(
      '/access/s3/sessions/session-key-a/refresh',
    )
    expect(apiRequest.mock.calls[1]?.[1]).toEqual({ method: 'POST' })

    const signed = new URL(await s3.downloadUrl('bucket-a', 'object.txt', null))
    expect(signed.searchParams.get('X-Amz-Security-Token')).toBe('token-b')

    const nextBoundary =
      115 * 60 * 1000 -
      sessionModule.S3_SESSION_REFRESH_WINDOW_MS +
      sessionModule.s3SessionRefreshJitterMs(minted.access_key_id)
    await vi.advanceTimersByTimeAsync(nextBoundary - boundary - 1)
    expect(apiRequest).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(1)
    expect(apiRequest).toHaveBeenCalledTimes(3)
    expect(apiRequest.mock.calls[2]?.[0]).toBe(
      '/access/s3/sessions/session-key-a/refresh',
    )
  })

  it('starts no second refresh while one is pending', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-19T10:00:00.000Z'))
    const minted = sessionResponse()
    let finishRefresh: (response: S3SessionResponse) => void = () => {}
    apiRequest
      .mockResolvedValueOnce(minted)
      .mockReturnValueOnce(new Promise((resolve) => (finishRefresh = resolve)))
    await s3.activateContext(null, 'group-a')
    await s3.downloadUrl('bucket-a', 'object.txt', null)
    const boundary =
      60 * 60 * 1000 -
      sessionModule.S3_SESSION_REFRESH_WINDOW_MS +
      sessionModule.s3SessionRefreshJitterMs(minted.access_key_id)

    await vi.advanceTimersByTimeAsync(boundary)
    expect(s3.activeSession.value?.state).toBe('refreshing')
    await s3.downloadUrl('bucket-a', 'object.txt', null)
    await vi.advanceTimersByTimeAsync(1000)
    expect(apiRequest).toHaveBeenCalledTimes(2)

    finishRefresh(
      sessionResponse({
        session_token: 'token-b',
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      }),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(s3.activeSession.value).toMatchObject({ state: 'active', sessionToken: 'token-b' })
    expect(apiRequest).toHaveBeenCalledTimes(2)
  })

  it('replaces a session the node no longer accepts', async () => {
    apiRequest
      .mockResolvedValueOnce(sessionResponse())
      .mockResolvedValueOnce(sessionResponse({ access_key_id: 'session-key-b', session_token: 'token-b' }))
    await s3.activateContext(null, 'group-a')
    const rejected = s3.referenceForContext(null, 'group-a')!

    await s3.replaceSession(rejected)

    expect(apiRequest.mock.calls[1]?.[0]).toBe('/access/s3/sessions')
    expect(s3.referenceForContext(null, 'group-a')?.accessKeyId).toBe('session-key-b')
    expect(s3.activeSession.value).toMatchObject({ accessKeyId: 'session-key-b', state: 'active' })
    // A stale reference to an already replaced session mints nothing more.
    await s3.replaceSession(rejected)
    expect(apiRequest).toHaveBeenCalledTimes(2)
  })

  it('surfaces a failed refresh, keeps the valid session, and blocks it at expiry', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-19T10:00:00.000Z'))
    const minted = sessionResponse()
    apiRequest.mockResolvedValueOnce(minted).mockRejectedValueOnce(new Error('refresh unavailable'))
    await s3.activateContext(null, 'group-a')
    await s3.downloadUrl('bucket-a', 'object.txt', null)
    const boundary =
      60 * 60 * 1000 -
      sessionModule.S3_SESSION_REFRESH_WINDOW_MS +
      sessionModule.s3SessionRefreshJitterMs(minted.access_key_id)

    await vi.advanceTimersByTimeAsync(boundary)

    expect(s3.activeSession.value).toMatchObject({
      state: 'warning',
      warning: expect.stringContaining('refresh unavailable'),
    })
    expect(s3.hasActiveKey.value).toBe(true)
    expect(apiRequest).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(60 * 60 * 1000 - boundary)
    expect(s3.activeSession.value?.state).toBe('expired')
    expect(s3.hasActiveKey.value).toBe(false)
    expect(apiRequest).toHaveBeenCalledTimes(2)
  })
})

describe('portal S3 session refresh limits', () => {
  it('stops refreshing a session the sign-in cannot extend until the sign-in is renewed', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-19T10:00:00.000Z'))
    const minted = sessionResponse()
    apiRequest
      .mockResolvedValueOnce(minted)
      .mockResolvedValueOnce(sessionResponse({ session_token: 'token-b', expires_at: minted.expires_at }))
      .mockResolvedValueOnce(
        sessionResponse({
          session_token: 'token-c',
          expires_at: new Date(Date.now() + 115 * 60 * 1000).toISOString(),
        }),
      )
    await s3.activateContext(null, 'group-a')
    await s3.downloadUrl('bucket-a', 'object.txt', null)
    const boundary =
      60 * 60 * 1000 -
      sessionModule.S3_SESSION_REFRESH_WINDOW_MS +
      sessionModule.s3SessionRefreshJitterMs(minted.access_key_id)

    await vi.advanceTimersByTimeAsync(boundary)
    expect(apiRequest).toHaveBeenCalledTimes(2)
    expect(s3.activeSession.value).toMatchObject({ state: 'warning', sessionToken: 'token-b' })

    // Using the session again must not rotate the credentials once more.
    await s3.downloadUrl('bucket-a', 'object.txt', null)
    await vi.advanceTimersByTimeAsync(60 * 1000)
    expect(apiRequest).toHaveBeenCalledTimes(2)

    authToken.value = 'bearer-a-renewed'
    await nextTick()
    await vi.advanceTimersByTimeAsync(sessionModule.s3SessionRefreshJitterMs(minted.access_key_id))
    expect(apiRequest).toHaveBeenCalledTimes(3)
    expect(s3.activeSession.value).toMatchObject({ state: 'active', sessionToken: 'token-c' })
  })
})

describe('portal S3 session boundaries and node scope', () => {
  it('keeps sessions for a same-user token refresh and clears them for user or API changes', async () => {
    await s3.activateContext(null, 'group-a')

    authToken.value = 'bearer-a-refreshed'
    currentUser.value = null
    await nextTick()
    expect(s3.sessions.value.size).toBe(1)
    currentUser.value = { id: 'user-a' }
    await nextTick()
    expect(s3.sessions.value.size).toBe(1)

    currentUser.value = { id: 'user-b' }
    await nextTick()
    expect(s3.sessions.value.size).toBe(0)

    apiRequest.mockResolvedValueOnce(sessionResponse())
    await s3.activateContext(null, 'group-a')
    expect(s3.sessions.value.size).toBe(1)
    apiBaseUrl.value = 'https://api.other.test/api/v1'
    await nextTick()
    expect(s3.sessions.value.size).toBe(0)
  })

  it('revokes the sessions of this tab when the page is hidden, and only those', async () => {
    await s3.activateContext(null, 'group-a')
    apiRequest.mockResolvedValueOnce(sessionResponse({ access_key_id: 'session-key-b', issuer_node: { node_id: 'node-b', s3_endpoint: 'https://s3.node-b.test' } }))
    await s3.referenceForNode('node-b', 'group-a')
    expect(pageHide).toBeTypeOf('function')

    pageHide!()

    expect(fetchMock.mock.calls).toEqual([
      ['https://api.node-a.test/api/v1/access/s3/sessions/session-key-a', { method: 'DELETE', headers: { Authorization: 'Bearer bearer-a' }, keepalive: true }],
      ['https://api.node-b.test/api/v1/access/s3/sessions/session-key-b', { method: 'DELETE', headers: { Authorization: 'Bearer bearer-a' }, keepalive: true }],
    ])
    expect(s3.sessions.value.size).toBe(0)
  })

  it('revokes the sessions with the token of the sign-in that ends', async () => {
    await s3.activateContext(null, 'group-a')

    authToken.value = ''
    await nextTick()

    expect(s3.sessions.value.size).toBe(0)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.node-a.test/api/v1/access/s3/sessions/session-key-a',
      { method: 'DELETE', headers: { Authorization: 'Bearer bearer-a' }, keepalive: true },
    )
  })

  it('revokes a session minted after the account changed with the token that minted it', async () => {
    let answer!: (response: S3SessionResponse) => void
    apiRequest.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const opening = s3.activateContext(null, 'group-a')
    await vi.waitFor(() => expect(apiRequest).toHaveBeenCalledTimes(1))

    authToken.value = 'bearer-b'
    currentUser.value = { id: 'user-b' }
    await nextTick()
    answer(sessionResponse())

    await expect(opening).rejects.toMatchObject({ name: 'AbortError' })
    expect(s3.sessions.value.size).toBe(0)
    expect(apiRequest).toHaveBeenLastCalledWith(
      '/access/s3/sessions/session-key-a',
      { method: 'DELETE' },
      { baseUrl: 'https://api.node-a.test/api/v1', token: 'bearer-a' },
    )
  })

  it('rejects a wrong-node operation before constructing a request', async () => {
    await s3.activateContext(null, 'group-a')

    expect(s3.contextMismatch('node-b')).toEqual({
      issuerNodeId: 'node-a',
      requiredNodeId: 'node-b',
    })
    await expect(s3.downloadUrl('bucket-a', 'object.txt', 'node-b')).rejects.toMatchObject({
      name: 'S3ContextMismatchError',
      issuerNodeId: 'node-a',
      requiredNodeId: 'node-b',
    })
  })

  it('signs the key and version of a pasted versioned node URL', async () => {
    await s3.activateContext(null, 'group-a')
    fetchMock.mockImplementationOnce(async () => new Response('shapes'))
    const url = 'https://s3.node-a.test/profiles-x/profiles/p/shapes.ttl?versionId=01JV0A'
    await expect(s3.fetchUrlText(url)).resolves.toBe('shapes')
    const signed = new URL(String((fetchMock.mock.calls.at(-1) as unknown as [string])[0]))
    expect(signed.pathname).toBe('/profiles-x/profiles/p/shapes.ttl')
    expect(signed.searchParams.get('versionId')).toBe('01JV0A')
    expect(signed.searchParams.get('X-Amz-Security-Token')).toBe('token-a')
  })

  it('reads a public file on another node without the session', async () => {
    await s3.activateContext(null, 'group-a')
    const fetchMock = vi.fn(async () => new Response('shapes'))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const url = 'https://s3.node-b.test/profiles-x/profiles/p/shapes.ttl'
      await expect(s3.fetchUrlText(url)).resolves.toBe('shapes')
      expect(fetchMock).toHaveBeenCalledWith(url, { cache: 'no-cache' })
      expect(s3.activeContext.value).toMatchObject({ nodeId: 'node-a', groupId: 'group-a' })
      expect(apiRequest).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps independent node and group sessions in memory', async () => {
    apiRequest
      .mockResolvedValueOnce(sessionResponse())
      .mockResolvedValueOnce(
        sessionResponse({
          access_key_id: 'session-key-b',
          secret_access_key: 'secret-b',
          session_token: 'token-b',
          group: { id: 'group-b' },
          issuer_node: { node_id: 'node-b', s3_endpoint: 'https://s3.node-b.test' },
        }),
      )

    await s3.activateContext(null, 'group-a')
    await s3.activateContext('node-b', 'group-b')

    expect(s3.sessions.value.size).toBe(2)
    expect(s3.activeContext.value).toMatchObject({ nodeId: 'node-b', groupId: 'group-b' })
    expect(s3.referenceForContext(null, 'group-a')).toEqual({
      nodeId: 'node-a',
      groupId: 'group-a',
      accessKeyId: 'session-key-a',
    })
    expect(apiRequest.mock.calls[1]?.[2]).toMatchObject({
      baseUrl: 'https://api.node-b.test/api/v1',
    })

    await s3.activateContext(null, 'group-a')
    expect(apiRequest).toHaveBeenCalledTimes(2)
    expect(s3.activeContext.value).toMatchObject({ nodeId: 'node-a', groupId: 'group-a' })
  })
})

describe('session restrictions', () => {
  it('allows read-only paths while denying write and lets deny override write', () => {
    const path = '/realm-a/g/group-a/data/node-a/bucket-a/folder/object.txt'

    expect(
      sessionModule.s3RestrictionsAllowPath(
        [{ pattern: '/realm-a/g/group-a/data/node-a/bucket-a/**', permission: 'read' }],
        path,
        'read',
      ),
    ).toBe(true)
    expect(
      sessionModule.s3RestrictionsAllowPath(
        [{ pattern: '/realm-a/g/group-a/data/node-a/bucket-a/**', permission: 'read' }],
        path,
        'write',
      ),
    ).toBe(false)
    expect(
      sessionModule.s3RestrictionsAllowPath(
        [
          { pattern: '/realm-a/g/group-a/data/node-a/bucket-a/**', permission: 'write' },
          { pattern: path, permission: 'deny' },
        ],
        path,
        'write',
      ),
    ).toBe(false)
  })

  it('gates active-context write and recursive delete capabilities', async () => {
    const bucketRoot = '/realm-a/g/group-a/data/node-a/bucket-a'
    apiRequest.mockResolvedValueOnce(
      sessionResponse({ restrictions: [{ pattern: `${bucketRoot}/**`, permission: 'read' }] }),
    )
    await s3.activateContext(null, 'group-a')

    expect(s3.canRead('bucket-a', 'object.txt', null)).toBe(true)
    expect(s3.canWrite('bucket-a', 'object.txt', null)).toBe(false)
    expect(s3.canWritePrefix('bucket-a', '', null)).toBe(false)
    expect(s3.canDeletePrefix('bucket-a', '', null)).toBe(false)

    s3.clearSessions()
    apiRequest.mockResolvedValueOnce(
      sessionResponse({
        restrictions: [
          { pattern: `${bucketRoot}/**`, permission: 'write' },
          { pattern: `${bucketRoot}/protected/**`, permission: 'deny' },
        ],
      }),
    )
    await s3.activateContext(null, 'group-a')

    expect(s3.canWrite('bucket-a', 'ordinary.txt', null)).toBe(true)
    expect(s3.canDeletePrefix('bucket-a', '', null)).toBe(false)
  })

  it('reads only for a viewer, whose session the node leaves unrestricted', async () => {
    await s3.activateContext(null, 'group-a')
    expect(s3.canWritePrefix('bucket-a', '', null)).toBe(true)
    const writer = userInfo.value
    userInfo.value = { groups: [{ group_id: 'group-a', roles: [{ role_id: 'viewer', name: 'viewer', permissions: { '/realm-a/g/group-a/data/**': 'Read' } }] }] }
    try {
      expect(s3.canRead('bucket-a', 'object.txt', null)).toBe(true)
      expect(s3.canWrite('bucket-a', 'object.txt', null)).toBe(false)
      expect(s3.canWritePrefix('bucket-a', '', null)).toBe(false)
      expect(s3.canDeletePrefix('bucket-a', 'folder/', null)).toBe(false)
    } finally {
      userInfo.value = writer
    }
  })

  it('hides write and delete on a bucket blocked by a DENY role', async () => {
    await s3.activateContext(null, 'group-a')
    const writer = userInfo.value
    userInfo.value = {
      groups: [{
        group_id: 'group-a',
        roles: [
          { role_id: 'user', name: 'user', permissions: { '/realm-a/g/group-a/data/**': 'Write' } },
          { role_id: 'block', name: 'block', permissions: { '/realm-a/g/group-a/data/node-a/bucket-a/**': 'Deny' } },
        ],
      }],
    }
    try {
      expect(s3.canWrite('bucket-a', 'object.txt', null)).toBe(false)
      expect(s3.canWritePrefix('bucket-a', '', null)).toBe(false)
      expect(s3.canDeletePrefix('bucket-a', '', null)).toBe(false)
      expect(s3.canWritePrefix('bucket-b', '', null)).toBe(true)
    } finally {
      userInfo.value = writer
    }
  })
})

describe('ordinary operation errors', () => {
  it('presents a fenced purge as a retryable location message', () => {
    expect(
      sessionModule.s3ErrorMessage({
        name: 'PurgeInProgress',
        message: 'backend detail',
        $metadata: { httpStatusCode: 503 },
      }),
    ).toBe('A permanent deletion is running here; retry when it completes.')
    expect(
      sessionModule.isS3PurgeInProgressError({
        name: 'S3ServiceException',
        Code: 'PurgeInProgress',
        statusCode: 503,
      }),
    ).toBe(true)
    expect(
      sessionModule.isS3PurgeInProgressError({
        name: 'PurgeInProgress',
        $metadata: { httpStatusCode: 409 },
      }),
    ).toBe(false)
  })
})
