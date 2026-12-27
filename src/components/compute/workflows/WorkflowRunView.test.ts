import { readFileSync } from 'node:fs'
import { defineComponent, h, reactive, ref, shallowRef, type Component } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import type { WorkflowGraph, WorkflowRunSnapshot, WorkflowStepSummary } from '@/lib/api/workflows'
import * as RunState from '@/lib/workflows/runState'
import * as Utils from '@/lib/utils'
import * as StateBadge from '@/lib/stateBadge'
import * as FormatCount from '@/lib/formatCount'

const NodeData = await import('./nodeData')

// input -> align (a wide scatter) -> count (three known tasks) -> output
const GRAPH: WorkflowGraph = {
  complete: true,
  nodes: [
    { id: 'reads', kind: 'input', label: 'reads' },
    { id: 'align', kind: 'step', label: 'Align', tool: 'bwa', scatter: true },
    { id: 'count', kind: 'step', label: 'Count', tool: 'featurecounts', scatter: true },
    { id: 'table', kind: 'output', label: 'table' },
  ],
  edges: [
    { from: { node: 'reads', port: 'reads' }, to: { node: 'align', port: 'reads' } },
    { from: { node: 'align', port: 'bam' }, to: { node: 'count', port: 'bam' } },
    { from: { node: 'align', port: 'bai' }, to: { node: 'count', port: 'bai' } },
    { from: { node: 'count', port: 'table' }, to: { node: 'table', port: 'table' } },
  ],
}
const task = (id: string, index: number, state: 'running' | 'succeeded' = 'running', cached = false) => ({ task_id: id, index, state, cached })
const STEPS: WorkflowStepSummary[] = [
  { step: 'align', state: 'running', total: 400, counts: { running: 12, succeeded: 300, queued: 88 }, node_id: 'node-2', tasks: [] },
  { step: 'count', state: 'running', total: 3, counts: { running: 2, succeeded: 1 }, tasks: [task('c0', 0), task('c1', 1), task('c2', 2, 'succeeded', true)] },
]

describe('the run graph', () => {
  it('folds a scatter wider than five tasks into one card and draws each task of a small one', () => {
    const { nodes: cards, edges } = NodeData.runGraph(GRAPH, STEPS)
    const align = cards.find((card) => card.id === 'align')?.data as { folded: boolean; total: number }

    expect(cards.map((card) => card.id)).toEqual(['reads', 'align', 'count#0', 'count#1', 'count#2', 'table'])
    expect(align.folded).toBe(true)
    expect(align.total).toBe(400)
    expect(cards.find((card) => card.id === 'count#2')?.data).toMatchObject({ state: 'cached', taskId: 'c2', folded: false })
    // Two ports between the same cards draw one wire per pair of cards.
    expect(edges.filter((edge) => edge.source === 'align').map((edge) => edge.target)).toEqual(['count#0', 'count#1', 'count#2'])
  })

  it('folds a scatter of six tasks even when the node lists them', () => {
    const six = Array.from({ length: 6 }, (_, index) => task(`t${index}`, index))
    const { nodes: cards } = NodeData.runGraph(GRAPH, [{ step: 'count', state: 'running', total: 6, counts: { running: 6 }, tasks: six }])

    expect(cards.filter((card) => card.id.startsWith('count'))).toHaveLength(1)
    expect(cards.find((card) => card.id === 'count')?.data).toMatchObject({ folded: true, total: 6 })
  })
})

// ── The run page ─────────────────────────────────────────────────────────────

const Plain = (tag: string, marker?: Record<string, unknown>) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, { ...attrs, ...marker }, Object.values(slots).map((slot) => slot?.())),
})
const Empty = defineComponent(() => () => null)
const icons = new Proxy({}, { get: () => Empty })
const DetailDialog = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('section', { 'data-detail-dialog': 'centered' }, [slots.header?.(), slots.default?.(), slots.footer?.()]) : null),
})
const canvas = reactive<{ props: Record<string, unknown> | null; emit: ((event: string, ...args: unknown[]) => void) | null }>({ props: null, emit: null })
const Canvas = defineComponent({
  props: ['nodes', 'edges', 'editable', 'height'],
  emits: ['open', 'expand'],
  setup(props, { emit }) {
    canvas.props = props
    canvas.emit = emit as (event: string, ...args: unknown[]) => void
    return () => h('div', { 'data-canvas': '1' })
  },
})

const Confirm = defineComponent({
  props: { open: Boolean, title: String, confirmLabel: String, error: String },
  emits: ['confirm', 'update:open'],
  setup: (props, { emit }) => () => (props.open
    ? h('section', { 'data-confirm': props.title }, [h('button', { onClick: () => emit('confirm') }, props.confirmLabel), props.error, h('button', { 'data-confirm-close': '', onClick: () => emit('update:open', false) })])
    : null),
})
const Pager = defineComponent({
  props: { page: Number, pageSize: Number, total: Number },
  emits: ['update:page'],
  setup: (props, { emit }) => () => h('nav', { 'data-pager': props.total }, [h('button', { 'data-pager-next': '', onClick: () => emit('update:page', (props.page ?? 1) + 1) })]),
})

const Chips = defineComponent({
  props: { options: Array },
  setup: (props) => () => h('nav', (props.options as Array<{ value: string; label: string; count?: number }>).map((option) => h('i', { 'data-chip': option.value }, `${option.label} ${option.count ?? 'uncounted'}`))),
})
const TAB_SET = Symbol('tab')
const TabsStub = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup(props, { emit, slots }) {
    VueRuntime.provide(TAB_SET, (next: string) => emit('update:modelValue', next))
    return () => h('div', { 'data-tabs': props.modelValue }, slots.default?.())
  },
})
const TabTriggerStub = defineComponent({
  inheritAttrs: false,
  props: { value: String },
  setup(props, { slots }) {
    const pick = VueRuntime.inject<(next: string) => void>(TAB_SET)
    return () => h('button', { role: 'tab', onClick: () => props.value && pick?.(props.value) }, slots.default?.())
  },
})

const ui = (name: string, component: Component = Plain('div')) => [`@/components/ui/${name}.vue`, moduleDefault(component)] as const

const TaskDialog = compileClientComponent(new URL('./WorkflowTaskDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/composables/useNow': { useNow: () => VueRuntime.ref(Date.now()) },
  '@/components/ui/ShareBar.vue': moduleDefault({ render: () => null }),
  ...Object.fromEntries([
    ui('Badge', Plain('b')),
    ui('Button', Plain('button')),
    ui('DetailDialog', DetailDialog),
    ui('DialogDescription', Plain('p')),
    ui('DialogTitle', Plain('h2')),
    ui('ListPager', Empty),
    ui('NodeLabel', Empty),
    ui('Notice', Plain('aside')),
    ui('OptionToggle', Empty),
    ui('Spinner', Empty),
    ui('StatusPill', Empty),
    ui('Switch', Empty),
    ui('Tabs'),
    ui('TabsContent'),
    ui('TabsList'),
    ui('TabsTrigger', Plain('button', { role: 'tab' })),
  ]),
  '@/lib/api': { apiErrorMessage: (cause: unknown) => String(cause) },
  '@/lib/workflows/runState': RunState,
  '@/lib/stateBadge': StateBadge,
  '@lucide/vue': icons,
  '@/lib/utils': Utils,
})

const snapshot: WorkflowRunSnapshot = { run_id: 'R1', group_id: 'g1', workflow_id: 'wf-1', version: '2', state: 'running', workflow_name: 'RNA-seq', steps: STEPS }
const report = new Blob(['<html></html>'], { type: 'text/html' })
const fake = {
  snapshot: shallowRef<WorkflowRunSnapshot | null>(snapshot),
  graph: shallowRef<WorkflowGraph | null>(GRAPH),
  loadState: ref('ready'),
  error: ref(null),
  live: ref('live'),
  streamError: ref(null),
  taskUpdates: shallowRef(new Map()),
  reload: vi.fn(),
  tasks: ref([]),
  taskStep: ref(''),
  taskState: ref(''),
  taskTotal: ref(null),
  tasksLoading: ref(false),
  tasksError: ref(null),
  taskPage: ref(1),
  taskPageSize: ref(25),
  tasksHaveNext: ref(false),
  reloadTasks: vi.fn(),
  nextTasks: vi.fn(),
  previousTasks: vi.fn(),
  setTaskPageSize: vi.fn(),
  taskSource: {
    task: vi.fn(async () => ({ task_id: 'c0', step: 'count', state: 'running', index: 0 })),
    why: vi.fn(async () => ({ verdict: 'ran', summary: 'The inputs changed.', cache_key: 'k1', deterministic: true, changes: [] })),
    logs: vi.fn(async () => ({ stream: 'stdout', offset: 0, text: 'counting', next_offset: 8, complete: false })),
  },
  acting: ref(''),
  actionError: ref<string | null>(null),
  actionFailed: ref<string | null>(null),
  cancel: vi.fn(),
  again: vi.fn(),
  remove: vi.fn(),
  report: vi.fn(async () => ({ blob: report, filename: 'run-R1-report.html' })),
  crate: vi.fn(),
  publish: vi.fn(),
}
const saveBlob = vi.fn()
const route = reactive<{ params: Record<string, string>; query: Record<string, string> }>({ params: { runId: 'R1' }, query: { node: 'node-2' } })
const router = { push: vi.fn(), replace: vi.fn((next: { query: Record<string, string> }) => (route.query = next.query)) }
const useWorkflowRun = vi.fn(() => fake)
const currentUser = ref({ id: 'lena' })
const canAdminGroups = ref(false)

const view = compileClientComponent(new URL('../../../views/WorkflowRunView.vue', import.meta.url), {
  vue: VueRuntime,
  '@/composables/usePageContext': { providePageContext: () => undefined },
  '@/composables/useNow': { useNow: () => VueRuntime.ref(Date.now()) },
  'vue-router': { RouterLink: Plain('a'), useRoute: () => route, useRouter: () => router },
  '@/components/dashboard/PageHeader.vue': moduleDefault(Plain('header')),
  ...Object.fromEntries([
    ui('Badge', Plain('b')),
    ui('Button', Plain('button')),
    ui('ConfirmDialog', Confirm),
    ui('DetailDialog', DetailDialog),
    ui('DialogDescription', Plain('p')),
    ui('DialogTitle', Plain('h2')),
    ui('DropdownMenu'),
    ui('DropdownMenuContent'),
    ui('DropdownMenuItem', Plain('button', { role: 'menuitem' })),
    ui('DropdownMenuTrigger'),
    ui('DropdownMenuSeparator', Empty),
    ui('IconButton', Plain('button')),
    ui('EmptyState'),
    ui('ErrorPanel'),
    ui('FilterChips', Chips),
    ui('Input', Empty),
    ui('ListPager', Pager),
    ui('ListShell'),
    ui('NodeLabel', Empty),
    ui('Notice', Plain('aside')),
    ui('Pagination', Empty),
    ui('SectionSkeleton', Empty),
    ui('Select', Empty),
    ui('StatusPill', Empty),
    ui('Tabs', TabsStub),
    ui('TabsContent'),
    ui('TabsList'),
    ui('TabsTrigger', TabTriggerStub),
  ]),
  '@/components/compute/workflows/BucketChooser.vue': moduleDefault(Empty),
  '@/components/compute/workflows/RunComparePicker.vue': moduleDefault(Empty),
  '@/components/compute/workflows/WorkflowTimePanel.vue': moduleDefault(Empty),
  '@/components/compute/workflows/WorkflowDagCanvas.vue': moduleDefault(Canvas),
  '@/components/compute/workflows/WorkflowTaskDialog.vue': moduleDefault(TaskDialog),
  '@/components/compute/workflows/nodeData': NodeData,
  // Without a node in its address the page asks the nodes that host workflows; here the connected one holds the run.
  '@/components/compute/starts/nodes': { useHostNodes: () => ref([{ nodeId: null, name: 'Giessen main' }]), askNodes: vi.fn(async () => ({ items: [{ item: { run_id: 'R1' }, nodeId: null }], failed: [], truncated: [] })) },
  '@/composables/aruna/state': { sessionEpoch: ref(0) },
  '@/composables/useAruna': { useAruna: () => ({ realmInfo: ref({ realm_id: 'realm' }), currentUser, canAdminGroups }) },
  '@/lib/api': { ApiError: class extends Error { status = 0 } },
  '@/lib/api/workflows': { getWorkflowRunSnapshot: vi.fn() },
  '@/composables/useKeyedRead': { saveBlob },
  '@/composables/useListPages': { PAGE_SIZES: [10, 25, 50, 100] },
  '@/composables/usePagedList': await import('@/composables/usePagedList'),
  '@/composables/useWorkflowRun': { useWorkflowRun },
  '@/lib/crate/dataIdentity': await import('@/lib/crate/dataIdentity'),
  '@/lib/formatCount': FormatCount,
  '@/lib/workflows/runState': RunState,
  '@/lib/stateBadge': StateBadge,
  '@/lib/utils': Utils,
  '@lucide/vue': icons,
  '@/components/ui/ShareBar.vue': moduleDefault({ render: () => null }),
  '@/components/ui/FactTile.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('div', { 'data-tile': props.label }, slots.default?.()) })),
})

const dialogs = (root: HostNode) => nodes(root).filter((node) => node.props['data-detail-dialog'] === 'centered')
const said = (root: HostNode, text: string) => content(root).split(text).length - 1
const press = async (root: HostNode, label: string) => {
  await (nodes(root).find((node) => node.tag === 'button' && content(node).trim() === label)!.props.onClick as () => Promise<void>)()
  await flush()
}
// The composable marks a failure with the action it belongs to.
const fails = (action: string, text: string) => async () => {
  fake.actionError.value = text
  fake.actionFailed.value = action
  return null as never
}

beforeEach(() => {
  route.query = { node: 'node-2' }
  fake.actionError.value = null
  fake.actionFailed.value = null
  router.replace.mockClear()
  saveBlob.mockClear()
  canvas.props = null
})

describe('the live run page', () => {
  it('asks before it cancels a run and cancels only on confirm', async () => {
    fake.cancel.mockReset().mockResolvedValue(true)
    const mounted = await mountApp(view)
    await flush()

    const cancel = nodes(mounted.root).find((node) => node.tag === 'button' && content(node).trim() === 'Cancel')!
    await (cancel.props.onClick as () => void)()
    await flush()
    expect(fake.cancel).not.toHaveBeenCalled()
    const dialog = nodes(mounted.root).find((node) => node.props['data-confirm'] === 'Cancel run')!
    await (nodes(dialog).find((node) => node.tag === 'button')!.props.onClick as () => Promise<void>)()
    await flush()
    expect(fake.cancel).toHaveBeenCalledOnce()
    expect(nodes(mounted.root).some((node) => node.props['data-confirm'] === 'Cancel run')).toBe(false)
    mounted.app.unmount()
  })

  it('lets a person cancel again while the run is cancelling, but not while the request runs', async () => {
    fake.snapshot.value = { ...snapshot, state: 'cancelling' }
    const mounted = await mountApp(view)
    await flush()

    const cancel = () => nodes(mounted.root).find((node) => node.tag === 'button' && content(node).trim() === 'Cancel')!
    expect(cancel().props.disabled).toBe(false)
    fake.acting.value = 'cancel'
    await flush()
    expect(cancel().props.disabled).toBe(true)
    fake.acting.value = ''
    fake.snapshot.value = snapshot
    mounted.app.unmount()
  })

  it('reads the run on the node the link names and folds the wide scatter on the canvas', async () => {
    const mounted = await mountApp(view)
    await flush()

    expect(useWorkflowRun).toHaveBeenCalled()
    const [options] = useWorkflowRun.mock.calls[0] as unknown as [{ node: { value: string | null }; runId: { value: string } }]
    expect(options.node.value).toBe('node-2')
    expect(options.runId.value).toBe('R1')
    const cards = (canvas.props?.nodes ?? []) as Array<{ id: string; data: { folded?: boolean } }>
    expect(cards.length).toBe(6)
    expect(cards.find((card) => card.id === 'align')?.data.folded).toBe(true)

    // Expand tasks opens the Tasks view filtered to the step.
    canvas.emit?.('expand', 'align')
    await flush()
    expect(router.replace).toHaveBeenLastCalledWith({ query: { node: 'node-2', view: 'tasks', step: 'align' } })
    mounted.app.unmount()
  })

  it('opens a task in the centered dialog with three tabs, never a side sheet', async () => {
    const mounted = await mountApp(view)
    await flush()
    expect(dialogs(mounted.root)).toHaveLength(0)

    canvas.emit?.('open', { taskId: 'c0', step: 'count' })
    await flush()
    await flush()
    expect(route.query.task).toBe('c0')
    const shown = dialogs(mounted.root)
    expect(shown).toHaveLength(1)
    const tabs = nodes(shown[0]).filter((node) => node.props.role === 'tab').map((node) => content(node).trim())
    expect(tabs).toEqual(['Why & Cache', 'Logs & Telemetry', 'Placement & I/O'])
    expect(content(shown[0])).toContain('The inputs changed.')
    expect(content(shown[0])).toContain('DeterministicYes')
    expect(content(shown[0])).not.toContain('without network')
    expect(content(shown[0])).toContain('counting')
    expect(fake.taskSource.logs).toHaveBeenCalledWith('c0', 'stdout', 0, expect.any(AbortSignal))

    const pages = ['../../../views/WorkflowRunView.vue', '../../../views/WorkflowLaunchView.vue', '../../../views/WorkflowDetailView.vue', '../../../views/WorkflowCompareView.vue']
    const parts = ['./WorkflowTaskDialog.vue', './SchemaPathField.vue', './OutputTargetCard.vue', './BucketChooser.vue', './WorkflowPickerDialog.vue', './SampleSheetPreviewDialog.vue', './RunComparePicker.vue', './WorkflowTimePanel.vue']
    for (const file of [...pages, ...parts]) {
      // A sample sheet is a CSV file; a side sheet is the retired Sheet component.
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).not.toMatch(/ui\/Sheet|<Sheet\b|SheetContent/)
    }
    mounted.app.unmount()
  })

  it('offers Resume, Run again and Delete for a run that ended, and Publish only for one with a known end', async () => {
    const buttons = (root: HostNode) => nodes(root).filter((node) => node.tag === 'button').map((node) => content(node).trim())
    for (const [state, offered, published] of [['unknown', true, false], ['failed', true, true], ['running', false, false]] as const) {
      fake.snapshot.value = { ...snapshot, state, local_only: true }
      const mounted = await mountApp(view)
      await flush()
      expect(buttons(mounted.root).includes('Resume')).toBe(offered)
      expect(buttons(mounted.root).includes('Run again')).toBe(offered)
      expect(buttons(mounted.root).includes('Repeat')).toBe(false)
      expect(buttons(mounted.root).includes('Delete run')).toBe(offered)
      expect(buttons(mounted.root).includes('Publish results to group')).toBe(published)
      mounted.app.unmount()
    }
    fake.snapshot.value = snapshot
  })

  it('opens the launch page filled from this run for Run again and starts nothing itself', async () => {
    fake.snapshot.value = { ...snapshot, state: 'failed', output: { bucket: 'results', prefix: 'rna/', node_id: 'node-5' } }
    router.push.mockClear()
    const mounted = await mountApp(view)
    await flush()

    const again = nodes(mounted.root).find((node) => node.tag === 'button' && content(node).trim() === 'Run again')!
    ;(again.props.onClick as () => void)()
    expect(router.push).toHaveBeenCalledWith({ name: 'workflow-launch', params: { workflowId: 'wf-1' }, query: { again: 'R1', node: 'node-2' } })
    expect(fake.again).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Resume runs only unfinished steps')
    const folder = nodes(mounted.root).find((node) => node.props['data-output-folder'] !== undefined)!
    expect(folder.props.to).toEqual({ name: 'bucket', params: { bucketId: 'results' }, query: { prefix: 'rna', node: 'node-5' } })
    fake.snapshot.value = snapshot
    mounted.app.unmount()
  })

  it('leaves out every action the node says the caller may not take', async () => {
    const buttons = (root: HostNode) => nodes(root).filter((node) => node.tag === 'button').map((node) => content(node).trim())
    for (const state of ['failed', 'running', 'unknown'] as const) {
      fake.snapshot.value = { ...snapshot, state, writable: false }
      const mounted = await mountApp(view)
      await flush()
      for (const action of ['Cancel', 'Resume', 'Run again', 'Delete run']) expect(buttons(mounted.root)).not.toContain(action)
      mounted.app.unmount()
    }
    fake.snapshot.value = snapshot
  })

  it('says that the node of the run does not answer and offers Resume to its owner or a realm admin only', async () => {
    const buttons = (root: HostNode) => nodes(root).filter((node) => node.tag === 'button').map((node) => content(node).trim())
    for (const [owner, admin, offered] of [['lena', false, true], ['tom', false, false], ['tom', true, true]] as const) {
      canAdminGroups.value = admin
      fake.snapshot.value = { ...snapshot, node_id: 'node-3', created_by: owner, writable: true, notice: 'coordinator node unreachable' }
      const mounted = await mountApp(view)
      await flush()
      const notice = nodes(mounted.root).find((node) => node.props['data-run-notice'] !== undefined)!
      expect(content(notice)).toBe('The node that manages this run does not answer, so this copy may be out of date.')
      expect(buttons(mounted.root).includes('Resume')).toBe(offered)
      expect(buttons(mounted.root)).toContain('Cancel')
      expect(buttons(mounted.root)).not.toContain('Delete run')
      mounted.app.unmount()
    }
    canAdminGroups.value = false
    fake.snapshot.value = snapshot
  })

  it('offers no Resume to somebody whom the node would refuse', async () => {
    canAdminGroups.value = true
    for (const resumable of [true, false]) {
      fake.snapshot.value = { ...snapshot, node_id: 'node-3', created_by: 'tom', writable: true, resumable, notice: 'coordinator node unreachable' }
      const mounted = await mountApp(view)
      await flush()
      expect(nodes(mounted.root).some((node) => node.tag === 'button' && content(node).trim() === 'Resume')).toBe(resumable)
      mounted.app.unmount()
    }
    canAdminGroups.value = false
    fake.snapshot.value = snapshot
  })

  it('keeps Resume offered for a cut off run of somebody else and shows a refusal without breaking the page', async () => {
    canAdminGroups.value = true
    fake.snapshot.value = { ...snapshot, node_id: 'node-3', created_by: 'tom', writable: true, notice: 'coordinator node unreachable' }
    fake.again.mockReset().mockImplementationOnce(fails('resume', 'Only its owner can resume a run that uses personal secrets, or you lack permission on this run.'))
    const mounted = await mountApp(view)
    await flush()

    await press(mounted.root, 'Resume')
    const failure = nodes(mounted.root).find((node) => node.props['data-run-failure'] !== undefined)!
    expect(content(failure)).toBe('Only its owner can resume a run that uses personal secrets, or you lack permission on this run.')
    expect(nodes(mounted.root).some((node) => node.tag === 'button' && content(node).trim() === 'Cancel')).toBe(true)
    expect(nodes(mounted.root).some((node) => node.tag === 'button' && content(node).trim() === 'Resume')).toBe(true)
    canAdminGroups.value = false
    fake.snapshot.value = snapshot
    mounted.app.unmount()
  })

  it('says Created until the run starts, and counts its duration from the start', async () => {
    const tiles = (root: HostNode) => nodes(root).filter((node) => node.props['data-tile'] !== undefined).map((node) => [node.props['data-tile'], content(node).trim()])
    const times = { created_at: '2026-12-01T10:00:00Z', finished_at: '2026-12-01T10:32:00Z' }
    for (const [started_at, label, shown] of [[null, 'Created', undefined], ['2026-12-01T10:30:00Z', 'Started', Utils.formatDuration(120_000)]] as const) {
      fake.snapshot.value = { ...snapshot, state: 'cancelled', ...times, started_at }
      const mounted = await mountApp(view)
      await flush()
      const found = Object.fromEntries(tiles(mounted.root))
      expect(Object.keys(found).filter((name) => name === 'Created' || name === 'Started')).toEqual([label])
      expect(found.Duration).toBe(shown)
      mounted.app.unmount()
    }
    fake.snapshot.value = snapshot
  })

  it('counts the steps of the workflow, not those the node started, and names no total it does not know', async () => {
    const steps = (...states: string[]) => states.map((state, index) => ({ step: ['align', 'count', 'plot'][index], state, total: 1, counts: {} })) as WorkflowStepSummary[]
    const three = { ...GRAPH, nodes: [...GRAPH.nodes, { id: 'plot', kind: 'step' as const, label: 'Plot' }] }
    const said = async (graph: WorkflowGraph | null, state: 'running' | 'failed' | 'succeeded', ...states: string[]) => {
      fake.graph.value = graph
      fake.snapshot.value = { ...snapshot, state, steps: steps(...states) }
      const mounted = await mountApp(view)
      await flush()
      const headline = nodes(mounted.root).find((node) => node.props['data-run-headline'] !== undefined)!
      const line = nodes(mounted.root).find((node) => node.tag === 'p' && /completed$/.test(content(node).trim()))!
      const found = [content(headline), content(line).trim()]
      mounted.app.unmount()
      return found
    }
    try {
      expect(await said(three, 'running', 'running')).toEqual(['Step 1 of 3', '0 of 3 completed'])
      expect(await said(three, 'failed', 'succeeded', 'failed')).toEqual(['Step 2 of 3', '1 of 3 completed'])
      // A graph that is known only at run time, none at all, or one without the started step gives no total.
      for (const graph of [{ ...three, complete: false }, null, { ...GRAPH, nodes: [] }]) {
        expect(await said(graph, 'running', 'succeeded', 'running')).toEqual(['Step 2', '1 completed'])
      }
      // A run that completed has started every step it runs.
      expect(await said({ ...three, complete: false }, 'succeeded', 'succeeded', 'succeeded')).toEqual(['Completed', '2 of 2 completed'])
    } finally {
      fake.graph.value = GRAPH
      fake.snapshot.value = snapshot
    }
  })

  it('counts the tasks by state, leaves out a state without any, and draws how long each ran', async () => {
    fake.tasks.value = [
      { task_id: 't1', step: 'align', state: 'succeeded', started_at: '2026-12-01T10:00:00Z', finished_at: '2026-12-01T10:05:00Z' },
      { task_id: 't2', step: 'align', state: 'failed', started_at: '2026-12-01T10:00:00Z', finished_at: '2026-12-01T10:20:00Z' },
      { task_id: 't3', step: 'align', state: 'queued' },
    ] as never
    const mounted = await mountApp(view)
    await flush()
    const chips = () => nodes(mounted.root).filter((node) => node.props['data-chip'] !== undefined).map((node) => content(node))
    expect(chips()).toEqual(['All 403', 'Running 14', 'Queued 88', 'Completed 301'])
    fake.taskStep.value = 'count'
    await flush()
    expect(chips()).toEqual(['All 3', 'Running 2', 'Completed 1'])
    // One step without its counts leaves every number open and no choice out.
    fake.taskStep.value = ''
    fake.snapshot.value = { ...snapshot, steps: [...STEPS, { step: 'late', state: 'queued' } as never] }
    await flush()
    expect(chips()).toHaveLength(6)
    expect(chips()[0]).toBe('All uncounted')

    const widths = nodes(mounted.root).filter((node) => node.props['data-task-bar'] !== undefined).map((node) => (nodes(node).at(-1)!.props.style as { width: string }).width)
    expect(widths).toEqual(['25%', '100%', '0%'])
    fake.snapshot.value = snapshot
    fake.tasks.value = []
    mounted.app.unmount()
  })

  it('says whether a result was reused only when its state says so', async () => {
    fake.tasks.value = [
      { task_id: 't1', step: 'align', state: 'succeeded' },
      { task_id: 't2', step: 'count', state: 'queued' },
      { task_id: 't3', step: 'sort', state: 'failed', cached: true },
      { task_id: 't4', step: 'merge', state: 'failed', cached: false, started_at: '2026-12-01T10:00:00Z' },
      { task_id: 't5', step: 'index', state: 'failed', started_at: '2026-12-01T10:00:00Z' },
    ] as never
    const mounted = await mountApp(view)
    await flush()

    const cells = nodes(mounted.root).filter((node) => node.tag === 'tr' && typeof node.props.onClick === 'function').map((row) => nodes(row).filter((node) => node.tag === 'td').at(-1)!)
    expect(cells.map((cell) => content(cell).trim())).toEqual(['No', '-', 'Yes', 'No', 'Unknown'])
    expect(content(mounted.root)).toContain('Not started')
    fake.tasks.value = []
    mounted.app.unmount()
  })

  it('shows an output whose place the node does not know as unknown', async () => {
    fake.snapshot.value = {
      ...snapshot,
      outputs: [
        { name: 'table', bucket: 'results', key: 'rna/table.tsv', size: 10 },
        { name: 'log', bucket: null, key: null, size: null },
      ],
    }
    const mounted = await mountApp(view)
    await flush()

    const cells = (name: string) => {
      const row = nodes(mounted.root).find((node) => node.tag === 'tr' && content(node).trim().startsWith(name))!
      return nodes(row).filter((node) => node.tag === 'td').map((cell) => content(cell).trim())
    }
    expect(cells('table')[1]).toBe('s3://results/rna/table.tsv')
    expect(cells('log')[1]).toBe('Unknown')
    expect(content(mounted.root)).not.toContain('null')
    mounted.app.unmount()
  })

  it('shows the numbers and texts a run gives as results, opens a long text and pages many', async () => {
    const summary = 'Two samples were left out. '.repeat(12)
    fake.snapshot.value = { ...snapshot, outputs: [], result_values: { samples_passed: 22, limits: { quality: 20 }, summary } }
    const mounted = await mountApp(view)
    await flush()

    const table = () => nodes(mounted.root).find((node) => node.props['data-run-results'] !== undefined)!
    const rows = () => nodes(table()).filter((node) => node.tag === 'tr').slice(1).map((row) => nodes(row).filter((node) => node.tag === 'td'))
    expect(rows().map((cells) => content(cells[0]!).trim())).toEqual(['samples_passed', 'limits', 'summary'])
    expect(rows().slice(0, 2).map((cells) => content(cells[1]!).trim())).toEqual(['22', '{"quality":20}'])
    expect(content(mounted.root)).not.toContain('No outputs')
    // Only a text with a button is cut, so no end of a value is lost.
    expect(rows().map((cells) => nodes(cells[1]!).some((node) => String(node.props.class).includes('line-clamp-3')))).toEqual([false, false, true])
    const buttons = nodes(table()).filter((node) => node.tag === 'button')
    expect(buttons.map((button) => content(button).trim())).toEqual(['Show more'])
    expect(buttons[0]!.props['aria-expanded']).toBe(false)
    await (buttons[0]!.props.onClick as () => void)()
    await flush()
    expect(content(table())).toContain('Show less')

    fake.snapshot.value = { ...snapshot, result_values: Object.fromEntries(Array.from({ length: 34 }, (_, index) => [`sample_${index}`, index])) }
    await flush()
    expect(rows()).toHaveLength(10)
    expect(nodes(table()).some((node) => node.props['data-pager'] === 34)).toBe(true)

    fake.snapshot.value = { ...snapshot, state: 'succeeded', outputs: [] }
    await flush()
    expect(nodes(mounted.root).some((node) => node.props['data-run-results'] !== undefined)).toBe(false)
    expect(content(mounted.root)).toContain('No outputs')
    fake.snapshot.value = snapshot
    mounted.app.unmount()
  })

  it('saves the report as a file and never shows its HTML in the page', async () => {
    const mounted = await mountApp(view)
    await flush()

    const item = nodes(mounted.root).find((node) => node.props.role === 'menuitem' && content(node).includes('Export report'))!
    await (item.props.onClick as () => Promise<void>)()
    await flush()
    expect(fake.report).toHaveBeenCalled()
    expect(saveBlob).toHaveBeenCalledWith(report, 'run-R1-report.html')
    for (const file of ['../../../views/WorkflowRunView.vue', './WorkflowTaskDialog.vue']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).not.toMatch(/v-html|<iframe|srcdoc|innerHTML/)
    }
    expect(nodes(mounted.root).some((node) => node.tag === 'iframe')).toBe(false)
    mounted.app.unmount()
  })
  it('shows a failed export once above the run and never inside the Delete question', async () => {
    fake.snapshot.value = { ...snapshot, state: 'failed' }
    fake.report.mockImplementationOnce(fails('report', 'The node did not answer.'))
    const mounted = await mountApp(view)
    await flush()

    const item = nodes(mounted.root).find((node) => node.props.role === 'menuitem' && content(node).includes('Export report'))!
    await (item.props.onClick as () => Promise<void>)()
    await flush()
    expect(saveBlob).not.toHaveBeenCalled()
    expect(nodes(mounted.root).some((node) => node.props['data-run-failure'] !== undefined)).toBe(true)

    await press(mounted.root, 'Delete run')
    const dialog = nodes(mounted.root).find((node) => node.props['data-confirm'] === 'Delete run')!
    expect(content(dialog)).not.toContain('The node did not answer.')
    expect(said(mounted.root, 'The node did not answer.')).toBe(1)
    fake.snapshot.value = snapshot
    mounted.app.unmount()
  })

  it('keeps a failed cancel inside its question only and asks again without it', async () => {
    fake.cancel.mockReset().mockImplementation(fails('cancel', 'The run has already ended.'))
    const mounted = await mountApp(view)
    await flush()

    await press(mounted.root, 'Cancel')
    await press(mounted.root, 'Cancel run')
    const dialog = () => nodes(mounted.root).find((node) => node.props['data-confirm'] === 'Cancel run')!
    expect(content(dialog())).toContain('The run has already ended.')
    expect(said(mounted.root, 'The run has already ended.')).toBe(1)

    await (nodes(dialog()).find((node) => node.props['data-confirm-close'] !== undefined)!.props.onClick as () => void)()
    await flush()
    expect(said(mounted.root, 'The run has already ended.')).toBe(0)
    await press(mounted.root, 'Cancel')
    expect(content(dialog())).not.toContain('The run has already ended.')
    mounted.app.unmount()
  })

  it('pages a long list of inputs with the Data-style pager', async () => {
    const pins = Array.from({ length: 23 }, (_, index) => ({ bucket: 'reads', key: `sample-${index}.fq`, version_id: `v${index}` }))
    fake.snapshot.value = { ...snapshot, inputs: { reads: pins } }
    const mounted = await mountApp(view)
    await flush()

    const rows = () => nodes(mounted.root).filter((node) => node.props['data-run-input'] !== undefined)
    expect(rows()).toHaveLength(10)
    const pager = nodes(mounted.root).find((node) => node.props['data-pager'] === 23)!
    const next = nodes(pager).find((node) => node.props['data-pager-next'] !== undefined)!
    await (next.props.onClick as () => void)()
    await flush()
    await (next.props.onClick as () => void)()
    await flush()
    expect(rows()).toHaveLength(3)
    expect(content(rows()[0]!)).toContain('s3://reads/sample-20.fq')
    fake.snapshot.value = snapshot
    mounted.app.unmount()
  })

  it('opens the Graph tab on a narrow screen where Tasks opens first', async () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
    const mounted = await mountApp(view)
    try {
      await flush()
      expect(nodes(mounted.root).find((node) => node.props['data-tabs'] !== undefined)?.props['data-tabs']).toBe('tasks')
      await press(mounted.root, 'Graph')
      expect(router.replace).toHaveBeenLastCalledWith({ query: { node: 'node-2', view: 'graph' } })
      expect(nodes(mounted.root).find((node) => node.props['data-tabs'] !== undefined)?.props['data-tabs']).toBe('graph')
    } finally {
      mounted.app.unmount()
      vi.unstubAllGlobals()
    }
  })
})
