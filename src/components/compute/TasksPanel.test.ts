import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Listing from '@/lib/automations/listing'
import * as Starting from '@/lib/automations/starting'
import * as States from '@/lib/automations/states'
import * as StateBadge from '@/lib/stateBadge'
import * as Words from '@/lib/automations/words'
import * as Tes from '@/lib/tes'
import * as Terms from '@/lib/terms'
import * as Utils from '@/lib/utils'
import * as RunState from '@/lib/workflows/runState'
import * as Builds from '@/lib/applets/builds'
import * as Monitor from '@/components/workbench/monitor'
import { bubbleClick, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'

const desktopMode = ref(true)
const listTasks = vi.fn()
const push = vi.fn()
// The filters are written to the address with replace.
const replace = vi.fn((to: { query: Record<string, string> }) => { route.query = to.query })
const metadataAtPath = vi.fn()
const getRun = vi.fn()
const listWorkflowRuns = vi.fn()
// The client of a node names it, so a test sees which node a list was asked of.
const nodeClientReady = vi.fn(async (nodeId?: string | null) => ({ baseUrl: `https://${nodeId ?? 'serving'}.test/api/v1`, token: 't' }))
const route: { name: string; params: Record<string, string>; query: Record<string, string> } = { name: 'compute', params: {}, query: {} }
const DetailStub = defineComponent({
  props: { taskId: String, apiBase: String },
  setup: (props) => () => h('aside', `detail ${props.taskId} at ${props.apiBase ?? 'serving node'}`),
})
// Starts of the active group's workflows, as the node lists them; asked only with a group.
const startItems = ref<Array<Record<string, unknown>>>([])
const startsFailed = ref<Array<{ nodeId: string | null; name: string }>>([])
const reloadStarts = vi.fn()
const flowTriggers: Array<Record<string, unknown>> = []
// Whether this portal has workflows at all; a group's switch is the `workflows` prop.
const workflowsBuilt = ref(true)
const realmNodes = ref<Array<{ name: string; nodeId?: string; isLocal: boolean; apiBase: string | null; kind?: string }>>([])

const Plain = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const Empty = defineComponent(() => () => null)
// Like ListShell: the empty state shows only its title and actions, no tools.
const ShellStub = defineComponent({
  props: { state: String, emptyTitle: String, emptyDescription: String },
  setup: (props, { slots }) => () =>
    props.state === 'empty'
      ? h('div', [props.emptyTitle, ' ', props.emptyDescription, slots['empty-actions']?.()])
      : h('div', [slots.filters?.(), slots.tools?.(), slots.default?.(), slots.footer?.()]),
})
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () =>
    h('input', { value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const IconButtonStub = defineComponent({
  props: { label: String },
  setup: (props, { attrs }) => () => h('button', { ...attrs, 'aria-label': props.label }),
})
const CellStub = defineComponent({
  props: { label: String, info: String },
  setup: (props, { slots }) => () => h('section', { 'data-info': props.info }, [props.label, ' ', slots.value?.(), ' ', slots.default?.()]),
})
// Each option is a button "label count" that toggles it, like a checkbox in the menu.
const FilterMenuStub = defineComponent({
  props: { label: String, options: Array, modelValue: Array },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('span', (props.options as Array<{ value: string; label: string; count: number }>).map((option) =>
    h('button', {
      onClick: () => emit('update:modelValue', (props.modelValue as string[]).includes(option.value)
        ? (props.modelValue as string[]).filter((value) => value !== option.value)
        : [...(props.modelValue as string[]), option.value]),
    }, `${option.label} ${option.count}`))),
})
const FilterChips = compileClientComponent(new URL('../ui/FilterChips.vue', import.meta.url), { vue: VueRuntime, '@/components/ui/Select.vue': moduleDefault({ render: () => null }) })

const TasksPanel = compileClientComponent(new URL('./TasksPanel.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': {
    RouterLink: Plain,
    useRoute: () => route,
    useRouter: () => ({ push, replace }),
  },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain),
  '@/components/ui/EmptyState.vue': moduleDefault(Plain),
  '@/components/ui/Notice.vue': moduleDefault(Plain),
  '@/components/ui/RefreshButton.vue': moduleDefault(Empty),
  '@/components/ui/Badge.vue': moduleDefault(Plain),
  '@/components/dashboard/OverviewCell.vue': moduleDefault(CellStub),
  '@/components/ui/FilterChips.vue': moduleDefault(FilterChips),
  '@/components/ui/ListShell.vue': moduleDefault(ShellStub),
  '@/components/ui/ListSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/IconButton.vue': moduleDefault(IconButtonStub),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent({ props: { total: Number }, setup: (props) => () => h('nav', { 'data-pager': props.total }) })),
  '@/components/compute/FilterMenu.vue': moduleDefault(FilterMenuStub),
  '@/components/ui/FilterFold.vue': moduleDefault(defineComponent((_, { slots }) => () => slots.default?.())),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  '@/components/ui/SectionHeading.vue': moduleDefault(Empty),
  '@/components/ui/ShareBar.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(Empty),
  '@/components/ui/Tooltip.vue': moduleDefault(Empty),
  '@/components/compute/TaskDetailPanel.vue': moduleDefault(DetailStub),
  '@/components/compute/NewRunMenu.vue': moduleDefault(Empty),
  '@/composables/useTes': {
    useTes: () => ({ getTesServiceInfo: async () => ({ type: { version: '1.1' } }), listTasks }),
    isTesUnsupported: () => false,
  },
  '@/composables/useAruna': {
    useAruna: () => ({ currentUser: ref({ id: 'u1' }), myGroups: ref([]), metadataAtPath, getRun }),
  },
  '@/composables/useAuth': { useAuth: () => ({ authPending: ref(false) }) },
  '@/composables/useNow': { useNow: () => ref(Date.now()) },
  '@/composables/useRefresh': { useRefresh: (run: () => unknown) => ({ busy: ref(false), refresh: run }) },
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({
      nodes: realmNodes,
      targets: computed(() => realmNodes.value.filter((node) => node.kind !== 'user')),
      localNodeId: ref('node-1'),
      displayName: (id: string) => `name of ${id}`,
    }),
  },
  '@/composables/useFirstPaint': { useFirstPaint: (ready: () => boolean) => computed(ready) },
  '@/lib/utils': Utils,
  '@/lib/terms': Terms,
  '@/lib/poll': { follow: () => () => {}, onWake: () => () => {} },
  '@/lib/notebook/submit': { sessionRuntime: (tags?: Record<string, string>) => tags?.session ?? null },
  '@/lib/notebook/runtimes': { sessionRuntimeById: (id: string) => (id === 'python' ? { label: 'Python' } : undefined) },
  '@/lib/desktop': { isDesktop: () => desktopMode.value },
  '@/lib/config': { featureEnabled: (flag: string) => flag === 'workflows' && workflowsBuilt.value },
  '@/lib/tes': Tes,
  '@/composables/aruna/state': { nodeClientReady },
  '@/lib/api/workflows': { listWorkflowRuns },
  '@/lib/workflows/runState': RunState,
  '@/lib/applets/builds': Builds,
  '@/components/workbench/monitor': Monitor,
  '@/components/compute/starts/started': {
    useHostedStarts: (groupId: { value: string }) => ({ items: computed(() => (groupId.value ? startItems.value : [])), failed: startsFailed, truncated: ref([]), loaded: ref(true), reload: reloadStarts, more: async () => {} }),
  },
  '@/components/compute/starts/hosted': {
    useHostedWorkflows: () => ({ items: ref([{ automation_id: 'A1', name: 'Share checked reads', spec: { triggers: flowTriggers } }]), failed: ref([]), loaded: ref(true) }),
  },
  '@/components/compute/starts/names': { useStartNames: () => ({ names: { person: (id: string) => (id === 'u1' ? 'Lena Fischer' : null) }, want: async () => {} }) },
  '@/composables/useGroupSelection': { activeGroupId: ref('g1') },
  '@/components/compute/starts/access': { useStartAccess: () => ({ access: () => ({ write: null, admin: null }), features: () => ({ automations: null, applets: null }) }) },
  '@/lib/automations/listing': Listing,
  '@/lib/automations/starting': Starting,
  '@/lib/automations/states': States,
  '@/lib/stateBadge': StateBadge,
  '@/lib/automations/words': Words,
})

const created = new Date().toISOString()
const localRun = { id: 'J1', name: 'qc-sample42', state: 'RUNNING', creation_time: created, tags: { [Tes.TES_JOB_ID_TAG]: 'J1' } }
const realmRun = {
  id: 'J2',
  name: 'assemble-run-17',
  state: 'COMPLETE',
  creation_time: created,
  tags: { [Tes.TES_JOB_ID_TAG]: 'J2', [Tes.TES_LOGICAL_STATE_TAG]: 'succeeded' },
}

function rows(root: HostNode): string[] {
  return nodes(root)
    .filter((node) => node.tag === 'tr' && !content(node).includes('Run'))
    .map((node) => content(node))
}

function chip(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.tag === 'button' && content(node).replace(/\s+/g, ' ').trim() === label)
}

beforeEach(() => {
  desktopMode.value = true
  workflowsBuilt.value = true
  route.query = {}
  replace.mockClear()
  listTasks.mockReset().mockResolvedValue({ tasks: [localRun, realmRun] })
  listWorkflowRuns.mockReset().mockResolvedValue({ items: [] })
  push.mockClear()
  startItems.value = []
  startsFailed.value = []
})

describe('the run list in the desktop', () => {
  it('names where each run runs and counts both places', async () => {
    const mounted = await mountApp(TasksPanel)
    await flush()
    const text = content(mounted.root)

    expect(text).toContain('Runs on')
    expect(rows(mounted.root).find((row) => row.includes('qc-sample42'))).toContain('This computer')
    expect(rows(mounted.root).find((row) => row.includes('assemble-run-17'))).toContain('Realm')
    expect(() => chip(mounted.root, 'Everywhere 2')).not.toThrow()
    expect(() => chip(mounted.root, 'This computer 1')).not.toThrow()
    expect(() => chip(mounted.root, 'Realm 1')).not.toThrow()
    mounted.app.unmount()
  })

  it('filters by place and counts the states of that place', async () => {
    const mounted = await mountApp(TasksPanel)
    await flush()

    await click(chip(mounted.root, 'This computer 1'))
    expect(rows(mounted.root).join(' ')).toContain('qc-sample42')
    expect(rows(mounted.root).join(' ')).not.toContain('assemble-run-17')
    expect(() => chip(mounted.root, 'Failed 0')).not.toThrow()
    expect(() => chip(mounted.root, 'Completed 0')).not.toThrow()

    await click(chip(mounted.root, 'Realm 1'))
    expect(rows(mounted.root).join(' ')).toContain('assemble-run-17')
    expect(rows(mounted.root).join(' ')).not.toContain('qc-sample42')
    mounted.app.unmount()
  })
})

describe('the run list on the web', () => {
  it('keeps one place and no place column', async () => {
    desktopMode.value = false
    const mounted = await mountApp(TasksPanel)
    await flush()
    const text = content(mounted.root)

    expect(text).not.toContain('Runs on')
    expect(text).not.toContain('Everywhere')
    expect(text).toContain('qc-sample42')
    expect(text).toContain('assemble-run-17')
    mounted.app.unmount()
  })
})

describe('runs on other nodes', () => {
  it('merges the runs other nodes own and names a node it could not read', async () => {
    desktopMode.value = false
    realmNodes.value = [
      { name: 'node-1', isLocal: true, apiBase: 'https://n1.test/api/v1' },
      { name: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' },
      { name: 'node-3', isLocal: false, apiBase: 'https://n3.test/api/v1' },
    ]
    const farRun = { id: 'J3', name: 'far-run', state: 'COMPLETE', creation_time: created, tags: { [Tes.TES_JOB_ID_TAG]: 'J3' } }
    listTasks.mockReset().mockImplementation(async (_params: unknown, baseUrl?: string) => {
      if (baseUrl === 'https://n3.test/api/v1') throw new Error('down')
      return baseUrl ? { tasks: [farRun, localRun], next_page_token: 'more' } : { tasks: [localRun] }
    })
    const mounted = await mountApp(TasksPanel)
    for (let round = 0; round < 4; round++) await flush()
    const text = content(mounted.root)

    expect(listTasks).toHaveBeenCalledWith({ view: 'BASIC', page_size: 50 }, 'https://n2.test/api/v1')
    expect(rows(mounted.root).filter((row) => row.includes('qc-sample42'))).toHaveLength(1)
    expect(rows(mounted.root).join(' ')).toContain('far-run')
    expect(text).toContain('Runs on node-3 could not be read.')
    expect(text).toContain('More runs of node-2 are not listed yet.')
    // The silent node is not asked for more, so it stays named.
    await click(element(mounted.root, (node) => typeof node.props.onClick === 'function' && content(node).trim() === 'Load more'))
    for (let round = 0; round < 4; round++) await flush()
    expect(content(mounted.root)).toContain('Runs on node-3 could not be read.')
    realmNodes.value = []
    mounted.app.unmount()
  })

  it('keeps a failed node apart from another node with the same display name after Load more', async () => {
    desktopMode.value = false
    realmNodes.value = [
      { name: 'node-1', nodeId: 'n1', isLocal: true, apiBase: 'https://n1.test/api/v1' },
      { name: 'Compute', nodeId: 'n2', isLocal: false, apiBase: 'https://n2.test/api/v1' },
      { name: 'Compute', nodeId: 'n3', isLocal: false, apiBase: 'https://n3.test/api/v1' },
    ]
    const page1 = { id: 'J3', name: 'far-1', state: 'COMPLETE', creation_time: created, tags: { [Tes.TES_JOB_ID_TAG]: 'J3' } }
    const page2 = { id: 'J4', name: 'far-2', state: 'COMPLETE', creation_time: created, tags: { [Tes.TES_JOB_ID_TAG]: 'J4' } }
    listTasks.mockReset().mockImplementation(async (params: { page_token?: string }, baseUrl?: string) => {
      if (baseUrl === 'https://n3.test/api/v1') throw new Error('down')
      if (baseUrl === 'https://n2.test/api/v1') return params.page_token ? { tasks: [page2] } : { tasks: [page1], next_page_token: 'more' }
      return { tasks: [localRun] }
    })
    listWorkflowRuns.mockReset().mockImplementation(async (params: { cursor?: string }, client?: { baseUrl?: string }) => {
      if (client?.baseUrl === 'https://n3.test/api/v1') throw new Error('down')
      if (client?.baseUrl === 'https://n2.test/api/v1') return params.cursor ? { items: [] } : { items: [], next_cursor: 'c2' }
      return { items: [] }
    })
    const mounted = await mountApp(TasksPanel)
    try {
      for (let round = 0; round < 4; round++) await flush()
      expect(content(mounted.root)).toContain('Runs on Compute could not be read.')
      expect(content(mounted.root)).toContain('Workflow runs on Compute could not be read.')

      await click(element(mounted.root, (node) => typeof node.props.onClick === 'function' && content(node).trim() === 'Load more'))
      for (let round = 0; round < 4; round++) await flush()
      expect(content(mounted.root)).toContain('Runs on Compute could not be read.')
      expect(content(mounted.root)).toContain('Workflow runs on Compute could not be read.')
      expect(nodes(mounted.root).some((node) => node.props['data-info'] === 'Counts the loaded runs only.')).toBe(true)
    } finally {
      realmNodes.value = []
      mounted.app.unmount()
    }
  })
})

describe('servers that are known later', () => {
  it('lists their runs too', async () => {
    desktopMode.value = false
    realmNodes.value = []
    listTasks.mockReset().mockResolvedValue({ tasks: [localRun] })
    const mounted = await mountApp(TasksPanel)
    for (let round = 0; round < 4; round++) await flush()
    realmNodes.value = [{ name: 'node-2', nodeId: 'n2', isLocal: false, apiBase: 'https://n2.test/api/v1' }]
    for (let round = 0; round < 4; round++) await flush()
    expect(listTasks).toHaveBeenCalledWith({ view: 'BASIC', page_size: 50 }, 'https://n2.test/api/v1')
    realmNodes.value = []
    mounted.app.unmount()
  })
})

describe('the open run of another node', () => {
  it('names the node that owns it to the run details', async () => {
    desktopMode.value = false
    realmNodes.value = [
      { name: 'node-1', nodeId: 'node-1', isLocal: true, apiBase: 'https://n1.test/api/v1' },
      { name: 'node-2', nodeId: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' },
    ]
    const farRun = { id: 'J3', name: 'far-run', state: 'COMPLETE', creation_time: created, tags: { [Tes.TES_JOB_ID_TAG]: 'J3' } }
    listTasks.mockReset().mockImplementation(async (_params: unknown, baseUrl?: string) =>
      ({ tasks: baseUrl ? [farRun] : [localRun] }))
    route.name = 'task'
    route.params = { taskId: 'J3' }
    const far = await mountApp(TasksPanel)
    await flush()
    expect(content(far.root)).toContain('detail J3 at https://n2.test/api/v1')
    far.app.unmount()

    route.params = { taskId: 'J1' }
    const local = await mountApp(TasksPanel)
    await flush()
    expect(content(local.root)).toContain('detail J1 at serving node')
    local.app.unmount()
    route.name = 'compute'
    route.params = {}
    realmNodes.value = []
  })
})

describe('local paging next to other nodes', () => {
  it('lists an older working run behind a page of finished runs at once, on every node', async () => {
    desktopMode.value = false
    realmNodes.value = [{ name: 'node-2', nodeId: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' }]
    const old = { ...localRun, creation_time: '2020-01-01T00:00:00Z' }
    const finished = Array.from({ length: 2 }, (_, index) => ({ ...realmRun, id: `F${index}`, name: `finished-${index}` }))
    listTasks.mockReset().mockImplementation(async (params: { state?: string; page_token?: string }, baseUrl?: string) => {
      const far = Boolean(baseUrl)
      if (!params.state) return { tasks: finished.map((task) => ({ ...task, id: `${far ? 'n2' : 'n1'}-${task.id}` })), next_page_token: 'p2' }
      if (params.state === 'PAUSED' && !far) return params.page_token ? { tasks: [{ ...old, id: 'held-2', name: 'Held too', state: 'PAUSED' }] } : { tasks: [{ ...old, id: 'held', name: 'Still working', state: 'PAUSED' }], next_page_token: 's2' }
      if (params.state === 'QUEUED' && far) return { tasks: [{ ...old, id: 'far-q', name: 'Far queued', state: 'QUEUED' }] }
      return { tasks: [] }
    })
    const mounted = await mountApp(TasksPanel)
    for (let round = 0; round < 4; round++) await flush()

    const text = rows(mounted.root).join(' ')
    expect(text).toContain('Still working')
    expect(text).toContain('Held too')
    expect(text).toContain('Far queued')
    // Each working state is asked once per node, read to its end, and never for a finished state.
    const asked = listTasks.mock.calls.map(([params, baseUrl]) => `${baseUrl ?? 'here'} ${params.state ?? 'newest'} ${params.page_token ?? ''}`.trim())
    expect(asked.filter((entry) => entry.startsWith('here')).sort()).toEqual(['here CANCELING', 'here INITIALIZING', 'here PAUSED', 'here PAUSED s2', 'here QUEUED', 'here RUNNING', 'here newest'])
    expect(asked.filter((entry) => entry.includes('COMPLETE'))).toEqual([])
    expect(asked).toHaveLength(13)
    realmNodes.value = []
    mounted.app.unmount()
  })

  it('asks for no working state when the first page holds every run', async () => {
    const mounted = await mountApp(TasksPanel)
    await flush()
    expect(listTasks.mock.calls.every(([params]) => !params.state)).toBe(true)
    mounted.app.unmount()
  })

  it('keeps Load more for the local continuation when an old remote run sorts last', async () => {
    desktopMode.value = false
    realmNodes.value = [{ name: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' }]
    const oldRun = { id: 'J9', name: 'old-far-run', state: 'COMPLETE', creation_time: new Date(Date.now() - 10 * 86_400_000).toISOString(), tags: { [Tes.TES_JOB_ID_TAG]: 'J9' } }
    listTasks.mockReset().mockImplementation(async (_params: unknown, baseUrl?: string) =>
      baseUrl ? { tasks: [oldRun] } : { tasks: [localRun], next_page_token: 'p2' })
    const mounted = await mountApp(TasksPanel)
    await flush()

    expect(content(mounted.root)).toContain('Load more')
    realmNodes.value = []
    mounted.app.unmount()
  })
})

describe('other nodes that do not answer', () => {
  it('names them with a retry even when no run is listed', async () => {
    desktopMode.value = false
    realmNodes.value = [{ name: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' }]
    listTasks.mockReset().mockImplementation(async (_params: unknown, baseUrl?: string) => {
      if (baseUrl) throw new Error('down')
      return { tasks: [] }
    })
    const mounted = await mountApp(TasksPanel)
    await flush()
    const text = content(mounted.root)

    expect(text).toContain('Runs on node-2 could not be read.')
    expect(text).not.toContain('No runs yet')
    listTasks.mockClear()
    await click(element(mounted.root, (node) => content(node) === 'Retry' && typeof node.props.onClick === 'function'))
    expect(listTasks).toHaveBeenCalledWith({ view: 'BASIC', page_size: 50 }, 'https://n2.test/api/v1')
    realmNodes.value = []
    mounted.app.unmount()
  })
})

describe('runs of devices', () => {
  it('asks no device for its runs', async () => {
    desktopMode.value = false
    realmNodes.value = [
      { name: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' },
      { name: 'laptop', isLocal: false, apiBase: 'https://laptop.test/api/v1', kind: 'user' },
    ]
    listTasks.mockReset().mockResolvedValue({ tasks: [] })
    const mounted = await mountApp(TasksPanel)
    await flush()

    expect(listTasks.mock.calls.map(([, baseUrl]) => baseUrl)).toEqual([undefined, 'https://n2.test/api/v1'])
    realmNodes.value = []
    mounted.app.unmount()
  })
})

describe('the run figures', () => {
  it('counts the completed runs and names the nodes they came from', async () => {
    desktopMode.value = false
    realmNodes.value = [{ name: 'node-2', nodeId: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' }]
    const farRun = { id: 'J3', name: 'far-run', state: 'COMPLETE', creation_time: created, tags: {} }
    listTasks.mockReset().mockImplementation(async (_params: unknown, baseUrl?: string) =>
      baseUrl ? { tasks: [farRun] } : { tasks: [localRun, realmRun] })
    const mounted = await mountApp(TasksPanel)
    await flush()
    const cards = nodes(mounted.root).filter((node) => node.tag === 'section').map((node) => content(node).replace(/\s+/g, ' '))

    expect(cards).toContain('Runs 3 2/3 completed')
    expect(cards).toContain('Active 1 0 waiting to start')
    expect(cards).toContain('Compute time Unknown 3 runs started')
    expect(cards.find((card) => card.startsWith('Nodes with runs'))).toBe('Nodes with runs 2 name of node-1name of node-2')
    realmNodes.value = []
    mounted.app.unmount()
  })
})

describe('the compute time', () => {
  it('adds up the timed runs as a lower bound while a started run has no timing', async () => {
    const timed = { ...realmRun, logs: [{ start_time: '2026-01-01T00:00:00Z', end_time: '2026-01-01T00:01:00Z' }] }
    listTasks.mockReset().mockResolvedValue({ tasks: [localRun, timed, { ...localRun, id: 'J4', state: 'QUEUED' }] })
    const mounted = await mountApp(TasksPanel)
    await flush()
    const cards = nodes(mounted.root).filter((node) => node.tag === 'section').map((node) => content(node).replace(/\s+/g, ' '))

    expect(cards).toContain('Compute time at least 1m 00s 2 runs started')
    mounted.app.unmount()
  })
})

describe('finding a run', () => {
  it('keeps the runs whose name matches and counts them in the footer', async () => {
    desktopMode.value = false
    const mounted = await mountApp(TasksPanel)
    await flush()
    const input = element(mounted.root, (node) => node.tag === 'input')
    ;(input.props.onInput as (event: { target: { value: string } }) => void)({ target: { value: 'ASSEMBLE' } })
    await flush()

    expect(rows(mounted.root).join(' ')).toContain('assemble-run-17')
    expect(rows(mounted.root).join(' ')).not.toContain('qc-sample42')
    expect(content(mounted.root)).toContain('1 of 2 runs')
    mounted.app.unmount()
  })
})

describe('the run record of a row', () => {
  it('is looked up on click and falls back to the run the node keeps', async () => {
    desktopMode.value = false
    metadataAtPath.mockReset().mockResolvedValue(null)
    getRun.mockReset().mockResolvedValue({ run_id: 'J2', run_crate: 'record-2' })
    const mounted = await mountApp(TasksPanel)
    await flush()
    expect(metadataAtPath).not.toHaveBeenCalled()

    const open = element(mounted.root, (node) => node.tag === 'button' && node.props['aria-label'] === 'Open the run record')
    await (open.props.onClick as (event: { stopPropagation: () => void }) => Promise<void>)({ stopPropagation: () => {} })
    await flush()

    expect(metadataAtPath).toHaveBeenCalledWith('runs/J2')
    expect(push).toHaveBeenLastCalledWith({ name: 'dataset', params: { id: 'record-2' } })
    mounted.app.unmount()
  })
})

describe('the kind and state filters', () => {
  it('tells tool runs from notebook sessions and combines both filters', async () => {
    desktopMode.value = false
    const session = { ...localRun, id: 'J5', name: 'bakta-summary.ipynb', tags: { session: 'python' } }
    listTasks.mockReset().mockResolvedValue({ tasks: [localRun, realmRun, session] })
    const mounted = await mountApp(TasksPanel)
    await flush()

    expect(rows(mounted.root).find((row) => row.includes('bakta-summary'))).toContain('Python')
    await click(chip(mounted.root, 'Tool runs 2'))
    expect(rows(mounted.root).join(' ')).not.toContain('bakta-summary')
    await click(chip(mounted.root, 'In progress 2'))
    expect(rows(mounted.root).join(' ')).toContain('qc-sample42')
    expect(rows(mounted.root).join(' ')).not.toContain('assemble-run-17')
    mounted.app.unmount()
  })
})

describe('workflow runs in the run list', () => {
  const workflowRun = (id: string, name: string, state: string) => ({ run_id: id, group_id: 'g1', workflow_id: 'wf-1', version: '3', workflow_name: name, state, created_at: created })

  it('lists them beside tool runs, filters them as Workflows and opens one on the node that holds it', async () => {
    desktopMode.value = false
    realmNodes.value = [{ name: 'node-2', nodeId: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' }]
    listWorkflowRuns.mockImplementation(async (_query: unknown, client: { baseUrl: string }) =>
      ({ items: client.baseUrl.includes('node-2') ? [workflowRun('W2', 'Align far reads', 'running')] : [workflowRun('W1', 'Align reads', 'succeeded')] }))
    nodeClientReady.mockClear()
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    expect(nodeClientReady.mock.calls.map(([nodeId]) => nodeId)).toEqual([null, 'node-2'])
    expect(rows(mounted.root).find((row) => row.includes('Align far reads'))).toContain('Manual')
    await click(chip(mounted.root, 'Workflows 2'))
    expect(rows(mounted.root).join(' ')).toContain('Align reads')
    expect(rows(mounted.root).join(' ')).not.toContain('qc-sample42')

    const far = element(mounted.root, (node) => node.tag === 'tr' && node.props['data-workflow-run'] !== undefined && content(node).includes('Align far reads'))
    await bubbleClick(far)
    expect(push).toHaveBeenLastCalledWith({ name: 'workflow-run', params: { runId: 'W2' }, query: { node: 'node-2' } })
    realmNodes.value = []
    mounted.app.unmount()
  })

  it('opens the copy of a run on the connected node while the node that made it does not answer', async () => {
    desktopMode.value = false
    realmNodes.value = [{ name: 'node-2', nodeId: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' }]
    const open = async () => {
      const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
      await flush()
      const row = element(mounted.root, (node) => node.tag === 'tr' && node.props['data-workflow-run'] !== undefined && content(node).includes('Align far reads'))
      await bubbleClick(row)
      mounted.app.unmount()
      return push.mock.lastCall
    }
    const copy = { ...workflowRun('W2', 'Align far reads', 'running'), node_id: 'node-2' }
    listWorkflowRuns.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => {
      if (client.baseUrl.includes('node-2')) throw new Error('down')
      return { items: [copy] }
    })
    expect(await open()).toEqual([{ name: 'workflow-run', params: { runId: 'W2' }, query: {} }])
    listWorkflowRuns.mockResolvedValue({ items: [copy] })
    expect(await open()).toEqual([{ name: 'workflow-run', params: { runId: 'W2' }, query: { node: 'node-2' } }])
    realmNodes.value = []
  })

  it('counts the duration of a run from its start, not from the wait before it', async () => {
    desktopMode.value = false
    const times = { created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:30:00Z', finished_at: '2026-12-01T10:32:00Z' }
    listTasks.mockResolvedValue({ tasks: [] })
    listWorkflowRuns.mockResolvedValue({ items: [{ ...workflowRun('W1', 'Align reads', 'succeeded'), ...times }, { ...workflowRun('W2', 'Count genes', 'cancelled'), ...times, started_at: null }] })
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    const cells = nodes(mounted.root).filter((node) => node.tag === 'tr' && node.props['data-workflow-run'] !== undefined).map((row) => content(nodes(row).find((node) => node.tag === 'td' && String(node.props.class).startsWith('num'))!).trim())
    expect(cells).toEqual([Utils.formatDuration(120_000), '-'])
    mounted.app.unmount()
  })

  it('lists the runs that exist while workflows are off for the group, without Run again', async () => {
    desktopMode.value = false
    listWorkflowRuns.mockResolvedValue({ items: [workflowRun('W1', 'Align reads', 'succeeded')] })
    const mounted = await mountApp(TasksPanel, { props: { workflows: false } })
    await flush()

    const row = element(mounted.root, (node) => node.tag === 'tr' && node.props['data-workflow-run'] !== undefined && content(node).includes('Align reads'))
    expect(nodes(row).some((node) => node.props['aria-label'] === 'Run again')).toBe(false)
    mounted.app.unmount()
  })

  it('keeps a tool run on its own run details, never on the workflow run page', async () => {
    desktopMode.value = false
    listWorkflowRuns.mockResolvedValue({ items: [workflowRun('W1', 'Align reads', 'succeeded')] })
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    const tool = element(mounted.root, (node) => node.tag === 'tr' && node.props['data-workflow-run'] === undefined && content(node).includes('qc-sample42'))
    await bubbleClick(tool)
    expect(push).toHaveBeenLastCalledWith({ name: 'task', params: { taskId: 'J1' } })
    mounted.app.unmount()
  })

  it('has no Workflows filter and asks no node for workflow runs in a portal without workflows', async () => {
    desktopMode.value = false
    workflowsBuilt.value = false
    const mounted = await mountApp(TasksPanel)
    await flush()

    expect(() => chip(mounted.root, 'Workflows 0')).toThrow()
    expect(listWorkflowRuns).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('counts unknown runs apart from failed ones', async () => {
    desktopMode.value = false
    listTasks.mockResolvedValue({ tasks: [{ ...localRun, state: 'UNKNOWN' }, { ...realmRun, state: 'SYSTEM_ERROR' }] })
    listWorkflowRuns.mockResolvedValue({ items: [workflowRun('W1', 'Align reads', 'unknown')] })
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    expect(() => chip(mounted.root, 'Failed 1')).not.toThrow()
    expect(() => chip(mounted.root, 'Unknown 2')).not.toThrow()
    mounted.app.unmount()
  })

  it('names a node whose workflow runs could not be read', async () => {
    desktopMode.value = false
    realmNodes.value = [{ name: 'node-2', nodeId: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' }]
    listWorkflowRuns.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => {
      if (client.baseUrl.includes('node-2')) throw new Error('down')
      return { items: [] }
    })
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    expect(content(mounted.root)).toContain('Workflow runs on node-2 could not be read.')
    expect(element(mounted.root, (node) => node.props['data-info'] !== undefined).props['data-info']).toBe('Counts the loaded runs only.')
    realmNodes.value = []
    mounted.app.unmount()
  })

  it('says no "No runs yet" while the workflow runs could not be read, and offers a retry', async () => {
    desktopMode.value = false
    listTasks.mockResolvedValue({ tasks: [] })
    listWorkflowRuns.mockRejectedValue(new Error('down'))
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    expect(content(mounted.root)).toContain('Workflow runs on this node could not be read.')
    expect(content(mounted.root)).not.toContain('No runs yet')
    expect(content(mounted.root)).not.toContain('Start your first run')
    listWorkflowRuns.mockClear()
    await click(element(mounted.root, (node) => content(node) === 'Retry' && typeof node.props.onClick === 'function'))
    expect(listWorkflowRuns).toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('narrows the list to the runs of one workflow and leaves tool runs out then', async () => {
    desktopMode.value = false
    listWorkflowRuns.mockResolvedValue({ items: [workflowRun('W1', 'Align reads', 'succeeded'), { ...workflowRun('W3', 'Count genes', 'failed'), workflow_id: 'wf-2' }] })
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    await click(chip(mounted.root, 'Count genes 1'))
    const shown = rows(mounted.root).join(' ')
    expect(shown).toContain('Count genes')
    expect(shown).not.toContain('Align reads')
    expect(shown).not.toContain('qc-sample42')
    mounted.app.unmount()
  })

  it('tells apart workflows of the same name in different groups by the group', async () => {
    desktopMode.value = false
    listWorkflowRuns.mockResolvedValue({ items: [workflowRun('W1', 'Counts', 'succeeded'), { ...workflowRun('W2', 'Counts', 'failed'), workflow_id: 'wf-9', group_id: 'g9' }] })
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    expect(() => chip(mounted.root, 'Counts (another group) 1')).not.toThrow()
    expect(() => chip(mounted.root, 'Counts 1')).toThrow()
    mounted.app.unmount()
  })

  it('offers Run again on an ended workflow run the caller may repeat, and it opens the launch page', async () => {
    desktopMode.value = false
    realmNodes.value = [{ name: 'node-2', nodeId: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' }]
    listWorkflowRuns.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => ({
      items: client.baseUrl.includes('node-2')
        ? [workflowRun('W2', 'Align far reads', 'failed'), workflowRun('W4', 'Still aligning', 'running'), { ...workflowRun('W5', 'Read only', 'succeeded'), writable: false }]
        : [],
    }))
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    const again = (name: string) => {
      const row = element(mounted.root, (node) => node.tag === 'tr' && node.props['data-workflow-run'] !== undefined && content(node).includes(name))
      return nodes(row).find((node) => node.props['aria-label'] === 'Run again')
    }
    expect(again('Still aligning')).toBeUndefined()
    expect(again('Read only')).toBeUndefined()
    await bubbleClick(again('Align far reads')!)
    expect(push).toHaveBeenLastCalledWith({ name: 'workflow-launch', params: { workflowId: 'wf-1' }, query: { again: 'W2', node: 'node-2' } })
    realmNodes.value = []
    mounted.app.unmount()
  })

  it('pages a list of more than ten runs with the Data-style pager', async () => {
    desktopMode.value = false
    listWorkflowRuns.mockResolvedValue({ items: Array.from({ length: 12 }, (_, index) => workflowRun(`W${index}`, `Run ${index}`, 'succeeded')) })
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    expect(nodes(mounted.root).some((node) => node.props['data-pager'] === 14)).toBe(true)
    expect(nodes(mounted.root).filter((node) => node.tag === 'tr' && (node.props['data-workflow-run'] !== undefined || typeof node.props.onClick === 'function')).length).toBe(10)
    mounted.app.unmount()
  })

  it('says that only the newest workflow runs of a node with more are shown', async () => {
    desktopMode.value = false
    realmNodes.value = [{ name: 'node-2', nodeId: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' }]
    listWorkflowRuns.mockImplementation(async (query: { cursor?: string }, client: { baseUrl: string }) => {
      if (!client.baseUrl.includes('node-2')) return { items: Array.from({ length: 50 }, (_, index) => workflowRun(`L${index}`, 'Local run', 'done')) }
      return query.cursor === 'c2' ? { items: [workflowRun('W3', 'Align later reads', 'done')] } : { items: [workflowRun('W2', 'Align far reads', 'running')], next_cursor: 'c2' }
    })
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    expect(content(mounted.root)).toContain('More workflow runs of node-2 are not listed yet.')
    // A full page without a cursor is the whole list of that node.
    expect(content(mounted.root)).not.toContain('workflow runs of this node')
    const paused = () => nodes(mounted.root).find((node) => node.props['data-updates-paused'] !== undefined)
    expect(paused()).toBeUndefined()
    await click(element(mounted.root, (node) => typeof node.props.onClick === 'function' && content(node).trim() === 'Load more'))
    for (let tick = 0; tick < 5; tick++) await flush()
    // Past the first page the list no longer updates itself, and says so.
    expect(content(paused()!)).toBe('Updates paused. Refresh to see new runs.')
    expect(listWorkflowRuns).toHaveBeenCalledWith(expect.objectContaining({ cursor: 'c2' }), expect.objectContaining({ baseUrl: expect.stringContaining('node-2') }))
    expect(listWorkflowRuns.mock.calls.filter(([query]) => (query as { cursor?: string }).cursor).length).toBe(1)
    expect(content(mounted.root)).not.toContain('More workflow runs of node-2')
    realmNodes.value = []
    mounted.app.unmount()
  })

  it('still names the node that failed on the first page', async () => {
    desktopMode.value = false
    realmNodes.value = [{ name: 'node-2', nodeId: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' }, { name: 'node-3', nodeId: 'node-3', isLocal: false, apiBase: 'https://n3.test/api/v1' }]
    listWorkflowRuns.mockImplementation(async (query: { cursor?: string }, client: { baseUrl: string }) => {
      if (client.baseUrl.includes('node-3')) throw new Error('no answer')
      if (!client.baseUrl.includes('node-2')) return { items: [] }
      return query.cursor ? { items: [workflowRun('W3', 'Align later reads', 'done')] } : { items: [workflowRun('W2', 'Align far reads', 'done')], next_cursor: 'c2' }
    })
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    for (let tick = 0; tick < 5; tick++) await flush()
    const silent = 'Workflow runs on node-3 could not be read.'
    expect(content(mounted.root)).toContain(silent)
    await click(element(mounted.root, (node) => typeof node.props.onClick === 'function' && content(node).trim() === 'Load more'))
    for (let tick = 0; tick < 5; tick++) await flush()
    expect(content(mounted.root)).toContain('Align later reads')
    expect(content(mounted.root)).toContain(silent)
    realmNodes.value = []
    mounted.app.unmount()
  })
})

describe('starts of workflows in the run list', () => {
  const stage = (name: string, state: string) => ({ name, state, attempt: 1, started_at: null, finished_at: null, error: null, receipt: {} })
  const start = (id: string, state: string, extra: Record<string, unknown> = {}) => ({
    firing_id: id, automation_id: 'A1', group_id: 'g1', revision: 1, attempt: 1, state, trigger_kind: 'manual', trigger_event: { kind: 'manual', actor: 'u1', values: {} },
    stages: [stage('check', 'succeeded'), stage('review', state === 'waiting_for_approval' ? 'waiting_for_approval' : 'pending')], resolutions: [], created_at: created, updated_at: created,
    finished_at: null, error: null, reason: null, conditions_checked: [], holder: 'node-3', ...extra,
  })
  const startRows = (root: HostNode) => nodes(root).filter((node) => node.tag === 'tr' && node.props['data-start-run'] !== undefined).map((node) => content(node))

  it('lists a start with what started it and its progress, and opens it on its node', async () => {
    desktopMode.value = false
    startItems.value = [start('F1', 'waiting_for_approval')]
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    expect(startRows(mounted.root)[0]).toContain('Share checked reads')
    expect(startRows(mounted.root)[0]).toContain('By Lena Fischer')
    expect(startRows(mounted.root)[0]).toContain('1 of 2 steps completed')
    await bubbleClick(element(mounted.root, (node) => node.tag === 'tr' && node.props['data-start-run'] !== undefined))
    expect(push).toHaveBeenLastCalledWith({ name: 'workflow-start', params: { startId: 'F1' }, query: { node: 'node-3' } })
    mounted.app.unmount()
  })

  it('counts workflows and their starts in each place and as started', async () => {
    const workflowRun = (id: string, extra: Record<string, unknown>) => ({ run_id: id, group_id: 'g1', workflow_id: 'wf-1', version: '3', workflow_name: 'Align', state: 'succeeded', created_at: created, ...extra })
    listWorkflowRuns.mockResolvedValue({ items: [workflowRun('W1', { local_only: true }), workflowRun('W2', {}), workflowRun('W3', { firing_id: 'F1' })] })
    startItems.value = [start('F1', 'succeeded'), start('F2', 'skipped')]
    const mounted = await mountApp(TasksPanel, { props: { workflows: true, overview: true } })
    await flush()
    const counts = () => { for (const label of ['Everywhere 6', 'This computer 2', 'Realm 4']) expect(() => chip(mounted.root, label)).not.toThrow() }
    counts()
    // A skipped start never ran; the other one is started and completed.
    const cards = content(mounted.root).replace(/\s+/g, ' ')
    expect(cards).toContain('4/5 completed')
    expect(cards).toContain('5 runs started')
    await click(chip(mounted.root, 'This computer 2'))
    counts()
    mounted.app.unmount()
  })

  it('names the schedule of a start only where its workflow has exactly one', async () => {
    const at = (time: string) => ({ kind: 'schedule', every: 'day', at: time, zone: 'UTC' })
    startItems.value = [start('F1', 'succeeded', { trigger_kind: 'schedule', trigger_event: { kind: 'schedule', at: created } })]
    for (const [triggers, named] of [[[at('06:00'), at('10:00')], false], [[at('06:00')], true]] as const) {
      flowTriggers.splice(0, flowTriggers.length, ...triggers)
      const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
      await flush()
      expect(startRows(mounted.root)[0]!.includes('06:00')).toBe(named)
      mounted.app.unmount()
    }
    flowTriggers.length = 0
  })

  it('keeps a rejected start apart from failed ones in the filter and the figures', async () => {
    desktopMode.value = false
    const rejected = { ...stage('review', 'failed'), receipt: { rejected_by: 'u2' } }
    startItems.value = [start('F1', 'failed', { stages: [stage('check', 'succeeded'), rejected] }), start('F2', 'failed')]
    const tally = vi.fn()
    const mounted = await mountApp(TasksPanel, { props: { workflows: true, onTally: tally } })
    await flush()

    expect(() => chip(mounted.root, 'Failed 1')).not.toThrow()
    await click(chip(mounted.root, 'Rejected 1'))
    expect(startRows(mounted.root)).toHaveLength(1)
    expect(tally).toHaveBeenLastCalledWith(expect.objectContaining({ failed: 1, other: [{ label: 'Rejected', count: 1 }] }))
    mounted.app.unmount()
  })

  it('filters by the states starts add and lists the run a start made only in its row', async () => {
    desktopMode.value = false
    startItems.value = [start('F1', 'waiting_for_approval'), start('F2', 'skipped', { stages: [], reason: 'It was Saturday.' }), start('F3', 'running')]
    listWorkflowRuns.mockResolvedValue({ items: [{ run_id: 'W1', group_id: 'g1', workflow_id: 'wf-1', version: '3', workflow_name: 'Read quality', state: 'succeeded', created_at: created, firing_id: 'F1' }] })
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    expect(content(mounted.root)).not.toContain('Read quality')
    await click(chip(mounted.root, 'Skipped 1'))
    expect(startRows(mounted.root)).toHaveLength(1)
    expect(startRows(mounted.root)[0]).toContain('Not started. It was Saturday.')
    await click(chip(mounted.root, 'Skipped 1'))
    await click(chip(mounted.root, 'Waiting for approval 1'))
    expect(startRows(mounted.root)[0]).toContain('1 of 2 steps completed')
    await click(chip(mounted.root, 'Waiting for approval 1'))
    // One that waits has not ended, so it is in progress as well, as the figures count it.
    await click(chip(mounted.root, 'In progress 3'))
    expect(startRows(mounted.root)).toHaveLength(2)
    mounted.app.unmount()
  })

  it('keeps the filters in the address under keys of their own', async () => {
    desktopMode.value = false
    startItems.value = [start('F1', 'running'), start('F2', 'skipped')]
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    await click(chip(mounted.root, 'Skipped 1'))
    expect(replace).toHaveBeenLastCalledWith(expect.objectContaining({ query: expect.objectContaining({ 'run-state': 'skipped' }) }))
    expect(route.query.state).toBeUndefined()
    mounted.app.unmount()
    route.query = {}
  })

  it('opens filtered to the workflow the address names', async () => {
    desktopMode.value = false
    route.query = { workflow: 'A1' }
    startItems.value = [start('F1', 'running'), { ...start('F2', 'running'), automation_id: 'A2' }]
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    expect(startRows(mounted.root)).toHaveLength(1)
    expect(content(mounted.root)).not.toContain('qc-sample42')
    route.query = {}
    mounted.app.unmount()
  })

  it('lists the starts that exist while workflows are off for the group', async () => {
    desktopMode.value = false
    startItems.value = [start('F1', 'running')]
    const mounted = await mountApp(TasksPanel, { props: { workflows: false } })
    await flush()

    expect(nodes(mounted.root).some((node) => node.props['data-start-run'] !== undefined)).toBe(true)
    mounted.app.unmount()
  })

  it('names a node whose starts could not be read and lists none in a portal without workflows', async () => {
    desktopMode.value = false
    startsFailed.value = [{ nodeId: 'node-3', name: 'node-3' }]
    const mounted = await mountApp(TasksPanel, { props: { workflows: true } })
    await flush()

    expect(content(mounted.root)).toContain('Starts of workflows on node-3 could not be read.')
    mounted.app.unmount()
    startItems.value = [start('F1', 'running')]
    workflowsBuilt.value = false
    const off = await mountApp(TasksPanel)
    await flush()
    expect(nodes(off.root).some((node) => node.props['data-start-run'] !== undefined)).toBe(false)
    off.app.unmount()
  })
})

describe('the run list of one group in the Monitor', () => {
  const group = (id: string) => ({ [Tes.TES_GROUP_TAG]: id })
  const session = { ...localRun, id: 'J5', name: 'bakta-summary.ipynb', tags: { session: 'python', ...group('g1') } }
  const mine = { ...localRun, tags: { ...localRun.tags, ...group('g1') } }
  const other = { ...realmRun, tags: { ...realmRun.tags, ...group('g2') } }

  it('asks for the group, leaves out other groups and sessions, and hands its figures up', async () => {
    desktopMode.value = false
    listTasks.mockReset().mockResolvedValue({ tasks: [mine, other, session] })
    listWorkflowRuns.mockResolvedValue({ items: [{ run_id: 'W1', group_id: 'g1', workflow_id: 'wf-1', version: '1', workflow_name: 'Align reads', state: 'failed', created_at: created }] })
    const tally = vi.fn()
    const mounted = await mountApp(TasksPanel, { props: { groupId: 'g1', sessions: false, overview: false, workflows: true, onTally: tally } })
    await flush()

    expect(listTasks).toHaveBeenCalledWith(expect.objectContaining({ tag_key: Tes.TES_GROUP_TAG, tag_value: 'g1' }))
    expect(listWorkflowRuns).toHaveBeenCalledWith(expect.objectContaining({ group_id: 'g1' }), expect.anything())
    const text = rows(mounted.root).join(' ')
    expect(text).toContain('qc-sample42')
    expect(text).not.toContain('assemble-run-17')
    expect(text).not.toContain('bakta-summary')
    expect(content(mounted.root)).not.toContain('Compute time')
    expect(content(mounted.root)).not.toContain('Notebook sessions')
    expect(tally).toHaveBeenLastCalledWith({ total: 2, active: 1, failed: 1, completed: 0, canceled: 0, waiting: 0, attention: 0, other: [], missing: [], partial: false })
    mounted.app.unmount()
  })

  it('names the node that did not answer in its figures', async () => {
    desktopMode.value = false
    realmNodes.value = [{ name: 'node-2', nodeId: 'node-2', isLocal: false, apiBase: 'https://n2.test/api/v1' }]
    listTasks.mockReset().mockImplementation(async (_query: unknown, apiBase?: string) => {
      if (apiBase) throw new TypeError('Failed to fetch')
      return { tasks: [mine] }
    })
    const tally = vi.fn()
    const mounted = await mountApp(TasksPanel, { props: { groupId: 'g1', onTally: tally } })
    await flush()

    expect(tally).toHaveBeenLastCalledWith(expect.objectContaining({ total: 1, missing: ['node-2'] }))
    realmNodes.value = []
    mounted.app.unmount()
  })

  it('opens a run in place in ?run= and shows its details there', async () => {
    desktopMode.value = false
    listTasks.mockReset().mockResolvedValue({ tasks: [mine] })
    const mounted = await mountApp(TasksPanel, { props: { groupId: 'g1', inPlace: true } })
    await flush()

    await bubbleClick(element(mounted.root, (node) => node.tag === 'tr' && content(node).includes('qc-sample42')))
    expect(push).toHaveBeenLastCalledWith(expect.objectContaining({ query: { run: 'J1' } }))
    mounted.app.unmount()

    route.query = { run: 'J1' }
    const again = await mountApp(TasksPanel, { props: { groupId: 'g1', inPlace: true } })
    await flush()
    expect(content(again.root)).toContain('detail J1')
    route.query = {}
    again.app.unmount()
  })
})
