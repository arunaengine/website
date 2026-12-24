import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api'
import type { WorkflowCheck, WorkflowGraphNode, WorkflowSummary } from '@/lib/api/workflows'

const sessionEpoch = ref(1)
const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())),
})
const Empty = defineComponent(() => () => null)
const Confirm = defineComponent({
  props: { open: Boolean, description: String, error: String, busy: Boolean, confirmLabel: String },
  emits: ['confirm', 'update:open'],
  setup: (props, { emit }) => () => props.open
    ? h('div', { 'data-confirm': '' }, [props.description, h('button', { onClick: () => emit('confirm') }, `Confirm ${props.confirmLabel}`), props.error ? h('p', { 'data-confirm-error': '' }, props.error) : null])
    : null,
})

const summary = (extra: Partial<WorkflowSummary> = {}): WorkflowSummary => ({
  workflow_id: 'wf-1',
  group_id: 'g1',
  name: 'nf-core/demo',
  language: 'nextflow',
  visibility: 'private',
  latest_version: '1',
  can_write: true,
  ...extra,
} as WorkflowSummary)
const diagnostic = (message: string, severity = 'warning') => ({ severity, message })

let check: WorkflowCheck = { ok: true, diagnostics: [] } as unknown as WorkflowCheck
let workflow = summary()
const checkWorkflowVersion = vi.fn(async () => check)
const getWorkflow = vi.fn(async () => workflow)
const deleteWorkflow = vi.fn(async (id: string, client: unknown) => void [id, client])
const { listAutomations, askNodes } = vi.hoisted(() => ({
  listAutomations: vi.fn(),
  askNodes: async (_nodes: unknown, read: () => Promise<{ items: unknown[] }>) => ({ items: (await read()).items.map((item) => ({ item })), failed: [] }),
}))
vi.mock('@/lib/api/automations', () => ({ listAutomations }))
vi.mock('@/components/compute/starts/nodes', () => ({ askNodes }))
const nodeClientReady = vi.fn(async () => ({ baseUrl: 'https://serving.test/api/v1' }))
// The files and graph of the shown version, and the card dialog as a handle the test drives.
let files: Array<{ path: string; content: string }> = []
let steps: WorkflowGraphNode[] = []
let openCard: (id: string) => void = () => {}
const card = reactive({ open: false, hasCode: false, code: () => {} })
const Canvas = defineComponent({
  emits: ['configure'],
  setup: (_, { emit }) => {
    openCard = (id) => emit('configure', id)
    return () => null
  },
})
const Card = defineComponent({
  props: { open: Boolean, hasCode: Boolean },
  emits: ['code'],
  setup: (props, { emit }) => {
    card.code = () => emit('code')
    return () => {
      Object.assign(card, { open: props.open, hasCode: props.hasCode })
      return null
    }
  },
})
const code = compileClientComponent(new URL('./WorkflowCode.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/lib/formatCount': await import('@/lib/formatCount'),
  '@/lib/codeHighlight': { highlightHtml: async () => Promise.reject(new Error('no colors')) },
})
const route = reactive({ params: { workflowId: 'wf-1' } as Record<string, string>, query: {} as Record<string, string> })
const router = { push: vi.fn(), replace: vi.fn() }

const view = compileClientComponent(new URL('../../../views/WorkflowDetailView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a'), useRoute: () => route, useRouter: () => router },
  '@/components/dashboard/PageHeader.vue': moduleDefault(Plain('header')),
  '@/components/ui/Badge.vue': moduleDefault(Plain('b')),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Plain('button')),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Plain('div')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(Confirm),
  '@/components/ui/EmptyState.vue': moduleDefault(Empty),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(defineComponent({
    props: { tone: String, lines: Array },
    setup: (props, { slots }) => () => h('aside', { 'data-tone': props.tone }, [...((props.lines as string[] | undefined) ?? []).map((line) => h('p', line)), slots.default?.()]),
  })),
  '@/components/ui/SectionHeading.vue': moduleDefault(Empty),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/SearchableSelect.vue': moduleDefault(Empty),
  '@/components/compute/workflows/InputSummary.vue': moduleDefault(Empty),
  '@/components/compute/workflows/WorkflowCode.vue': moduleDefault(code),
  '@/components/compute/workflows/WorkflowDagCanvas.vue': moduleDefault(Canvas),
  '@/components/ui/FactTile.vue': moduleDefault(defineComponent({ setup: (_, { slots }) => () => h('dd', slots.default?.()) })),
  '@/components/compute/workflows/GraphNodeDialog.vue': moduleDefault(Card),
  '@/components/compute/workflows/nodeData': { previewGraph: () => ({ nodes: [], edges: [] }), graphPlacer: () => (graph: object) => ({ ...graph, direction: 'right' }) },
  '@/composables/aruna/state': { nodeClientReady },
  '@/composables/useAruna': { useAruna: () => ({ sessionEpoch }) },
  '@/composables/usePagedList': await import('@/composables/usePagedList'),
  '@/composables/useWorkflowDeleteCheck': await import('@/composables/useWorkflowDeleteCheck'),
  '@/components/compute/starts/nodes': { useHostNodes: () => ref([{ nodeId: null }]) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ targets: ref([]) }) },
  '@/lib/desktop': { isDesktop: () => false },
  '@/components/compute/starts/access': { useStartAccess: () => ({ access: () => ({ write: true }) }) },
  '@/composables/useGroupSelection': { activeGroupId: ref('g1') },
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ groups: ref([]), canWrite: () => false }) },
  '@/lib/api': await import('@/lib/api'),
  '@/lib/api/workflows': {
    checkWorkflowVersion,
    deleteWorkflow,
    getWorkflow,
    getVersionFiles: async () => ({ entrypoint: 'main.nf', files: files.map((file) => ({ ...file, encoding: 'utf8', size_bytes: file.content.length })) }),
    getWorkflowGraph: async () => ({ nodes: steps, edges: [], complete: true }),
    getWorkflowSchema: async () => ({ type: 'object', properties: {} }),
    languageLabel: (language: string) => language,
    everyPage: async () => ({ items: [{ version: '1' }] }),
    listWorkflowVersions: async () => ({ items: [], next_cursor: null }),
  },
  '@/lib/formatCount': await import('@/lib/formatCount'),
  '@/lib/utils': await import('@/lib/utils'),
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const settle = async () => {
  for (let index = 0; index < 30; index++) await Promise.resolve()
  await flush()
}
const notes = (root: HostNode) => nodes(root).find((node) => node.props['data-check-notes'] !== undefined)
const notices = (root: HostNode) => nodes(root).filter((node) => node.tag === 'aside')

beforeEach(() => {
  sessionEpoch.value = 1
  route.params = { workflowId: 'wf-1' }
  route.query = {}
  workflow = summary()
  check = { ok: true, diagnostics: [] } as unknown as WorkflowCheck
  files = []
  steps = []
  router.push.mockClear()
  listAutomations.mockReset().mockResolvedValue({ items: [] })
  deleteWorkflow.mockReset()
  deleteWorkflow.mockImplementation(async () => undefined)
})

describe('the check result of a workflow', () => {
  it('folds the notes of a passing check into a closed muted list', async () => {
    check = { ok: true, diagnostics: [diagnostic('input is set at launch', 'error'), diagnostic('outdir is set at launch')] } as unknown as WorkflowCheck
    const mounted = await mountApp(view)
    await settle()

    const folded = notes(mounted.root)!
    expect(folded.tag).toBe('details')
    expect(folded.props.open).toBeFalsy()
    expect(String(folded.props.class)).toContain('text-muted-foreground')
    expect(content(folded)).toContain('Notes from the check (2)')
    expect(content(folded)).toContain('input is set at launch')
    expect(notices(mounted.root).filter((node) => node.props['data-tone'] === 'error')).toEqual([])
    mounted.app.unmount()
  })

  it('keeps the red notice for a failing check', async () => {
    check = { ok: false, diagnostics: [diagnostic('no entry file', 'error')] } as unknown as WorkflowCheck
    const mounted = await mountApp(view)
    await settle()

    expect(notes(mounted.root)).toBeUndefined()
    const red = notices(mounted.root).filter((node) => node.props['data-tone'] === 'error')
    expect(red.map((node) => content(node))).toEqual(['no entry file'])
    mounted.app.unmount()
  })

  it('says a check that could not run and tries again, never Not checked', async () => {
    checkWorkflowVersion.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const mounted = await mountApp(view)
    await settle()

    expect(content(mounted.root)).toContain('The check could not run: The node did not answer.')
    expect(content(mounted.root)).not.toContain('Not checked')
    await click(button(mounted.root, 'Try again'))
    await settle()
    expect(content(mounted.root)).not.toContain('The check could not run')
    expect(nodes(mounted.root).some((node) => node.tag === 'dd' && content(node).trim() === 'No problems')).toBe(true)
    mounted.app.unmount()
  })

  it('shows neither for a clean passing check', async () => {
    const mounted = await mountApp(view)
    await settle()

    expect(notes(mounted.root)).toBeUndefined()
    expect(notices(mounted.root)).toEqual([])
    mounted.app.unmount()
  })
})

describe('deleting a workflow', () => {
  it('offers Delete only to a person who may write the workflow', async () => {
    workflow = summary({ can_write: false })
    const mounted = await mountApp(view)
    await settle()

    expect(nodes(mounted.root).some((node) => node.tag === 'button' && content(node).trim() === 'Delete workflow')).toBe(false)
    mounted.app.unmount()
  })

  it('names dependent automations and reports an unavailable check', async () => {
    listAutomations.mockResolvedValueOnce({ items: [{ automation_id: 'a', workflow_id: 'wf-1', name: 'Count reads' }] })
    const mounted = await mountApp(view)
    await settle()
    await click(button(mounted.root, 'Delete workflow'))
    await settle()
    expect(content(mounted.root)).toContain('Used by these automations: Count reads.')
    mounted.app.unmount()
    listAutomations.mockRejectedValueOnce(new Error('offline'))
    const second = await mountApp(view)
    await settle()
    await click(button(second.root, 'Delete workflow'))
    await settle()
    expect(content(second.root)).toContain('Automations could not be checked.')
    second.app.unmount()
  })

  it('deletes after the confirmation and opens the workflow list', async () => {
    const mounted = await mountApp(view)
    await settle()

    await click(button(mounted.root, 'Delete workflow'))
    await settle()
    expect(deleteWorkflow).not.toHaveBeenCalled()
    await click(button(mounted.root, 'Confirm Delete'))
    await settle()

    expect(deleteWorkflow).toHaveBeenCalledWith('wf-1', { baseUrl: 'https://serving.test/api/v1' })
    expect(router.push).toHaveBeenCalledWith({ name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-workflows' })
    mounted.app.unmount()
  })

  it('keeps the dialog open with the reason when the delete fails', async () => {
    deleteWorkflow.mockImplementation(async () => {
      throw new ApiError(403, 'not allowed')
    })
    const mounted = await mountApp(view)
    await settle()

    await click(button(mounted.root, 'Delete workflow'))
    await settle()
    await click(button(mounted.root, 'Confirm Delete'))
    await settle()

    expect(router.push).not.toHaveBeenCalled()
    const reason = nodes(mounted.root).find((node) => node.props['data-confirm-error'] !== undefined)
    expect(content(reason!)).toContain('The workflow could not be deleted')
    mounted.app.unmount()
  })
})

describe('from a step of the graph to its code', () => {
  const step = (place: Partial<WorkflowGraphNode>): WorkflowGraphNode => ({ id: 'ALIGN', kind: 'step', label: 'ALIGN', ...place })
  const text = (lines: number) => Array.from({ length: lines }, (_, index) => `line ${index + 1}`).join('\n')
  const scrollIntoView = vi.fn()
  const getElementById = vi.fn((_id: string) => ({ scrollIntoView }))
  const target = (root: HostNode) => nodes(root).find((node) => node.props.id === 'code-target')
  const opened = (root: HostNode) => nodes(root).filter((node) => node.props['aria-expanded'] === true).map((node) => content(node))

  beforeEach(() => {
    scrollIntoView.mockClear()
    vi.stubGlobal('document', { getElementById })
    files = [{ path: 'main.nf', content: text(5) }, { path: 'modules/align.nf', content: text(90) }]
  })
  afterEach(() => vi.unstubAllGlobals())

  async function opensCard(place: Partial<WorkflowGraphNode>) {
    steps = [step(place)]
    const mounted = await mountApp(view)
    await settle()
    openCard('ALIGN')
    await settle()
    return mounted
  }

  it('opens the file at the line, past the first lines too, and again after a fold', async () => {
    const { root, app } = await opensCard({ file: 'modules/align.nf', line: 80 })
    expect(card).toMatchObject({ open: true, hasCode: true })
    card.code()
    await settle()
    expect(opened(root)[0]).toContain('modules/align.nf')
    expect(content(target(root)!)).toBe('80line 80')
    expect(target(root)!.props.class).toContain('bg-muted')
    expect(scrollIntoView).toHaveBeenCalledOnce()

    await click(button(root, 'Show less'))
    expect(target(root)).toBeUndefined()
    card.code()
    await settle()
    expect(content(target(root)!)).toBe('80line 80')
    app.unmount()
  })

  it('opens the file at its start and marks no line when only the file is known', async () => {
    const { root, app } = await opensCard({ file: 'modules/align.nf' })
    expect(card.hasCode).toBe(true)
    card.code()
    await settle()
    expect(opened(root)[0]).toContain('modules/align.nf')
    expect(content(target(root)!)).toBe('1line 1')
    expect(target(root)!.props.class).not.toContain('bg-muted')
    app.unmount()
  })

  it('offers no code for an older node, for nothing known and for a file that is not in the source', async () => {
    for (const place of [{}, { file: null, line: null }, { line: 3 }, { file: 'gone.nf', line: 3 }]) {
      const { root, app } = await opensCard(place)
      expect(card).toMatchObject({ open: true, hasCode: false })
      card.code()
      await settle()
      expect(opened(root)).toEqual([])
      app.unmount()
    }
  })

  it('turns to the page of the file list that holds the file', async () => {
    files = Array.from({ length: 25 }, (_, index) => ({ path: `modules/m${index}.nf`, content: text(3) }))
    const { root, app } = await opensCard({ file: 'modules/m23.nf', line: 2 })
    card.code()
    await settle()
    expect(opened(root)[0]).toContain('modules/m23.nf')
    expect(content(target(root)!)).toBe('2line 2')
    app.unmount()
  })
})
