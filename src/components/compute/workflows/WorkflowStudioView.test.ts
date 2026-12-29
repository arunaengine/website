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
  realmInfo: ref<{ nodes: Array<{ node_id: string }> } | null>({ nodes: [{ node_id: 'n1' }] }),
  canAdminGroups: ref(false),
}
vi.mock('@/composables/useAruna', () => ({ useAruna: () => aruna }))
vi.mock('@/composables/aruna/state', () => ({ nodeClientReady: vi.fn(async () => ({ baseUrl: 'https://node-1.test/api/v1', token: 'token' })) }))
vi.mock('@/lib/api', () => ({ apiErrorMessage: (cause: unknown) => String(cause) }))
vi.mock('@/lib/api/automations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/automations')>()),
  getAutomation: vi.fn(),
  listAutomations: vi.fn(async () => ({ items: [], next_cursor: null, total: 0 })),
  saveWorkflowBundle: vi.fn(),
  createAutomation: vi.fn(),
  updateAutomation: vi.fn(),
  changeAutomation: vi.fn(),
  deleteAutomation: vi.fn(),
  checkAutomation: vi.fn(async () => ({ ok: true, diagnostics: [], outside_input: false, unsandboxed: false, copy_previews: [], workflows_checked: 1 })),
}))
vi.mock('@/lib/api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/workflows')>()),
  getWorkflow: vi.fn(),
  getWorkflowVersion: vi.fn(),
  getWorkflowGraph: vi.fn(),
  getWorkflowSchema: vi.fn(),
  getVersionFiles: vi.fn(async () => {
    throw new Error('no files')
  }),
  getTool: vi.fn(async () => {
    throw new Error('unknown tool')
  }),
  validateWorkflow: vi.fn(async () => ({ check: { ok: true, diagnostics: [] } })),
  listEdamFormats: vi.fn(async () => ({ items: [], next_cursor: null, total: 0 })),
  createWorkflow: vi.fn(async () => ({ workflow_id: 'w-new', version: '1' })),
  createWorkflowVersion: vi.fn(async () => ({ workflow_id: 'w1', version: '2' })),
}))

const Api = await import('@/lib/api/workflows')
const AutomationApi = await import('@/lib/api/automations')
const Plan = await import('@/lib/automations/plan')
const Flow = await import('@/lib/automations/flow')
const Refusals = await import('@/lib/automations/refusals')
const Rights = await import('@/lib/automations/rights')
const Starting = await import('@/lib/automations/starting')
const States = await import('@/lib/automations/states')
const Words = await import('@/lib/automations/words')
const GroupAdmin = await import('@/lib/groupAdmin')
const Utils = await import('@/lib/utils')
const Parts = await import('@/components/compute/automations/parts')
const Lifecycle = await import('@/composables/useWorkflowLifecycle')
const Studio = await import('@/composables/useWorkflowStudio')
const Catalog = await import('@/composables/useWorkflowCatalog')
const ComposedModel = await import('@/lib/workflows/composedModel')
const PortCompat = await import('@/lib/workflows/portCompat')
const SchemaForm = await import('@/lib/workflows/schemaForm')
const NodeData = await import('./nodeData')
const Bridge = await import('@/components/compute/automations/studioBridge')
const AssistantStudio = await import('@/composables/useAssistantStudio')
const PageContext = await import('@/composables/usePageContext')
const Prompt = await import('@/lib/assistant/prompt')
const assistantShown = ref(true)
const narrow = ref(false)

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
    props.open ? h('section', { 'data-detail-dialog': 'centered' }, [slots.header?.(), slots.actions?.(), slots.default?.(), slots.footer?.()]) : null,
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
  props: ['nodes', 'edges', 'editable', 'accepts', 'focus', 'height', 'outer'],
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
// The forms of the outer level stand in as handles too: the test reads their props and sends their events.
const forms = reactive<Record<string, { props: Record<string, unknown>; emit: (event: string, ...args: unknown[]) => void }>>({})
const Form = (name: string, emits: string[]) => defineComponent({
  inheritAttrs: false,
  props: ['open', 'kind', 'trigger', 'condition', 'stage', 'adding', 'own', 'plan', 'automation', 'name', 'description', 'limits', 'editable'],
  emits: [...emits, 'update:open'],
  setup(props, { emit }) {
    forms[name] = { props, emit: emit as (event: string, ...args: unknown[]) => void }
    return () => (props.open ? h('section', { [`data-${name}`]: '1' }) : null)
  },
})
// The code editor as a handle: the file it shows and the line it is asked for.
const editor = reactive<{ props: { active: string; jump: { file?: string; line: number } | null } | null }>({ props: null })
const Editor = defineComponent({
  props: ['files', 'active', 'jump'],
  emits: ['update:content'],
  setup(props, { emit }) {
    editor.props = props as never
    return () => h('pre', { onType: (value: string) => emit('update:content', props.active, value) })
  },
})
const automation = (name: string, emits: string[]) => [`@/components/compute/automations/${name}.vue`, moduleDefault(Form(name, emits))] as const
const featureState = reactive<Record<string, 'on' | 'off' | 'unknown'>>({})

// The group the top bar names.
const activeGroup = ref('g1')
beforeEach(() => (activeGroup.value = 'g1'))
const stepConfig = compileClientComponent(new URL('./StepConfigDialog.vue', import.meta.url), {
  vue: VueRuntime,
  ...Object.fromEntries([
    ui('Badge', Stub('span')),
    ui('Button', Stub('button')),
    ui('DetailDialog', DetailDialog),
    ui('DialogDescription', Stub('p')),
    ui('DialogTitle', Stub('h2')),
    ui('IconButton', defineComponent({ props: ['label'], setup: (props, { attrs, slots }) => () => h('button', { ...attrs, label: props.label }, slots.default?.()) })),
    ui('Input', Stub('input')),
    ui('ListPager'),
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
  '@/lib/workflows/portCompat': PortCompat,
  '@/lib/workflows/schemaForm': SchemaForm,
  '@/composables/aruna/state': { nodeClientReady: async () => ({ baseUrl: 'https://node-1.test/api/v1', token: 'token' }), sessionEpoch: ref(1) },
  '@/composables/usePicker': await import('@/composables/usePicker'),
  '@vueuse/core': { useDebounceFn: (fn: () => unknown) => fn },
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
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
  '@vueuse/core': { useMediaQuery: () => narrow },
  '@/components/dashboard/PageHeader.vue': moduleDefault(Stub('header')),
  ...Object.fromEntries([
    ui('Button', Stub('button')),
    ui('Badge', Stub('span')),
    ui('ConfirmDialog', Form('ConfirmDialog', ['confirm'])),
    ui('DropdownMenu'),
    ui('DropdownMenuContent'),
    ui('DropdownMenuItem', Stub('button')),
    ui('DropdownMenuTrigger'),
    ui('DropdownMenuSub'),
    ui('DropdownMenuSubContent'),
    ui('DropdownMenuSubTrigger'),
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
  ...Object.fromEntries([
    automation('TriggerDialog', ['apply', 'remove']),
    automation('ConditionDialog', ['apply', 'remove']),
    automation('StageDialog', ['apply', 'apply-own', 'remove']),
    automation('LimitsDialog', ['apply']),
    automation('NameDialog', ['save']),
    automation('CopyDialog', ['choose']),
    automation('ReviewDialog', ['decided']),
    automation('StartsPanel', ['change']),
    automation('StudioParts', ['trigger', 'condition', 'stage']),
    automation('AssistantEntry', []),
  ]),
  '@/components/compute/automations/studioBridge': Bridge,
  '@/composables/assistantState': { assistantAvailable: ref(true) },
  '@/composables/useAssistantStudio': AssistantStudio,
  '@/composables/usePageContext': PageContext,
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: (key: string) => key === 'assistant' && assistantShown.value }) },
  '@/lib/assistant/prompt': Prompt,
  '@/components/compute/automations/parts': Parts,
  '@/components/compute/workflows/DiagnosticsStrip.vue': moduleDefault(Stub('div')),
  '@/components/compute/workflows/EdgeInspectorDialog.vue': moduleDefault(Stub('div')),
  '@/components/compute/workflows/StepConfigDialog.vue': moduleDefault(stepConfig),
  '@/components/compute/workflows/GraphNodeDialog.vue': moduleDefault(Stub('div')),
  '@/components/compute/workflows/ToolExtractDialog.vue': moduleDefault(Stub('div')),
  '@/components/compute/workflows/ToolPalette.vue': moduleDefault(Palette),
  '@/components/compute/workflows/ToolPaletteDialog.vue': moduleDefault(Stub('div')),
  '@/components/compute/workflows/WorkflowCodeEditor.vue': moduleDefault(Editor),
  '@/components/compute/workflows/WorkflowDagCanvas.vue': moduleDefault(Canvas),
  '@/components/compute/workflows/nodeData': NodeData,
  '@/composables/useGroupSelection': { activeGroupId: activeGroup },
  '@/composables/aruna/effectiveFeatures': { loadFeatures: async () => {}, featureAnswer: () => null, featureInEffect: (key: string) => featureState[key] ?? 'unknown' },
  '@/composables/aruna/state': { nodeClientReady: async () => ({ baseUrl: 'https://node-1.test/api/v1', token: 'token' }) },
  '@/composables/useAruna': { useAruna: () => aruna },
  '@/composables/useRealm': { useRealm: () => ({ realmId: ref('realm') }) },
  '@/composables/useStudioChoices': {
    copySources: () => [],
    useStudioChoices: (_group: unknown, node: () => string | null) => ({
      workflows: ref([]), workflowState: ref('ready'), automations: ref([]), automationState: ref('ready'), missingNodes: ref([]), bucketNames: ref(['results']), bucketState: ref('ready'), nodeOf: () => resultsNode ?? (node() || 'n1'), picked: () => false, settle: () => {}, host: VueRuntime.computed(() => node() || 'n1'), hostBuckets: ref(['results']), pathOf: ref((bucket: string, prefix: string) => `/realm/g/g1/data/n1/${bucket}/${prefix}**`), workflowName: () => null,
    }),
  },
  '@/composables/useWorkflowLifecycle': Lifecycle,
  '@/composables/useUserDirectory': { useUserDirectory: () => ({ cachedUser: () => null, resolveUsers: async () => [] }) },
  '@/components/compute/starts/names': { useStartNames: () => ({ names: { applet: () => null }, want: async () => {} }) },
  '@/lib/api/automations': AutomationApi,
  '@/lib/automations/bindings': await import('@/lib/automations/bindings'),
  '@/lib/workspaces': await import('@/lib/workspaces'),
  '@/lib/automations/flow': Flow,
  '@/lib/automations/plan': Plan,
  '@/lib/automations/refusals': Refusals,
  '@/lib/automations/rights': Rights,
  '@/lib/automations/starting': Starting,
  '@/lib/automations/states': States,
  '@/lib/automations/words': Words,
  '@/lib/groupAdmin': GroupAdmin,
  '@/lib/utils': Utils,
  '@/composables/useWorkflowCatalog': Catalog,
  '@/composables/useWorkflowStudio': Studio,
  '@/lib/api/workflows': Api,
  '@/lib/workflows/composedModel': ComposedModel,
  '@/lib/workflows/portCompat': PortCompat,
  '@/lib/chunk-recovery': { asyncChunkError: () => {} },
  '@/lib/workflows/graphLayout': await import('@/lib/workflows/graphLayout'),
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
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
const problems = (root: HostNode) => ((nodes(root).find((node) => Array.isArray(node.props.diagnostics))?.props.diagnostics ?? []) as Array<{ message: string }>).map((entry) => entry.message)
const canvasNodes = () => (canvas.props?.nodes ?? []) as Array<{ id: string; data: { language?: string; editable: boolean } }>
const has = (root: HostNode, label: string) => nodes(root).some((node) => node.tag === 'button' && content(node).trim().startsWith(label))

async function mountStudio() {
  const mounted = await mountApp(view)
  await flush()
  return mounted
}

// The node that holds the results bucket; runs write on n1, which keeps the workflow.
let resultsNode: string | null = null
beforeEach(() => {
  resultsNode = null
  aruna.userInfo.value = { user: { user_id: 'u1' }, groups: [{ group_id: 'g1', display_name: 'Lab', roles: roles('WRITE') }] }
  route.params = {}
  route.query = {}
  for (const key of Object.keys(featureState)) delete featureState[key]
  router.push.mockClear()
  leaveGuard.current = null
  canvas.props = null
  assistantShown.value = true
  narrow.value = false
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

  it('adds an output to the canvas, and a wire refusal goes once the tools change', async () => {
    const { root } = await mountStudio()
    palette.emit?.('add', tool('align', 'cwl'))
    await flush()
    canvas.emit?.('connect', { node: 'align', port: 'out' }, { node: 'gone', port: 'reads' })
    await flush()
    expect(text(root)).toContain('Node removed')

    await click(button(root, 'Add output'))
    await flush()
    expect(canvasNodes().map((node) => node.id)).toContain('output:output')
    expect(canvas.props?.focus).toBe('output:output')
    expect(text(root)).not.toContain('Node removed')
  })

  it('opens a new input at once, wires it from its settings and exposes a step input in one click', async () => {
    const { root } = await mountStudio()
    palette.emit?.('add', tool('align', 'cwl'))
    palette.emit?.('add', tool('sort', 'cwl'))
    await flush()
    await click(button(root, 'Add input'))
    const dialog = () => nodes(root).find((node) => node.props['data-detail-dialog'] === 'centered')
    expect(content(dialog()!)).not.toContain('Input input')
    const target = nodes(dialog()!).find((node) => node.props['aria-label'] === 'Connect to step input')!
    ;(target.props['onUpdate:modelValue'] as (value: string) => void)('align/reads')
    await flush()
    await click(button(dialog()!, 'Done'))
    expect(dialog()).toBeUndefined()
    expect(JSON.stringify(canvas.props?.edges)).toContain('input:input')

    await click(button(root, 'sort/reads'))
    expect(canvasNodes().map((node) => node.id)).toContain('input:reads')
    expect(has(root, 'Expose step inputs')).toBe(false)
  })

  it('exposes a step input from the step settings and refuses a default that does not fit the type', async () => {
    const { root } = await mountStudio()
    palette.emit?.('add', tool('align', 'cwl'))
    await flush()
    canvas.emit?.('configure', 'align')
    await flush()
    const dialog = () => nodes(root).find((node) => node.props['data-detail-dialog'] === 'centered')
    expect(content(dialog()!)).toContain('Inputs without a wire')
    await click(button(dialog()!, 'Expose as workflow input'))
    expect(canvasNodes().map((node) => node.id)).toContain('input:reads')
    expect(content(dialog()!)).not.toContain('Inputs without a wire')

    canvas.emit?.('configure', 'input:reads')
    await flush()
    expect(content(dialog()!)).toContain('Paired files per sample')
    const type = nodes(dialog()!).find((node) => node.props['aria-label'] === 'Type')!
    ;(type.props['onUpdate:modelValue'] as (value: string) => void)('integer')
    await flush()
    expect(content(dialog()!)).not.toContain('Paired files per sample')
    const value = nodes(dialog()!).find((node) => node.props['aria-label'] === 'Default value')!
    const handlers = value.props['onUpdate:modelValue'] as ((value: string) => void) | Array<(value: string) => void>
    for (const handler of Array.isArray(handlers) ? handlers : [handlers]) handler('2.5')
    await flush()
    await click(button(dialog()!, 'Done'))
    expect(content(dialog()!)).toContain('Use a whole number.')
  })

  it('wires a new output from its settings and never saves one left unwired', async () => {
    const { root } = await mountStudio()
    palette.emit?.('add', tool('align', 'cwl'))
    await flush()
    await click(button(root, 'Add output'))
    await flush()
    expect(problems(root)).toContain('Output output is not wired to a step. Wire it or remove it before you save.')
    expect(text(root)).toContain('Fix listed errors before saving')

    canvas.emit?.('configure', 'output:output')
    await flush()
    const dialog = () => nodes(root).find((node) => node.props['data-detail-dialog'] === 'centered')
    const source = nodes(dialog()!).find((node) => node.props['aria-label'] === 'From step output')!
    expect(source.props.options).toEqual([{ value: '', label: 'Not wired' }, { value: 'align/out', label: 'align / out' }])
    ;(source.props['onUpdate:modelValue'] as (value: string) => void)('align/out')
    await flush()
    await click(button(dialog()!, 'Done'))
    await flush()

    expect(problems(root).some((message) => message.startsWith('Output output'))).toBe(false)
    const edges = (canvas.props?.edges ?? []) as Array<{ source: string; target: string }>
    expect(edges).toContainEqual(expect.objectContaining({ source: 'align', target: 'output:output' }))
  })

  it('offers a choice of group only while the top bar names one the person cannot write', async () => {
    const { root } = await mountStudio()
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Group')).toBe(false)
  })

  it('says why Save version is off while there are changes to save', async () => {
    activeGroup.value = 'readers'
    const { root } = await mountStudio()
    palette.emit?.('add', tool('align', 'cwl'))
    await flush()
    expect(nodes(root).some((node) => node.props['data-save-blocked'] !== undefined)).toBe(false)

    const group = nodes(root).find((node) => node.props['aria-label'] === 'Group')!
    ;(group.props['onUpdate:modelValue'] as (value: string) => void)('')
    await flush()
    expect(text(root)).toContain('Choose a group before saving')
  })

  it('opens the saved workflow without a question when a step was added during its first save', async () => {
    const { root } = await mountStudio()
    palette.emit?.('add', tool('bwa_mem', 'cwl'))
    await flush()
    let created = (_: { workflow_id: string; version: string }) => {}
    vi.mocked(Api.createWorkflow).mockReturnValueOnce(new Promise((resolve) => (created = resolve as typeof created)) as never)
    await click(button(root, 'Save version'))
    forms.NameDialog!.emit('save', 'Align', '')
    await flush()
    palette.emit?.('add', tool('count', 'snakemake'))
    await flush()
    const asked: Array<boolean | undefined> = []
    router.replace.mockImplementationOnce(() => void asked.push(leaveGuard.current?.({ fullPath: '/app/workflows/w-new/edit' })))
    created({ workflow_id: 'w-new', version: '1' })
    await flush()

    expect(asked).toEqual([true])
    expect(leaveGuard.current?.({ fullPath: '/app/compute' })).toBe(false)
  })

  it('offers no save while the YAML has a mistake, and says why', async () => {
    route.query = { view: 'code' }
    const { root } = await mountStudio()
    for (let turn = 0; turn < 4; turn++) await flush()
    const type = nodes(root).find((node) => node.tag === 'pre')!.props.onType as (value: string) => void
    type('uwe_version: "1"\nsteps:\n  align:\n    tool: align@1\n')
    await flush()
    expect(button(root, 'Save version').props.disabled).toBeFalsy()
    type('steps: [align\n')
    await flush()
    expect(button(root, 'Save version').props.disabled).toBe(true)
    expect(text(root)).toContain('Fix listed errors before saving')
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

  it('offers extra arguments only for a container command tool and saves each row exactly', async () => {
    const { root } = await mountStudio()
    palette.emit?.('add', { ...tool('sorter', 'container'), command: { base: ['sort'] } })
    palette.emit?.('add', { ...tool('cwl_sort', 'cwl'), command: { base: ['sort'] } })
    palette.emit?.('add', { ...tool('blank', 'container'), command: { base: ['  '] } })
    await flush()
    for (const id of ['cwl_sort', 'blank']) {
      canvas.emit?.('configure', id)
      await flush()
      expect(content(root)).not.toContain('Extra arguments')
      await click(button(root, 'Cancel'))
    }

    canvas.emit?.('configure', 'sorter')
    await flush()
    await click(button(root, 'Add argument'))
    await click(button(root, 'Add argument'))
    await click(button(root, 'Add argument'))
    const row = (index: number) => nodes(root).find((node) => node.props['aria-label'] === `Extra argument ${index}`)!
    ;(row(1).props['onUpdate:modelValue'] as (value: string) => void)(' -u ')
    ;(row(3).props['onUpdate:modelValue'] as (value: string) => void)('--drop')
    await flush()
    await click(nodes(root).find((node) => node.props.label === 'Remove extra argument 3')!)
    await click(button(root, 'Done'))
    await click(button(root, 'Save version'))
    forms.NameDialog!.emit('save', 'Sort', '')
    await flush()

    const body = vi.mocked(Api.createWorkflow).mock.calls[0]![0] as { uwe_yaml?: string }
    const steps = ComposedModel.readWorkflowText(body.uwe_yaml ?? '').model.steps
    expect(steps.find((step) => step.id === 'sorter')?.extraArgs).toEqual([' -u ', ''])
    expect(steps.find((step) => step.id === 'cwl_sort')?.raw).not.toHaveProperty('extra_args')
  })

  it('replaces extra_args that is not a list only on an explicit choice', async () => {
    route.params = { workflowId: 'w1' }
    vi.mocked(Api.getWorkflow).mockResolvedValue({ workflow_id: 'w1', group_id: 'g1', name: 'Sort', language: 'uwe', latest_version: '1', can_write: true })
    vi.mocked(Api.getWorkflowVersion).mockResolvedValue({ workflow_id: 'w1', version: '1', language: 'uwe', uwe_yaml: 'uwe_version: "1"\nname: Sort\nsteps:\n  run:\n    tool: sorter\n    extra_args: "-u"\n' })
    const { root } = await mountStudio()
    await flush()
    canvas.emit?.('configure', 'run')
    await flush()
    expect(content(root)).toContain('The text holds extra_args that is not a list of texts.')
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Extra argument 1')).toBe(false)

    await click(button(root, 'Replace with a list'))
    await click(button(root, 'Add argument'))
    ;(nodes(root).find((node) => node.props['aria-label'] === 'Extra argument 1')!.props['onUpdate:modelValue'] as (value: string) => void)('-u')
    await click(button(root, 'Done'))
    await click(button(root, 'Save version'))
    await flush()

    const body = vi.mocked(Api.createWorkflowVersion).mock.calls[0]![1] as { uwe_yaml?: string }
    expect(ComposedModel.readWorkflowText(body.uwe_yaml ?? '').model.steps[0].extraArgs).toEqual(['-u'])
  })

  it('lets imported extra arguments of a CWL tool only be removed, never added to', async () => {
    route.params = { workflowId: 'w1' }
    vi.mocked(Api.getWorkflow).mockResolvedValue({ workflow_id: 'w1', group_id: 'g1', name: 'Sort', language: 'uwe', latest_version: '1', can_write: true })
    vi.mocked(Api.getWorkflowVersion).mockResolvedValue({ workflow_id: 'w1', version: '1', language: 'uwe', uwe_yaml: 'uwe_version: "1"\nname: Sort\nsteps:\n  run:\n    tool: cwl_sort\n    version: "1"\n    extra_args: ["-u", "two\\nlines"]\n' })
    vi.mocked(Api.getTool).mockResolvedValueOnce({ ...tool('cwl_sort', 'cwl'), command: { base: ['sort'] }, definition: {} } as unknown as import('@/lib/api/workflows').ToolDetail)
    const { root } = await mountStudio()
    for (let turn = 0; turn < 4; turn++) await flush()
    canvas.emit?.('configure', 'run')
    await flush()
    expect(content(root)).toContain('This tool takes no extra arguments. Remove them before it runs.')
    expect(content(root)).not.toContain('Add argument')
    expect(content(nodes(root).find((node) => node.props['aria-label'] === 'Extra argument 2')!)).toBe('two\nlines')

    await click(nodes(root).find((node) => node.props.label === 'Remove extra argument 1')!)
    await click(nodes(root).find((node) => node.props.label === 'Remove extra argument 1')!)
    await click(button(root, 'Done'))
    await click(button(root, 'Save version'))
    await flush()
    const body = vi.mocked(Api.createWorkflowVersion).mock.calls[0]![1] as { uwe_yaml?: string }
    expect(ComposedModel.readWorkflowText(body.uwe_yaml ?? '').model.steps[0].raw).not.toHaveProperty('extra_args')
  })

  it('takes a new extra argument of several lines in its row', async () => {
    const { root } = await mountStudio()
    palette.emit?.('add', { ...tool('sorter', 'container'), command: { base: ['sort'] } })
    await flush()
    canvas.emit?.('configure', 'sorter')
    await flush()
    await click(button(root, 'Add argument'))
    const row = nodes(root).find((node) => node.props['aria-label'] === 'Extra argument 1')!
    expect(row.tag).toBe('textarea')
    expect(row.props.rows).toBe('1')
    ;(row.props['onUpdate:modelValue'] as (value: string) => void)('line one\nline two')
    await click(button(root, 'Done'))
    await click(button(root, 'Save version'))
    forms.NameDialog!.emit('save', 'Sort', '')
    await flush()
    const body = vi.mocked(Api.createWorkflow).mock.calls[0]![0] as { uwe_yaml?: string }
    expect(ComposedModel.readWorkflowText(body.uwe_yaml ?? '').model.steps[0].extraArgs).toEqual(['line one\nline two'])
  })

  it('opens the step settings for a problem the node names in extra_args', async () => {
    const { root } = await mountStudio()
    palette.emit?.('add', tool('plain', 'uwe'))
    await flush()
    const strip = nodes(root).find((node) => typeof node.props.onJump === 'function')!
    ;(strip.props.onJump as (entry: unknown) => void)({ key: 'server:0', severity: 'error', message: 'step plain: extra_args requires a container tool', node: 'plain', field: 'extra_args', line: 12, source: 'node' })
    await flush()

    const dialog = nodes(root).find((node) => node.props['data-detail-dialog'] === 'centered')!
    expect(content(dialog)).toContain('Step plain')
    expect(content(dialog)).not.toContain('Extra arguments')
  })

  it('shows a reader the line of an extra_args problem and never opens the step settings', async () => {
    aruna.userInfo.value = { user: { user_id: 'u2' }, groups: [{ group_id: 'g1', display_name: 'Lab', roles: roles('READ') }] }
    route.params = { workflowId: 'w1' }
    vi.mocked(Api.getWorkflow).mockResolvedValue({ workflow_id: 'w1', group_id: 'g1', name: 'Align', language: 'uwe', latest_version: '1' })
    vi.mocked(Api.getWorkflowVersion).mockResolvedValue({ workflow_id: 'w1', version: '1', language: 'uwe', uwe_yaml: yaml })
    const { root } = await mountStudio()
    await flush()
    const strip = nodes(root).find((node) => typeof node.props.onJump === 'function')!
    ;(strip.props.onJump as (entry: unknown) => void)({ key: 'server:0', severity: 'error', message: 'step align: extra_args requires a container tool', node: 'align', field: 'extra_args', line: 7, source: 'node' })
    await flush()

    expect(nodes(root).some((node) => node.props['data-detail-dialog'] === 'centered')).toBe(false)
    expect(router.replace).toHaveBeenCalledWith({ query: { view: 'split' } })
  })

  it('shows the graph or the code and offers no Split where only one fits', async () => {
    narrow.value = true
    route.query = { view: 'split' }
    const { root } = await mountStudio()
    await flush()
    const views = nodes(root).find((node) => node.props['aria-label'] === 'View')!
    expect((views.props.options as Array<{ value: string }>).map((entry) => entry.value)).toEqual(['visual', 'code'])
    expect(views.props['model-value']).toBe('visual')

    const strip = nodes(root).find((node) => typeof node.props.onJump === 'function')!
    ;(strip.props.onJump as (entry: unknown) => void)({ key: 'server:0', severity: 'error', message: 'a line', line: 2, source: 'node' })
    await flush()
    expect(router.replace).toHaveBeenCalledWith({ query: { view: 'code' } })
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

  it('shows the formats of an input by name and keeps one the node does not know as its code', async () => {
    route.params = { workflowId: 'w1' }
    vi.mocked(Api.listEdamFormats).mockResolvedValueOnce({ items: [{ id: 'format_1930', uri: '', label: 'FASTQ', parents: [] }], next_cursor: null })
    vi.mocked(Api.getWorkflow).mockResolvedValue({ workflow_id: 'w1', group_id: 'g1', name: 'Align', language: 'uwe', latest_version: '1', can_write: true })
    vi.mocked(Api.getWorkflowVersion).mockResolvedValue({
      workflow_id: 'w1', version: '1', language: 'uwe',
      uwe_yaml: 'uwe_version: "1"\nname: Align\ninputs:\n  reads: {type: file, formats: [format_1930, format_9999]}\nsteps:\n  align:\n    tool: bwa\n    in:\n      reads: reads\n',
    })
    const { root } = await mountStudio()
    await flush()
    canvas.emit?.('configure', 'input:reads')
    await flush()

    const dialog = nodes(root).find((node) => node.props['data-detail-dialog'] === 'centered')!
    const pills = nodes(dialog).filter((node) => node.props['data-format'] !== undefined).map((node) => content(node).trim())
    expect(pills).toEqual(['FASTQformat_1930', 'format_9999Not known to this node'])
  })

  it('asks the node for the formats of the typed words, a page at a time', async () => {
    route.params = { workflowId: 'w1' }
    vi.mocked(Api.getWorkflow).mockResolvedValue({ workflow_id: 'w1', group_id: 'g1', name: 'Align', language: 'uwe', latest_version: '1', can_write: true })
    vi.mocked(Api.getWorkflowVersion).mockResolvedValue({
      workflow_id: 'w1', version: '1', language: 'uwe',
      uwe_yaml: 'uwe_version: "1"\nname: Align\ninputs:\n  reads: {type: file}\nsteps:\n  align:\n    tool: bwa\n    in:\n      reads: reads\n',
    })
    const { root } = await mountStudio()
    await flush()
    vi.mocked(Api.listEdamFormats).mockImplementation(async (query) => (query.q
      ? { items: [{ id: query.cursor ? 'format_3017' : 'format_3016', uri: '', label: 'VCF', parents: [] }], next_cursor: query.cursor ? null : 'p2' }
      : { items: [], next_cursor: null }))
    canvas.emit?.('configure', 'input:reads')
    await flush()

    const search = nodes(root).find((node) => node.props['aria-label'] === 'Search formats')!
    ;(search.props['onUpdate:modelValue'] as (value: string) => void)('vcf')
    await flush()
    expect(Api.listEdamFormats).toHaveBeenLastCalledWith({ q: 'vcf', cursor: undefined, limit: 10 }, expect.anything(), expect.anything())
    await click(button(root, 'Next'))
    await flush()
    expect(Api.listEdamFormats).toHaveBeenLastCalledWith({ q: 'vcf', cursor: 'p2', limit: 10 }, expect.anything(), expect.anything())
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

const yaml = 'uwe_version: "1"\nname: Align\ninputs:\n  reads: {type: file}\nsteps:\n  align:\n    tool: bwa\n    in:\n      reads: reads\n'
const scope = { read: [], write: [], metadata: [], workflows: [{ workflow_id: 'w1', version: 1 }], audiences: [], secrets: [], allow_downgrade: false, allow_outside_input: false, limits: {} }
function stored(overrides: Record<string, unknown> = {}) {
  return {
    automation_id: 'a1', group_id: 'g1', name: 'Align', description: '', host_node: 'n3', lifecycle: 'active', pause_reason: null,
    spec: {
      triggers: [{ kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }], conditions: { mode: 'all', items: [] },
      stages: [{ name: 'tools', kind: 'run', workflow_id: 'w1', version: 1, output_bucket: 'results', output_prefix: 'out/' }], scope,
    },
    pending: null, account: 'acc', approved_by: 'admin', approved_at: '2026-11-20T10:00:00Z', created_by: 'u1', created_at: '2026-11-20T09:00:00Z', updated_at: '2026-11-20T10:00:00Z',
    revision: 3, workflow_id: 'w1', ...overrides,
  } as unknown as import('@/lib/api/automations').Automation
}

async function openLinked(found = stored(), latest = '1') {
  route.params = { workflowId: 'w1' }
  vi.mocked(Api.getWorkflow).mockResolvedValue({ workflow_id: 'w1', group_id: 'g1', name: 'Align', language: 'uwe', latest_version: latest, can_write: true, automation_id: found.automation_id })
  vi.mocked(Api.getWorkflowVersion).mockResolvedValue({ workflow_id: 'w1', version: '1', language: 'uwe', uwe_yaml: yaml })
  vi.mocked(AutomationApi.listAutomations).mockResolvedValue({ items: [found], next_cursor: null, total: 1 })
  vi.mocked(AutomationApi.getAutomation).mockResolvedValue(found)
  const mounted = await mountStudio()
  for (let turn = 0; turn < 4; turn++) await flush()
  return mounted
}
// A member writes data and metadata; only a group admin writes the whole group, admin included.
const memberRoles = [{ role_id: 'r3', name: 'user', permissions: { '/realm/g/g1/data/**': 'WRITE', '/realm/g/g1/meta/**': 'WRITE' } }]

describe('what starts a workflow', () => {
  it('asks the name last and keeps a workflow of tools a workflow version', async () => {
    featureState.automations = 'on'
    const { root } = await mountStudio()
    expect(canvasNodes().map((node) => node.id).slice(0, 2)).toEqual(['trigger:0', 'conditions'])
    palette.emit?.('add', tool('fastqc', 'nextflow'))
    await flush()
    await click(button(root, 'Save version'))
    await flush()
    expect(forms.NameDialog?.props.open).toBe(true)
    expect(Api.createWorkflow).not.toHaveBeenCalled()

    forms.NameDialog!.emit('save', 'Reads check', 'Checks reads')
    await flush()
    expect(Api.createWorkflow).toHaveBeenCalledWith(expect.objectContaining({ name: 'Reads check', description: 'Checks reads', group_id: 'g1' }), expect.anything())
    expect(AutomationApi.saveWorkflowBundle).not.toHaveBeenCalled()
  })

  it('saves tools and a schedule in one call, the run step named for the node to pin', async () => {
    featureState.automations = 'on'
    vi.mocked(AutomationApi.saveWorkflowBundle).mockResolvedValue({
      workflow: { workflow_id: 'w9', group_id: 'g1', name: 'Nightly', language: 'uwe' }, version: { workflow_id: 'w9', version: '1' },
      automation: stored({ automation_id: 'a9', workflow_id: 'w9', lifecycle: 'draft', approved_by: null, revision: 1 }), identity_synced: true,
    })
    const { root } = await mountStudio()
    palette.emit?.('add', tool('fastqc', 'nextflow'))
    canvas.emit?.('configure', 'trigger:0')
    await flush()
    forms.TriggerDialog!.emit('apply', { kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }, false)
    await flush()
    expect(canvasNodes().find((node) => node.id === 'trigger:0')?.data).toMatchObject({ triggerKind: 'schedule' })
    await click(button(root, 'Save version'))
    forms.NameDialog!.emit('save', 'Nightly', '')
    await flush()

    const body = vi.mocked(AutomationApi.saveWorkflowBundle).mock.calls[0]![0]
    expect(body.workflow).toMatchObject({ name: 'Nightly', language: 'uwe' })
    expect(body.workflow.source).toBeDefined()
    expect(body.automation).toMatchObject({ name: 'Nightly', pin_version: true })
    expect(body.automation.spec.stages![0]).toMatchObject({ kind: 'run', workflow_id: Plan.NEW_WORKFLOW, version: 0, output_bucket: 'results' })
    expect(body.automation.spec.triggers).toEqual([{ kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }])
    expect(router.replace).toHaveBeenCalledWith({ name: 'workflow-edit', params: { workflowId: 'w9' }, query: { node: 'n3' } })
  })

  it('finds the host of a linked workflow and saves a change of its tools alone as a version', async () => {
    featureState.automations = 'on'
    const { root } = await openLinked()
    expect(AutomationApi.getAutomation).toHaveBeenCalledWith('a1', expect.anything())
    expect(canvasNodes().some((node) => node.id === 'trigger:0')).toBe(true)
    expect(text(root)).toContain('Revision 3')
    palette.emit?.('add', tool('fastqc', 'nextflow'))
    await flush()
    await click(button(root, 'Save version'))
    await flush()
    expect(Api.createWorkflowVersion).toHaveBeenCalledWith('w1', expect.anything(), expect.anything())
    expect(AutomationApi.saveWorkflowBundle).not.toHaveBeenCalled()
    expect(text(root)).toContain('keeps starting version 1 by itself')
    expect(has(root, 'Use version 2')).toBe(true)
  })

  it('asks before Use version replaces unsaved tool changes', async () => {
    featureState.automations = 'on'
    route.params = { workflowId: 'w1' }
    const found = stored()
    const v2 = 'uwe_version: "1"\nname: Align\ninputs:\n  reads: {type: file}\nsteps:\n  align:\n    tool: bwa\n    in:\n      reads: reads\n'
    vi.mocked(Api.getWorkflow).mockResolvedValue({ workflow_id: 'w1', group_id: 'g1', name: 'Align', language: 'uwe', latest_version: '2', can_write: true, automation_id: found.automation_id })
    vi.mocked(Api.getWorkflowVersion).mockImplementation(async (_id, version) => ({ workflow_id: 'w1', version, language: 'uwe', uwe_yaml: version === '2' ? v2 : yaml }))
    vi.mocked(AutomationApi.listAutomations).mockResolvedValue({ items: [found], next_cursor: null, total: 1 })
    vi.mocked(AutomationApi.getAutomation).mockResolvedValue(found)
    const { root } = await mountStudio()
    for (let turn = 0; turn < 4; turn++) await flush()
    vi.mocked(Api.getWorkflowVersion).mockClear()

    palette.emit?.('add', tool('fastqc', 'nextflow'))
    await flush()
    expect(canvasNodes().some((node) => node.id === 'fastqc')).toBe(true)
    const planNow = () => forms.StageDialog!.props.plan as import('@/lib/automations/plan').Plan
    const savedValues = planNow().own.values_json
    forms.StageDialog!.emit('apply-own', { ...planNow().own, values_json: '{"fastq":"{{trigger.path}}"}' })
    await flush()
    expect(planNow().own.values_json).not.toBe(savedValues)

    await click(button(root, 'Use version 2'))
    await flush()
    expect(nodes(root).some((node) => node.props['data-discard'] === '1')).toBe(true)
    expect(canvasNodes().some((node) => node.id === 'fastqc')).toBe(true)
    expect(Api.getWorkflowVersion).not.toHaveBeenCalled()

    await click(button(root, 'Keep editing'))
    await flush()
    expect(canvasNodes().some((node) => node.id === 'fastqc')).toBe(true)

    await click(button(root, 'Use version 2'))
    await click(button(root, 'Discard'))
    for (let turn = 0; turn < 4; turn++) await flush()
    expect(Api.getWorkflowVersion).toHaveBeenCalledWith('w1', '2', expect.anything())
    expect(canvasNodes().some((node) => node.id === 'fastqc')).toBe(false)
    expect(planNow().own.values_json).toBe(savedValues)
  })

  it('keeps the values that name a renamed step when changed tools are discarded', async () => {
    type Stage = import('@/lib/api/automations').AutomationStage
    featureState.automations = 'on'
    const spec = stored().spec
    const prep = { name: 'prep', needs: [], when: 'passed', kind: 'run', workflow_id: 'w9', version: 1, output_bucket: 'results', output_prefix: 'prep/', values_json: '{}', secrets: {}, provenance_crate: true } as Stage
    const own = { ...spec.stages[0]!, needs: ['prep'], values_json: '{"reads":"{{stages.prep.first_output}}"}' } as Stage
    const { root } = await openLinked(stored({ spec: { ...spec, stages: [prep, own] } }), '2')
    const planNow = () => forms.StageDialog!.props.plan as import('@/lib/automations/plan').Plan
    forms.StageDialog!.emit('apply', { ...prep, name: 'trim' }, 'prep')
    palette.emit?.('add', tool('fastqc', 'nextflow'))
    await flush()
    await click(button(root, 'Use version 2'))
    await click(button(root, 'Discard'))
    for (let turn = 0; turn < 4; turn++) await flush()
    expect(canvasNodes().some((node) => node.id === 'fastqc')).toBe(false)
    expect(planNow().own).toMatchObject({ needs: ['trim'], values_json: '{"reads":"{{stages.trim.first_output}}"}' })
  })

  it('saves an edited waiting change with the secrets of that change', async () => {
    featureState.automations = 'on'
    const secrets = ['TOKEN']
    const spec = stored().spec
    const { root } = await openLinked(stored({ pending: { spec: { ...spec, scope: { ...spec.scope, secrets } }, requested_by: 'u1', requested_at: '2026-11-28T10:00:00Z' } }))
    canvas.emit?.('configure', 'condition-new:weekdays')
    await flush()
    forms.ConditionDialog!.emit('apply', { kind: 'weekdays', days: ['mon'], zone: 'UTC' })
    await flush()
    await click(button(root, 'Save version'))
    await flush()
    expect(vi.mocked(AutomationApi.saveWorkflowBundle).mock.calls[0]![0].automation?.spec?.scope?.secrets).toEqual(secrets)
  })

  it('says a changed record and an unanswered save in plain words and never sends again', async () => {
    featureState.automations = 'on'
    const { root } = await openLinked()
    canvas.emit?.('configure', 'condition-new:weekdays')
    await flush()
    forms.ConditionDialog!.emit('apply', { kind: 'weekdays', days: ['mon'], zone: 'UTC' })
    await flush()
    const { ApiError } = await import('@/lib/api/client')
    vi.mocked(AutomationApi.saveWorkflowBundle).mockRejectedValueOnce(new ApiError(409, 'automation changed meanwhile; read again', undefined, { message: 'automation changed meanwhile; read again' }))
    await click(button(root, 'Save version'))
    await flush()
    expect(text(root)).toContain('Someone changed this workflow since you opened it. Nothing was saved.')
    expect(has(root, 'Load saved version')).toBe(true)
    // One stored workflow keeps one name: the save names the workflow of tools as its automation.
    expect(vi.mocked(AutomationApi.saveWorkflowBundle).mock.calls[0]![0].workflow).toMatchObject({ workflow_id: 'w1', name: 'Align' })

    vi.mocked(AutomationApi.saveWorkflowBundle).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await click(button(root, 'Save version'))
    await flush()
    expect(text(root)).toContain('this save is not confirmed')
    expect(has(root, 'Look again')).toBe(true)
    expect(AutomationApi.saveWorkflowBundle).toHaveBeenCalledTimes(2)
  })

  it('offers a member Show changes and a group admin Review for a waiting change', async () => {
    featureState.automations = 'on'
    const waiting = stored({ pending: { spec: stored().spec, requested_by: 'u1', requested_at: '2026-11-28T10:00:00Z' } })
    aruna.userInfo.value = { user: { user_id: 'u2' }, groups: [{ group_id: 'g1', display_name: 'Lab', roles: memberRoles }] }
    const member = await openLinked(waiting)
    expect(text(member.root)).toContain('Pending changes shown. Approved version still runs')
    expect(has(member.root, 'Show changes')).toBe(true)
    expect(has(member.root, 'Review')).toBe(false)

    aruna.userInfo.value = { user: { user_id: 'u3' }, groups: [{ group_id: 'g1', display_name: 'Lab', roles: roles('WRITE') }] }
    const admin = await openLinked(waiting)
    expect(has(admin.root, 'Review')).toBe(true)
  })

  it('never says that the approved version of a paused workflow runs', async () => {
    featureState.automations = 'on'
    const waiting = stored({ lifecycle: 'paused', pause_reason: 'owner', pending: { spec: stored().spec, requested_by: 'u1', requested_at: '2026-11-28T10:00:00Z' } })
    const { root } = await openLinked(waiting)
    expect(text(root)).toContain('Paused by a person')
    expect(text(root)).toContain('Pending changes shown.')
    expect(text(root)).not.toContain('Approved version still runs')

    canvas.emit?.('configure', 'condition-new:weekdays')
    await flush()
    forms.ConditionDialog!.emit('apply', { kind: 'weekdays', days: ['mon'], zone: 'UTC' })
    await flush()
    vi.mocked(AutomationApi.saveWorkflowBundle).mockResolvedValue({ workflow: { workflow_id: 'w1', group_id: 'g1', name: 'Align', language: 'uwe', can_write: true }, version: null, automation: { ...waiting, revision: 4 }, identity_synced: true } as never)
    await click(button(root, 'Save version'))
    await flush()
    expect(text(root)).toContain('Saved. Update pending.')
    expect(text(root)).not.toContain('Approved version still runs')
  })

  it('shows the tools and never an empty outer level when the starts cannot be read', async () => {
    featureState.automations = 'on'
    aruna.userInfo.value = { user: { user_id: 'u4' }, groups: [] }
    route.params = { workflowId: 'w1' }
    vi.mocked(Api.getWorkflow).mockResolvedValue({ workflow_id: 'w1', group_id: 'g1', name: 'Align', language: 'uwe', latest_version: '1', can_write: false, automation_id: 'a1' })
    vi.mocked(Api.getWorkflowVersion).mockResolvedValue({ workflow_id: 'w1', version: '1', language: 'uwe', uwe_yaml: yaml })
    vi.mocked(AutomationApi.listAutomations).mockRejectedValue(new Error('Forbidden'))
    const { root } = await mountStudio()
    for (let turn = 0; turn < 4; turn++) await flush()
    expect(AutomationApi.getAutomation).not.toHaveBeenCalled()
    expect(text(root)).toContain('You cannot read its triggers, conditions and steps')
    expect(canvasNodes().map((node) => node.id)).toEqual(['input:reads', 'align'])
    expect(has(root, 'Save version')).toBe(false)
  })

  it('keeps the tools and says why the rest is not available while the feature is off', async () => {
    featureState.automations = 'off'
    const { root } = await mountStudio()
    expect(text(root)).toContain('Automatic workflow starts are turned off.')
    expect(canvasNodes().some((node) => node.id === 'trigger:0')).toBe(false)
    expect(nodes(root).some((node) => node.props['data-StudioParts'])).toBe(false)
  })

  it('offers Build with the assistant and lends the assistant the draft while the Studio is open', async () => {
    featureState.automations = 'on'
    const { app } = await mountStudio()
    const bridge = AssistantStudio.useAssistantStudio().bridge.value!
    expect(forms.AssistantEntry?.props).toBeTruthy()
    expect(PageContext.usePageContext().currentPage()?.kind).toBe(Prompt.STUDIO_PAGE)

    const offer = await bridge.propose('trigger', { trigger: { kind: 'schedule', every: 'day', at: '02:00', zone: 'UTC' } })
    if (typeof offer === 'string') throw new Error(offer)
    expect(bridge.summary().triggers.map((trigger) => trigger.kind)).toEqual(['manual'])
    expect(offer.apply()).toBeNull()
    await flush()

    expect(bridge.summary().triggers.map((trigger) => trigger.words)).toEqual(['Every day at 02:00\u00a0UTC'])
    expect(canvasNodes().some((node) => JSON.stringify(node.data).includes('02:00'))).toBe(true)
    app.unmount()
    expect(AssistantStudio.useAssistantStudio().bridge.value).toBeNull()
  })

  it('does not apply a proposal once the person changed the draft meanwhile', async () => {
    featureState.automations = 'on'
    await mountStudio()
    const bridge = AssistantStudio.useAssistantStudio().bridge.value!
    const offer = await bridge.propose('condition', { condition: { kind: 'one_at_a_time' } })
    if (typeof offer === 'string') throw new Error(offer)
    forms.TriggerDialog!.emit('apply', { kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }, false)
    await flush()

    expect(offer.apply()).toMatch(/changed while the person decided/)
    expect(bridge.summary().conditions.items).toEqual([])
  })

  it('leaves the entry out while the assistant is off for the group', async () => {
    assistantShown.value = false
    delete forms.AssistantEntry
    await mountStudio()

    expect(forms.AssistantEntry).toBeUndefined()
  })

  it('takes a new draft back once the account is known after a reload', async () => {
    const stored = new Map<string, string>()
    vi.stubGlobal('window', {
      sessionStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) },
      addEventListener: () => {},
      removeEventListener: () => {},
    })
    try {
      const blank = ComposedModel.workflowText(ComposedModel.blankModel('workflow'))
      const plan = { ...Plan.blankPlan(), triggers: [{ kind: 'schedule', every: 'day', at: '02:00', zone: 'UTC' }] }
      stored.set('aruna.workflow.draft:u1:new', JSON.stringify({ language: 'uwe', name: '', groupId: 'g1', text: blank, files: [], savedText: blank, positions: {}, plan, savedPlan: JSON.stringify(Plan.blankPlan()), assistant: 'chat1' }))
      aruna.userInfo.value = null
      const { root } = await mountStudio()
      aruna.userInfo.value = { user: { user_id: 'u1' }, groups: [{ group_id: 'g1', display_name: 'Lab', roles: roles('WRITE') }] }
      await flush()

      expect(text(root)).toContain('Unsaved session edits restored')
      expect(forms.AssistantEntry?.props).toBeTruthy()
      expect(stored.has('aruna.workflow.draft:u1:new')).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('inputs of a step that runs a saved workflow', () => {
  // The shape of nf-core/demo: a sample sheet, an output folder and a title.
  const demoSchema = {
    type: 'object',
    required: ['input', 'outdir'],
    properties: { input: { type: 'string', format: 'file-path' }, outdir: { type: 'string', format: 'directory-path' }, multiqc_title: { type: 'string' } },
  }
  const demo = {
    name: 'demo', needs: [], when: 'passed', kind: 'run', workflow_id: 'wf-demo', version: 2, values_json: '{"genome":"GRCh38"}',
    output_bucket: 'results', output_prefix: 'demo/', secrets: {}, provenance_crate: true,
  }
  const settle = async () => {
    for (let turn = 0; turn < 6; turn++) await flush()
  }
  const planNow = () => forms.StageDialog!.props.plan as import('@/lib/automations/plan').Plan
  const demoValues = () => JSON.parse((planNow().stages.find((stage) => stage.name === 'demo') as { values_json: string }).values_json)

  async function withDemo() {
    featureState.automations = 'on'
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue(demoSchema)
    const mounted = await mountStudio()
    forms.StageDialog!.emit('apply', demo, null)
    await settle()
    return mounted
  }

  it('lists the open inputs of the step under Expose step inputs and asks one when started', async () => {
    const { root } = await withDemo()
    canvas.emit?.('configure', 'trigger:0')
    await flush()
    forms.TriggerDialog!.emit('apply', { kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }, false)
    await settle()

    expect(Api.getWorkflowSchema).toHaveBeenCalledWith('wf-demo', '2', expect.objectContaining({ baseUrl: 'https://node-1.test/api/v1' }))
    expect(has(root, 'Expose step inputs')).toBe(true)
    const offered = nodes(root).filter((node) => node.props['data-stage-input'] !== undefined).map((node) => content(node).trim())
    expect(offered).toEqual(['demo / input', 'demo / multiqc_title'])

    await click(button(root, 'demo / input'))
    await settle()

    expect(demoValues()).toEqual({ genome: 'GRCh38', input: '{{trigger.input}}' })
    expect(planNow().triggers.map((trigger) => trigger.kind)).toEqual(['schedule', 'manual'])
    expect(nodes(root).filter((node) => node.props['data-stage-input'] !== undefined).map((node) => content(node).trim())).toEqual(['demo / multiqc_title'])
    expect(Api.getWorkflowSchema).toHaveBeenCalledTimes(1)
  })

  it('retries a failed schema and disambiguates prompts across steps', async () => {
    const { root } = await withDemo()
    vi.mocked(Api.getWorkflowSchema).mockRejectedValueOnce(new Error('offline'))
    forms.StageDialog!.emit('apply', { ...demo, name: 'other', version: 3 }, null)
    await settle()
    await click(button(root, 'Retry'))
    await settle()
    await click(button(root, 'demo / input'))
    await click(button(root, 'other / input'))
    await settle()
    expect(planNow().stages.at(-1)).toMatchObject({ values_json: '{"genome":"GRCh38","input":"{{trigger.other_input}}"}' })
  })

  it('renames references in nested downstream values and dependencies', async () => {
    await withDemo()
    const values = { refs: ['output.bam', 'first_output', 'run_id', 'dataset_id'].map((key) => `{{stages.demo.${key}}}`), other: '{{stages.demo2.output.bam}}' }
    forms.StageDialog!.emit('apply', { ...demo, name: 'next', needs: ['demo'], values_json: JSON.stringify(values) }, null)
    await settle()
    forms.StageDialog!.emit('apply', { ...demo, name: 'align' }, 'demo')
    await settle()
    expect(planNow().stages.at(-1)).toMatchObject({ needs: ['align'], values_json: JSON.stringify(values).replaceAll('stages.demo.', 'stages.align.') })
  })

  it('renames the matching key in the own tools values when an input is renamed', async () => {
    featureState.automations = 'on'
    const spec = stored().spec
    const { root } = await openLinked(stored({
      spec: { ...spec, stages: [{ ...spec.stages[0]!, values_json: '{"reads":"{{trigger.path}}"}', inputs_json: '{"reads":"a.fq","genome":"g.fa"}' } as never] },
    }))
    canvas.emit?.('configure', 'input:reads')
    await flush()
    const dialog = nodes(root).find((node) => node.props['data-detail-dialog'] === 'centered')!
    const nameInput = nodes(dialog).find((node) => node.props['aria-label'] === 'Name')!
    const update = nameInput.props['onUpdate:modelValue']
    for (const listener of Array.isArray(update) ? update : [update]) (listener as (value: string) => void)('fastq')
    await flush()
    await click(button(dialog, 'Done'))
    await settle()

    expect(JSON.parse(planNow().own.values_json)).toEqual({ fastq: '{{trigger.path}}' })
    expect(JSON.parse(planNow().own.inputs_json!)).toEqual({ fastq: 'a.fq', genome: 'g.fa' })
    await click(button(root, 'Undo'))
    await settle()
    expect(JSON.parse(planNow().own.values_json)).toEqual({ reads: '{{trigger.path}}' })
  })

  it('connects a workflow input to an open input of the step from its settings', async () => {
    const { root } = await withDemo()
    await click(button(root, 'Add input'))
    const dialog = () => nodes(root).find((node) => node.props['data-detail-dialog'] === 'centered')
    const target = nodes(dialog()!).find((node) => node.props['aria-label'] === 'Connect to step input')!
    expect((target.props.options as Array<{ value: string; label: string }>).filter((option) => option.value.startsWith('/'))).toEqual([
      { value: '/demo/input', label: 'demo / input' },
      { value: '/demo/multiqc_title', label: 'demo / multiqc_title' },
    ])
    ;(target.props['onUpdate:modelValue'] as (value: string) => void)('/demo/multiqc_title')
    await flush()
    await click(button(dialog()!, 'Done'))
    await settle()

    expect(dialog()).toBeUndefined()
    expect(canvasNodes().map((node) => node.id)).toContain('input:input')
    expect(demoValues()).toEqual({ genome: 'GRCh38', multiqc_title: '{{trigger.input}}' })
    expect(planNow().triggers.map((trigger) => trigger.kind)).toEqual(['manual'])
  })

  it('blocks a save while a required input of the step is neither set nor asked', async () => {
    const { root } = await withDemo()
    const gap = 'demo: the required input input is not set. Set it in the step, or ask when started.'
    expect(problems(root)).toContain(gap)
    expect(text(root)).toContain('Fix listed errors before saving')

    await click(button(root, 'demo / input'))
    await settle()
    expect(problems(root)).not.toContain(gap)
  })

  it('takes the node that keeps the workflow, also when its address names none', async () => {
    featureState.automations = 'on'
    resultsNode = 'n3'
    const { root } = await openLinked()
    expect(problems(root).join()).not.toContain('is on another node')
    resultsNode = 'n1'
    const other = await openLinked()
    expect(problems(other.root)).toContain('Its tools: the bucket results is on another node. Choose one here.')
    resultsNode = null
  })

  it('blocks a save while the results go to a node that does not run the workflow', async () => {
    resultsNode = 'n2'
    const { root } = await withDemo()
    expect(problems(root)).toContain('demo: the bucket results is on another node. Choose one here.')
    expect(text(root)).toContain('Fix listed errors before saving')
  })

  it('draws a wire from a workflow input to the step that asks it', async () => {
    const { root } = await withDemo()
    await click(button(root, 'Add input'))
    const dialog = () => nodes(root).find((node) => node.props['data-detail-dialog'] === 'centered')
    const target = nodes(dialog()!).find((node) => node.props['aria-label'] === 'Connect to step input')!
    ;(target.props['onUpdate:modelValue'] as (value: string) => void)('/demo/input')
    await flush()
    await click(button(dialog()!, 'Done'))
    await settle()

    const edges = (canvas.props?.edges ?? []) as Array<{ source: string; target: string; targetHandle: string }>
    expect(edges).toContainEqual(expect.objectContaining({ source: 'input:input', target: 'stage:demo', targetHandle: 'flow-in' }))
  })

  it('adds the workflow input and its wire as soon as a step input is asked when started', async () => {
    const { root } = await withDemo()
    await click(button(root, 'demo / input'))
    await settle()

    const edges = () => (canvas.props?.edges ?? []) as Array<{ id: string; source: string; target: string }>
    expect(canvasNodes().map((node) => node.id)).toContain('input:input')
    expect(edges()).toContainEqual(expect.objectContaining({ id: 'ask:input->demo', source: 'input:input', target: 'stage:demo' }))
    expect(problems(root).some((message) => message.startsWith('demo:'))).toBe(false)

    // One Undo takes back the asked value and the input it brought.
    await click(button(root, 'Undo'))
    await settle()
    expect(demoValues()).toEqual({ genome: 'GRCh38' })
    expect(canvasNodes().map((node) => node.id)).not.toContain('input:input')
    expect(edges().some((edge) => edge.id.startsWith('ask:'))).toBe(false)
  })

  it('draws the wire at once when the step settings switch an input to Ask when started', async () => {
    await withDemo()
    forms.StageDialog!.emit('apply', { ...demo, values_json: JSON.stringify({ genome: 'GRCh38', input: '{{trigger.input}}' }) }, 'demo')
    await settle()

    const edges = (canvas.props?.edges ?? []) as Array<{ id: string; source: string; target: string }>
    expect(edges).toContainEqual(expect.objectContaining({ id: 'ask:input->demo', source: 'input:input', target: 'stage:demo' }))
  })

  it('offers nothing for a step whose workflow inputs could not be read', async () => {
    featureState.automations = 'on'
    vi.mocked(Api.getWorkflowSchema).mockRejectedValue(new Error('gone'))
    const { root } = await mountStudio()
    forms.StageDialog!.emit('apply', demo, null)
    await settle()

    expect(has(root, 'Expose step inputs')).toBe(false)
  })
})

describe('from a step in the Studio to its code', () => {
  const yaml = 'uwe_version: "1"\nname: Align\nsteps:\n  align:\n    tool: bwa\n'
  const graphOf = (place: Partial<import('@/lib/api/workflows').WorkflowGraphNode>) => ({ nodes: [{ id: 'align', kind: 'step' as const, label: 'align', ...place }], edges: [], complete: true })
  const settle = async () => {
    for (let turn = 0; turn < 8; turn++) await flush()
  }
  const card = (root: HostNode) => nodes(root).find((node) => 'has-code' in node.props)!

  beforeEach(() => {
    vi.useFakeTimers()
    editor.props = null
    route.params = { workflowId: 'w1' }
    router.replace.mockImplementation(({ query }: { query: Record<string, string> }) => { route.query = query })
  })
  afterEach(() => {
    vi.useRealTimers()
    router.replace.mockReset()
  })

  /** Opens a saved workflow and lets the node check it, as the Studio does after each change. */
  async function studio(language: 'uwe' | 'nextflow', place: Parameters<typeof graphOf>[0], checks = true) {
    vi.mocked(Api.getWorkflow).mockResolvedValue({ workflow_id: 'w1', group_id: 'g1', name: 'Align', language, latest_version: '1', can_write: true })
    vi.mocked(Api.getWorkflowVersion).mockResolvedValue({ workflow_id: 'w1', version: '1', language, ...(language === 'uwe' ? { uwe_yaml: yaml } : {}) })
    vi.mocked(Api.getWorkflowGraph).mockResolvedValue(graphOf(place))
    vi.mocked(Api.getVersionFiles).mockResolvedValue({ workflow_id: 'w1', version: '1', entrypoint: 'main.nf', files: ['main.nf', 'modules/align.nf'].map((path) => ({ path, content: 'x', encoding: 'utf8', size_bytes: 1, executable: false })) })
    if (checks) vi.mocked(Api.validateWorkflow).mockResolvedValue({ check: { ok: true, diagnostics: [] }, graph: graphOf(place) })
    const { root } = await mountStudio()
    await settle()
    await vi.advanceTimersByTimeAsync(Studio.VALIDATE_DELAY_MS)
    await settle()
    canvas.emit?.('configure', 'align')
    await settle()
    return root
  }

  it('opens the text of a composed step at its line from the settings, and offers none after an edit', async () => {
    const root = await studio('uwe', { file: 'workflow.uwe.yaml', line: 4 })
    await click(button(root, 'Open code'))
    await settle()
    expect(has(root, 'Open code')).toBe(false)
    expect(route.query.view).toBe('split')
    expect(editor.props).toMatchObject({ active: 'workflow.uwe.yaml', jump: { file: 'workflow.uwe.yaml', line: 4 } })

    // Back in the graph, an edit moves the lines and the next look at the code starts as usual.
    route.query = {}
    await settle()
    palette.emit?.('add', tool('sort', 'cwl'))
    await settle()
    canvas.emit?.('configure', 'align')
    await settle()
    expect(has(root, 'Open code')).toBe(false)
    // An undo brings the saved text back, but the graph may still name the lines of the edit.
    await click(button(root, 'Undo'))
    await settle()
    expect(has(root, 'Open code')).toBe(false)
    route.query = { view: 'code' }
    await settle()
    expect(editor.props?.jump).toBeNull()
  })

  it('opens the file of an imported step at its line, or at its start when only the file is known', async () => {
    for (const [line, expected] of [[7, 7], [undefined, 1]] as const) {
      const root = await studio('nextflow', { file: 'modules/align.nf', line })
      expect(card(root).props['has-code']).toBe(true)
      ;(card(root).props.onCode as () => void)()
      await settle()
      expect(editor.props?.jump).toMatchObject({ file: 'modules/align.nf', line: expected })
      route.query = {}
    }
  })

  it('offers the code of a stored version to a person whose check the node refuses', async () => {
    vi.mocked(Api.validateWorkflow).mockRejectedValue(new Error('Forbidden'))
    const root = await studio('nextflow', { file: 'main.nf', line: 2 }, false)
    expect(card(root).props['has-code']).toBe(true)
  })

  it('offers no code for an older node, for nothing known and for a file that is not in the source', async () => {
    for (const place of [{}, { file: null, line: null }, { line: 3 }, { file: 'gone.nf', line: 3 }]) {
      const root = await studio('nextflow', place)
      expect(card(root).props['has-code']).toBe(false)
    }
    expect(has(await studio('uwe', {}), 'Open code')).toBe(false)
  })
})
