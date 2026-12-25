import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as PagedList from '@/composables/usePagedList'
import * as PortalEvents from '@/composables/usePortalEvents'
import * as Listing from '@/lib/automations/listing'
import * as Refusals from '@/lib/automations/refusals'
import * as States from '@/lib/automations/states'
import * as Words from '@/lib/automations/words'
import * as Terms from '@/lib/terms'
import * as Utils from '@/lib/utils'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'

const route = { query: {} as Record<string, string> }
const replace = vi.fn(async (next: { query?: Record<string, string> }) => {
  route.query = next.query ?? {}
})
const spec = (triggers: unknown[]) => ({ triggers, conditions: { mode: 'all', items: [] }, stages: [], scope: { limits: {} } })
const automation = (id: string, extra: Record<string, unknown>) => ({
  automation_id: id, group_id: 'g1', name: id, description: '', host_node: 'n3', lifecycle: 'active', pause_reason: null, spec: spec([{ kind: 'manual' }]),
  pending: null, approved_by: 'admin', revision: 2, workflow_id: null, updated_at: null, ...extra,
})
const hostedItems = ref<Array<Record<string, unknown>>>([])
const hostedFailed = ref<Array<{ nodeId: string | null; name: string }>>([])
const wholeItems = ref<Array<Record<string, unknown>>>([])
const readableItems = ref<Array<Record<string, unknown>>>([])
const catalogOf = (items: typeof wholeItems) => ({ items, loaded: ref(true), error: ref(null), reload: vi.fn(), remove: vi.fn(), removing: ref(''), removeError: ref(null) })
const wholeCatalog = catalogOf(wholeItems)
const change = vi.fn(async () => ({ ok: true, text: 'Nightly is paused. It starts nothing until it is resumed.' }))
const features = ref<Record<string, { state: string; reason: string }>>({})
// The host nodes asked, and the nodes the realm lists; the desktop asks only its own node.
const hosts = ref<Array<{ nodeId: string | null; name: string }>>([])
const realmTargets = ref<Array<{ nodeId: string; kind: string }>>([])
const desktop = { on: false }
const writes = ref(true)

const { listAutomations, askNodes } = vi.hoisted(() => ({
  listAutomations: vi.fn(),
  askNodes: vi.fn(),
}))
vi.mock('@/lib/api/automations', () => ({ listAutomations }))
vi.mock('@/components/compute/starts/nodes', () => ({ askNodes }))
const DeleteCheck = await import('@/composables/useWorkflowDeleteCheck')

const Plain = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const Confirm = defineComponent({
  props: { open: Boolean, title: String, description: String, busy: Boolean },
  emits: ['confirm'],
  setup: (props, { emit }) => () => props.open
    ? h('div', { 'data-confirm': props.title, 'data-busy': String(props.busy) }, [props.description, h('button', { onClick: () => emit('confirm') }, 'Confirm')])
    : null,
})
const Empty = defineComponent(() => () => null)
const ShellStub = defineComponent({
  props: { state: String },
  setup: (props, { slots }) => () => h('div', { 'data-shell': props.state }, [slots.filters?.(), slots.default?.(), slots.footer?.()]),
})
const PillStub = defineComponent({ props: { state: String }, setup: (props) => () => h('em', props.state) })
const ActionsStub = defineComponent({
  props: { automation: Object, access: Object },
  emits: ['pause'],
  setup: (props, { emit }) => () => h('button', { 'data-pause': (props.automation as { name: string }).name, onClick: () => emit('pause') }, 'Pause'),
})
const FilterChips = compileClientComponent(new URL('../ui/FilterChips.vue', import.meta.url), { vue: VueRuntime, '@/components/ui/Select.vue': moduleDefault({ render: () => null }) })

const WorkflowsPanel = compileClientComponent(new URL('./WorkflowsPanel.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain, useRoute: () => route, useRouter: () => ({ replace, push: vi.fn() }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(Confirm),
  '@/components/ui/EmptyState.vue': moduleDefault(Plain),
  '@/components/ui/FilterChips.vue': moduleDefault(FilterChips),
  '@/components/ui/FilterFold.vue': moduleDefault(defineComponent((_, { slots }) => () => slots.default?.())),
  '@/components/ui/Input.vue': moduleDefault(Empty),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent({ props: { total: Number }, emits: ['update:page'], setup: (props, { emit }) => () => h('nav', { 'data-pager': props.total }, [h('button', { 'data-page-2': '', onClick: () => emit('update:page', 2) }, 'Page 2')]) })),
  '@/components/ui/ListShell.vue': moduleDefault(ShellStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Plain),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Plain),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Plain),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Plain),
  '@/components/ui/Notice.vue': moduleDefault(Plain),
  '@/components/ui/Pagination.vue': moduleDefault(Empty),
  '@/components/ui/SectionHeading.vue': moduleDefault(Empty),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(PillStub),
  '@/components/ui/Badge.vue': moduleDefault(Plain),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  '@/components/compute/starts/WorkflowActions.vue': moduleDefault(ActionsStub),
  '@/components/compute/starts/access': { useStartAccess: () => ({ access: () => ({ write: writes.value, admin: false }), features: () => ({ automations: true, applets: true }) }) },
  '@/components/compute/starts/catalog': {
    useGroupCatalog: (_group: unknown, _enabled: unknown, everyGroup?: boolean) => (everyGroup ? catalogOf(readableItems) : wholeCatalog),
  },
  '@/components/compute/starts/hosted': {
    useHostedWorkflows: () => ({ items: hostedItems, failed: hostedFailed, loaded: ref(true), loading: ref(false), acting: ref(''), reload: vi.fn(), change }),
  },
  '@/components/compute/starts/nodes': { useHostNodes: () => hosts },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ targets: realmTargets }) },
  '@/lib/desktop': { isDesktop: () => desktop.on },
  '@/composables/useAruna': { useAruna: () => ({ sessionEpoch: ref(1) }) },
  '@/composables/useWorkflowDeleteCheck': DeleteCheck,
  '@/components/compute/starts/names': { useStartNames: () => ({ names: { applet: (id: string) => (id === 'A1' ? 'Leaf image upload' : null) }, want: vi.fn() }) },
  '@/composables/aruna/effectiveFeatures': { featureAnswer: () => ({ features: features.value }), loadFeatures: vi.fn() },
  '@/composables/useGroupSelection': { activeGroupId: ref('g1') },
  '@/composables/usePagedList': PagedList,
  '@/composables/usePortalEvents': PortalEvents,
  '@/composables/useWorkflowCatalog': {
    useWorkflowGroups: () => ({ groups: ref([{ group_id: 'g1', display_name: 'Plant genomics' }]), canWrite: () => true }),
  },
  '@/lib/api/workflows': { languageLabel: (value: string) => value, WORKFLOW_LANGUAGES: [] },
  '@/lib/automations/listing': Listing,
  '@/lib/automations/refusals': Refusals,
  '@/lib/automations/states': States,
  '@/lib/automations/words': Words,
  '@/lib/formatCount': { formatCount: (value: number) => String(value) },
  '@/lib/terms': Terms,
  '@/lib/utils': Utils,
})

const rows = (root: HostNode) => nodes(root).filter((node) => node.tag === 'tr' && node.props['data-workflow-row'] !== undefined).map((node) => content(node))
const names = (root: HostNode) => nodes(root).filter((node) => node.tag === 'tr' && node.props['data-workflow-row'] !== undefined).map((node) => String(node.props['data-workflow-row']))
const chip = (root: HostNode, label: string) => element(root, (node) => node.tag === 'button' && content(node).replace(/\s+/g, ' ').trim() === label)

beforeEach(() => {
  hosts.value = [{ nodeId: null, name: 'Here' }, { nodeId: 'n3', name: 'Node 3' }]
  realmTargets.value = [{ nodeId: 'n1', kind: 'server' }, { nodeId: 'n3', kind: 'server' }, { nodeId: 'd1', kind: 'user' }]
  desktop.on = false
  route.query = {}
  replace.mockClear()
  change.mockClear()
  hostedFailed.value = []
  features.value = {}
  writes.value = true
  wholeItems.value = [
    { workflow_id: 'W1', group_id: 'g1', name: 'Nightly', language: 'uwe', automation_id: 'Nightly' },
    { workflow_id: 'W2', group_id: 'g1', name: 'Soil amplicons', language: 'snakemake' },
  ]
  readableItems.value = [
    ...wholeItems.value,
    { workflow_id: 'W3', group_id: 'g2', name: 'Leaf counts', language: 'uwe', visibility: 'public' },
    { workflow_id: 'W4', group_id: 'g2', name: 'Private roots', language: 'uwe', visibility: 'group' },
  ]
  hostedItems.value = [
    automation('Nightly', { workflow_id: 'W1', spec: spec([{ kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }]) }),
    automation('Ingest', { lifecycle: 'paused', pause_reason: 'owner' }),
    automation('Office hours', { lifecycle: 'waiting_for_approval', approved_by: null }),
  ]
})

describe('the Workflows list', () => {
  it('shows one row per workflow with what starts it and its state, and chips that add up', async () => {
    const mounted = await mountApp(WorkflowsPanel)
    await flush()

    expect(rows(mounted.root)).toHaveLength(4)
    expect(rows(mounted.root).find((row) => row.includes('Nightly'))).toContain('Every day at 06:00')
    expect(rows(mounted.root).filter((row) => row.includes('Nightly'))).toHaveLength(1)
    expect(rows(mounted.root).find((row) => row.includes('Office hours'))).toContain('Waits for its first approval')
    expect(rows(mounted.root).find((row) => row.includes('Soil amplicons'))).toContain('Manual')
    expect(() => chip(mounted.root, 'All 4')).not.toThrow()
    expect(() => chip(mounted.root, 'On 2')).not.toThrow()
    expect(() => chip(mounted.root, 'Paused 1')).not.toThrow()
    expect(() => chip(mounted.root, 'Waiting for approval 1')).not.toThrow()
    mounted.app.unmount()
  })

  it('adds the public workflows of other groups with public, and keeps every row, chip and name of the group', async () => {
    const mounted = await mountApp(WorkflowsPanel)
    await flush()
    const before = names(mounted.root)
    await click(chip(mounted.root, 'With public'))
    await flush()

    const after = rows(mounted.root)
    expect(names(mounted.root).sort()).toEqual([...before, 'Leaf counts'].sort())
    expect(after.find((row) => row.includes('Leaf counts'))).toContain('Another group')
    expect(after.find((row) => row.includes('Soil amplicons'))).toContain('Plant genomics')
    expect(after.some((row) => row.includes('Private roots'))).toBe(false)
    expect(() => chip(mounted.root, 'All 5')).not.toThrow()
    expect(() => chip(mounted.root, 'Paused 1')).not.toThrow()
    mounted.app.unmount()
  })

  it('offers Run only to a person who may write in the group', async () => {
    const mounted = await mountApp(WorkflowsPanel)
    await flush()
    expect(rows(mounted.root).find((row) => row.includes('Soil amplicons'))).toContain('Run View Runs Delete')
    mounted.app.unmount()

    writes.value = false
    const reader = await mountApp(WorkflowsPanel)
    await flush()
    const soil = rows(reader.root).find((row) => row.includes('Soil amplicons'))!
    expect(soil).not.toContain('Run View')
    expect(soil).toContain('View Runs')
    reader.app.unmount()
  })

  it('names the applet that starts a workflow, and its short ID when the name is not known', async () => {
    hostedItems.value = [
      automation('Sort leaves', { spec: spec([{ kind: 'applet_submission', applet_id: 'A1' }]) }),
      automation('Sort roots', { spec: spec([{ kind: 'applet_submission', applet_id: '01M65S44T1000000000079EDDH' }]) }),
    ]
    const mounted = await mountApp(WorkflowsPanel)
    await flush()

    expect(rows(mounted.root).find((row) => row.includes('Sort leaves'))).toContain('Someone submits the applet Leaf image upload')
    expect(rows(mounted.root).find((row) => row.includes('Sort roots'))).toContain('Someone submits the applet 01M65S44T1…79EDDH')
    expect(rows(mounted.root).every((row) => !/applet applet/i.test(row))).toBe(true)
    mounted.app.unmount()
  })

  it('filters by a state chip and keeps it in the address', async () => {
    const mounted = await mountApp(WorkflowsPanel)
    await flush()
    await click(chip(mounted.root, 'Paused 1'))

    expect(replace).toHaveBeenLastCalledWith({ query: { state: 'paused' } })
    expect(rows(mounted.root)).toEqual([expect.stringContaining('Ingest')])
    mounted.app.unmount()
  })

  it('opens filtered from the address', async () => {
    route.query = { state: 'waiting_for_approval' }
    const mounted = await mountApp(WorkflowsPanel)
    await flush()

    expect(rows(mounted.root)).toEqual([expect.stringContaining('Office hours')])
    mounted.app.unmount()
  })

  it('keeps a held workflow unknown and counts no states while a host node does not answer', async () => {
    hostedItems.value = []
    hostedFailed.value = [{ nodeId: 'n3', name: 'Frankfurt compute' }]
    const mounted = await mountApp(WorkflowsPanel)
    await flush()

    expect(content(mounted.root)).toContain('Workflows on Frankfurt compute could not be read.')
    expect(rows(mounted.root).find((row) => row.includes('Nightly'))).toContain('Unknown')
    expect(() => chip(mounted.root, 'Paused')).not.toThrow()
    expect(() => chip(mounted.root, 'Paused 0')).toThrow()
    mounted.app.unmount()
  })

  it('hands the rows of the group up, with the node that did not answer', async () => {
    const listed = vi.fn()
    const mounted = await mountApp(WorkflowsPanel, { props: { onListed: listed } })
    await flush()
    expect(listed.mock.lastCall?.[0]).toMatchObject({ missing: [] })
    expect(listed.mock.lastCall?.[0].rows.map((row: { state: string | null }) => row.state).sort()).toEqual(['on', 'on', 'paused', 'waiting_for_approval'])
    mounted.app.unmount()

    hostedFailed.value = [{ nodeId: 'n3', name: 'Frankfurt compute' }]
    const failed = await mountApp(WorkflowsPanel, { props: { onListed: listed } })
    await flush()
    expect(listed.mock.lastCall?.[0]).toMatchObject({ missing: ['Frankfurt compute'] })
    failed.app.unmount()
  })

  it('says once that automatic starts are off for the group, and still shows every state', async () => {
    features.value = { automations: { state: 'off', reason: 'group' } }
    const mounted = await mountApp(WorkflowsPanel)
    await flush()

    expect(content(mounted.root)).toContain('Automatic workflow starts are turned off for this group.')
    expect(rows(mounted.root)).toHaveLength(4)
    mounted.app.unmount()
  })

  it('names the automations that use a workflow before it is deleted, and says what was not checked', async () => {
    const using = { automation_id: 'F1', workflow_id: null, name: 'Weekly counts', spec: { stages: [{ kind: 'run', workflow_id: 'W2' }], triggers: [], scope: { workflows: [] } }, pending: null }
    const waiting = { automation_id: 'F2', workflow_id: null, name: 'After amplicons', spec: { stages: [], triggers: [{ kind: 'run_finished', workflow_id: 'W2' }], scope: { workflows: [] } }, pending: null }
    const other = { automation_id: 'F3', workflow_id: 'W9', name: 'Unrelated', spec: { stages: [], triggers: [], scope: { workflows: [] } }, pending: null }
    let release: () => void = () => {}
    askNodes.mockImplementation(async (asked: unknown[], read: (client: unknown, cursor: undefined, signal: AbortSignal) => Promise<{ items: unknown[] }>) => {
      await new Promise<void>((resolve) => (release = resolve))
      const page = await read({}, undefined, new AbortController().signal)
      return { items: page.items.map((item) => ({ item, nodeId: null })), failed: asked.length > 1 ? [{ nodeId: 'n3', name: 'Node 3' }] : [] }
    })
    listAutomations.mockResolvedValue({ items: [using, waiting, other], next_cursor: null })
    const mounted = await mountApp(WorkflowsPanel)
    await flush()
    const row = element(mounted.root, (node) => node.tag === 'tr' && node.props['data-workflow-row'] === 'Soil amplicons')
    await click(element(row, (node) => node.tag === 'span' && content(node).trim() === 'Delete'))
    await flush()

    const dialog = () => element(mounted.root, (node) => node.props['data-confirm'] === 'Delete Soil amplicons')
    expect(content(dialog())).toContain('Checking visible automations.')
    expect(dialog().props['data-busy']).toBe('true')
    await click(element(dialog(), (node) => node.tag === 'button'))
    expect(wholeCatalog.remove).not.toHaveBeenCalled()

    release()
    await flush()
    expect(listAutomations).toHaveBeenCalledWith({ group_id: 'g1', cursor: undefined, limit: 200 }, {}, expect.any(AbortSignal))
    expect(content(dialog())).toContain('Used by these automations: After amplicons, Weekly counts.')
    expect(content(dialog())).toContain('Some automations could not be checked.')
    expect(content(dialog())).not.toContain('Unrelated')
    expect(dialog().props['data-busy']).toBe('false')
    mounted.app.unmount()
  })

  it('says the check failed rather than showing no dependent automations', async () => {
    askNodes.mockRejectedValue(new Error('session ended'))
    const mounted = await mountApp(WorkflowsPanel)
    await flush()
    const row = element(mounted.root, (node) => node.tag === 'tr' && node.props['data-workflow-row'] === 'Soil amplicons')
    await click(element(row, (node) => node.tag === 'span' && content(node).trim() === 'Delete'))
    await flush()
    const dialog = element(mounted.root, (node) => node.props['data-confirm'] === 'Delete Soil amplicons')
    expect(content(dialog)).toContain('This deletes the workflow and its versions. It cannot be undone. Automations could not be checked.')
    mounted.app.unmount()
  })

  it('asks host nodes that become known after the dialog opened, and says which nodes were not asked', async () => {
    const using = { automation_id: 'F1', workflow_id: 'W2', name: 'Weekly counts', spec: { stages: [], triggers: [], scope: { workflows: [] } }, pending: null }
    askNodes.mockImplementation(async (asked: Array<{ nodeId: string | null }>) => ({
      items: asked.some((node) => node.nodeId === 'n5') ? [{ item: using, nodeId: 'n5' }] : [],
      failed: [],
    }))
    hosts.value = [{ nodeId: null, name: 'Here' }]
    const mounted = await mountApp(WorkflowsPanel)
    await flush()
    const row = element(mounted.root, (node) => node.tag === 'tr' && node.props['data-workflow-row'] === 'Soil amplicons')
    await click(element(row, (node) => node.tag === 'span' && content(node).trim() === 'Delete'))
    await flush()
    const dialog = () => element(mounted.root, (node) => node.props['data-confirm'] === 'Delete Soil amplicons')
    // The realm lists two servers, and only the connected node was asked so far.
    expect(content(dialog())).toContain('Automations on other nodes were not checked.')
    expect(content(dialog())).not.toContain('Weekly counts')

    hosts.value = [{ nodeId: null, name: 'Here' }, { nodeId: 'n5', name: 'Node 5' }]
    await flush()
    expect(askNodes.mock.lastCall?.[0]).toEqual(hosts.value)
    expect(content(dialog())).toContain('Used by these automations: Weekly counts.')
    expect(content(dialog())).not.toContain('not checked')
    mounted.app.unmount()
  })

  it('says that automations on other nodes were not checked in the desktop', async () => {
    askNodes.mockResolvedValue({ items: [], failed: [] })
    desktop.on = true
    hosts.value = [{ nodeId: null, name: 'This computer' }]
    const mounted = await mountApp(WorkflowsPanel)
    await flush()
    const row = element(mounted.root, (node) => node.tag === 'tr' && node.props['data-workflow-row'] === 'Soil amplicons')
    await click(element(row, (node) => node.tag === 'span' && content(node).trim() === 'Delete'))
    await flush()
    const dialog = element(mounted.root, (node) => node.props['data-confirm'] === 'Delete Soil amplicons')
    expect(content(dialog)).toContain('Automations on other nodes were not checked.')
    mounted.app.unmount()
  })

  it('pauses through the hosting node and says what happened', async () => {
    const mounted = await mountApp(WorkflowsPanel)
    await flush()
    await click(element(mounted.root, (node) => node.props['data-pause'] === 'Nightly'))

    expect(change).toHaveBeenCalledWith(expect.objectContaining({ automation_id: 'Nightly' }), 'pause')
    expect(content(mounted.root)).toContain('Nightly is paused.')
    mounted.app.unmount()
  })

  it('returns to page one after deleting the only workflow on page two', async () => {
    hostedItems.value = []
    wholeItems.value = Array.from({ length: 11 }, (_, index) => ({
      workflow_id: `W${index}`, group_id: 'g1', name: `Flow ${String(index).padStart(2, '0')}`, language: 'snakemake',
    }))
    askNodes.mockResolvedValue({ items: [], failed: [] })
    wholeCatalog.remove.mockImplementationOnce(async (target: { workflow_id: string }) => {
      wholeItems.value = wholeItems.value.filter((item) => item.workflow_id !== target.workflow_id)
    })
    const mounted = await mountApp(WorkflowsPanel)
    await flush()
    await click(element(mounted.root, (node) => node.props['data-page-2'] !== undefined))
    expect(rows(mounted.root)).toHaveLength(1)
    await click(element(mounted.root, (node) => node.tag === 'span' && content(node).trim() === 'Delete'))
    await click(element(element(mounted.root, (node) => node.props['data-confirm'] === 'Delete Flow 10'), (node) => node.tag === 'button'))
    await flush()
    expect(rows(mounted.root)).toHaveLength(10)
    mounted.app.unmount()
  })
})
