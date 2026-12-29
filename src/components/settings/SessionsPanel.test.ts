import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import { SESSION_KIND_LABELS, type UserSession } from '@/lib/api/sessions'
import { formatDateTime, relativeTime, spaced } from '@/lib/utils'

function session(overrides: Partial<UserSession> = {}): UserSession {
  return {
    session_id: 's1',
    kind: 'assistant',
    label: 'Claude Code',
    created_at: new Date(Date.now() - 60_000).toISOString(),
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    revoked: false,
    current: false,
    ...overrides,
  }
}

const sessions = ref<UserSession[]>([])
const listed = ref(true)
const sessionEpoch = ref(1)
const revoke = vi.fn(async () => false)
const load = vi.fn(async () => undefined)
const signOut = vi.fn(async () => undefined)
const revokeSession = vi.fn(async () => undefined)
const remoteLoad = vi.fn(async () => undefined)
const reload = vi.fn(async () => undefined)
const LOCAL = { nodeId: 'n1', label: 'Giessen main', local: true, client: {} }
const OTHER = { nodeId: 'n2', label: 'Marburg storage', local: false, client: { baseUrl: 'https://n2.test/api/v1' } }
const remoteRows = ref<Array<{ node: typeof OTHER; item: UserSession }>>([])
const failed = ref<Array<typeof OTHER>>([])

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const SpanStub = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const EmptyStub = defineComponent(() => () => null)

const SessionsPanel = compileClientComponent(new URL('./SessionsPanel.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.actions?.()))),
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/RefreshButton.vue': moduleDefault(ButtonStub),
  '@/components/ui/RefusalNote.vue': moduleDefault(defineComponent({ props: { message: { type: String, default: '' } }, setup: (props) => () => h('p', props.message) })),
  '@/components/ui/Notice.vue': moduleDefault(SpanStub),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: ['title'], setup: (props) => () => h('p', props.title) })),
  '@/components/ui/ListSkeleton.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent({
    props: ['page', 'pageSize', 'total'],
    emits: ['update:page'],
    setup: (props, { emit }) => () => h('button', { onClick: () => emit('update:page', props.page + 1) }, `Next page of ${props.total}`),
  })),
  '@/components/settings/nodeLists': {
    useListNodes: () => ref([LOCAL, OTHER]),
    useNodeLists: () => ({ rows: remoteRows, failed, loaded: ref(true), load: remoteLoad, reload }),
    joinNames: (names: string[]) => names.join(' and '),
  },
  '@/composables/useAruna': { useAruna: () => ({ currentUser: ref({ id: 'u1' }), sessionEpoch }) },
  '@/composables/useAuth': { useAuth: () => ({ signOut }) },
  '@/composables/useUserSessions': {
    useUserSessions: () => ({
      sessions,
      listed,
      loading: ref(false),
      error: ref(null),
      busyIds: ref<string[]>([]),
      load,
      revoke,
    }),
  },
  '@/lib/api': { SESSION_KIND_LABELS, listSessions: vi.fn(), revokeSession, apiErrorMessage: String },
  '@/lib/utils': { formatDateTime, relativeTime, spaced },
})

beforeEach(() => {
  sessions.value = []
  listed.value = true
  revoke.mockClear()
  revoke.mockResolvedValue(false)
  signOut.mockClear()
  revokeSession.mockClear()
  reload.mockClear()
  remoteRows.value = []
  failed.value = []
})

describe('SessionsPanel', () => {
  it('names where a sign-in is with its label, and keeps the id for hover', async () => {
    sessions.value = [session({ kind: 'portal', label: 'Portal sign-in', current: true })]
    const { root } = await mountApp(SessionsPanel)
    const where = nodes(root).find((node) => node.tag === 'td' && content(node).includes('Portal'))!

    expect(content(where)).toContain('this browser')
    expect(content(where)).not.toContain('Portal sign-in')
    expect(where.props.title).toBe('Portal sign-in, s1')
  })

  it('shows this browser and the newest ten first, the rest on the next page', async () => {
    sessions.value = Array.from({ length: 13 }, (_, index) =>
      session({ session_id: `s${index}`, created_at: new Date(Date.UTC(2026, 9, 1 + index)).toISOString() }))
    sessions.value[0] = { ...sessions.value[0], current: true }
    const { root } = await mountApp(SessionsPanel)
    const ids = () =>
      nodes(root).filter((node) => node.tag === 'td' && /, s\d+$/.test(String(node.props.title))).map((node) => String(node.props.title).split(', ').pop())

    expect(ids()).toEqual(['s0', 's12', 's11', 's10', 's9', 's8', 's7', 's6', 's5', 's4'])
    await click(button(root, 'Next page of 13'))
    expect(ids()).toEqual(['s3', 's2', 's1'])
  })

  it('lists the sign-ins of another node with its name and revokes them there', async () => {
    sessions.value = [session({ session_id: 'here', current: true })]
    remoteRows.value = [{ node: OTHER, item: session({ session_id: 'far', kind: 'api', label: 'Laptop script' }) }]
    const { root } = await mountApp(SessionsPanel)

    expect(content(root)).toContain('Marburg storage')
    expect(content(root)).toContain('Giessen main')
    await click(button(root, 'Revoke'))
    await click(button(root, 'Revoke'))
    expect(revokeSession).toHaveBeenCalledWith('far', OTHER.client)
    expect(revoke).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalledWith('n2')
  })

  it('says once how many others were signed out when a node refuses one', async () => {
    sessions.value = [session({ session_id: 'here', current: true }), session({ session_id: 'a' })]
    remoteRows.value = [{ node: OTHER, item: session({ session_id: 'far' }) }]
    revokeSession.mockRejectedValueOnce(new Error('No answer'))
    const { root } = await mountApp(SessionsPanel)

    await click(button(root, 'Sign out all others'))
    await click(button(root, 'Sign out'))
    expect(revoke).toHaveBeenCalledWith('a')
    expect(revokeSession).toHaveBeenCalledWith('far', OTHER.client)
    expect(content(root)).toContain('Signed out 1 of 2 other sign-ins. Marburg storage:')
  })

  it('counts a sign-in that its node holds no more as signed out', async () => {
    remoteRows.value = [{ node: OTHER, item: session({ session_id: 'far' }) }]
    const api = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
    revokeSession.mockImplementationOnce(api.revokeSession as never)
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    vi.stubGlobal('fetch', vi.fn(async (_url: URL, init: RequestInit) => (init.method === 'DELETE' ? Response.json({ error: 'Not found' }, { status: 404 }) : Response.json({ sessions: [] }))))
    const { root } = await mountApp(SessionsPanel)

    await click(button(root, 'Sign out all others'))
    await click(button(root, 'Sign out'))
    vi.unstubAllGlobals()
    expect(revokeSession).toHaveBeenCalledWith('far', OTHER.client)
    expect(reload).toHaveBeenCalledWith('n2')
    expect(content(root)).not.toContain('Not found')
    expect(content(root)).not.toContain('Signed out 0 of 1')
  })

  it('names a node that did not answer, so its sign-ins read as unknown', async () => {
    sessions.value = [session({ session_id: 'here', current: true })]
    failed.value = [OTHER]
    const { root } = await mountApp(SessionsPanel)

    expect(content(root)).toContain('Marburg storage did not answer. Your sign-ins there are unknown.')
    await click(button(root, 'Try again'))
    expect(remoteLoad).toHaveBeenCalled()
  })

  it('signs out every other open sign-in after asking, never this browser', async () => {
    sessions.value = [
      session({ session_id: 'here', current: true }),
      session({ session_id: 'a', created_at: '2026-10-28T11:00:00Z' }),
      session({ session_id: 'b', created_at: '2026-10-28T10:00:00Z' }),
      session({ session_id: 'gone', revoked: true }),
    ]
    const { root } = await mountApp(SessionsPanel)

    await click(button(root, 'Sign out all others'))
    expect(revoke).not.toHaveBeenCalled()
    expect(content(root)).toContain('Sign out 2 other sign-ins?')
    await click(button(root, 'Sign out'))
    expect(revoke.mock.calls).toEqual([['a'], ['b']])
    expect(signOut).not.toHaveBeenCalled()
  })

  it('marks a revoked session and offers no revoke action for it', async () => {
    sessions.value = [session({ revoked: true })]
    const { root } = await mountApp(SessionsPanel)

    expect(content(root)).toContain('Revoked')
    expect(() => button(root, 'Revoke')).toThrow()
  })

  it('asks before revoking and only then calls the api', async () => {
    sessions.value = [session()]
    const { root } = await mountApp(SessionsPanel)

    await click(button(root, 'Revoke'))
    expect(revoke).not.toHaveBeenCalled()
    expect(content(root)).toContain('Revoke sign-in')

    await click(button(root, 'Revoke'))
    expect(revoke).toHaveBeenCalledWith('s1')
    expect(signOut).not.toHaveBeenCalled()
  })

  it('offers no revoke on this browser, which signs out from the account menu', async () => {
    sessions.value = [session({ current: true })]
    const { root } = await mountApp(SessionsPanel)

    expect(content(root)).toContain('this browser')
    expect(nodes(root).some((node) => node.tag === 'button' && content(node).includes('Revoke'))).toBe(false)
  })

  it('stops signing out the others once another token is applied', async () => {
    sessions.value = [session({ session_id: 'here', current: true }), session({ session_id: 'a' }), session({ session_id: 'b' })]
    revoke.mockImplementationOnce(async () => {
      sessionEpoch.value++
      listed.value = false
      return false
    })
    const { root } = await mountApp(SessionsPanel)

    await click(button(root, 'Sign out all others'))
    await click(button(root, 'Sign out'))
    expect(revoke.mock.calls).toEqual([['a']])
  })

  it('offers no sign out of the others until this session has listed them', async () => {
    sessions.value = [session({ session_id: 'here', current: true }), session({ session_id: 'a' })]
    listed.value = false
    const { root } = await mountApp(SessionsPanel)

    expect(button(root, 'Sign out all others').props.disabled).toBe(true)
  })
})
