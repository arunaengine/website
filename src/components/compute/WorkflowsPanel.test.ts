import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
const change = vi.fn(async () => ({ ok: true, text: 'Nightly is paused. It starts nothing until it is resumed.' }))
const features = ref<Record<string, { state: string; reason: string }>>({})

const Plain = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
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
const FilterChips = compileClientComponent(new URL('../ui/FilterChips.vue', import.meta.url), { vue: VueRuntime })

const WorkflowsPanel = compileClientComponent(new URL('./WorkflowsPanel.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain, useRoute: () => route, useRouter: () => ({ replace, push: vi.fn() }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(Plain),
  '@/components/ui/FilterChips.vue': moduleDefault(FilterChips),
  '@/components/ui/Input.vue': moduleDefault(Empty),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/ListShell.vue': moduleDefault(ShellStub),
  '@/components/ui/Notice.vue': moduleDefault(Plain),
  '@/components/ui/Pagination.vue': moduleDefault(Empty),
  '@/components/ui/SectionHeading.vue': moduleDefault(Empty),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(PillStub),
  '@/components/ui/Badge.vue': moduleDefault(Plain),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  '@/components/compute/starts/WorkflowActions.vue': moduleDefault(ActionsStub),
  '@/components/compute/starts/access': { useStartAccess: () => ({ access: () => ({ write: true, admin: false }), features: () => ({ automations: true, applets: true }) }) },
  '@/components/compute/starts/catalog': {
    useGroupCatalog: () => ({ items: wholeItems, loaded: ref(true), error: ref(null), reload: vi.fn(), remove: vi.fn(), removing: ref(''), removeError: ref(null) }),
  },
  '@/components/compute/starts/hosted': {
    useHostedWorkflows: () => ({ items: hostedItems, failed: hostedFailed, loaded: ref(true), loading: ref(false), acting: ref(''), reload: vi.fn(), change }),
  },
  '@/components/compute/starts/names': { useStartNames: () => ({ names: { applet: (id: string) => (id === 'A1' ? 'Leaf image upload' : null) }, want: vi.fn() }) },
  '@/composables/aruna/effectiveFeatures': { featureAnswer: () => ({ features: features.value }), loadFeatures: vi.fn() },
  '@/composables/useGroupSelection': { activeGroupId: ref('g1') },
  '@/composables/useListPages': { PAGE_SIZES: [10, 25] },
  '@/composables/useWorkflowCatalog': {
    useWorkflowCatalog: () => ({ items: ref([]), state: ref('ready'), error: ref(null), total: ref(0), page: ref(1), pageSize: ref(10), hasNext: ref(false), loading: ref(false), reload: vi.fn() }),
    useWorkflowGroups: () => ({ groups: ref([]), canWrite: () => true }),
  },
  '@/lib/api/workflows': { languageLabel: (value: string) => value, WORKFLOW_LANGUAGES: [] },
  '@/lib/automations/listing': Listing,
  '@/lib/automations/refusals': Refusals,
  '@/lib/automations/states': States,
  '@/lib/automations/words': Words,
  '@/lib/formatCount': { formatCount: (value: number) => String(value) },
  '@/lib/objectListing': { pageRange: () => '' },
  '@/lib/terms': Terms,
  '@/lib/utils': Utils,
})

const rows = (root: HostNode) => nodes(root).filter((node) => node.tag === 'tr' && node.props['data-workflow-row'] !== undefined).map((node) => content(node))
const chip = (root: HostNode, label: string) => element(root, (node) => node.tag === 'button' && content(node).replace(/\s+/g, ' ').trim() === label)

beforeEach(() => {
  route.query = {}
  replace.mockClear()
  change.mockClear()
  hostedFailed.value = []
  features.value = {}
  wholeItems.value = [
    { workflow_id: 'W1', group_id: 'g1', name: 'Read quality', language: 'uwe', automation_id: 'Nightly' },
    { workflow_id: 'W2', group_id: 'g1', name: 'Soil amplicons', language: 'snakemake' },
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
    expect(rows(mounted.root).some((row) => row.includes('Read quality'))).toBe(false)
    expect(rows(mounted.root).find((row) => row.includes('Office hours'))).toContain('Waits for its first approval')
    expect(rows(mounted.root).find((row) => row.includes('Soil amplicons'))).toContain('Someone starts it with the Run button')
    expect(() => chip(mounted.root, 'All 4')).not.toThrow()
    expect(() => chip(mounted.root, 'On 2')).not.toThrow()
    expect(() => chip(mounted.root, 'Paused 1')).not.toThrow()
    expect(() => chip(mounted.root, 'Waiting for approval 1')).not.toThrow()
    mounted.app.unmount()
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
    expect(rows(mounted.root).find((row) => row.includes('Read quality'))).toContain('Unknown')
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

  it('pauses through the hosting node and says what happened', async () => {
    const mounted = await mountApp(WorkflowsPanel)
    await flush()
    await click(element(mounted.root, (node) => node.props['data-pause'] === 'Nightly'))

    expect(change).toHaveBeenCalledWith(expect.objectContaining({ automation_id: 'Nightly' }), 'pause')
    expect(content(mounted.root)).toContain('Nightly is paused.')
    mounted.app.unmount()
  })
})
