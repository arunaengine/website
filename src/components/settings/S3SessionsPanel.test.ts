import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Api from '@/lib/api'
import { isUnsupportedEndpoint } from '@/composables/aruna/connectors'
import { relativeTime, spaced, truncateMiddle } from '@/lib/utils'

interface Call {
  url: string
  method: string
}

function stubFetch(responses: Array<{ payload?: unknown; status?: number }>): Call[] {
  const calls: Call[] = []
  const queue = [...responses]
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  vi.stubGlobal('fetch', vi.fn(async (input: URL, init: RequestInit) => {
    calls.push({ url: String(input), method: init.method ?? 'GET' })
    const next = queue.shift() ?? { payload: { sessions: [] } }
    const status = next.status ?? 200
    if (status === 204 || status >= 400) return new Response(null, { status })
    return new Response(JSON.stringify(next.payload), { status })
  }))
  return calls
}

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const NoteStub = defineComponent({
  props: { message: { type: String, default: '' } },
  setup: (props) => () => h('p', props.message),
})

const aruna = {
  apiBaseUrl: ref('https://api.test/api/v1'),
  authToken: ref('bearer-1'),
  currentUser: ref<Record<string, unknown> | null>({ id: 'u1' }),
  myGroups: ref([{ id: 'g1', name: 'Genomics' }]),
  discoverableGroups: ref([]),
  credentials: ref<Array<Record<string, string>>>([]),
  credentialsError: ref<string | null>(null),
  loadAuthenticated: vi.fn(async () => undefined),
  revokeS3Credential: vi.fn(async () => undefined),
}

// The query of the settings route; the first steps link here with `create=key`.
const routeQuery = ref<Record<string, string>>({})
let names: Record<string, string> = {}
const DialogStub = defineComponent({ props: { open: Boolean }, setup: (props) => () => h('div', props.open ? 'create dialog open' : '') })

const LOCAL = { nodeId: 'n1', label: 'Giessen main', local: true, client: {} }
const OTHER = { nodeId: 'n2', label: 'Marburg storage', local: false, client: { baseUrl: 'https://n2.test/api/v1', token: 'bearer-1' } }
const remoteRows = ref<Array<{ node: typeof OTHER; item: { keys: unknown[]; sessions: unknown[] } }>>([])
const failed = ref<Array<typeof OTHER>>([])
const reload = vi.fn(async () => undefined)
const revokeDeviceCredential = vi.fn(async () => undefined)

const S3SessionsPanel = compileClientComponent(new URL('./S3SessionsPanel.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/settings/SectionRow.vue': { __esModule: true, default: defineComponent({ props: { title: String, note: { type: String, default: 'None' } }, setup: (props, { slots }) => () => h('section', [`${props.title} ${props.note}`, slots.actions?.()]) }) },
  '@/components/settings/KeyDetails.vue': moduleDefault(defineComponent({ props: { entry: Object }, setup: (props) => () => h('dialog', Object.values(props.entry as object).join(' ')) })),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(defineComponent({
    props: { open: Boolean, title: String },
    emits: ['confirm'],
    setup: (props, { emit }) => () => (props.open ? h('div', [props.title, h('button', { onClick: () => emit('confirm') }, 'Confirm revoke')]) : null),
  })),
  '@/components/ui/RefreshButton.vue': moduleDefault(ButtonStub),
  '@/components/ui/RefusalNote.vue': moduleDefault(NoteStub),
  '@/components/ui/Notice.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.()))),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })),
  '@/components/ui/ListSkeleton.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/settings/nodeLists': {
    useListNodes: () => ref([LOCAL, OTHER]),
    useNodeLists: () => ({ rows: remoteRows, failed, loaded: ref(true), load: vi.fn(), reload }),
    joinNames: (names: string[]) => names.join(' and '),
  },
  '@/lib/deviceApi': { listDeviceCredentials: vi.fn(), revokeDeviceCredential },
  '@/components/ui/Badge.vue': moduleDefault(defineComponent((_, { slots }) => () => h('span', slots.default?.()))),
  '@/components/data/CreateCredentialDialog.vue': moduleDefault(DialogStub),
  'vue-router': { RouterLink: defineComponent((_, { slots }) => () => h('a', slots.default?.())), useRoute: () => ({ query: routeQuery.value }) },
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.actions?.()))),
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
  '@/composables/useAruna': { useAruna: () => aruna, isUnsupportedEndpoint },
  '@/lib/api': Api,
  '@/lib/utils': { relativeTime, spaced, truncateMiddle },
  '@/lib/keyNames': { keyNames: () => names },
})

function session(overrides: Record<string, unknown> = {}) {
  return {
    access_key_id: 'AK1',
    group_id: 'g1',
    created_at: new Date(Date.now() - 60_000).toISOString(),
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    ...overrides,
  }
}

beforeEach(() => {
  aruna.currentUser.value = { id: 'u1' }
  aruna.credentials.value = []
  aruna.credentialsError.value = null
  aruna.loadAuthenticated.mockClear()
  aruna.revokeS3Credential.mockClear()
  routeQuery.value = {}
  remoteRows.value = []
  failed.value = []
  revokeDeviceCredential.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('S3SessionsPanel', () => {
  it('keeps the table inside a horizontal overflow boundary', async () => {
    stubFetch([{ payload: { sessions: [session()] } }])
    const { root } = await mountApp(S3SessionsPanel)
    await vi.waitFor(() => expect(content(root)).toContain('AK1'))
    const all = nodes(root)
    const table = all.find((node) => node.tag === 'table')!
    const parent = all.find((node) => node.children.includes(table))!

    expect(String(parent.props.class)).toContain('overflow-x-auto')
    expect(String(all.find((node) => node.children.includes(parent))!.props.class)).toContain('overflow-hidden')
  })

  it('lists a session with its key, group and expiry', async () => {
    const calls = stubFetch([{ payload: { sessions: [session()] } }])
    const { root } = await mountApp(S3SessionsPanel)

    await vi.waitFor(() => expect(content(root)).toContain('AK1'))
    expect(calls[0]).toEqual({ url: 'https://api.test/api/v1/access/s3/sessions', method: 'GET' })
    expect(content(root)).toContain('Genomics')
    expect(content(root)).toContain('in 1\u00a0hour')
  })

  it('names an empty list without a table', async () => {
    stubFetch([{ payload: { sessions: [] } }])
    const { root } = await mountApp(S3SessionsPanel)
    await vi.waitFor(() => expect(content(root)).toContain('S3 access keys None'))
    expect(nodes(root).some((node) => node.tag === 'table')).toBe(false)
  })

  it('revokes a session and drops its row', async () => {
    const calls = stubFetch([
      { payload: { sessions: [session(), session({ access_key_id: 'AK2' })] } },
      { status: 204 },
    ])
    const { root } = await mountApp(S3SessionsPanel)
    await vi.waitFor(() => expect(content(root)).toContain('AK1'))

    await click(button(root, 'Revoke'))

    await vi.waitFor(() => expect(content(root)).not.toContain('AK1'))
    expect(calls[1]).toEqual({
      url: 'https://api.test/api/v1/access/s3/sessions/AK1',
      method: 'DELETE',
    })
    expect(content(root)).toContain('AK2')
  })

  it('lists the long-lived keys and the temporary sessions in one table by kind', async () => {
    aruna.credentials.value = [{ access_key_id: 'LONG1', group_id: 'g1', status: 'active', expires_at: new Date(Date.now() + 86_400_000).toISOString() }]
    stubFetch([{ payload: { sessions: [session()] } }])
    const { root } = await mountApp(S3SessionsPanel)
    await vi.waitFor(() => expect(content(root)).toContain('AK1'))
    const text = content(root)

    expect(text).toMatch(/LONG1\s*Key\s*Expires in 1\u00a0day\s*Genomics\s*Giessen main\s*Key/)
    expect(text).toMatch(/AK1\s*Temporary\s*Expires in 1\u00a0hour\s*Genomics\s*Giessen main\s*Temporary/)
    // Both keys share group and node, so a phone names them once above the rows.
    expect(content(nodes(root).find((node) => node.props['data-shared-place'] !== undefined)!)).toMatch(/Group: Genomics\s*Node: Giessen main/)
    // A phone row names the key, its kind and its end; the key opens the rest.
    await click(nodes(root).find((node) => node.props['aria-label'] === 'Details of AK1')!)
    expect(content(nodes(root).find((node) => node.tag === 'dialog')!)).toMatch(/Genomics.*Temporary/)
    // A long-lived key is revoked only once the confirmation is accepted.
    await click(button(root, 'Revoke'))
    expect(aruna.revokeS3Credential).not.toHaveBeenCalled()
    expect(content(root)).toContain('Revoke the key LONG1')
    await click(button(root, 'Confirm revoke'))
    expect(aruna.revokeS3Credential).toHaveBeenCalledWith('LONG1')
  })

  it('names a long-lived key by the name given to it here, with its shortened ID', async () => {
    aruna.credentials.value = [{ access_key_id: 'AKSIMKJC0QVIUVI68PPY', group_id: 'g1', status: 'active', expires_at: new Date(Date.now() + 86_400_000).toISOString() }]
    names = { AKSIMKJC0QVIUVI68PPY: 'Mount review key' }
    try {
      stubFetch([{ payload: { sessions: [] } }])
      const { root } = await mountApp(S3SessionsPanel)
      await vi.waitFor(() => expect(content(root)).toContain('Mount review key'))
      expect(content(root)).toMatch(/Mount review key\s*AKSIMK…8PPY/)
    } finally {
      names = {}
    }
  })

  it('keeps the keys on a node without the session list', async () => {
    aruna.credentials.value = [{ access_key_id: 'LONG1', group_id: 'g1', status: 'active', expires_at: new Date(Date.now() + 86_400_000).toISOString() }]
    stubFetch([{ status: 404 }])
    const { root } = await mountApp(S3SessionsPanel)
    await flush()

    expect(content(root)).toContain('LONG1')
  })

  it('stays hidden without keys on a node without the list route', async () => {
    // A 404 means the node does not serve the feature, not that it failed.
    const calls = stubFetch([{ status: 404 }])
    const { root } = await mountApp(S3SessionsPanel, { props: { keys: false } })

    await vi.waitFor(() => expect(calls).toHaveLength(1))
    await flush()

    expect(content(root)).toBe('')
  })

  it('lists the keys of another node with its name and revokes them there', async () => {
    stubFetch([{ payload: { sessions: [] } }])
    remoteRows.value = [{ node: OTHER, item: { keys: [{ access_key_id: 'FAR1', group_id: 'g1', status: 'active', expires_at: new Date(Date.now() + 86_400_000).toISOString() }], sessions: [] } }]
    failed.value = [{ ...OTHER, nodeId: 'n3', label: 'Frankfurt compute' }]
    const { root } = await mountApp(S3SessionsPanel)
    await flush()

    expect(content(root)).toMatch(/FAR1\s*Key\s*Expires in 1\u00a0day\s*Genomics\s*Marburg storage\s*Key/)
    expect(content(root)).toContain('Frankfurt compute did not answer. Your keys there are unknown.')
    await click(button(root, 'Revoke'))
    await click(button(root, 'Confirm revoke'))
    expect(revokeDeviceCredential).toHaveBeenCalledWith('FAR1', OTHER.client)
    expect(aruna.revokeS3Credential).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalledWith('n2')
  })

  it('opens the create dialog when the first steps link here for a key', async () => {
    stubFetch([])
    const plain = await mountApp(S3SessionsPanel)
    expect(content(plain.root)).not.toContain('create dialog open')
    plain.app.unmount()

    routeQuery.value = { tab: 'access', create: 'key' }
    const linked = await mountApp(S3SessionsPanel)
    expect(content(linked.root)).toContain('create dialog open')
    linked.app.unmount()
  })

  it('shows a refusal with Try again instead of empty when local keys could not be read', async () => {
    aruna.credentialsError.value = 'Credentials unavailable'
    stubFetch([{ payload: { sessions: [] } }])
    const { root } = await mountApp(S3SessionsPanel)
    await flush()

    expect(content(root)).toContain('Giessen main: Credentials unavailable')
    expect(content(root)).not.toContain('S3 access keys None')
    expect(content(root)).not.toContain('No keys')
    await click(button(root, 'Try again'))
    expect(aruna.loadAuthenticated).toHaveBeenCalledTimes(1)
  })
})
