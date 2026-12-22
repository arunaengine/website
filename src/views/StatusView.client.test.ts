import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp } from '@/test/clientRender'
import * as NodeDisplay from '@/components/nodes/node-display'
import * as Promotion from '@/components/nodes/promotion'
import * as Placement from '@/lib/placement'
import * as Utils from '@/lib/utils'

const realmInfo = ref<Record<string, any> | null>(null)
const nodeInfo = ref<Record<string, any> | null>(null)
const loadRealmView = vi.fn(async (): Promise<unknown> => null)
const desktop = { on: false }
const isRealmAdmin = ref(false)
const loadInfo = vi.fn(async () => undefined)
// The desktop's own node, as the shell's device status names it.
const identity = ref<{ nodeId: string; realm: string } | null>(null)
const renameNode = vi.fn(async () => undefined)
const probeNode = vi.fn((_base: string, _token?: string | null): Promise<unknown> => new Promise(() => undefined))
// The route's query, which the router writes back as the page opens and closes a node.
const query = ref<Record<string, string>>({})
const router = {
  push: vi.fn((to: { query: Record<string, string> }) => void (query.value = to.query)),
  replace: vi.fn((to: { query: Record<string, string> }) => void (query.value = to.query)),
}

const node = (node_id: string, name?: string, present = true) => ({
  node_id,
  kind: 'server',
  configured: true,
  present,
  connection_status: present ? 'connected' : 'configured',
  placement: null,
  info: name ? { executors: [], labels: { name }, urls: {}, utilization: { storage_bytes_used: 1, heartbeat_at_ms: 1 }, updated_at_ms: 1 } : null,
})

const Plain = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const Empty = defineComponent(() => () => null)
// The map and the cards render what they were handed and offer their choices as buttons.
const MapStub = defineComponent({
  props: { nodes: { type: Array, default: () => [] } },
  emits: ['select'],
  setup: (props, { emit }) => () =>
    h('div', (props.nodes as Array<{ node_id: string }>).map((entry) => h('button', { 'data-map': entry.node_id, onClick: () => emit('select', entry.node_id) }, `map ${entry.node_id}`))),
})
const CardsStub = defineComponent({
  props: { nodes: { type: Array, default: () => [] }, rename: Function, lead: Function, stale: Boolean, startedAt: Object },
  emits: ['details'],
  setup: (props, { emit }) => () =>
    h('div', { 'data-started': JSON.stringify(props.startedAt ?? {}) }, (props.nodes as Array<{ node_id: string; present: boolean; info?: { labels?: Record<string, string> } | null }>).map((entry) =>
      h('button', { 'data-card': entry.node_id, onClick: () => emit('details', entry.node_id) }, `card ${entry.info?.labels?.name ?? 'unnamed'} ${props.stale ? 'unknown' : entry.present ? 'online' : 'offline'}${props.rename ? ' renamable' : ''}${props.lead?.(entry) ? `, ${props.lead(entry)}` : ''}`))),
})
// What the page hands the own node's details: is it a device, and which addresses come first.
const LocalStub = defineComponent({
  props: { device: Boolean, realmApi: String, publicApi: String },
  setup: (props) => () => h('div', `local device=${props.device} realm=${props.realmApi ?? '-'} api=${props.publicApi ?? '-'}`),
})
const DialogStub = defineComponent({
  props: { nodeId: String },
  emits: ['close'],
  setup: (props, { emit }) => () => h('button', { 'data-dialog': props.nodeId, onClick: () => emit('close') }, `dialog ${props.nodeId}`),
})

const StatusView = compileClientComponent(new URL('./StatusView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain, useRoute: () => ({ get query() { return query.value } }), useRouter: () => router },
  '@/components/dashboard/PageHeader.vue': moduleDefault(Plain),
  '@/components/dashboard/shareSteps': { fixedShares: (parts: object[]) => parts },
  '@/components/dashboard/RealmTopology.vue': moduleDefault(MapStub),
  '@/components/dashboard/NodeCards.vue': moduleDefault(CardsStub),
  '@/components/ui/RefreshButton.vue': moduleDefault(Empty),
  '@/components/dashboard/ShareNames.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/dashboard/OverviewCell.vue': moduleDefault(Empty),
  '@/components/ui/Button.vue': moduleDefault(Plain),
  '@/components/ui/SectionHeading.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Plain),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/InfoHint.vue': moduleDefault(Empty),
  '@/components/ui/ListSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/components/nodes/LocalNodeDetails.vue': moduleDefault(LocalStub),
  '@/components/nodes/NodeDialog.vue': moduleDefault(DialogStub),
  '@/components/placement/LocationAggregates.vue': moduleDefault(Empty),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(Empty),
  '@/components/nodes/node-display': NodeDisplay,
  '@/components/nodes/promotion': Promotion,
  '@/components/nodes/node-probe': {
    nodeApiBase: (entry: { info?: { urls?: { api?: string } } | null }) => entry.info?.urls?.api ?? null,
    probeNode,
  },
  '@/composables/useAruna': {
    useAruna: () => ({
      realm: ref({ id: 'realm-id', name: 'Test realm', description: '', color: '#08216C' }),
      realmInfo,
      nodeInfo,
      usageInfo: ref(null),
      apiBaseUrl: ref('/api/v1'),
      authToken: ref('session'),
      currentUser: ref({ id: 'u1' }),
      loadInfo,
      sessionEpoch: ref(0),
      loadRealmView,
      isRealmAdmin,
    }),
  },
  '@/composables/useNodeNames': { useNodeNames: () => ({ renameNode }) },
  '@/composables/useDeviceStatus': { useDeviceStatus: () => ({ identity }) },
  '@/composables/useRefresh': { useRefresh: (run: () => unknown) => ({ busy: ref(false), refresh: run }) },
  '@vueuse/core': { useDocumentVisibility: () => ref('hidden'), useIntervalFn: () => ({ pause: vi.fn(), resume: vi.fn() }) },
  '@/lib/poll': { onWake: () => () => {}, POLL_SLOW_MS: 15_000 },
  '@/lib/placement': Placement,
  '@/lib/utils': Utils,
  '@/lib/desktop': { isDesktop: () => desktop.on },
  '@/composables/useRealmNodes': { computerName: () => 'This computer' },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/composables/useFirstPaint': { useFirstPaint: () => ref(true) },
})

beforeEach(() => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
  vi.stubGlobal('document', { getElementById: () => null })
  desktop.on = false
  nodeInfo.value = { node: { peer_id: 'own-device' } }
  realmInfo.value = { metadata_replication: { default_replication_factor: 2 }, nodes: [node('server-a', 'Giessen storage')] }
  loadRealmView.mockReset().mockResolvedValue(null)
  isRealmAdmin.value = false
  identity.value = null
  query.value = {}
  loadInfo.mockReset().mockResolvedValue(undefined)
})

afterEach(() => vi.unstubAllGlobals())

describe('status nodes', () => {
  it('probes the nodes with the session and hands the cards only the starts they name', async () => {
    vi.useFakeTimers()
    try {
      const other = node('server-b', 'Marburg storage')
      other.info = { ...other.info!, urls: { api: 'https://api.server-b.example.org/api/v1' } } as never
      realmInfo.value = { metadata_replication: { default_replication_factor: 2 }, nodes: [node('server-a', 'Giessen storage'), other] }
      const services = { interfaces: { rest: { status: 'available' }, s3: { status: 'available' } } }
      nodeInfo.value = { node: { peer_id: 'server-a', started_at: '2026-11-01T00:00:00Z' }, services }
      probeNode.mockReset().mockResolvedValue({ state: 'ok', info: { node: {}, services }, usage: null })
      const mounted = await mountApp(StatusView)
      await vi.advanceTimersByTimeAsync(2_000)
      await flush()

      expect(probeNode).toHaveBeenCalledWith('https://api.server-b.example.org/api/v1', 'session', 'server-b')
      const cards = element(mounted.root, (entry) => entry.props['data-started'] !== undefined)
      expect(JSON.parse(cards.props['data-started'] as string)).toEqual({ 'server-a': '2026-11-01T00:00:00Z' })
      expect(mounted.errors).toEqual([])
      mounted.app.unmount()
    } finally {
      probeNode.mockReset().mockImplementation(() => new Promise(() => undefined))
      vi.useRealTimers()
    }
  })

  it('reads the cards from the realm snapshot the map shows in the desktop', async () => {
    desktop.on = true
    // The device's own copy knows the node only by id and has not heard from it.
    realmInfo.value = { metadata_replication: { default_replication_factor: 2 }, nodes: [node('server-a', undefined, false)] }
    loadRealmView.mockResolvedValue({ info: { node: { peer_id: 'server-a' } }, realm: { nodes: [node('server-a', 'Giessen storage')] } })
    const mounted = await mountApp(StatusView)
    await flush()

    expect(content(mounted.root)).toContain('map server-a')
    expect(content(mounted.root)).toContain('card Giessen storage online')
    await click(element(mounted.root, (entry) => entry.props['data-card'] === 'server-a'))
    expect(content(mounted.root)).toContain('dialog server-a')
    mounted.app.unmount()
  })

  it('opens the node dialog from the map and the cards, and closes it again', async () => {
    query.value = { tab: 'kept' }
    const mounted = await mountApp(StatusView)
    await flush()
    const onMap = () => element(mounted.root, (entry) => entry.props['data-map'] === 'server-a')
    const card = () => element(mounted.root, (entry) => entry.props['data-card'] === 'server-a')
    const dialog = () => element(mounted.root, (entry) => entry.props['data-dialog'] === 'server-a')
    expect(content(mounted.root)).not.toContain('dialog')

    await click(onMap())
    expect(query.value).toEqual({ tab: 'kept', node: 'server-a' })
    expect(content(mounted.root)).toContain('dialog server-a')
    await click(dialog())
    expect(query.value).toEqual({ tab: 'kept' })
    expect(content(mounted.root)).not.toContain('dialog')
    await click(card())
    expect(content(mounted.root)).toContain('dialog server-a')
    mounted.app.unmount()
  })

  it('opens the node a link names, also one without a card', async () => {
    query.value = { node: 'laptop' }
    const mounted = await mountApp(StatusView)
    await flush()
    expect(content(mounted.root)).toContain('dialog laptop')
    mounted.app.unmount()
  })

  it('offers renaming on the cards to a realm admin only', async () => {
    let mounted = await mountApp(StatusView)
    await flush()
    expect(content(mounted.root)).not.toContain('renamable')
    mounted.app.unmount()

    isRealmAdmin.value = true
    mounted = await mountApp(StatusView)
    await flush()
    expect(content(mounted.root)).toContain('card Giessen storage online renamable')
    mounted.app.unmount()
  })

  it('calls the desktop node a device and names the realm API from the realm snapshot', async () => {
    desktop.on = true
    nodeInfo.value = { node: { peer_id: 'own-device' }, services: { interfaces: { rest: { status: 'available' }, s3: { status: 'available' } } } }
    realmInfo.value = { metadata_replication: { default_replication_factor: 2 }, nodes: [{ ...node('own-device'), kind: 'user' }] }
    const mgmt = { ...node('mgmt', 'Giessen management'), kind: 'management' }
    mgmt.info = { ...mgmt.info!, urls: { api: 'https://api.mgmt.example.org/api/v1' } } as never
    loadRealmView.mockResolvedValue({ info: { node: { peer_id: 'mgmt' } }, realm: { nodes: [mgmt] } })
    const mounted = await mountApp(StatusView)
    await flush()

    expect(content(mounted.root)).toContain('local device=true realm=https://api.mgmt.example.org/api/v1')
    mounted.app.unmount()
  })

  it('hands a server its published API address and no realm row', async () => {
    const server = node('server-a', 'Giessen storage')
    server.info = { ...server.info!, urls: { api: 'https://api.server-a.example.org/api/v1' } } as never
    nodeInfo.value = { node: { peer_id: 'server-a' }, services: { interfaces: { rest: { status: 'available' }, s3: { status: 'available' } } } }
    realmInfo.value = { metadata_replication: { default_replication_factor: 2 }, nodes: [server] }
    const mounted = await mountApp(StatusView)
    await flush()

    expect(content(mounted.root)).toContain('local device=false realm=- api=https://api.server-a.example.org/api/v1')
    mounted.app.unmount()
  })

  it('treats a realm node serving the desktop as a server, not as this computer', async () => {
    desktop.on = true
    identity.value = { nodeId: 'own-device', realm: 'r' }
    // The sidecar is down: the shell reaches the remembered realm API, served by the management node.
    nodeInfo.value = { node: { peer_id: 'mgmt' }, services: { interfaces: { rest: { status: 'available' }, s3: { status: 'available' } } } }
    realmInfo.value = { metadata_replication: { default_replication_factor: 2 }, nodes: [{ ...node('mgmt', 'Giessen management'), kind: 'management' }] }
    let mounted = await mountApp(StatusView)
    await flush()
    expect(content(mounted.root)).toContain('local device=false')
    mounted.app.unmount()

    // Without a realm record yet, only the desktop's own node is a device.
    realmInfo.value = { metadata_replication: { default_replication_factor: 2 }, nodes: [] }
    mounted = await mountApp(StatusView)
    await flush()
    expect(content(mounted.root)).toContain('local device=false')
    mounted.app.unmount()

    nodeInfo.value = { node: { peer_id: 'own-device' }, services: { interfaces: { rest: { status: 'available' }, s3: { status: 'available' } } } }
    mounted = await mountApp(StatusView)
    await flush()
    expect(content(mounted.root)).toContain('local device=true')
    mounted.app.unmount()
  })

  it('shows a kept promotion answer on its card after a reload, and an unknown state when the realm fails', async () => {
    realmInfo.value = { realm_id: 'realm', metadata_replication: { default_replication_factor: 2 }, nodes: [node('server-a', 'Giessen storage'), { ...node('server-b', 'Marburg storage'), kind: 'management' }] }
    Promotion.rememberPromotion(Promotion.promotionScope('realm', 'u1'), 'server-a', 'lost')
    Promotion.rememberPromotion(Promotion.promotionScope('realm', 'u1'), 'server-b', 'waiting')
    let mounted = await mountApp(StatusView)
    await flush()
    expect(content(mounted.root)).toContain('card Giessen storage online, Promotion answer lost')
    expect(content(mounted.root)).toContain('card Marburg storage online, Promoted, not ready to restart')
    mounted.app.unmount()

    loadInfo.mockRejectedValue(new Error('The realm did not answer'))
    mounted = await mountApp(StatusView)
    await flush()
    expect(content(mounted.root)).toContain('card Giessen storage unknown')
    expect(content(mounted.root)).toContain('Status refresh failed')
    mounted.app.unmount()
    Promotion.rememberPromotion(Promotion.promotionScope('realm', 'u1'), 'server-a', null)
    Promotion.rememberPromotion(Promotion.promotionScope('realm', 'u1'), 'server-b', null)
  })
})
