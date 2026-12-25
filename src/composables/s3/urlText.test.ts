import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const state = vi.hoisted(() => ({
  clientCalls: [] as unknown[][],
  referenceForNode: vi.fn(),
}))
const hasActiveKey = ref(false)
const activeSession = ref<{ groupId: string } | null>(null)
const authToken = ref<string | null>(null)
const currentUser = ref<{ id: string } | null>(null)
const myGroups = ref<Array<{ id: string }>>([])
const activeGroupId = ref('')
const mismatch = ref<{ issuerNodeId: string; requiredNodeId: string } | null>(null)

vi.mock('./client', () => ({
  client: (...args: unknown[]) => {
    state.clientCalls.push(args)
    return {}
  },
}))
vi.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: async () => 'https://s3.example/signed' }))
vi.mock('./session', () => ({
  hasActiveKey,
  activeSession,
  contextMismatch: () => mismatch.value,
  referenceForNode: state.referenceForNode,
}))
vi.mock('./endpoints', () => ({
  resolveObjectUrl: (url: string) => (url.startsWith('https://node-2.example/')
    ? { bucket: 'profiles', key: url.slice('https://node-2.example/profiles/'.length), nodeId: 'node-2' }
    : null),
}))
vi.mock('../useGroupSelection', () => ({ activeGroupId }))
vi.mock('../useAruna', () => ({
  useAruna: () => ({ authToken, apiBaseUrl: ref('https://node-1.example/api/v1'), currentUser, myGroups }),
}))

const { fetchUrlText } = await import('./objects')

const ARTIFACT = 'https://node-2.example/profiles/lab/shapes.ttl'
const REFERENCE = { nodeId: 'node-2', groupId: 'group-a', accessKeyId: 'AK1' }

// Each read gets a fresh response, since a body is read once.
function serve(signed: () => Response, anonymous: () => Response) {
  const fetch = vi.fn(async (url: string) => (url === 'https://s3.example/signed' ? signed() : anonymous()))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

beforeEach(() => {
  state.clientCalls.length = 0
  state.referenceForNode.mockReset().mockResolvedValue(REFERENCE)
  hasActiveKey.value = false
  activeSession.value = null
  mismatch.value = null
  authToken.value = 'token'
  currentUser.value = { id: 'user-1' }
  myGroups.value = [{ id: 'group-first' }]
  activeGroupId.value = 'group-active'
})

afterEach(() => vi.unstubAllGlobals())

describe('fetchUrlText', () => {
  it('reads a realm file through a temporary session when no S3 session is open yet', async () => {
    serve(() => new Response('signed shapes'), () => new Response('', { status: 403 }))

    expect(await fetchUrlText(ARTIFACT, { groupId: 'group-a' })).toBe('signed shapes')
    expect(state.referenceForNode).toHaveBeenCalledWith('node-2', 'group-a')
    expect(state.clientCalls).toEqual([['node-2', REFERENCE]])
  })

  it('falls back to the active group, then the first membership', async () => {
    serve(() => new Response('ok'), () => new Response('', { status: 403 }))

    await fetchUrlText(ARTIFACT)
    activeGroupId.value = ''
    await fetchUrlText(ARTIFACT)
    expect(state.referenceForNode.mock.calls).toEqual([['node-2', 'group-active'], ['node-2', 'group-first']])
  })

  it('uses the open session when it already serves the file node', async () => {
    hasActiveKey.value = true
    serve(() => new Response('active shapes'), () => new Response('', { status: 403 }))

    expect(await fetchUrlText(ARTIFACT)).toBe('active shapes')
    expect(state.referenceForNode).not.toHaveBeenCalled()
    expect(state.clientCalls).toEqual([['node-2', undefined]])
  })

  it('opens a session of the asked group when the open one serves another group', async () => {
    hasActiveKey.value = true
    activeSession.value = { groupId: 'group-x' }
    serve(() => new Response('group a shapes'), () => new Response('', { status: 403 }))

    expect(await fetchUrlText(ARTIFACT, { groupId: 'group-a' })).toBe('group a shapes')
    expect(state.referenceForNode).toHaveBeenCalledWith('node-2', 'group-a')
    expect(state.clientCalls).toEqual([['node-2', REFERENCE]])
  })

  it('opens a session of the file node when the open one serves another node', async () => {
    hasActiveKey.value = true
    mismatch.value = { issuerNodeId: 'node-1', requiredNodeId: 'node-2' }
    serve(() => new Response('node 2 shapes'), () => new Response('', { status: 403 }))

    expect(await fetchUrlText(ARTIFACT, { groupId: 'group-a' })).toBe('node 2 shapes')
    expect(state.referenceForNode).toHaveBeenCalledWith('node-2', 'group-a')
  })

  it('reads as a visitor when signed out, without a group, or when the session is refused', async () => {
    const fetch = serve(() => new Response('signed'), () => new Response('public shapes'))

    currentUser.value = null
    expect(await fetchUrlText(ARTIFACT)).toBe('public shapes')
    currentUser.value = { id: 'user-1' }
    activeGroupId.value = ''
    myGroups.value = []
    expect(await fetchUrlText(ARTIFACT)).toBe('public shapes')
    myGroups.value = [{ id: 'group-first' }]
    state.referenceForNode.mockRejectedValueOnce(new Error('refused'))
    expect(await fetchUrlText(ARTIFACT)).toBe('public shapes')

    expect(state.referenceForNode).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([ARTIFACT, ARTIFACT, ARTIFACT])
  })

  it('reads as a visitor when the group session cannot reach the file', async () => {
    serve(() => new Response('', { status: 403 }), () => new Response('public shapes'))

    expect(await fetchUrlText(ARTIFACT, { groupId: 'group-a' })).toBe('public shapes')
  })

  it('fetches an external host directly', async () => {
    const fetch = serve(() => new Response('signed'), () => new Response('external'))

    expect(await fetchUrlText('https://example.org/shapes.ttl')).toBe('external')
    expect(state.referenceForNode).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledWith('https://example.org/shapes.ttl', { cache: 'no-cache' })
  })
})
