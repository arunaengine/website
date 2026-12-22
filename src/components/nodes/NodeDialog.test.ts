import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as NodeDisplay from '@/components/nodes/node-display'
import * as Promotion from '@/components/nodes/promotion'
import { ApiError } from '@/lib/api'
import * as FormatCount from '@/lib/formatCount'
import * as Placement from '@/lib/placement'
import * as Utils from '@/lib/utils'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import type { RealmNodeInfo } from '@/lib/api'

const params = ref<Record<string, string>>({ nodeId: 'store-1' })
const realm = ref<{ realm_id?: string; nodes: RealmNodeInfo[] } | null>(null)
const nodeInfo = ref<Record<string, unknown> | null>({ node: { peer_id: 'mgmt' } })
const isRealmAdmin = ref(false)
const currentUser = ref<{ id: string } | null>({ id: 'u1' })
const searchBuckets = vi.fn()
const renameNode = vi.fn(async () => undefined)
const renameDevice = vi.fn(async () => undefined)
const probeNode = vi.fn(async () => ({ state: 'ok', info: { api_version: '3.0.0-alpha.140', node: { capabilities: 'server' } }, usage: null }))
const promoteNode = vi.fn()
const realmInfo = ref<{ nodes: RealmNodeInfo[] } | null>(null)

const record = (overrides: Partial<RealmNodeInfo> = {}): RealmNodeInfo => ({
  node_id: 'store-1',
  kind: 'server',
  configured: true,
  present: true,
  connection_status: 'connected',
  display_name: 'Giessen storage 1',
  placement: { location: 'Giessen', weight: 1, full: false, draining: false },
  info: {
    executors: [],
    labels: {},
    urls: { api: 'https://api.store-1.example.org/api/v1' },
    utilization: { storage_bytes_used: 2048, heartbeat_at_ms: 1, load_permille: 340, jobs_running: 1, imports_running: 1 },
    updated_at_ms: 1,
  },
  ...overrides,
})

const DialogStub = defineComponent({
  emits: ['update:open'],
  setup: (_, { emit, slots }) => () => h('div', [h('header', [slots.header?.(), slots.actions?.()]), slots.default?.(), h('footer', slots.footer?.()), h('button', { onClick: () => emit('update:open', false) }, 'Close')]),
})
const LinkStub = defineComponent({ props: { to: Object }, setup: (props, { slots }) => () => h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()) })
// Each editor keeps its own draft, so a new one shows as a new instance.
const editors = { made: 0 }
const sessionEpoch = ref(1)
const NameStub = defineComponent({
  props: { name: String, save: Function },
  setup: (props) => {
    editors.made++
    return () => h('button', { onClick: () => (props.save as (name: string) => Promise<void>)('New name') }, `Rename ${props.name}`)
  },
})
const PanelStub = defineComponent({ props: { node: Object, hideName: Boolean, probe: Object }, setup: (props) => () => h('section', `details hideName=${props.hideName}`) })

const CardStub = defineComponent({
  props: { label: String },
  setup: (props, { slots }) => () => h('div', { 'data-card': props.label }, [`${props.label} `, slots.value?.(), ' ', slots.unit?.(), ' ', slots.default?.()]),
})
const DetailsStub = defineComponent({
  props: { items: Array },
  setup: (props, { slots }) => () =>
    h('dl', (props.items as Array<{ key?: string; label: string; value: string }>).map((item) =>
      h('div', [h('dt', item.label), h('dd', slots[item.key ?? item.label]?.({ item }) ?? item.value)]))),
})
const RunsStub = defineComponent({ props: { runs: Array, hideNode: Boolean }, setup: (props) => () => h('section', `runs ${(props.runs as Array<{ task: { id: string } }>).map((run) => run.task.id).join(',')} hideNode=${props.hideNode}`) })
const ButtonStub = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
// The confirmation shows its title and offers its action while open.
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': '' }, [props.title, h('button', { onClick: () => emit('confirm') }, 'Promote')]) : null),
})
const NoticeStub = defineComponent({ props: { title: String, tone: String }, setup: (props, { slots }) => () => h('div', { 'data-notice': props.tone }, [props.title, ' ', slots.default?.()]) })
const MarkStub = defineComponent({ props: { label: String }, setup: (props) => () => h('i', { 'data-mark': props.label }) })
const recentRuns = ref<unknown[]>([])
const runsState = ref('ready')
const loadRuns = vi.fn(async () => undefined)
const loadInfo = vi.fn(async () => undefined)
const task = (id: string, state: string, nodeId: string | null) => ({ task: { id, state }, nodeId })

const NodeDialog = compileClientComponent(new URL('./NodeDialog.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: LinkStub },
  '@/components/ui/DetailDialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogTitle.vue': moduleDefault(defineComponent((_, { slots }) => () => h('h2', slots.default?.()))),
  '@/components/ui/DialogDescription.vue': moduleDefault(defineComponent((_, { slots }) => () => h('p', { 'data-description': '' }, slots.default?.()))),
  '@/components/dashboard/OverviewCell.vue': moduleDefault(CardStub),
  '@/components/dashboard/RecentRunsCard.vue': moduleDefault(RunsStub),
  '@/components/ui/CopyButton.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/DetailList.vue': moduleDefault(DetailsStub),
  '@/components/ui/IconTile.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/RefreshButton.vue': moduleDefault(defineComponent((_, { attrs }) => () => h('button', attrs, 'Refresh'))),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('h2', props.title) })),
  '@/components/ui/StatusMark.vue': moduleDefault(MarkStub),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('i', { 'data-mark': props.state }) })),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/nodes/promotion': Promotion,
  '@/composables/aruna/state': { nodeClient: () => ({ baseUrl: '/api/v1', token: 'session' }) },
  '@/lib/api': { promoteNode },
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })),
  '@/components/nodes/NodeDetailPanel.vue': moduleDefault(PanelStub),
  '@/components/nodes/NodeNameEdit.vue': moduleDefault(NameStub),
  '@/components/nodes/node-display': NodeDisplay,
  '@/components/nodes/node-probe': { nodeApiBase: (node: RealmNodeInfo) => node.info?.urls.api ?? null, probeNode },
  '@/composables/useAruna': {
    useAruna: () => ({ authToken: ref('session'), currentUser, myGroups: ref([{ id: 'g1', name: 'demo' }]), nodeInfo, usageInfo: ref(null), isRealmAdmin, searchBuckets, sessionEpoch, loadInfo, realmInfo }),
  },
  '@/composables/useDatabases': {
    useDatabases: () => ({ ensure: () => {}, rows: ref([{ bucket: 'refseq', title: 'NCBI RefSeq genomes', metadata: {}, places: [{ nodeId: 'store-1' }] }]) }),
  },
  '@/composables/useBucketUsage': {
    useListedUsage: () => ({ ensure: () => {}, textOf: (bucket: string) => (bucket === 'refseq' ? '21 files, 1.8 GiB' : null) }),
  },
  '@/composables/useRecentRuns': { useRecentRuns: () => ({ runs: recentRuns, state: runsState, load: loadRuns }) },
  '@/composables/useNow': { useNow: () => ref(Date.parse('2026-11-03T12:00:00Z')) },
  '@/composables/useRefresh': { useRefresh: (run: () => unknown) => ({ busy: ref(false), refresh: run }) },
  '@/lib/tes': { isActiveTesState: (state: string) => state === 'RUNNING' },
  '@/composables/useNodeNames': { useNodeNames: () => ({ renameNode, renameDevice }) },
  '@/composables/useRealmNodes': { computerName: () => 'This computer', useRealmNodes: () => ({ isLocalNode: (id: string) => id === 'mgmt', localNodeId: ref('mgmt') }) },
  '@/composables/useRealmSnapshot': { useRealmSnapshot: () => ({ realm }) },
  '@/lib/formatCount': FormatCount,
  '@/lib/placement': Placement,
  '@/lib/utils': Utils,
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
})

// The Status page hands the dialog the node its query names; a test changes it through `params`.
const closed = vi.fn()
const stale = ref(false)
const NodeView = defineComponent(() => () => h(NodeDialog, { nodeId: params.value.nodeId, stale: stale.value, onClose: closed }))

beforeEach(() => {
  params.value = { nodeId: 'store-1' }
  realm.value = { realm_id: 'realm', nodes: [record({ node_id: 'mgmt', kind: 'management' }), record()] }
  realmInfo.value = realm.value
  isRealmAdmin.value = false
  stale.value = false
  promoteNode.mockReset()
  loadInfo.mockClear()
  Promotion.rememberPromotion(Promotion.promotionScope('realm', 'u1'), 'store-1', null)
  currentUser.value = { id: 'u1' }
  searchBuckets.mockReset().mockResolvedValue({ hits: [] })
  recentRuns.value = []
  runsState.value = 'ready'
  loadRuns.mockClear()
  renameNode.mockClear()
  renameDevice.mockClear()
})

describe('node dialog', () => {
  it('heads the node with its state, type, place and work, then stat cards and its details', async () => {
    recentRuns.value = [task('r1', 'COMPLETE', 'store-1'), task('r2', 'COMPLETE', 'store-1'), task('r3', 'COMPLETE', null)]
    searchBuckets.mockResolvedValue({ hits: [{ bucket: 'refseq', node_id: 'store-1', group_id: 'g1' }] })
    const mounted = await mountApp(NodeView)
    await flush()
    const text = content(mounted.root)
    const card = (label: string) => content(element(mounted.root, (node) => node.props['data-card'] === label)).replace(/\s+/g, ' ').trim()

    expect(text).toContain('Giessen storage 1')
    // A screen reader reads the type and place line as the description of the dialog.
    expect(content(element(mounted.root, (node) => 'data-description' in node.props))).toContain('Giessen')
    expect(nodes(mounted.root).some((node) => node.props['data-mark'] === 'Online')).toBe(true)
    expect(text).toContain('Storage nodeGiessenImporting, 1 job')
    expect(card('On disk')).toBe('On disk 2 KiB 1 bucket you may read')
    expect(card('CPU')).toBe('CPU 34%')
    // Only the runs that ran on this node count, among the recent ones.
    expect(card('Runs')).toBe('Runs 2 recent 2/2 completed')
    expect(text).toContain('runs r1,r2 hideNode=true')
    expect(text).toContain('TypeStorage node')
    expect(text).toContain('LocationGiessen')
    expect(text).toContain('Version3.0.0-alpha.140')
    expect(text).toContain('details hideName=true')
    expect(text).not.toContain('Open in status')
    mounted.app.unmount()
  })

  it('says how long the node runs only when it names its start', async () => {
    probeNode.mockResolvedValueOnce({ state: 'ok', info: { api_version: '3', node: { started_at: '2026-10-31T08:00:00Z' } }, usage: null } as never)
    const started = await mountApp(NodeView)
    await flush()
    expect(content(started.root)).toContain('Uptime3 days 4 hours')
    started.app.unmount()

    const older = await mountApp(NodeView)
    await flush()
    expect(content(older.root)).not.toContain('Uptime')
    older.app.unmount()
  })

  it('asks the Status page to close it', async () => {
    closed.mockClear()
    const mounted = await mountApp(NodeView)
    await flush()
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node) === 'Close'))
    expect(closed).toHaveBeenCalledOnce()
    mounted.app.unmount()
  })

  it('marks an offline node with an icon and says when it was last seen', async () => {
    realm.value = { nodes: [record({ present: false, connection_status: 'configured' })] }
    probeNode.mockResolvedValueOnce({ state: 'unreachable', info: null, usage: null } as never)
    const mounted = await mountApp(NodeView)
    await flush()
    expect(nodes(mounted.root).some((node) => node.props['data-mark'] === 'Offline')).toBe(true)
    expect(content(mounted.root)).toContain('Last seen')
    expect(content(mounted.root)).toContain('The node is offline')
    mounted.app.unmount()
  })

  it('never calls a node offline while its address answers or its heartbeat is fresh', async () => {
    realm.value = { nodes: [record({ present: false, connection_status: 'configured' })] }
    const answering = await mountApp(NodeView)
    await flush()
    expect(nodes(answering.root).some((node) => node.props['data-mark'] === 'Not confirmed')).toBe(true)
    expect(content(answering.root)).not.toContain('The node is offline')
    answering.app.unmount()

    const fresh = record({ present: false, connection_status: 'configured' })
    realm.value = { nodes: [{ ...fresh, info: { ...fresh.info!, telemetry: 'fresh' } }] }
    probeNode.mockResolvedValueOnce({ state: 'unreachable', info: null, usage: null } as never)
    const beating = await mountApp(NodeView)
    await flush()
    expect(nodes(beating.root).some((node) => node.props['data-mark'] === 'Online')).toBe(true)
    beating.app.unmount()
  })

  it('reads the node, its buckets and its runs again on Refresh', async () => {
    const mounted = await mountApp(NodeView)
    await flush()
    const reads = searchBuckets.mock.calls.length
    loadRuns.mockClear()
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node) === 'Refresh'))
    await flush()
    expect(loadInfo).toHaveBeenCalled()
    expect(loadRuns).toHaveBeenCalledOnce()
    expect(searchBuckets.mock.calls.length).toBeGreaterThan(reads)
    mounted.app.unmount()
  })

  it('lists only the buckets this node holds, each opening the bucket there', async () => {
    searchBuckets.mockResolvedValue({ hits: [
      { bucket: 'refseq', node_id: 'store-1', group_id: 'g1' },
      { bucket: 'elsewhere', node_id: 'store-2', group_id: 'g1' },
    ] })
    const mounted = await mountApp(NodeView)
    await flush()

    expect(content(mounted.root)).toContain('refseqNCBI RefSeq genomes, 21 files, 1.8 GiB')
    expect(content(mounted.root)).not.toContain('elsewhere')
    const link = element(mounted.root, (node) => node.tag === 'a' && content(node).includes('refseq'))
    expect(JSON.parse(String(link.props['data-to']))).toEqual({ name: 'bucket', params: { bucketId: 'refseq' }, query: { group: 'g1', node: 'store-1' } })
    mounted.app.unmount()
  })

  it('lets an admin rename any node and an owner only their own device', async () => {
    let mounted = await mountApp(NodeView)
    await flush()
    expect(nodes(mounted.root).some((node) => content(node).startsWith('Rename'))).toBe(false)
    mounted.app.unmount()

    isRealmAdmin.value = true
    mounted = await mountApp(NodeView)
    await flush()
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).startsWith('Rename')))
    expect(renameNode).toHaveBeenCalledWith('store-1', 'New name')
    mounted.app.unmount()

    isRealmAdmin.value = false
    params.value = { nodeId: 'laptop' }
    realm.value = { nodes: [record({ node_id: 'laptop', kind: 'user', owner: 'u1', connection_status: 'seen', present: false })] }
    mounted = await mountApp(NodeView)
    await flush()
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).startsWith('Rename')))
    expect(renameDevice).toHaveBeenCalledWith('laptop', 'New name')
    expect(nodes(mounted.root).some((node) => node.props['data-mark'] === 'Online')).toBe(true)
    mounted.app.unmount()
  })

  it('says so when the realm does not list the node', async () => {
    params.value = { nodeId: 'gone' }
    const mounted = await mountApp(NodeView)
    await flush()
    expect(content(mounted.root)).toContain("This node is not in the realm's node list")
    mounted.app.unmount()
  })

  it('starts a fresh rename editor for another node or session, so no draft moves along', async () => {
    isRealmAdmin.value = true
    realm.value = { nodes: [record(), record({ node_id: 'store-2', display_name: 'Giessen storage 2' })] }
    const mounted = await mountApp(NodeView)
    await flush()
    const made = editors.made

    params.value = { nodeId: 'store-2' }
    await flush()
    expect(editors.made).toBe(made + 1)
    sessionEpoch.value++
    await flush()
    expect(editors.made).toBe(made + 2)
    mounted.app.unmount()
  })

  it('never says there are none when a node did not answer the bucket search', async () => {
    searchBuckets.mockResolvedValue({ hits: [], nodes_failed: 1, failed_nodes: ['store-1'] })
    const empty = await mountApp(NodeView)
    await flush()
    expect(content(empty.root)).not.toContain('None that you can open.')
    expect(content(empty.root)).toContain('Not every node answered, so its buckets may be missing.')
    empty.app.unmount()

    searchBuckets.mockResolvedValue({ hits: [{ bucket: 'refseq', node_id: 'store-1', group_id: 'g1' }], nodes_failed: 1 })
    const some = await mountApp(NodeView)
    await flush()
    expect(content(element(some.root, (node) => node.props['data-card'] === 'On disk'))).toContain('at least 1 bucket')
    some.app.unmount()
  })
})

describe('node promotion in the dialog', () => {
  const button = (root: Parameters<typeof content>[0], label: string) => element(root, (node) => node.tag === 'button' && content(node) === label)
  const offered = (root: Parameters<typeof content>[0], label: string) => nodes(root).some((node) => node.tag === 'button' && content(node) === label)

  it('asks a realm admin first, then keeps a waiting answer after the dialog closes', async () => {
    isRealmAdmin.value = true
    promoteNode.mockResolvedValue({ ready: false })
    let mounted = await mountApp(NodeView)
    await flush()
    await click(button(mounted.root, 'Promote to management node'))
    expect(content(mounted.root)).toContain('Promote Giessen storage 1')
    expect(promoteNode).not.toHaveBeenCalled()
    await click(button(mounted.root, 'Promote'))
    await flush()
    expect(promoteNode).toHaveBeenCalledOnce()
    expect(promoteNode.mock.calls[0]![1]).toBe('store-1')
    expect(content(mounted.root)).toContain('Do not restart yet.')
    expect(content(mounted.root)).toContain('Only this browser keeps this answer.')
    mounted.app.unmount()

    // The realm lists the node now; the kept answer still says it may not restart.
    realm.value = { realm_id: 'realm', nodes: [record({ node_id: 'mgmt', kind: 'management' }), record({ kind: 'management' })] }
    mounted = await mountApp(NodeView)
    await flush()
    expect(content(mounted.root)).toContain('Do not restart yet.')
    expect(content(mounted.root)).toContain('TypePromoted, not ready to restart')
    promoteNode.mockResolvedValue({ ready: true })
    await click(button(mounted.root, 'Check again'))
    await flush()
    expect(content(mounted.root)).toContain('Ready to restart.')
    expect(content(mounted.root)).toContain('outside the portal')
    mounted.app.unmount()
  })

  it('keeps a lost answer and offers to repeat the promotion, never by itself', async () => {
    isRealmAdmin.value = true
    promoteNode.mockRejectedValue(new ApiError(502, 'lost', 'realm_key_uncertain'))
    const mounted = await mountApp(NodeView)
    await flush()
    await click(button(mounted.root, 'Promote to management node'))
    await click(button(mounted.root, 'Promote'))
    await flush()
    expect(content(mounted.root)).toContain('The answer was lost')
    expect(promoteNode).toHaveBeenCalledOnce()
    expect(offered(mounted.root, 'Repeat the promotion')).toBe(true)
    expect(Promotion.promotionNote(Promotion.promotionScope('realm', 'u1'), 'store-1')?.state).toBe('lost')
    mounted.app.unmount()
  })

  it('reads the realm list after no answer and does not send the promotion again', async () => {
    isRealmAdmin.value = true
    Promotion.rememberPromotion(Promotion.promotionScope('realm', 'u1'), 'store-1', 'unanswered')
    loadInfo.mockImplementation(async () => void (realmInfo.value = { nodes: [record({ kind: 'management' })] }))
    const mounted = await mountApp(NodeView)
    await flush()
    expect(content(mounted.root)).toContain('No answer')
    await click(button(mounted.root, 'Check again'))
    await flush()
    expect(promoteNode).not.toHaveBeenCalled()
    expect(loadInfo).toHaveBeenCalled()
    loadInfo.mockReset()
    mounted.app.unmount()
  })

  it('says a refusal in plain words and never "not promoted" for a listed node', async () => {
    isRealmAdmin.value = true
    promoteNode.mockRejectedValue(new ApiError(409, 'group deletion is pending; retry the promotion'))
    let mounted = await mountApp(NodeView)
    await flush()
    await click(button(mounted.root, 'Promote to management node'))
    await click(button(mounted.root, 'Promote'))
    await flush()
    expect(content(mounted.root)).toContain('Not promoted. A group deletion is still pending. Nothing changed.')
    expect(offered(mounted.root, 'Try again')).toBe(true)
    mounted.app.unmount()

    Promotion.rememberPromotion(Promotion.promotionScope('realm', 'u1'), 'store-1', 'waiting')
    realm.value = { realm_id: 'realm', nodes: [record({ node_id: 'mgmt', kind: 'management' }), record({ kind: 'management' })] }
    promoteNode.mockRejectedValue(new ApiError(503, 'the node did not take the realm key'))
    mounted = await mountApp(NodeView)
    await flush()
    await click(button(mounted.root, 'Check again'))
    await flush()
    expect(content(mounted.root)).toContain('Could not confirm readiness.')
    expect(content(mounted.root)).not.toContain('Not promoted')
    mounted.app.unmount()
  })

  it('offers nothing while the realm or the node does not answer, or to a person who is no realm admin', async () => {
    isRealmAdmin.value = true
    stale.value = true
    let mounted = await mountApp(NodeView)
    await flush()
    expect(offered(mounted.root, 'Promote to management node')).toBe(false)
    expect(content(mounted.root)).toContain('Promotion to management node is possible once the realm answers again.')
    expect(nodes(mounted.root).some((node) => node.props['data-mark'] === 'Unknown')).toBe(true)
    expect(content(element(mounted.root, (node) => node.props['data-card'] === 'CPU'))).toContain('Unknown')
    mounted.app.unmount()

    stale.value = false
    realm.value = { realm_id: 'realm', nodes: [record({ node_id: 'mgmt', kind: 'management' }), record({ present: false })] }
    mounted = await mountApp(NodeView)
    await flush()
    expect(offered(mounted.root, 'Promote to management node')).toBe(false)
    expect(content(mounted.root)).toContain('once Giessen storage 1 answers again')
    mounted.app.unmount()

    isRealmAdmin.value = false
    realm.value = { realm_id: 'realm', nodes: [record({ node_id: 'mgmt', kind: 'management' }), record({ kind: 'management' })] }
    mounted = await mountApp(NodeView)
    await flush()
    expect(content(mounted.root)).toContain('Promotion in progress.')
    expect(nodes(mounted.root).filter((node) => node.tag === 'footer').every((node) => !content(node))).toBe(true)
    mounted.app.unmount()
  })

  it('offers no promotion for a node whose ID sorts before the management node', async () => {
    isRealmAdmin.value = true
    realm.value = { realm_id: 'realm', nodes: [record({ node_id: 'zz-mgmt', kind: 'management' }), record()] }
    const mounted = await mountApp(NodeView)
    await flush()
    expect(offered(mounted.root, 'Promote to management node')).toBe(false)
    mounted.app.unmount()
  })
})
