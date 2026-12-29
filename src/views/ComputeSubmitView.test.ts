import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref, type Component } from 'vue'
import * as RouterRuntime from 'vue-router'
import { createMemoryHistory, createRouter } from 'vue-router'
import {
  button,
  click,
  compileClientComponent,
  content,
  element,
  flush,
  input,
  moduleDefault,
  mountApp,
  nodes,
  refreshButton,
  typeValue,
  type HostNode,
} from '@/test/clientRender'
import { useSavedRuns } from '@/composables/useSavedRuns'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as VueUse from '@vueuse/core'
import { useRefresh } from '@/composables/useRefresh'
import * as CustomRun from '@/composables/useCustomRun'
import * as GroupSelection from '@/composables/useGroupSelection'
import * as Api from '@/lib/api'
import * as NodeDisplay from '@/components/nodes/node-display'
import * as OnboardingConfig from '@/lib/onboarding-config'
import * as Jobs from '@/lib/jobs'
import * as NativeSubmit from '@/lib/nativeSubmit'
import * as QuickRuntimes from '@/lib/quickRuntimes'
import * as RunPaths from '@/lib/runPaths'
import * as RunTarget from '@/lib/runTarget'
import * as Shellwords from '@/lib/shellwords'
import * as ContentIdentity from '@/lib/contentIdentity'
import * as Distribution from '@/lib/distribution'
import * as Tes from '@/lib/tes'
import * as Utils from '@/lib/utils'
import * as Workspaces from '@/lib/workspaces'

vi.stubGlobal('Document', class {})
vi.stubGlobal('ShadowRoot', class {})

const GenericStub = defineComponent(() => () => h('div'))
const PassThroughStub = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
// A menu whose entries stand open, so a test can press them.
const MenuStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup(_, { attrs, slots }) {
    return () => h('button', attrs, slots.default?.())
  },
})
const SelectStub = defineComponent({
  props: { modelValue: { type: String, default: '' }, options: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () =>
      h(
        'select',
        {
          ...attrs,
          value: props.modelValue,
          onInput: (event: { target: { value: unknown } }) => emit('update:modelValue', String(event.target.value)),
        },
        (props.options as Array<{ value: string; label: string }>).map((option) =>
          h('option', { value: option.value }, option.label),
        ),
      )
  },
})
const SwitchStub = defineComponent((_, { attrs }) => () => h('input', { ...attrs, type: 'checkbox' }))
const PageHeaderStub = defineComponent({
  props: { title: String, description: String },
  setup(props, { slots }) {
    return () => h('header', [h('h1', props.title), h('p', props.description), slots.actions?.()])
  },
})
const TaskJsonPreviewStub = defineComponent({
  props: { title: { type: String, required: true }, task: { type: Object, required: true } },
  setup(props) {
    return () => h('section', [h('h2', props.title), h('pre', JSON.stringify(props.task, null, 2))])
  },
})
const BadgeStub = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const KindSelectStub = defineComponent({
  props: { options: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () =>
      h(
        'div',
        (props.options as Array<{ value: string; title: string }>).map((option) =>
          h('button', { onClick: () => emit('update:modelValue', option.value) }, option.title),
        ),
      )
  },
})
const SecretPanelStub = defineComponent({
  props: { secret: String },
  setup: (props) => () => h('div', props.secret),
})
const CodeSnippetStub = defineComponent({
  props: { title: String, code: String },
  setup: (props) => () => h('section', [h('h2', props.title), h('pre', props.code)]),
})
const EmptyStateStub = defineComponent({
  props: { title: String },
  setup: (props) => () => h('div', props.title),
})
const NoticeStub = defineComponent({
  props: { tone: String, title: String, lines: { type: Array, default: () => [] } },
  setup: (props, { slots }) => () =>
    h('div', { role: props.tone === 'error' ? 'alert' : 'status' }, [
      props.title ? h('p', props.title) : null,
      slots.default?.(),
      (props.lines as string[]).map((line) => h('li', line)),
    ]),
})
const FilterChipsStub = defineComponent({
  props: { options: { type: Array, default: () => [] }, modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () =>
    h(
      'div',
      (props.options as Array<{ value: string; label: string }>).map((option) =>
        h('button', { onClick: () => emit('update:modelValue', option.value) }, option.label),
      ),
    ),
})
const SegmentedStub = defineComponent({
  props: { modelValue: String, options: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () =>
    h(
      'div',
      (props.options as Array<{ value: string; label: string }>).map((option) =>
        h(
          'button',
          { 'aria-pressed': option.value === props.modelValue, onClick: () => emit('update:modelValue', option.value) },
          option.label,
        ),
      ),
    ),
})
const DialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', slots.default?.()) : null),
})

// Bucket holders the federated search answers; this node unless a test says otherwise. The
// empty query lists the run group's buckets.
const searchBuckets = vi.fn(async (q: string, _options?: { cursor?: string; groupId?: string }) => ({
  hits: [{ bucket: q || 'results', node_id: 'node-id', group_id: 'group-id' }] as Array<{ bucket: string; node_id: string; group_id: string; set_id?: string }>,
  nodes_failed: 0,
  next_cursor: null as string | null,
}))
const getBucketDistribution = vi.fn(async (_bucket: string, _signal?: AbortSignal, _nodeId?: string | null) => ({
  members: [] as Array<{ node_id: string; state: string; member_id?: string }>,
  ranges: [] as Array<{ range_id: string; lower: string; upper?: string; coordinator: string; replicas: string[] }>,
}))
type ObjectPage = { objects: Array<{ key: string; version_id: string }>; next_cursor: string | null; stale_ranges?: unknown[] }
const listBucketObjects = vi.fn(async (_bucket: string, _query: { prefix?: string }, _nodeId?: string | null): Promise<ObjectPage> => ({
  objects: [],
  next_cursor: null,
}))
const sessionEpoch = ref(0)
const useArunaModule = {
  useAruna: () => ({
    sessionEpoch,
    searchBuckets,
    getBucketDistribution,
    listBucketObjects,
    apiBaseUrl: ref('https://node.example.org/api/v1'),
    authToken: ref('realm-token'),
    bootstrapped: ref(true),
    currentUser: ref({ id: 'user-id', display_name: 'Test User' }),
    myGroups: ref([{ id: 'group-id', name: 'Test Group' }]),
    canManageOnboarding: ref(true),
    isManagementNode: ref(true),
    nodeInfo: ref({
      node: { peer_id: 'node-id', capabilities: 'management', realm_id: 'realm' },
      services: { interfaces: { rest: { url: 'https://node.example.org/api/v1' } } },
    }),
    realmInfo: ref({
      nodes: [{ node_id: 'node-id', kind: 'management', info: { urls: { api: 'https://node.example.org/api/v1' } } }],
    }),
  }),
}
const useNodeOnboardingModule = {
  NEVER_EXPIRES_AFTER: 10_000_000_000,
  secretStatus: () => 'outstanding',
  useNodeOnboarding: () => ({
    secrets: ref([]),
    listError: ref(null),
    listing: ref(false),
    minting: ref(false),
    mintError: ref(null),
    revokingIds: ref(new Set<string>()),
    watch: ref({ phase: 'idle', enrollmentId: null, claimedBy: null, claimedIsNode: false, lastError: null }),
    refreshSecrets: vi.fn(async () => undefined),
    mint: vi.fn(async () => ({
      response: { onboarding_secret: 'test-secret', expires_at: 4_000_000_000, mode: 'Management' },
      enrollmentId: 'enrollment-id',
    })),
    revoke: vi.fn(),
    startWatch: vi.fn(),
    resetWatch: vi.fn(),
  }),
}
const icons = new Proxy({}, { get: () => GenericStub })
// Picks one script of node-b, whose bucket name another node has as well, and hands the form to a test.
let form: ReturnType<typeof CustomRun.injectCustomRun>
const ScriptPickerStub = defineComponent(() => {
  form = CustomRun.injectCustomRun()
  return () => h('button', { onClick: () => form.onScriptPick({ bucket: 'tools', key: 'count.py', name: 'count.py', nodeId: 'node-b' }) }, 'Pick far script')
})
const RouteStub = defineComponent(() => () => h('div'))

const Input = compileClientComponent(new URL('../components/ui/Input.vue', import.meta.url), {
  vue: VueRuntime,
  '@/lib/utils': Utils,
  '@vueuse/core': VueUse,
})
const useAuthModule = {
  useAuth: () => ({ stage: ref('authenticated'), authPending: ref(false), signIn: vi.fn() }),
}
const ComputeGates = compileClientComponent(
  new URL('../components/compute/ComputeGates.vue', import.meta.url),
  {
    vue: VueRuntime,
    '@lucide/vue': icons,
    '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
    '@/components/ui/Button.vue': moduleDefault(ButtonStub),
    '@/components/ui/EmptyState.vue': moduleDefault(EmptyStateStub),
    '@/components/ui/Skeleton.vue': moduleDefault(GenericStub),
    '@/composables/useAruna': useArunaModule,
    '@/composables/useAuth': useAuthModule,
  },
)

// One docker node, so the placement section has something to match.
const realmNodes = ref([
  {
    nodeId: 'node-id',
    label: 'Node',
    executorKinds: ['docker'],
    info: { labels: { region: 'eu-central' } },
  },
])

// Desktop-only run target, driven by the test: on the web it never appears.
const runTargetChoice = ref<'realm' | 'local'>('realm')
const runTargetAvailable = ref(false)
const runningLocally = computed(() => runTargetAvailable.value && runTargetChoice.value === 'local')
const runTarget = {
  target: runTargetChoice,
  available: runTargetAvailable,
  local: runningLocally,
  localClient: computed(() =>
    runningLocally.value ? { baseUrl: 'http://127.0.0.1:9000/api/v1', token: 'owner-token' } : null,
  ),
  compute: ref({ enabled: true, backend: 'docker', running: 0 }),
}
const submitJob = vi.fn(async () => ({ job_id: 'local-job-id', created: true }))
const databaseRows = ref<unknown[]>([])
const getTask = vi.fn()
const createTask = vi.fn(async () => ({ id: 'task-id' }))
const s3 = {
  hasActiveKey: ref(true),
  endpoint: ref('https://s3.example.org'),
  listBuckets: vi.fn(async () => [{ name: 'results' }]),
  ensureSession: vi.fn(async () => undefined),
  getObjectText: vi.fn(async () => ''),
  referenceForNode: vi.fn(async (nodeId: string, groupId: string) => ({ nodeId, groupId, accessKeyId: 'k-b' })),
  putTextObject: vi.fn(async () => ({ versionId: 'v1' })),
  createBucket: vi.fn(async () => undefined),
  canWrite: () => true,
  nodeIdFor: (nodeId?: string | null) => nodeId ?? 'node-id',
}

const sharedUi = {
  '@/components/dashboard/PageHeader.vue': moduleDefault(PageHeaderStub),
  '@/components/ui/Tooltip.vue': moduleDefault(PassThroughStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/RefreshButton.vue': moduleDefault(refreshButton()),
  '@/components/ui/Input.vue': moduleDefault(Input),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/compute/workflows/BucketField.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
  '@/components/ui/Badge.vue': moduleDefault(BadgeStub),
  '@/components/groups/GroupSelect.vue': moduleDefault(SelectStub),
  '@/components/ui/EmptyState.vue': moduleDefault(EmptyStateStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/FilterChips.vue': moduleDefault(FilterChipsStub),
  '@/components/ui/Skeleton.vue': moduleDefault(GenericStub),
  '@/components/ui/DocsLink.vue': moduleDefault(GenericStub),
  '@/components/ui/IconButton.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(MenuStub),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(MenuStub),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(MenuStub),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(MenuStub),
  '@/components/ui/NodeLabel.vue': moduleDefault(GenericStub),
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ localNodeId: ref('node-1'), isLocalNode: () => true, displayName: (id: string) => id, targets: ref([]) }) },
  '@/components/ui/OptionToggle.vue': moduleDefault(SegmentedStub),
}
const cardModules = {
  vue: VueRuntime,
  'vue-router': RouterRuntime,
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  ...sharedUi,
  '@/components/compute/ContainerFsTree.vue': moduleDefault(GenericStub),
  '@/components/compute/TesInputsEditor.vue': moduleDefault(GenericStub),
  '@/components/compute/TaskJsonPreview.vue': moduleDefault(TaskJsonPreviewStub),
  '@/composables/useCustomRun': CustomRun,
  '@/lib/utils': Utils,
  '@/components/ui/FactTile.vue': moduleDefault(GenericStub),
  '@/composables/useGroupSelection': GroupSelection,
  '@/lib/tes': Tes,
  '@/lib/runPaths': RunPaths,
  '@/lib/quickRuntimes': QuickRuntimes,
  '@/lib/shellwords': Shellwords,
  '@/lib/bucketName': { bucketNameProblem: () => null, objectKeyProblem: () => null },
}
const card = (path: string) => moduleDefault(compileClientComponent(new URL(path, import.meta.url), cardModules))
const RunSection = card('../components/compute/run/RunSection.vue')
const RunTile = card('../components/compute/run/RunTile.vue')
const AiMark = card('../components/compute/run/AiMark.vue')
const PathChips = card('../components/compute/run/PathChips.vue')
const RunBar = card('../components/compute/run/RunBar.vue')
const ImageFields = moduleDefault(compileClientComponent(new URL('../components/compute/run/ImageFields.vue', import.meta.url), { ...cardModules, '@/components/compute/run/AiMark.vue': AiMark, '@/components/compute/run/PathChips.vue': PathChips }))
const withParts = {
  ...cardModules,
  '@/components/compute/run/ImageFields.vue': ImageFields,
  '@/components/compute/run/RunSection.vue': RunSection,
  '@/components/compute/run/RunTile.vue': RunTile,
  '@/components/compute/run/AiMark.vue': AiMark,
  '@/components/compute/run/PathChips.vue': PathChips,
  '@/components/compute/run/RunBar.vue': RunBar,
  '@/components/compute/run/DependenciesTab.vue': moduleDefault(GenericStub),
  '@/components/compute/run/ResultsHome.vue': moduleDefault(GenericStub),
  '@/components/compute/ScriptEditor.vue': moduleDefault(GenericStub),
  '@/lib/chunk-recovery': { asyncChunkError: () => {} },
}
const part = (path: string) => moduleDefault(compileClientComponent(new URL(path, import.meta.url), withParts))

const ComputeSubmitView = compileClientComponent(new URL('./ComputeSubmitView.vue', import.meta.url), {
  '@/components/assistant/AskAiButton.vue': moduleDefault({ render: () => null }),
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ groups: ref([]), writable: ref([{ group_id: 'g1' }]), canWrite: () => true }) },
  vue: VueRuntime,
  'vue-router': RouterRuntime,
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  ...sharedUi,
  '@/components/compute/run/RunBasics.vue': part('../components/compute/run/RunBasics.vue'),
  '@/components/compute/run/ExecutorCard.vue': part('../components/compute/run/ExecutorCard.vue'),
  '@/components/compute/run/ScriptCard.vue': part('../components/compute/run/ScriptCard.vue'),
  '@/components/compute/run/FilesystemCard.vue': part('../components/compute/run/FilesystemCard.vue'),
  '@/components/compute/run/ResourcesCard.vue': part('../components/compute/run/ResourcesCard.vue'),
  '@/components/compute/run/PlacementCard.vue': part('../components/compute/run/PlacementCard.vue'),
  '@/components/compute/run/RunFooter.vue': part('../components/compute/run/RunFooter.vue'),
  '@/components/compute/run/RequestDialog.vue': moduleDefault(GenericStub),
  '@/components/compute/run/ScriptPickerDialog.vue': moduleDefault(ScriptPickerStub),
  '@/components/compute/SaveRunDialog.vue': moduleDefault(GenericStub),
  '@/components/compute/run/SavedRunStart.vue': moduleDefault(GenericStub),
  '@/components/compute/TesDataRefDialog.vue': moduleDefault(GenericStub),
  '@/components/compute/RerunPrefillNote.vue': moduleDefault(GenericStub),
  '@/components/compute/ComputeGates.vue': moduleDefault(ComputeGates),
  '@/components/data/CreateCredentialDialog.vue': moduleDefault(DialogStub),
  '@/composables/useCustomRun': CustomRun,
  '@/composables/useGroupSelection': GroupSelection,
  '@/composables/useDatabases': { useDatabases: () => ({ rows: databaseRows, state: ref('ready'), ensure: () => {} }) },
  '@/composables/useTes': {
    isTesUnsupported: () => false,
    useTes: () => ({ tesEnabled: ref(true), busy: ref(false), createTask, getTask }),
  },
  '@/composables/useAruna': useArunaModule,
  '@/lib/contentIdentity': ContentIdentity,
  '@/lib/distribution': Distribution,
  '@/lib/api': Api,
  '@/composables/useComputeDataView': { useComputeDataView: () => ref('table') },
  '@/composables/useS3': { useS3: () => s3, s3ErrorMessage: (error: unknown) => String(error) },
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({
      nodes: realmNodes,
      localNodeId: ref('node-id'),
      isTarget: () => true,
      isLocalNode: (id: string) => id === 'node-id',
      nodeById: (id: string | null) => (id === 'node-b' ? { apiBase: 'https://node-b.example.org/api/v1' } : id === 'node-c' ? { apiBase: null } : null),
      displayName: (id: string) => `Node ${id}`,
    }),
  },
  '@/composables/useRealm': { useRealm: () => ({ realm: ref({ shortName: 'Realm' }) }) },
  '@/composables/useRunTarget': { useRunTarget: () => runTarget },
  '@/composables/useAssistantRunForm': { provideRunFormBridge: () => {} },
  '@/lib/runFormBridge': { createRunFormBridge: () => ({}) },
  '@/lib/tes': Tes,
  '@/lib/utils': Utils,
  '@/lib/workspaces': Workspaces,
  '@/lib/nativeSubmit': NativeSubmit,
  '@/lib/runTarget': RunTarget,
  '@/lib/jobs': { ...Jobs, submitJob },
})
const AdminOnboardingView = compileClientComponent(new URL('./AdminOnboardingView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': RouterRuntime,
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  ...sharedUi,
  '@/components/ui/ErrorPanel.vue': moduleDefault(GenericStub),
  '@/components/ui/SectionHeading.vue': moduleDefault(GenericStub),
  '@/components/settings/SectionRow.vue': moduleDefault(GenericStub),
  '@/components/onboarding/KindSelectStep.vue': moduleDefault(KindSelectStub),
  '@/components/onboarding/SecretPanel.vue': moduleDefault(SecretPanelStub),
  '@/components/onboarding/CodeSnippet.vue': moduleDefault(CodeSnippetStub),
  '@/components/onboarding/ClaimWatchStep.vue': moduleDefault(GenericStub),
  '@/components/onboarding/DeviceLane.vue': moduleDefault(GenericStub),
  '@/components/onboarding/SecretsTable.vue': moduleDefault(GenericStub),
  '@/components/onboarding/WizardSteps.vue': moduleDefault(GenericStub),
  '@/composables/useAruna': useArunaModule,
  '@/composables/useNodeOnboarding': useNodeOnboardingModule,
  '@/composables/useRefresh': { useRefresh },
  '@/composables/useUserDirectory': {
    useUserDirectory: () => ({ resolveUsers: vi.fn(async () => []), cachedUser: () => null }),
  },
  '@/lib/onboarding-config': OnboardingConfig,
  '@/components/nodes/node-display': NodeDisplay,
  '@/lib/utils': Utils,
  '@/lib/api': Api,
})

function runButton(root: HostNode): HostNode {
  return element(root, (node) => node.tag === 'button' && content(node).trim() === 'Run')
}

async function mount(component: Component, path?: string) {
  const router = path
    ? createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: '/app/compute', name: 'compute', component: RouteStub },
          { path: '/app/compute/new', name: 'compute-new', component: RouteStub },
          { path: '/app/compute/:taskId', name: 'task', component: RouteStub },
          { path: '/app/runs', name: 'runs', component: RouteStub },
          { path: '/app/runs/:jobId', name: 'run', component: RouteStub },
          { path: '/app/admin', name: 'admin', component: RouteStub },
          { path: '/app/status', name: 'status', component: RouteStub },
        ],
      })
    : undefined
  if (router && path) {
    await router.push(path)
    await router.isReady()
  }
  return { ...(await mountApp(component, { router })), router }
}

/** Everything a realm run needs, filled through the page's own controls. */
async function fillValidRun(root: HostNode) {
  await typeValue(input(root, 'placeholder', 'e.g. python:3.12'), 'alpine:3.20')
  await typeValue(input(root, 'aria-label', 'Command line'), 'echo hello')
  await click(button(root, 'Add output'))
  await typeValue(input(root, 'aria-label', 'Container path to capture'), '/work/out/result.txt')
  await typeValue(input(root, 'aria-label', 'Destination key'), 'runs/result.txt')
  await flush()
}

beforeEach(() => {
  runTargetAvailable.value = false
  runTargetChoice.value = 'realm'
  submitJob.mockClear()
  createTask.mockClear()
  s3.putTextObject.mockClear()
})

describe('run page', () => {
  it('documents that type="number" Input values are emitted as numbers', async () => {
    let emitted: string | number | undefined
    const Harness = defineComponent(() => {
      const value = ref<string | number>('')
      return () =>
        h(Input, {
          modelValue: value.value,
          'onUpdate:modelValue': (next: string | number) => {
            value.value = next
            emitted = next
          },
          type: 'number',
          placeholder: 'numeric-contract',
        })
    })
    const mounted = await mount(Harness)

    await typeValue(input(mounted.root, 'placeholder', 'numeric-contract'), '12.5')

    expect(emitted).toBe(12.5)
    expect(typeof emitted).toBe('number')
    mounted.app.unmount()
  })

  it('shows every section of the run on one page, without steps', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    const page = content(mounted.root)

    expect(page).toContain('New run')
    for (const section of ['Run', 'Tool', 'Run files', 'Resources', 'Placement']) {
      expect(page).toContain(section)
    }
    expect(page).not.toContain('Continue')
    expect(page).not.toContain('Review')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('names what the run still needs and refuses to send it', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')

    expect(content(mounted.root)).toContain('2 fields missing')
    expect(content(mounted.root)).toMatch(/Image\s*Command line\s*Only logs/)
    // A missing capture is a warning, not a problem that holds the run back.
    expect(content(mounted.root)).not.toContain('Capture at least one output')
    expect(content(mounted.root)).toContain('Only logs saved as output')
    // Run is never disabled; with problems it jumps instead of submitting.
    expect(runButton(mounted.root).props.disabled).toBeFalsy()
    await click(runButton(mounted.root))
    await flush()

    expect(createTask).not.toHaveBeenCalled()
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('jumps from a missing input straight to the Add input button of the tree', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await typeValue(input(mounted.root, 'aria-label', 'Command line'), 'cat /work/in/reads.fq')
    await click(button(mounted.root, 'Tree'))
    await flush()
    const addInput = element(mounted.root, (node) => node.tag === 'button' && node.props.id === 'run-add-input')
    expect(content(addInput)).toContain('Add input')

    // The page looks fields up by id; this document answers from the rendered tree.
    const focused: HostNode[] = []
    const byId = (id: string) => {
      const node = nodes(mounted.root).find((candidate) => candidate.props.id === id)
      return node ? { matches: () => node.tag === 'button', querySelector: () => null, scrollIntoView: () => {}, focus: () => focused.push(node) } : null
    }
    const page = globalThis as { document?: unknown }
    page.document = { getElementById: byId }
    try {
      await click(button(mounted.root, 'Add an input for /work/in/reads.fq'))
      await flush()
      expect(focused).toEqual([addInput])
    } finally {
      delete page.document
    }
    mounted.app.unmount()
  })

  it('reports a ready run and submits it to the task API', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)

    expect(content(mounted.root)).toContain('Ready')
    expect(content(mounted.root)).not.toContain('still needed')

    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(submitJob).not.toHaveBeenCalled()
    expect(createTask).toHaveBeenCalledTimes(1)
    const submitted = (createTask.mock.calls[0] as unknown[])[0] as Tes.TesTask
    expect(submitted.outputs).toEqual([
      { url: 's3://results/runs/result.txt', path: '/work/out/result.txt', type: 'FILE' },
    ])
    expect(submitted.executors?.[0]).toMatchObject({ image: 'alpine:3.20', command: ['echo', 'hello'] })
    expect(submitted.resources).toEqual({ cpu_cores: 1, ram_gb: 2.147483648, disk_gb: 10.73741824 })
    expect(mounted.router!.currentRoute.value.name).toBe('task')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('sends the run to the node holding its buckets', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)
    searchBuckets.mockImplementationOnce(async (q: string) => ({ hits: [{ bucket: q, node_id: 'node-b', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }))

    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(searchBuckets).toHaveBeenCalledWith('results', { limit: 50, groupId: 'group-id' })
    expect(createTask).toHaveBeenCalledWith(expect.anything(), 'https://node-b.example.org/api/v1')
    mounted.app.unmount()
  })

  it('sends the results to the node their bucket was chosen on, though this node has one of the same name', async () => {
    const on = (nodeId: string) => ({ bucket: 'results', nodeId, groupId: 'group-id' })
    const start = async (choose: () => void, nodes: string[], set?: string) => {
      const mounted = await mount(ComputeSubmitView, '/app/compute/new')
      await fillValidRun(mounted.root)
      choose()
      searchBuckets.mockImplementationOnce(async (q: string) => ({
        hits: nodes.map((node_id) => ({ bucket: q, node_id, group_id: 'group-id', ...(set ? { set_id: set } : {}) })),
        nodes_failed: 0,
        next_cursor: null,
      }))
      createTask.mockClear()
      await click(runButton(mounted.root))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await flush()
      const text = content(mounted.root)
      mounted.app.unmount()
      const [task, base] = (createTask.mock.calls as unknown as Array<[Tes.TesTask, string | undefined]>)[0] ?? []
      return { base, input: task?.inputs?.[0]?.url, started: createTask.mock.calls.length, text }
    }
    const far = () => form.rememberBucket(on('node-b'))
    expect(await start(() => {}, ['node-id', 'node-b'])).toMatchObject({ started: 1, base: undefined })
    expect(await start(far, ['node-id', 'node-b'])).toMatchObject({ started: 1, base: 'https://node-b.example.org/api/v1' })
    const gone = await start(far, ['node-id'])
    expect(gone.started).toBe(0)
    expect(gone.text).toContain('Node node-b no longer holds bucket results')
    // The results of a saved run stay where they were chosen when the script takes that name elsewhere.
    expect(await start(() => (form.rememberResults(on('node-id')), far()), ['node-id', 'node-b'])).toMatchObject({ started: 1, base: undefined })
    // An input that names no node is one of this node, and is read there.
    const version = '01K8W1B3D5F7H9KMQ1S3V5X7Z1'
    listBucketObjects.mockResolvedValueOnce({ objects: [{ key: 'in.txt', version_id: version }], next_cursor: null })
    const fixed = () => (far(), form.addInputEntry({ kind: 'file', url: 's3://results/in.txt', path: '/work/in.txt', name: 'in.txt' }))
    expect(await start(fixed, ['node-id', 'node-b'])).toMatchObject({
      started: 1,
      base: 'https://node-b.example.org/api/v1',
      input: ContentIdentity.versionObjectId('realm', 'node-id', 'results', 'in.txt', version),
    })
    // The members of a distributed bucket hold the same files, so each of them still takes the run.
    getBucketDistribution.mockResolvedValueOnce({ members: [{ node_id: 'node-b', state: 'ready' }, { node_id: 'node-id', state: 'ready' }], ranges: [] })
    expect(await start(far, ['node-b'], 'set-1')).toMatchObject({ started: 1, base: undefined })
  })

  it('keeps the node of the results that was chosen when Run was pressed', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)
    form.rememberResults({ bucket: 'results', nodeId: 'node-b', groupId: 'group-id' })
    let answer = (_: Awaited<ReturnType<typeof searchBuckets>>) => {}
    searchBuckets.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    void click(runButton(mounted.root))
    await flush()
    form.outputRows.value = form.outputRows.value.map((row) => ({ ...row, bucket: 'other' }))
    await flush()
    expect(form.resultsNode('results')).toBeUndefined()
    answer({ hits: ['node-id', 'node-b'].map((node_id) => ({ bucket: 'results', node_id, group_id: 'group-id' })), nodes_failed: 0, next_cursor: null })
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(createTask).toHaveBeenCalledWith(expect.objectContaining({ outputs: [expect.objectContaining({ url: expect.stringContaining('s3://results/') })] }), 'https://node-b.example.org/api/v1')
    mounted.app.unmount()
  })

  it('reports a repeated search page separately from failed node coverage', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)
    for (const cursor of ['one', 'two', 'one']) searchBuckets.mockResolvedValueOnce({ hits: [], nodes_failed: 0, next_cursor: cursor })
    await click(runButton(mounted.root))
    await flush()
    expect(content(mounted.root)).toContain('repeated a page')
    expect(createTask).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('follows the bucket search to its last page before routing', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)
    for (let page = 2; page <= 12; page++) searchBuckets.mockResolvedValueOnce({ hits: [], nodes_failed: 0, next_cursor: `page-${page}` })
    searchBuckets.mockImplementationOnce(async (q: string) => ({ hits: [{ bucket: q, node_id: 'node-b', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }))

    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(searchBuckets).toHaveBeenLastCalledWith('results', { limit: 50, cursor: 'page-12', groupId: 'group-id' })
    expect(createTask).toHaveBeenCalledWith(expect.anything(), 'https://node-b.example.org/api/v1')
    mounted.app.unmount()
  })

  it('counts every ready member of a distributed bucket the search shows once', async () => {
    // The search answers one hit per set, from the member that sorts first.
    getBucketDistribution.mockResolvedValueOnce({ members: [{ node_id: 'node-b', state: 'ready' }, { node_id: 'node-id', state: 'ready' }], ranges: [] })
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)
    searchBuckets.mockImplementationOnce(async (q: string) => ({
      hits: [{ bucket: q, node_id: 'node-b', group_id: 'group-id', set_id: 'set-1' }],
      nodes_failed: 0,
      next_cursor: null,
    }))

    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(getBucketDistribution).toHaveBeenCalledWith('results', undefined, 'node-b')
    expect(createTask).toHaveBeenCalledWith(expect.anything(), undefined)
    mounted.app.unmount()
  })

  it('writes results only to a bucket of the run\'s own group', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)
    searchBuckets.mockImplementationOnce(async (q: string) => ({
      hits: [{ bucket: q, node_id: 'node-id', group_id: 'other-group' }, { bucket: q, node_id: 'node-b', group_id: 'group-id' }],
      nodes_failed: 0,
      next_cursor: null,
    }))

    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(createTask).toHaveBeenCalledWith(expect.anything(), 'https://node-b.example.org/api/v1')
    mounted.app.unmount()
  })

  it('starts nothing when the holder lookup fails or the holder names no address', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)

    searchBuckets.mockRejectedValueOnce(new Error('search is down'))
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(content(mounted.root)).toContain('search is down')

    searchBuckets.mockImplementationOnce(async (q: string) => ({ hits: [{ bucket: q, node_id: 'node-c', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }))
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(content(mounted.root)).toContain('Node node-c holds the run\'s buckets but names no API address')

    searchBuckets.mockImplementationOnce(async () => ({ hits: [], nodes_failed: 0, next_cursor: null }))
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(content(mounted.root)).toContain('No node holds bucket results')

    // A last page some node did not answer leaves the holder unknown, not absent.
    searchBuckets.mockImplementationOnce(async () => ({ hits: [], nodes_failed: 1, next_cursor: null }))
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(content(mounted.root)).toContain('did not reach every node, so the node holding results is unknown')
    expect(createTask).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('sends nothing for a session that changed while the holder was looked up', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)

    searchBuckets.mockImplementationOnce(async () => {
      sessionEpoch.value += 1
      throw new DOMException('The operation was aborted.', 'AbortError')
    })
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(content(mounted.root)).toContain('Session changed. Run not started')

    searchBuckets.mockImplementationOnce(async (q: string) => {
      sessionEpoch.value += 1
      return { hits: [{ bucket: q, node_id: 'node-id', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }
    })
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(createTask).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Session changed. Run not started.')
    mounted.app.unmount()
  })

  it('names the node refusal next to Run', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)

    createTask.mockRejectedValueOnce(new Api.ApiError(400, 'invalid workspace: input object not found'))
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    const summary = element(mounted.root, (node) => node.tag === 'aside' && node.props['aria-labelledby'] === 'run-summary-heading')
    expect(content(summary)).toContain('invalid workspace: input object not found')
    mounted.app.unmount()
  })

  it('calls a sent run unknown when its answer is lost, and quiet after the session changed', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)

    createTask.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(content(mounted.root)).toContain('). Check the run list before starting again')
    expect(content(mounted.root)).not.toContain('not started')

    createTask.mockImplementationOnce(async () => {
      sessionEpoch.value += 1
      return { id: 'stale-task' }
    })
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(mounted.router!.currentRoute.value.fullPath).toBe('/app/compute/new')
    expect(content(mounted.root)).not.toContain('session changed')
    mounted.app.unmount()
  })

  it('lets an unedited destination key follow the run name', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await click(button(mounted.root, 'Add output'))
    const key = () => (input(mounted.root, 'aria-label', 'Destination key') as unknown as { value: string }).value
    expect(key()).toMatch(/^quickruns\/run~[0-9a-f]{8}\/result\.txt$/)

    await typeValue(input(mounted.root, 'id', 'run-name'), 'count reads')
    await flush()

    expect(key()).toMatch(/^quickruns\/count-reads~[0-9a-f]{8}\/result\.txt$/)
    mounted.app.unmount()
  })

  it('gives each run of one name a results folder of its own, also when it is run again', async () => {
    const keys = async (path: string, outputs: string[] = []) => {
      if (outputs.length) getTask.mockResolvedValueOnce({
        id: 'old', name: 'Count reads', executors: [{ image: 'alpine:3.20', command: ['true'] }],
        outputs: outputs.map((key, index) => ({ url: `s3://results/${key}`, path: `/work/out/${index}.txt`, type: 'FILE' })),
      } as never)
      const mounted = await mount(ComputeSubmitView, path)
      await new Promise((resolve) => setTimeout(resolve, 0))
      await flush()
      if (!outputs.length) {
        await typeValue(input(mounted.root, 'id', 'run-name'), 'Count reads')
        await click(button(mounted.root, 'Add output'))
      }
      const found = nodes(mounted.root).filter((node) => node.props['aria-label'] === 'Destination key').map((node) => String(node.value))
      mounted.app.unmount()
      return found
    }
    const [first] = await keys('/app/compute/new')
    const [second] = await keys('/app/compute/new')
    expect(first).toMatch(/^quickruns\/count-reads~[0-9a-f]{8}\/result\.txt$/)
    expect(second).not.toBe(first)

    const typed = ['results/count-reads/mine.txt', 'results/count-reads-20261224/table.txt', 'archive/count-reads~20261224/table.txt']
    const again = await keys('/app/compute/new?rerun=old', ['quickruns/count-reads/a.txt', first!, 'lab/results/count-reads~0a1b2c3d/b.txt', 'quickruns/name-before~0a1b2c3d/c.txt', 'quickruns/chosen~0a1b2c3d/results/count-reads~0a1b2c3d/d.txt', ...typed])
    const own = /^quickruns\/(count-reads~[0-9a-f]{8})\/a\.txt$/.exec(again[0]!)?.[1]
    expect(first).not.toContain(own)
    expect(again).toEqual([`quickruns/${own}/a.txt`, `quickruns/${own}/result.txt`, `lab/results/${own}/b.txt`, `quickruns/${own}/c.txt`, `quickruns/chosen~0a1b2c3d/results/${own}/d.txt`, ...typed])
  })

  it('starts a saved run with only its asked input open', async () => {
    useSavedRuns().save({
      id: 'r1', name: 'Align', savedAt: '2026-10-28T10:00:00Z',
      task: {
        name: 'Align',
        executors: [{ image: 'alpine:3.20', command: ['echo', 'hi'] }],
        inputs: [
          { name: 'genome', path: '/data/genome.fna', url: 's3://lab/genome.fna', type: 'FILE' },
          { name: 'ref', path: '/data/ref.fna', url: 's3://lab/ref.fna', type: 'FILE' },
        ],
      },
      ask: { inputs: ['/data/genome.fna'], results: false },
    })
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?saved=r1')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(content(mounted.root)).toContain('Choose genome.fna')
    expect(content(mounted.root)).not.toContain('fields missing')
    await click(runButton(mounted.root))
    await flush()
    expect(createTask).not.toHaveBeenCalled()
    useSavedRuns().remove('r1')
    mounted.app.unmount()
  })

  it('opens a saved run with the script and inputs of the nodes they were picked on', async () => {
    s3.getObjectText.mockClear()
    s3.getObjectText.mockResolvedValue('print("far")\n')
    const first = await mount(ComputeSubmitView, '/app/compute/new?template=python')
    await click(button(first.root, 'Pick far script'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    form.addInputEntry({ kind: 'file', url: 's3://lab/reads.fq', path: '/work/in/reads.fq', name: 'reads.fq', nodeId: 'node-c' })
    form.addInputEntry({ kind: 'folder', bucket: 'lab', prefix: 'refs/', name: 'refs', basePath: '/work/in/refs/', files: [], directory: true, nodeId: 'node-c' })
    // The same address on another node is another file.
    form.addInputEntry({ kind: 'file', url: 's3://lab/reads.fq', path: '/work/in/twin.fq', name: 'twin.fq', nodeId: 'node-b' })
    // A file that the run changes in place is an input and an output at one path.
    form.outputRows.value = [{ path: '/work/in/reads.fq', bucket: 'results', key: 'out/reads.fq', keyTouched: true }]
    form.rememberResults({ bucket: 'results', nodeId: 'node-b', groupId: 'group-id' })
    await flush()
    const save = element(first.root, (node) => 'blocked' in node.props && 'task' in node.props)
    expect(save.props.blocked).toBeNull()
    const nodes = Object.fromEntries(save.props.nodes as Map<string, string>)
    expect(nodes).toEqual({ '/work/script.py': 'node-b', '/work/in/reads.fq': 'node-c', '/work/in/refs': 'node-c', '/work/in/twin.fq': 'node-b', 'out:/work/in/reads.fq': 'node-b' })
    useSavedRuns().save({ id: 'far', name: 'Far', savedAt: '2026-10-28T10:00:00Z', task: save.props.task as Tes.TesTask, nodes, ask: { inputs: [], results: false } })
    first.app.unmount()

    s3.getObjectText.mockClear()
    const again = await mount(ComputeSubmitView, '/app/compute/new?saved=far')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(s3.getObjectText).toHaveBeenCalledWith('tools', 'count.py', 'node-b', undefined, { nodeId: 'node-b', groupId: 'group-id', accessKeyId: 'k-b' })
    expect(form.selectedScript.value).toMatchObject({ key: 'count.py', nodeId: 'node-b' })
    expect(form.inputs.value.map((entry) => entry.nodeId)).toEqual(['node-c', 'node-c', 'node-b'])
    expect(form.resultsNode('results')).toBe('node-b')
    expect(Object.fromEntries(element(again.root, (node) => 'blocked' in node.props && 'task' in node.props).props.nodes as Map<string, string>)).toEqual(nodes)
    s3.getObjectText.mockReset().mockResolvedValue('')
    useSavedRuns().remove('far')
    again.app.unmount()
  })

  it('asks for no script again, also in a template that was saved to ask for it, and starts nothing while it opens', async () => {
    useSavedRuns().save({
      id: 'asks', name: 'Asks', savedAt: '2026-10-28T10:00:00Z',
      task: { name: 'Asks', executors: [{ image: 'uv', command: ['uv', 'run', '--no-project', '/work/script.py'] }], inputs: [{ name: 'script.py', path: '/work/script.py', url: 's3://lab/run.py', type: 'FILE' }, { name: 'reads', path: '/work/in/reads.fq', url: 's3://lab/reads.fq', type: 'FILE' }] },
      ask: { inputs: ['/work/script.py', '/work/in/reads.fq'], results: false },
    })
    let answer = (_: string) => {}
    s3.getObjectText.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=python&saved=asks')
    await flush()
    await click(runButton(mounted.root))
    await flush()
    expect(createTask).not.toHaveBeenCalled()
    answer('print("saved")\n')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(form.script.value).toBe('print("saved")\n')
    expect(form.openInputs.value).toEqual(['/work/in/reads.fq'])
    expect(form.savedStart.value?.run.ask.inputs).toEqual(['/work/in/reads.fq'])
    useSavedRuns().remove('asks')
    mounted.app.unmount()
  })

  it('starts no saved run whose script could not be read', async () => {
    s3.getObjectText.mockRejectedValueOnce(new Error('The node is away.'))
    useSavedRuns().save({
      id: 'lost', name: 'Lost', savedAt: '2026-10-28T10:00:00Z',
      task: { name: 'Lost', executors: [{ image: 'uv', command: ['uv', 'run', '--no-project', '/work/script.py'] }], inputs: [{ name: 'script.py', path: '/work/script.py', url: 's3://lab/run.py', type: 'FILE' }] },
      ask: { inputs: [], results: false },
    })
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?saved=lost')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(form.problems.value.map((problem) => problem.text)).toContain('Edit the template, its script could not be read')
    await click(runButton(mounted.root))
    await flush()
    expect(createTask).not.toHaveBeenCalled()
    form.editSaved()
    expect(form.problems.value.map((problem) => problem.text)).not.toContain('Edit the template, its script could not be read')
    useSavedRuns().remove('lost')
    mounted.app.unmount()
  })

  it('asks again for the secret values of a saved run', async () => {
    useSavedRuns().save({
      id: 'r2', name: 'Upload', savedAt: '2026-10-28T10:00:00Z',
      task: { name: 'Upload', executors: [{ image: 'alpine:3.20', command: ['echo', 'hi'], env: { AWS_SECRET_ACCESS_KEY: 'leaked', THREADS: '4' } }] },
      ask: { inputs: [], results: false },
    })
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?saved=r2')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(content(mounted.root)).toContain('Enter the value of AWS_SECRET_ACCESS_KEY')
    expect(content(mounted.root)).not.toContain('leaked')
    useSavedRuns().remove('r2')
    mounted.app.unmount()
  })

  it('restores a pinned script from its node and version and keeps its exact reference', async () => {
    const arn = 'arn:aruna:realm:node-b:s3/scripts/run/script.py@01K8W1B3D5F7H9KMQ1S3V5X7Z1'
    s3.getObjectText.mockResolvedValueOnce('print("pinned")\n')
    createTask.mockClear()
    useSavedRuns().save({
      id: 'r3', name: 'Pinned', savedAt: '2026-10-28T10:00:00Z',
      task: {
        name: 'Pinned',
        executors: [{ image: 'ghcr.io/astral-sh/uv:python3.13-bookworm-slim', command: ['uv', 'run', '--no-project', '/work/script.py'] }],
        inputs: [{ name: 'script.py', path: '/work/script.py', url: arn, type: 'FILE' }],
      },
      ask: { inputs: [], results: false },
    })
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?saved=r3')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(s3.getObjectText).toHaveBeenCalledWith('scripts', 'run/script.py', 'node-b', '01K8W1B3D5F7H9KMQ1S3V5X7Z1', expect.objectContaining({ nodeId: 'node-b', accessKeyId: 'k-b' }))
    expect(content(mounted.root)).not.toContain('could not be restored')
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    const submitted = (createTask.mock.calls.at(-1) as unknown[])[0] as Tes.TesTask
    expect(submitted.inputs?.find((input) => input.path === '/work/script.py')?.url).toBe(arn)
    useSavedRuns().remove('r3')
    mounted.app.unmount()
  })

  it('sends the run to its result node and pins an input of another node to its version', async () => {
    const version = '01K8W1B3D5F7H9KMQ1S3V5X7Z1'
    searchBuckets.mockImplementation(async (q: string) => ({
      hits: [{ bucket: q, node_id: q === 'refs' ? 'node-c' : 'node-b', group_id: 'group-id' }],
      nodes_failed: 0,
      next_cursor: null,
    }))
    listBucketObjects.mockResolvedValueOnce({ objects: [{ key: 'k12.fna', version_id: version }], next_cursor: null })
    createTask.mockClear()
    useSavedRuns().save({
      id: 'r4', name: 'Split', savedAt: '2026-10-30T10:00:00Z',
      task: {
        name: 'Split',
        executors: [{ image: 'alpine:3.20', command: ['cat', '/work/in/k12.fna'] }],
        inputs: [{ name: 'k12.fna', path: '/work/in/k12.fna', url: 's3://refs/k12.fna', type: 'FILE' }],
        outputs: [{ url: 's3://results/split/', path: '/work/out/', type: 'DIRECTORY' }],
      },
      ask: { inputs: [], results: false },
    })
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?saved=r4')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(listBucketObjects).toHaveBeenCalledWith('refs', expect.objectContaining({ prefix: 'k12.fna' }), 'node-c')
    const [submitted, base] = createTask.mock.calls.at(-1) as unknown as [Tes.TesTask, string]
    expect(base).toBe('https://node-b.example.org/api/v1')
    expect(submitted.inputs?.[0]?.url).toBe(ContentIdentity.versionObjectId('realm', 'node-c', 'refs', 'k12.fna', version))
    searchBuckets.mockReset()
    searchBuckets.mockImplementation(async (q: string) => ({ hits: [{ bucket: q || 'results', node_id: 'node-id', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }))
    useSavedRuns().remove('r4')
    mounted.app.unmount()
  })

  it('reads a pick of my buckets on its own node though the result node has a bucket of the same name', async () => {
    const version = '01K8W1B3D5F7H9KMQ1S3V5X7Z1'
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)
    const dialog = element(mounted.root, (node) => 'mount-default' in node.props || 'mountDefault' in node.props)
    ;(dialog.props.onAdd as (entry: Tes.TesDataRefEntry) => void)({ kind: 'file', url: 's3://refs/k12.fna', path: '/work/in/k12.fna', name: 'k12.fna', nodeId: 'node-id' })
    await flush()
    searchBuckets.mockImplementation(async (q: string) => ({
      hits: q === 'refs'
        ? [{ bucket: q, node_id: 'node-id', group_id: 'group-id' }, { bucket: q, node_id: 'node-b', group_id: 'group-id' }]
        : [{ bucket: q, node_id: 'node-b', group_id: 'group-id' }],
      nodes_failed: 0,
      next_cursor: null,
    }))
    listBucketObjects.mockClear()
    listBucketObjects.mockResolvedValueOnce({ objects: [{ key: 'k12.fna', version_id: version }], next_cursor: null })
    createTask.mockClear()

    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(listBucketObjects).toHaveBeenCalledWith('refs', expect.objectContaining({ prefix: 'k12.fna' }), null)
    const [submitted, base] = createTask.mock.calls.at(-1) as unknown as [Tes.TesTask, string]
    expect(base).toBe('https://node-b.example.org/api/v1')
    expect(submitted.inputs?.find((entry) => entry.path === '/work/in/k12.fna')?.url)
      .toBe(ContentIdentity.versionObjectId('realm', 'node-id', 'refs', 'k12.fna', version))
    searchBuckets.mockReset()
    searchBuckets.mockImplementation(async (q: string) => ({ hits: [{ bucket: q || 'results', node_id: 'node-id', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }))
    mounted.app.unmount()
  })

  it('reads a script picked on another node there, though this node has a bucket of the same name', async () => {
    const version = '01K8W1B3D5F7H9KMQ1S3V5X7Z1'
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=python')
    await click(button(mounted.root, 'Add output'))
    await typeValue(input(mounted.root, 'aria-label', 'Container path to capture'), '/work/out/result.txt')
    await typeValue(input(mounted.root, 'aria-label', 'Destination key'), 'runs/result.txt')
    s3.getObjectText.mockClear()
    s3.getObjectText.mockResolvedValueOnce('print("far")\n')
    await click(button(mounted.root, 'Pick far script'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(s3.getObjectText).toHaveBeenCalledWith('tools', 'count.py', 'node-b', undefined, undefined)
    searchBuckets.mockImplementation(async (q: string) => ({
      hits: q === 'tools'
        ? [{ bucket: q, node_id: 'node-id', group_id: 'group-id' }, { bucket: q, node_id: 'node-b', group_id: 'group-id' }]
        : [{ bucket: q, node_id: 'node-id', group_id: 'group-id' }],
      nodes_failed: 0,
      next_cursor: null,
    }))
    listBucketObjects.mockClear()
    listBucketObjects.mockResolvedValueOnce({ objects: [{ key: 'count.py', version_id: version }], next_cursor: null })

    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(s3.putTextObject).not.toHaveBeenCalled()
    const [submitted] = createTask.mock.calls.at(-1) as unknown as [Tes.TesTask]
    expect(submitted.inputs?.[0]?.url).toBe(ContentIdentity.versionObjectId('realm', 'node-b', 'tools', 'count.py', version))
    searchBuckets.mockReset()
    searchBuckets.mockImplementation(async (q: string) => ({ hits: [{ bucket: q || 'results', node_id: 'node-id', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }))
    mounted.app.unmount()
  })

  it('pins an input of a distributed bucket on the node that holds its range', async () => {
    const version = '01K8W1B3D5F7H9KMQ1S3V5X7Z1'
    searchBuckets.mockImplementation(async (q: string) => ({
      hits: q === 'refs'
        ? [{ bucket: q, node_id: 'node-c', group_id: 'group-id', set_id: 'set-1' }]
        : [{ bucket: q, node_id: 'node-b', group_id: 'group-id' }],
      nodes_failed: 0,
      next_cursor: null,
    }))
    getBucketDistribution.mockResolvedValueOnce({
      members: [{ member_id: 'm-c', node_id: 'node-c', state: 'ready' }, { member_id: 'm-d', node_id: 'node-d', state: 'ready' }],
      ranges: [
        { range_id: 'r1', lower: '', upper: 'j', coordinator: 'm-c', replicas: [] },
        { range_id: 'r2', lower: 'j', coordinator: 'm-d', replicas: [] },
      ],
    })
    listBucketObjects.mockResolvedValueOnce({ objects: [{ key: 'k12.fna', version_id: version }], next_cursor: null })
    createTask.mockClear()
    useSavedRuns().save({
      id: 'r5', name: 'Ranged', savedAt: '2026-10-30T10:00:00Z',
      task: {
        name: 'Ranged',
        executors: [{ image: 'alpine:3.20', command: ['cat', '/work/in/k12.fna'] }],
        inputs: [{ name: 'k12.fna', path: '/work/in/k12.fna', url: 's3://refs/k12.fna', type: 'FILE' }],
        outputs: [{ url: 's3://results/ranged/', path: '/work/out/', type: 'DIRECTORY' }],
      },
      ask: { inputs: [], results: false },
    })
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?saved=r5')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    const [submitted] = createTask.mock.calls.at(-1) as unknown as [Tes.TesTask, string]
    expect(submitted.inputs?.[0]?.url).toBe(ContentIdentity.versionObjectId('realm', 'node-d', 'refs', 'k12.fna', version))
    searchBuckets.mockReset()
    searchBuckets.mockImplementation(async (q: string) => ({ hits: [{ bucket: q || 'results', node_id: 'node-id', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }))
    useSavedRuns().remove('r5')
    mounted.app.unmount()
  })

  it('pins a plain bucket on its own node though a set elsewhere has the same name', async () => {
    const version = '01K8W1B3D5F7H9KMQ1S3V5X7Z1'
    searchBuckets.mockImplementation(async (q: string) => ({
      hits: q === 'refs'
        ? [{ bucket: q, node_id: 'node-a', group_id: 'other-group' }, { bucket: q, node_id: 'node-c', group_id: 'group-id', set_id: 'set-1' }]
        : [{ bucket: q, node_id: 'node-b', group_id: 'group-id' }],
      nodes_failed: 0,
      next_cursor: null,
    }))
    getBucketDistribution.mockResolvedValueOnce({
      members: [{ member_id: 'm-c', node_id: 'node-c', state: 'ready' }, { member_id: 'm-d', node_id: 'node-d', state: 'ready' }],
      ranges: [{ range_id: 'r1', lower: '', coordinator: 'm-d', replicas: [] }],
    })
    listBucketObjects.mockResolvedValueOnce({ objects: [{ key: 'k12.fna', version_id: version }], next_cursor: null })
    createTask.mockClear()
    useSavedRuns().save({
      id: 'r7', name: 'Same name', savedAt: '2026-10-30T10:00:00Z',
      task: {
        name: 'Same name',
        executors: [{ image: 'alpine:3.20', command: ['cat', '/work/in/k12.fna'] }],
        inputs: [{ name: 'k12.fna', path: '/work/in/k12.fna', url: 's3://refs/k12.fna', type: 'FILE' }],
        outputs: [{ url: 's3://results/same/', path: '/work/out/', type: 'DIRECTORY' }],
      },
      ask: { inputs: [], results: false },
    })
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?saved=r7')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    const [submitted] = createTask.mock.calls.at(-1) as unknown as [Tes.TesTask, string]
    expect(submitted.inputs?.[0]?.url).toBe(ContentIdentity.versionObjectId('realm', 'node-a', 'refs', 'k12.fna', version))
    searchBuckets.mockReset()
    searchBuckets.mockImplementation(async (q: string) => ({ hits: [{ bucket: q || 'results', node_id: 'node-id', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }))
    useSavedRuns().remove('r7')
    mounted.app.unmount()
  })

  it('expands a folder of another node into its files, without folder markers', async () => {
    const version = '01K8W1B3D5F7H9KMQ1S3V5X7Z1'
    searchBuckets.mockImplementation(async (q: string) => ({
      hits: [{ bucket: q, node_id: q === 'refs' ? 'node-c' : 'node-b', group_id: 'group-id' }],
      nodes_failed: 0,
      next_cursor: null,
    }))
    listBucketObjects.mockResolvedValueOnce({
      objects: [{ key: 'db/', version_id: version }, { key: 'db/sub/', version_id: version }, { key: 'db/sub/a.tsv', version_id: version }],
      next_cursor: null,
    })
    createTask.mockClear()
    useSavedRuns().save({
      id: 'r6', name: 'Markers', savedAt: '2026-10-30T10:00:00Z',
      task: {
        name: 'Markers',
        executors: [{ image: 'alpine:3.20', command: ['ls', '/work/in/db'] }],
        inputs: [{ name: 'db', path: '/work/in/db', url: 's3://refs/db/', type: 'DIRECTORY' }],
        outputs: [{ url: 's3://results/markers/', path: '/work/out/', type: 'DIRECTORY' }],
      },
      ask: { inputs: [], results: false },
    })
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?saved=r6')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    const [submitted] = createTask.mock.calls.at(-1) as unknown as [Tes.TesTask]
    expect(submitted.inputs?.map((entry) => [entry.name, entry.path, entry.type])).toEqual([['sub/a.tsv', '/work/in/db/sub/a.tsv', 'FILE']])
    searchBuckets.mockReset()
    searchBuckets.mockImplementation(async (q: string) => ({ hits: [{ bucket: q || 'results', node_id: 'node-id', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }))
    useSavedRuns().remove('r6')
    mounted.app.unmount()
  })

  it('refuses to expand a folder of another node listed from a lagging copy', async () => {
    searchBuckets.mockImplementation(async (q: string) => ({
      hits: [{ bucket: q, node_id: q === 'refs' ? 'node-c' : 'node-b', group_id: 'group-id' }],
      nodes_failed: 0,
      next_cursor: null,
    }))
    listBucketObjects.mockResolvedValueOnce({ objects: [{ key: 'db/a.tsv', version_id: '01K8W1B3D5F7H9KMQ1S3V5X7Z1' }], next_cursor: null, stale_ranges: [{}] })
    createTask.mockClear()
    useSavedRuns().save({
      id: 'r5', name: 'Stale', savedAt: '2026-10-30T10:00:00Z',
      task: {
        name: 'Stale',
        executors: [{ image: 'alpine:3.20', command: ['ls', '/work/in/db'] }],
        inputs: [{ name: 'db', path: '/work/in/db', url: 's3://refs/db/', type: 'DIRECTORY' }],
        outputs: [{ url: 's3://results/stale/', path: '/work/out/', type: 'DIRECTORY' }],
      },
      ask: { inputs: [], results: false },
    })
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?saved=r5')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(createTask).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('listed from a copy that may miss recent files')
    searchBuckets.mockReset()
    searchBuckets.mockImplementation(async (q: string) => ({ hits: [{ bucket: q || 'results', node_id: 'node-id', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }))
    useSavedRuns().remove('r5')
    mounted.app.unmount()
  })

  it('prefills the executor from the template in the query', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=python')

    // The runtime prefills the executor and brings the script section with it.
    expect((input(mounted.root, 'placeholder', 'e.g. python:3.12') as unknown as { value: string }).value).toBe('ghcr.io/astral-sh/uv:python3.13-bookworm-slim')
    expect(content(mounted.root)).toContain('script.py')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('prefills a Bakta run from its template', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=bakta')

    expect((input(mounted.root, 'placeholder', 'e.g. python:3.12') as unknown as { value: string }).value).toContain('/aruna/bakta-rs@sha256:2bf286e6')
    expect(content(mounted.root)).toContain('/work/in/db')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('mounts a pick from a path chip where the Inputs card button mounts it', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=bakta')
    const mountDir = () => {
      const dialog = element(mounted.root, (node) => 'mount-default' in node.props || 'mountDefault' in node.props)
      return dialog.props['mount-default'] ?? dialog.props.mountDefault
    }
    const chip = element(
      mounted.root,
      (node) => node.tag === 'button' && content(node).trim() === 'Add input' && content(node.parent!).includes('/work/in/db/'),
    )

    await click(chip)
    const fromChip = mountDir()
    ;(element(mounted.root, (node) => typeof node.props.onAdd === 'function' && 'modelValue' in node.props).props.onAdd as () => void)()
    await flush()

    expect(fromChip).toBe(mountDir())
    expect(fromChip).toBe('/work/in/')
    mounted.app.unmount()
  })

  it('offers only Add output under Outputs in the Table view', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=bakta')
    const heading = element(mounted.root, (node) => node.tag === 'h3' && content(node).trim() === 'Outputs')
    const block = content(heading.parent!)

    expect(block).toContain('Add output')
    expect(block).not.toContain('Add input')
    mounted.app.unmount()
  })

  it('mounts a pick from the Table view where the Tree view mounts it', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=bakta')
    const editor = element(mounted.root, (node) => typeof node.props.onAdd === 'function' && 'modelValue' in node.props)

    ;(editor.props.onAdd as () => void)()
    await flush()

    const dialog = element(mounted.root, (node) => 'mount-default' in node.props || 'mountDefault' in node.props)
    expect(dialog.props['mount-default'] ?? dialog.props.mountDefault).toBe('/work/in/')
    expect(dialog.props.open).toBe(true)
    mounted.app.unmount()
  })

  it('says the image is required only once the field was edited or left', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    expect(content(mounted.root)).not.toContain('Image required')

    const field = input(mounted.root, 'id', 'run-image')
    await typeValue(field, 'ubuntu')
    expect(content(mounted.root)).not.toContain('Image required')
    await typeValue(field, '')
    expect(content(mounted.root)).toContain('Image required')
    mounted.app.unmount()
  })

  it('captures the Bakta output folder as a folder', async () => {
    databaseRows.value = [{ bucket: 'bakta-db', title: 'Bakta', target: { kind: 'ordinary', node_id: 'node-id', bucket: 'bakta-db' } }]
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=bakta')
    databaseRows.value = []
    await click(button(mounted.root, 'Capture'))
    // The genome the command reads is no input yet, so Run starts nothing.
    expect(content(mounted.root)).toContain('Add an input for /work/in/genome.fna.gz')
    expect(content(mounted.root)).not.toContain('Add an input for /work/in/db/')
    const calls = createTask.mock.calls.length
    await click(runButton(mounted.root))
    await flush()
    expect(createTask.mock.calls.length).toBe(calls)

    await typeValue(input(mounted.root, 'aria-label', 'Command line'), '/bakta --db /work/in/db/ --output /work/out/')
    await flush()
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    const [submitted] = createTask.mock.calls.at(-1) as unknown as [Tes.TesTask]
    expect(submitted.outputs).toEqual([
      { url: expect.stringMatching(/^s3:\/\/results\/quickruns\/run~[0-9a-f]{8}\/out$/), path: '/work/out/*', path_prefix: '/work/out', type: 'FILE' },
    ])
    mounted.app.unmount()
  })

  it('names an uploaded script by its version on the node it was uploaded to', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=python')
    await click(button(mounted.root, 'Add output'))
    await typeValue(input(mounted.root, 'aria-label', 'Container path to capture'), '/work/out/result.txt')
    await typeValue(input(mounted.root, 'aria-label', 'Destination key'), 'runs/result.txt')
    await flush()

    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    // The session is one of the connected node, whichever node a picker has opened before.
    expect(s3.putTextObject).toHaveBeenCalledWith('results', expect.stringMatching(/script\.py$/), expect.any(String), expect.any(String), null, { nodeId: null, groupId: 'group-id', accessKeyId: 'k-b' })
    const [submitted] = createTask.mock.calls.at(-1) as unknown as [Tes.TesTask]
    const script = submitted.inputs?.find((entry) => entry.path.endsWith('script.py'))
    expect(script?.url).toMatch(/^arn:aruna:realm:node-id:s3\/results\/.+script\.py@v1$/)
    mounted.app.unmount()
  })

  it('stages the script in a bucket of another node through that node', async () => {
    searchBuckets.mockImplementation(async (q: string) => ({ hits: [{ bucket: q || 'demo', node_id: 'node-b', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }))
    s3.referenceForNode.mockClear()
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=python')
    await click(button(mounted.root, 'Add output'))
    await typeValue(input(mounted.root, 'aria-label', 'Container path to capture'), '/work/out/result.txt')
    await typeValue(input(mounted.root, 'aria-label', 'Destination key'), 'runs/result.txt')
    await flush()
    expect(content(mounted.root)).not.toContain('The script needs a bucket')

    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    const reference = { nodeId: 'node-b', groupId: 'group-id', accessKeyId: 'k-b' }
    expect(s3.referenceForNode).toHaveBeenCalledWith('node-b', 'group-id')
    expect(s3.putTextObject).toHaveBeenCalledWith('demo', expect.stringMatching(/script\.py$/), expect.any(String), expect.any(String), 'node-b', reference)
    const [submitted, base] = createTask.mock.calls.at(-1) as unknown as [Tes.TesTask, string]
    expect(submitted.inputs?.find((entry) => entry.path.endsWith('script.py'))?.url).toMatch(/^arn:aruna:realm:node-b:s3\/demo\/.+script\.py@v1$/)
    expect(base).toBe('https://node-b.example.org/api/v1')
    searchBuckets.mockReset()
    searchBuckets.mockImplementation(async (q: string) => ({ hits: [{ bucket: q || 'results', node_id: 'node-id', group_id: 'group-id' }], nodes_failed: 0, next_cursor: null }))
    mounted.app.unmount()
  })

  it('pins the uploaded script by the key it was uploaded under, also after an edit meanwhile', async () => {
    let finish: (value: { versionId: string }) => void = () => {}
    s3.putTextObject.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=python')
    await click(button(mounted.root, 'Add output'))
    await typeValue(input(mounted.root, 'aria-label', 'Container path to capture'), '/work/out/result.txt')
    await typeValue(input(mounted.root, 'aria-label', 'Destination key'), 'runs/result.txt')
    await flush()

    await click(runButton(mounted.root))
    await flush()
    const uploadedKey = (s3.putTextObject.mock.calls.at(-1) as unknown as [string, string])[1]
    await typeValue(input(mounted.root, 'aria-label', 'Script key'), 'edited/other.py')
    finish({ versionId: 'v1' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    const [submitted] = createTask.mock.calls.at(-1) as unknown as [Tes.TesTask]
    const script = submitted.inputs?.find((entry) => entry.path.endsWith('script.py'))
    expect(script?.url).toBe(`arn:aruna:realm:node-id:s3/results/${uploadedKey}@v1`)
    mounted.app.unmount()
  })

  it('saves the scripts of two runs without a name apart', async () => {
    for (let run = 0; run < 2; run++) {
      const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=python')
      await click(runButton(mounted.root))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await flush()
      mounted.app.unmount()
    }
    const keys = (s3.putTextObject.mock.calls as unknown as Array<[string, string]>).map(([, key]) => key)
    expect(keys).toHaveLength(2)
    expect(keys[0]).toMatch(/^\.aruna\/scripts\/[^/]+\/script\.py$/)
    expect(keys[1]).not.toBe(keys[0])
  })

  it('uploads what the form held when Run was pressed', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?template=python')
    await click(button(mounted.root, 'Add output'))
    await typeValue(input(mounted.root, 'aria-label', 'Container path to capture'), '/work/out/result.txt')
    await typeValue(input(mounted.root, 'aria-label', 'Destination key'), 'runs/result.txt')
    form.script.value = 'print("pressed")\n'
    await flush()
    const key = form.scriptKey.value
    let open = (_: { nodeId: string; groupId: string; accessKeyId: string }) => {}
    s3.referenceForNode.mockImplementationOnce(() => new Promise((resolve) => (open = resolve)))
    void click(runButton(mounted.root))
    await flush()
    form.script.value = 'print("later")\n'
    form.setScriptKey('later.py')
    form.stagingBucket.value = 'later'
    await flush()
    open({ nodeId: 'node-id', groupId: 'group-id', accessKeyId: 'k' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect((s3.putTextObject.mock.calls as unknown as unknown[][]).map((call) => call.slice(0, 3))).toEqual([['results', key, 'print("pressed")\n']])
    expect(createTask).toHaveBeenCalledTimes(1)
    mounted.app.unmount()
  })

  it('opens the script of an older run and saves an edit of it apart from the old one', async () => {
    const old = '.aruna/scripts/count-reads/script.py'
    s3.getObjectText.mockClear()
    s3.getObjectText.mockResolvedValueOnce('print("old")\n')
    getTask.mockResolvedValueOnce({
      id: 'old', name: 'Count reads',
      executors: [{ image: 'ghcr.io/astral-sh/uv:python3.13-bookworm-slim', command: ['uv', 'run', '--no-project', '/work/script.py'] }],
      inputs: [{ name: 'script.py', path: '/work/script.py', url: `s3://results/${old}`, type: 'FILE' }],
    } as never)
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?rerun=old')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    // Another node can be the open one in a picker, so the script is asked for by its node.
    expect(s3.getObjectText).toHaveBeenCalledWith('results', old, null, undefined, { nodeId: null, groupId: 'group-id', accessKeyId: 'k-b' })
    const editor = () => element(mounted.root, (node) => node.props.language === 'python' && 'onUpdate:modelValue' in node.props)
    expect(editor().props.modelValue).toBe('print("old")\n')

    ;(editor().props['onUpdate:modelValue'] as (value: string) => void)('print("new")\n')
    await flush()
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    const [, key, text] = s3.putTextObject.mock.calls.at(-1) as unknown as [string, string, string]
    expect(text).toBe('print("new")\n')
    expect(key).not.toBe(old)
    mounted.app.unmount()
  })

  it('reads the package list of an older Deno run on the node of its script', async () => {
    const registry = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    s3.getObjectText.mockClear()
    s3.getObjectText.mockResolvedValueOnce('console.log(1)\n').mockResolvedValueOnce('{"imports":{"ms":"npm:ms@2.1.3"}}')
    getTask.mockResolvedValueOnce({
      id: 'old', name: 'Deno',
      executors: [{ image: 'denoland/deno:alpine-2.9.3', command: ['deno', 'run', '-A', '--config=/work/deno.json', '/work/script.ts'] }],
      inputs: ['script.ts', 'deno.json'].map((file) => ({ name: file, path: `/work/${file}`, url: `s3://results/old/${file}`, type: 'FILE' })),
    } as never)
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?rerun=old')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    const session = { nodeId: null, groupId: 'group-id', accessKeyId: 'k-b' }
    expect(s3.getObjectText.mock.calls).toEqual([['results', 'old/script.ts', null, undefined, session], ['results', 'old/deno.json', null, undefined, session]])
    registry.mockRestore()
    mounted.app.unmount()
  })

  it('keeps the script and the package list of an older Deno run where they are while nothing changed', async () => {
    const [script, config] = ['script.ts', 'deno.json'].map((file) => ({ name: file, path: `/work/${file}`, url: `arn:aruna:realm:node-id:s3/results/.aruna/scripts/old/${file}@01K8W1B3D5F7H9KMQ1S3V5X7Z1`, type: 'FILE' }))
    // The package check asks the npm registry; no test does.
    const registry = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    s3.getObjectText.mockResolvedValueOnce('console.log(1)\n').mockResolvedValueOnce('{"imports":{"ms":"npm:ms@2.1.3"}}')
    getTask.mockResolvedValueOnce({
      id: 'old', name: 'Deno',
      executors: [{ image: 'denoland/deno:alpine-2.9.3', command: ['deno', 'run', '-A', '--config=/work/deno.json', '/work/script.ts'] }],
      inputs: [script, config],
    } as never)
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?rerun=old')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    const save = element(mounted.root, (node) => 'blocked' in node.props && 'task' in node.props)
    expect(save.props.blocked).toBeNull()
    expect((save.props.task as Tes.TesTask).inputs?.map((entry) => entry.url)).toEqual([script!.url, config!.url])

    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(s3.putTextObject).not.toHaveBeenCalled()
    const [submitted] = createTask.mock.calls.at(-1) as unknown as [Tes.TesTask]
    expect(submitted.inputs?.map((entry) => entry.url)).toEqual([script!.url, config!.url])
    mounted.app.unmount()
    registry.mockRestore()
  })

  it('sends a local run to this device with the local target', async () => {
    runTargetAvailable.value = true
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)

    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Edit placement'))
    await typeValue(
      element(mounted.root, (node) => node.tag === 'select' && node.props['aria-label'] === 'Run on'),
      'local',
    )
    await flush()
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(submitJob).toHaveBeenCalledTimes(1)
    const [request, client] = submitJob.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>]
    expect(request.target).toBe('local')
    expect(request.outputs).toEqual([
      { container_path: '/work/out/result.txt', dest_key: 'runs/result.txt', bucket: 'results' },
    ])
    expect(client).toEqual({ baseUrl: 'http://127.0.0.1:9000/api/v1', token: 'owner-token' })
    expect(mounted.router!.currentRoute.value.name).toBe('run')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('lets a local run take a pinned input without another version check failing', async () => {
    runTargetAvailable.value = true
    runTargetChoice.value = 'local'
    submitJob.mockClear()
    const arn = 'arn:aruna:realm:node-b:s3/db/genome.fna@01K8W1B3D5F7H9KMQ1S3V5X7Z1'
    useSavedRuns().save({
      id: 'r4', name: 'Local', savedAt: '2026-10-28T10:00:00Z',
      task: { name: 'Local', executors: [{ image: 'alpine:3.20', command: ['cat', '/in/genome.fna'] }], inputs: [{ name: 'genome.fna', path: '/in/genome.fna', url: arn, type: 'FILE' }] },
      ask: { inputs: [], results: false },
    })
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?saved=r4')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(content(mounted.root)).not.toContain('need an exact version')
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
    expect(submitJob).toHaveBeenCalledTimes(1)
    const [request] = submitJob.mock.calls[0] as unknown as [{ inputs: Record<string, unknown>[] }]
    expect(request.inputs[0]).toMatchObject({ source_node_id: 'node-b', version_id: '01K8W1B3D5F7H9KMQ1S3V5X7Z1' })
    useSavedRuns().remove('r4')
    mounted.app.unmount()
  })

  it('names a version reference with broken escaping instead of failing to render', async () => {
    createTask.mockClear()
    useSavedRuns().save({
      id: 'r5', name: 'Broken', savedAt: '2026-10-28T10:00:00Z',
      task: { name: 'Broken', executors: [{ image: 'alpine:3.20', command: ['cat', '/in/a'] }], inputs: [{ name: 'a', path: '/in/a', url: 'arn:aruna:realm:node-b:s3/db/%ZZ@01K8W1B3D5F7H9KMQ1S3V5X7Z1', type: 'FILE' }] },
      ask: { inputs: [], results: false },
    })
    const mounted = await mount(ComputeSubmitView, '/app/compute/new?saved=r5')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    expect(content(mounted.root)).toContain('The input /in/a names a version that cannot be read')
    await click(runButton(mounted.root))
    await flush()
    expect(createTask).not.toHaveBeenCalled()
    expect(mounted.errors).toEqual([])
    useSavedRuns().remove('r5')
    mounted.app.unmount()
  })

  it('carries a placement constraint into the task tags', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)

    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Edit placement'))
    await typeValue(input(mounted.root, 'aria-label', 'Node'), 'node-id')
    await click(button(mounted.root, 'Add constraint'))
    await flush()
    await click(runButton(mounted.root))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()

    const submitted = (createTask.mock.calls[0] as unknown[])[0] as Tes.TesTask
    expect(submitted.tags).toMatchObject({
      'aruna-engine.org/group': 'group-id',
      'aruna-engine.org/label/aruna-engine.org/node': 'node-id',
      'aruna-engine.org/label/region': 'eu-central',
    })
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('offers no scratch storage choice at all', async () => {
    const mounted = await mount(ComputeSubmitView, '/app/compute/new')
    await fillValidRun(mounted.root)

    const page = content(mounted.root)
    expect(page).not.toContain('Workspace')
    expect(page).not.toContain('Scratch')
    expect(nodes(mounted.root).some((node) => node.props['data-tutorial'] === 'run-workspace')).toBe(false)
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('renders Admin Onboarding snippets after typing a numeric weight', async () => {
    const mounted = await mount(AdminOnboardingView, '/app/admin')
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).includes('Realm node')))
    await click(button(mounted.root, 'Next'))
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).includes('Management')))
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Create secret'))
    await click(button(mounted.root, 'Next'))

    await typeValue(input(mounted.root, 'placeholder', '1'), '7.5')

    expect(content(mounted.root)).toContain('ARUNA_NODE_WEIGHT=7.5')
    expect(content(mounted.root)).toContain('ARUNA_NODE_WEIGHT: "7.5"')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })
})
