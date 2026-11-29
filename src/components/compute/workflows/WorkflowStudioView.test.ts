import { readFileSync } from 'node:fs'
import { defineComponent, h, reactive, ref, type Component } from 'vue'
import * as VueRuntime from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, mountApp, moduleDefault, nodes, type HostNode } from '@/test/clientRender'

// The session the studio runs in: one group, with WRITE or with READ only.
const roles = (permission: string) => [{ role_id: 'r1', name: 'member', permissions: { '/realm/g/g1/**': permission } }]
const aruna = {
  sessionEpoch: ref(1),
  authToken: ref('token'),
  apiBaseUrl: ref('https://node-1.test/api/v1'),
  userInfo: ref<{ user: { user_id: string }; groups: Array<{ group_id: string; display_name: string; roles: unknown[] }> } | null>(null),
}
vi.mock('@/composables/useAruna', () => ({ useAruna: () => aruna }))
vi.mock('@/composables/aruna/state', () => ({ nodeClientReady: vi.fn(async () => ({ baseUrl: 'https://node-1.test/api/v1', token: 'token' })) }))
vi.mock('@/lib/api', () => ({ apiErrorMessage: (cause: unknown) => String(cause) }))
vi.mock('@/lib/api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/workflows')>()),
  getWorkflow: vi.fn(),
  getWorkflowVersion: vi.fn(),
  getWorkflowGraph: vi.fn(),
  getTool: vi.fn(async () => {
    throw new Error('unknown tool')
  }),
  validateWorkflow: vi.fn(async () => ({ check: { ok: true, diagnostics: [] } })),
  createWorkflow: vi.fn(async () => ({ workflow_id: 'w-new', version: '1' })),
  createWorkflowVersion: vi.fn(async () => ({ workflow_id: 'w1', version: '2' })),
}))

const Api = await import('@/lib/api/workflows')
const Studio = await import('@/composables/useWorkflowStudio')
const Catalog = await import('@/composables/useWorkflowCatalog')
const ComposedModel = await import('@/lib/workflows/composedModel')
const PortCompat = await import('@/lib/workflows/portCompat')
const SchemaForm = await import('@/lib/workflows/schemaForm')
const NodeData = await import('./nodeData')

// Renders every slot, so headers, actions and footers of the real views show.
const Stub = (tag: string, marker?: Record<string, unknown>) =>
  defineComponent({
    inheritAttrs: false,
    setup: (_, { attrs, slots }) => () => h(tag, { ...attrs, ...marker }, Object.values(slots).map((slot) => slot?.())),
  })
const Icon = defineComponent((_, { attrs }) => () => h('i', attrs))
const icons = new Proxy({}, { get: () => Icon })

// The one modal idiom: centered, rendered only while open.
const DetailDialog = defineComponent({
  props: { open: Boolean, fit: Boolean },
  setup: (props, { slots }) => () =>
    props.open ? h('section', { 'data-detail-dialog': 'centered' }, [slots.header?.(), slots.default?.(), slots.footer?.()]) : null,
})
const DiscardDraftConfirm = defineComponent({
  props: { open: Boolean },
  emits: ['keep', 'discard'],
  setup: (props, { emit }) => () =>
    props.open ? h('div', { 'data-discard': '1' }, [h('button', { onClick: () => emit('keep') }, 'Keep editing'), h('button', { onClick: () => emit('discard') }, 'Discard')]) : null,
})

// The canvas and the palette stand in as handles the test drives.
const canvas = reactive<{ props: Record<string, unknown> | null; emit: ((event: string, ...args: unknown[]) => void) | null }>({ props: null, emit: null })
const Canvas = defineComponent({
  props: ['nodes', 'edges', 'editable', 'accepts', 'focus', 'height'],
  emits: ['connect', 'configure', 'inspect', 'move', 'layout'],
  setup(props, { emit }) {
    canvas.props = props
    canvas.emit = emit as (event: string, ...args: unknown[]) => void
    return () => h('div', { 'data-canvas': '1' })
  },
})
const palette = reactive<{ emit: ((event: string, ...args: unknown[]) => void) | null }>({ emit: null })
const Palette = defineComponent({
  props: ['groupId', 'editable'],
  emits: ['add', 'extract'],
  setup(_, { emit }) {
    palette.emit = emit as (event: string, ...args: unknown[]) => void
    return () => h('aside', { 'data-palette': '1' })
  },
})

const ui = (name: string, component: Component = Stub('div')) => [`@/components/ui/${name}.vue`, moduleDefault(component)] as const

const stepConfig = compileClientComponent(new URL('./StepConfigDialog.vue', import.meta.url), {
  vue: VueRuntime,
  ...Object.fromEntries([
    ui('Button', Stub('button')),
    ui('DetailDialog', DetailDialog),
    ui('Input', Stub('input')),
    ui('NodeLabel'),
    ui('Notice', Stub('aside')),
    ui('OptionToggle'),
    ui('Select'),
    ui('Switch'),
    ui('Tabs'),
    ui('TabsContent'),
    ui('TabsList'),
    ui('TabsTrigger', Stub('button', { role: 'tab' })),
    ui('Textarea', Stub('textarea')),
  ]),
  '@/lib/api/workflows': Api,
  '@/lib/workflows/composedModel': ComposedModel,
  '@/lib/workflows/schemaForm': SchemaForm,
})

const leaveGuard: { current: ((to: { fullPath: string }) => boolean) | null } = { current: null }
const route = reactive<{ params: Record<string, string>; query: Record<string, string> }>({ params: {}, query: {} })
const router = { push: vi.fn(), replace: vi.fn() }

const view = compileClientComponent(new URL('../../../views/WorkflowStudioView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': {
    useRoute: () => route,
    useRouter: () => router,
    onBeforeRouteLeave: (guard: (to: { fullPath: string }) => boolean) => (leaveGuard.current = guard),
  },
  '@/components/dashboard/PageHeader.vue': moduleDefault(Stub('header')),
  ...Object.fromEntries([
    ui('Button', Stub('button')),
    ui('DiscardDraftConfirm', DiscardDraftConfirm),
    ui('ErrorPanel'),
    ui('IconButton', defineComponent({ props: ['label'], setup: (props, { attrs }) => () => h('button', attrs, props.label as string) })),
    ui('Input', Stub('input')),
    ui('Notice', Stub('aside')),
    ui('OptionToggle'),
    ui('Select'),
    ui('SectionSkeleton'),
    ui('Spinner'),
  ]),
  '@/components/compute/workflows/DiagnosticsStrip.vue': moduleDefault(Stub('div')),
  '@/components/compute/workflows/EdgeInspectorDialog.vue': moduleDefault(Stub('div')),
  '@/components/compute/workflows/StepConfigDialog.vue': moduleDefault(stepConfig),
  '@/components/compute/workflows/ToolExtractDialog.vue': moduleDefault(Stub('div')),
  '@/components/compute/workflows/ToolPalette.vue': moduleDefault(Palette),
  '@/components/compute/workflows/ToolPaletteDialog.vue': moduleDefault(Stub('div')),
  '@/components/compute/workflows/WorkflowDagCanvas.vue': moduleDefault(Canvas),
  '@/components/compute/workflows/nodeData': NodeData,
  '@/composables/useGroupSelection': { activeGroupId: ref('g1') },
  '@/composables/useWorkflowCatalog': Catalog,
  '@/composables/useWorkflowStudio': Studio,
  '@/lib/api/workflows': Api,
  '@/lib/workflows/composedModel': ComposedModel,
  '@/lib/workflows/portCompat': PortCompat,
  '@/lib/chunk-recovery': { asyncChunkError: () => {} },
  '@lucide/vue': icons,
})

const tool = (id: string, language: string, ports: { input?: 'file' | 'directory'; output?: 'file' | 'directory' } = {}) => ({
  tool_id: id,
  version: '1',
  title: id,
  language,
  inputs: [{ name: 'reads', kind: ports.input ?? 'file' }],
  outputs: [{ name: 'out', kind: ports.output ?? 'file' }],
})

const text = (root: HostNode) => content(root)
const canvasNodes = () => (canvas.props?.nodes ?? []) as Array<{ id: string; data: { language?: string; editable: boolean } }>
const has = (root: HostNode, label: string) => nodes(root).some((node) => node.tag === 'button' && content(node).trim().startsWith(label))

async function mountStudio() {
  const mounted = await mountApp(view)
  await flush()
  return mounted
}

beforeEach(() => {
  aruna.userInfo.value = { user: { user_id: 'u1' }, groups: [{ group_id: 'g1', display_name: 'Lab', roles: roles('WRITE') }] }
  route.params = {}
  route.query = {}
  router.push.mockClear()
  leaveGuard.current = null
  canvas.props = null
})
afterEach(() => vi.clearAllMocks())

describe('workflow studio', () => {
  it('adds steps of several languages from the palette', async () => {
    await mountStudio()
    palette.emit?.('add', tool('nf-core/fastqc', 'nextflow'))
    palette.emit?.('add', tool('bwa_mem', 'cwl'))
    palette.emit?.('add', tool('count', 'snakemake'))
    await flush()

    const steps = canvasNodes().filter((node) => node.data.language)
    expect(steps.map((node) => [node.id, node.data.language])).toEqual([['fastqc', 'nextflow'], ['bwa_mem', 'cwl'], ['count', 'snakemake']])
    expect(steps.every((node) => node.data.editable)).toBe(true)
  })

  it('says when a new wire does not fit, and refuses a cycle', async () => {
    const { root } = await mountStudio()
    palette.emit?.('add', tool('archive', 'wdl', { output: 'directory' }))
    palette.emit?.('add', tool('align', 'cwl'))
    await flush()

    canvas.emit?.('connect', { node: 'archive', port: 'out' }, { node: 'align', port: 'reads' })
    await flush()
    expect(text(root)).toContain('This wire does not fit: the port takes a file and gets a directory.')
    const accepts = canvas.props?.accepts as (from: unknown, to: unknown) => boolean
    expect(accepts({ node: 'archive', port: 'out' }, { node: 'align', port: 'reads' })).toBe(false)

    // archive already feeds align, so align feeding archive closes a cycle.
    canvas.emit?.('connect', { node: 'align', port: 'out' }, { node: 'archive', port: 'reads' })
    await flush()
    expect(text(root)).toContain('This wire would make a cycle.')
  })

  it('configures a step in the centered modal, never a side sheet', async () => {
    const { root } = await mountStudio()
    palette.emit?.('add', tool('fastqc', 'nextflow'))
    await flush()
    canvas.emit?.('configure', 'fastqc')
    await flush()

    const dialogs = nodes(root).filter((node) => node.props['data-detail-dialog'] === 'centered')
    expect(dialogs).toHaveLength(1)
    const tabs = nodes(dialogs[0]).filter((node) => node.props.role === 'tab').map((node) => content(node).trim())
    expect(tabs).toEqual(['Parameters', 'Environment', 'Resources and placement', 'Execution and caching'])
    expect(content(dialogs[0])).toContain('Step fastqc')
    for (const file of ['../../../views/WorkflowStudioView.vue', './StepConfigDialog.vue', './EdgeInspectorDialog.vue', './ToolPaletteDialog.vue', './ToolExtractDialog.vue', '../../../views/WorkflowImportView.vue']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).not.toMatch(/Sheet/)
    }
  })

  it('asks before leaving unsaved changes and leaves after discard', async () => {
    const { root } = await mountStudio()
    expect(leaveGuard.current?.({ fullPath: '/app/compute' })).toBe(true)

    palette.emit?.('add', tool('fastqc', 'nextflow'))
    await flush()
    expect(leaveGuard.current?.({ fullPath: '/app/compute' })).toBe(false)
    await flush()
    expect(nodes(root).some((node) => node.props['data-discard'])).toBe(true)

    await click(button(root, 'Discard'))
    expect(router.push).toHaveBeenCalledWith('/app/compute')
  })

  it('shows a READ-only member the graph without any save or edit control', async () => {
    aruna.userInfo.value = { user: { user_id: 'u2' }, groups: [{ group_id: 'g1', display_name: 'Lab', roles: roles('READ') }] }
    route.params = { workflowId: 'w1' }
    vi.mocked(Api.getWorkflow).mockResolvedValue({ workflow_id: 'w1', group_id: 'g1', name: 'Align', language: 'uwe', latest_version: '1' })
    vi.mocked(Api.getWorkflowVersion).mockResolvedValue({
      workflow_id: 'w1',
      version: '1',
      language: 'uwe',
      uwe_yaml: 'uwe_version: "1"\nname: Align\ninputs:\n  reads: {type: file}\nsteps:\n  align:\n    tool: bwa\n    in:\n      reads: reads\n',
    })
    const { root } = await mountStudio()
    await flush()

    expect(canvasNodes().map((node) => node.id)).toEqual(['input:reads', 'align'])
    expect(canvas.props?.editable).toBe(false)
    expect(canvasNodes().every((node) => !node.data.editable)).toBe(true)
    for (const label of ['Save version', 'Undo', 'Redo', 'Add input', 'Add output', 'Tools']) expect(has(root, label)).toBe(false)
    expect(nodes(root).some((node) => node.props['data-palette'])).toBe(false)
    expect(has(root, 'Check')).toBe(true)
  })
})
