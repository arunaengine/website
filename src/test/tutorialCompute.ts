// Mounts the compute tutorial the way the app shell does: the real wizard, the
// real run detail and the real router, with only the leaf presentation stubbed.
// Two suites drive it, so the wiring lives here rather than in either of them.
import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref, type Component } from 'vue'
import * as RouterRuntime from 'vue-router'
import { RouterView, createMemoryHistory, createRouter, type Router } from 'vue-router'
import { vi } from 'vitest'
import { compileClientComponent, flush, moduleDefault, mountApp, refreshButton, type Mounted } from '@/test/clientRender'
import * as Poll from '@/lib/poll'
import * as CustomRun from '@/composables/useCustomRun'
import * as JobsComposable from '@/composables/useJobs'
import * as ObjectPreview from '@/composables/useObjectPreview'
import * as ObjectLinks from '@/lib/assistant/objectLinks'
import * as RefreshComposable from '@/composables/useRefresh'
import * as S3 from '@/composables/useS3'
import * as Tes from '@/composables/useTes'
import * as ChunkRecovery from '@/lib/chunk-recovery'
import * as NativeSubmit from '@/lib/nativeSubmit'
import * as QuickRuntimes from '@/lib/quickRuntimes'
import * as RunTargetLib from '@/lib/runTarget'
import * as Shellwords from '@/lib/shellwords'
import * as BucketName from '@/lib/bucketName'
import * as ContentIdentity from '@/lib/contentIdentity'
import * as ApiLib from '@/lib/api'
import * as DistributionLib from '@/lib/distribution'
import * as RunPaths from '@/lib/runPaths'
import * as Builds from '@/lib/applets/builds'
import * as FileGroups from '@/lib/fileGroups'
import * as RunCrateLib from '@/lib/runCrate'
import * as TesLib from '@/lib/tes'
import * as Utils from '@/lib/utils'
import * as Workspaces from '@/lib/workspaces'
import * as JobsLib from '@/lib/jobs'
import * as VueUse from '@vueuse/core'
import * as TutorialFixtures from '@/lib/tutorial/fixtures/data'
import * as TutorialRun from '@/lib/tutorial/fixtures/run'
import { nodeInfo } from '@/composables/aruna/state'
import * as TutorialApi from '@/lib/tutorial/services/tutorialApi'
import * as TutorialJobClient from '@/lib/tutorial/services/tutorialJobClient'
import * as TutorialS3 from '@/lib/tutorial/services/tutorialS3'
import * as TutorialSteps from '@/lib/tutorial/steps/compute'
import * as TutorialSession from '@/lib/tutorial/session'
import { bindTutorialRouter, exitTutorial } from '@/lib/tutorial/session'

const GenericStub = defineComponent(() => () => h('div'))
const PassThroughStub = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
// A menu whose entries stand open, so a test can press them.
const MenuStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const SelectStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () =>
    h('select', {
      ...attrs,
      value: props.modelValue,
      onInput: (event: { target: { value: unknown } }) => emit('update:modelValue', String(event.target.value)),
    }),
})
const SwitchStub = defineComponent((_, { attrs }) => () => h('input', { ...attrs, type: 'checkbox' }))
const TextareaStub = defineComponent((_, { attrs }) => () => h('textarea', attrs))
const BadgeStub = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const NoticeStub = defineComponent({
  props: { tone: String, title: String },
  setup: (props, { attrs, slots }) => () =>
    h('div', { ...attrs, role: props.tone === 'error' ? 'alert' : 'status' }, [props.title, slots.default?.()]),
})
const PageHeaderStub = defineComponent({
  props: { title: String, description: String },
  setup: (props, { slots }) => () => h('header', [h('h1', props.title), h('p', props.description), slots.actions?.()]),
})
const TaskJsonPreviewStub = defineComponent({
  props: { title: String, task: { type: Object, required: true } },
  setup: (props) => () => h('section', [h('h2', props.title), h('pre', JSON.stringify(props.task, null, 2))]),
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
// Renders the stage labels the panel projects from the run state.
const StagesStub = defineComponent({
  props: { stages: { type: Array, default: () => [] } },
  setup: (props) => () =>
    h(
      'ul',
      (props.stages as Array<{ label: string; state: string }>).map((stage) => h('li', `${stage.label}:${stage.state}`)),
    ),
})
const TaskHeaderStub = defineComponent({
  props: { title: String, runId: String, state: String, description: String },
  setup: (props) => () => h('header', [h('h2', props.title), h('span', props.state), h('p', props.description)]),
})
const DialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', slots.default?.()) : null),
})
const DetailDialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () =>
    props.open ? h('div', [slots.header?.(), slots.default?.(), slots.footer?.()]) : null,
})
const PreviewStub = defineComponent({
  props: { bucket: String, objectKey: String, name: String },
  setup: (props) => () => h('section', `preview ${props.bucket}/${props.objectKey}`),
})
// The run panel opens the portal's file dialog, so the stub stands in for it.
const FileDialogStub = defineComponent({
  props: { open: Boolean, bucket: String, objectKey: String, tab: String },
  setup: (props) => () => (props.open ? h('section', `preview ${props.bucket}/${props.objectKey}`) : null),
})
const RouterLinkStub = defineComponent((_, { attrs, slots }) => () => h('a', attrs, slots.default?.()))
const icons = new Proxy({}, { get: () => GenericStub })

const currentUser = ref<{ id: string; name: string } | null>({ id: 'user-id', name: 'Ada Lovelace' })
const arunaModule = {
  useAruna: () => ({
    apiBaseUrl: ref('/api/v1'),
    authToken: ref('tutorial-token'),
    currentUser,
    myGroups: ref([]),
    sessionEpoch: ref(1),
    // The run page looks up its bucket holders; the tutorial answers for its own buckets.
    searchBuckets: (q: string, options: { groupId?: string } = {}) =>
      TutorialApi.tutorialApi('/search/buckets', { query: { q, group_id: options.groupId } }),
    metadataAtPath: async () => null,
    realm: ref({ id: 'realm-id', name: 'Test realm', shortName: 'Test realm' }),
    userInfo: ref(null),
    updateUserProfile: vi.fn(async () => undefined),
  }),
}
const authModule = { useAuth: () => ({ stage: ref('authenticated'), authPending: ref(false), signIn: vi.fn() }) }
const onboardingModule = {
  useOnboarding: () => ({
    isNewUser: computed(() => false),
    hasDone: () => false,
    markTutorialDone: vi.fn(async () => undefined),
    dismissOnboarding: vi.fn(async () => undefined),
  }),
}
const runTargetModule = {
  useRunTarget: () => ({
    target: ref('realm'),
    available: computed(() => false),
    local: computed(() => false),
    localClient: computed(() => null),
    compute: ref(null),
  }),
}

const url = (path: string) => new URL(`../${path}`, import.meta.url)

const Input = compileClientComponent(url('components/ui/Input.vue'), {
  vue: VueRuntime,
  '@/lib/utils': Utils,
  '@vueuse/core': VueUse,
})

const ui = {
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Input.vue': moduleDefault(Input),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/SearchableSelect.vue': moduleDefault(SelectStub),
  '@/components/compute/workflows/BucketField.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
  '@/components/ui/Textarea.vue': moduleDefault(TextareaStub),
  '@/components/ui/Badge.vue': moduleDefault(BadgeStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Skeleton.vue': moduleDefault(GenericStub),
  '@/components/ui/EmptyState.vue': moduleDefault(GenericStub),
  '@/components/ui/ErrorPanel.vue': moduleDefault(GenericStub),
  '@/components/ui/FilterChips.vue': moduleDefault(FilterChipsStub),
  '@/components/ui/RefreshButton.vue': moduleDefault(refreshButton()),
  '@/components/ui/Tooltip.vue': moduleDefault(PassThroughStub),
  '@/components/ui/ExternalLink.vue': moduleDefault(GenericStub),
  '@/components/ui/DocsLink.vue': moduleDefault(GenericStub),
  '@/components/ui/IconButton.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(MenuStub),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(MenuStub),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(MenuStub),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(MenuStub),
  '@/components/ui/NodeLabel.vue': moduleDefault(GenericStub),
  '@/components/ui/OptionToggle.vue': moduleDefault(FilterChipsStub),
  '@/components/dashboard/PageHeader.vue': moduleDefault(PageHeaderStub),
}

const cardModules = {
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ localNodeId: ref('node-1'), isLocalNode: () => true, displayName: (id: string) => id, targets: ref([]) }) },
  vue: VueRuntime,
  'vue-router': RouterRuntime,
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  ...ui,
  '@/composables/useCustomRun': CustomRun,
  '@/composables/useGroupSelection': { activeGroupId: ref('') },
  '@/lib/tes': TesLib,
  '@/lib/notebook/submit': { sessionRuntime: () => null },
  '@/lib/jobs': JobsLib,
  '@/lib/utils': Utils,
  '@/lib/runPaths': RunPaths,
  '@/lib/quickRuntimes': QuickRuntimes,
  '@/lib/shellwords': Shellwords,
  '@/lib/bucketName': BucketName,
  '@/lib/assistant/objectLinks': ObjectLinks,
  '@/lib/chunk-recovery': ChunkRecovery,
  '@/components/compute/ContainerFsTree.vue': moduleDefault(GenericStub),
  '@/components/compute/TesInputsEditor.vue': moduleDefault(GenericStub),
  '@/components/compute/TaskJsonPreview.vue': moduleDefault(TaskJsonPreviewStub),
  '@/components/compute/ScriptEditor.vue': moduleDefault(GenericStub),
  '@/components/compute/run/AiMark.vue': moduleDefault(GenericStub),
}
const runPart = (path: string) => moduleDefault(compileClientComponent(url(path), cardModules))
const withParts = {
  ...cardModules,
  '@/components/compute/run/RunSection.vue': runPart('components/compute/run/RunSection.vue'),
  '@/components/compute/run/RunTile.vue': runPart('components/compute/run/RunTile.vue'),
  '@/components/compute/run/AiMark.vue': runPart('components/compute/run/AiMark.vue'),
  '@/components/compute/run/PathChips.vue': runPart('components/compute/run/PathChips.vue'),
  '@/components/compute/run/RunBar.vue': runPart('components/compute/run/RunBar.vue'),
  '@/components/compute/run/DependenciesTab.vue': moduleDefault(GenericStub),
  '@/components/compute/run/ResultsHome.vue': moduleDefault(GenericStub),
  '@/components/groups/GroupSelect.vue': moduleDefault(SelectStub),
}
const card = (path: string) => moduleDefault(compileClientComponent(url(path), withParts))
const withFields = { ...withParts, '@/components/compute/run/ImageFields.vue': card('components/compute/run/ImageFields.vue') }
const ComputeGates = compileClientComponent(url('components/compute/ComputeGates.vue'), {
  vue: VueRuntime,
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  ...ui,
  '@/composables/useAruna': arunaModule,
  '@/composables/useAuth': authModule,
})
const RerunPrefillNote = compileClientComponent(url('components/compute/RerunPrefillNote.vue'), {
  vue: VueRuntime,
  ...ui,
})
const TesDataRefDialog = compileClientComponent(url('components/compute/TesDataRefDialog.vue'), {
  vue: VueRuntime,
  'vue-router': { RouterLink: RouterLinkStub },
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  ...ui,
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogClose.vue': moduleDefault(PassThroughStub),
  '@/components/ui/DialogContent.vue': moduleDefault(PassThroughStub),
  '@/components/ui/DialogDescription.vue': moduleDefault(PassThroughStub),
  '@/components/ui/DialogFooter.vue': moduleDefault(PassThroughStub),
  '@/components/ui/DialogHeader.vue': moduleDefault(PassThroughStub),
  '@/components/ui/DialogTitle.vue': moduleDefault(PassThroughStub),
  '@/components/data/ObjectBrowserPanel.vue': moduleDefault(GenericStub),
  '@/components/data/CreateCredentialDialog.vue': moduleDefault(GenericStub),
  '@/components/data/add/DatabasesTab.vue': moduleDefault(GenericStub),
  '@/components/data/BucketSearchBox.vue': moduleDefault(GenericStub),
  '@/components/compute/RemoteObjectPicker.vue': moduleDefault(GenericStub),
  '@/components/ui/NodeLabel.vue': moduleDefault(GenericStub),
  '@/components/compute/workflows/BucketChooser.vue': moduleDefault(GenericStub),
  '@/composables/useS3': S3,
  '@/composables/useAruna': arunaModule,
  '@/composables/useGroupSelection': { activeGroupId: ref('') },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ isLocalNode: () => true }) },
  '@/lib/tes': TesLib,
  '@/lib/notebook/submit': { sessionRuntime: () => null },
  '@/lib/utils': Utils,
  '@/lib/api': ApiLib,
  '@/lib/distribution': DistributionLib,
})
const RequestDialog = compileClientComponent(url('components/compute/run/RequestDialog.vue'), {
  vue: VueRuntime,
  ...ui,
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(PassThroughStub),
  '@/components/ui/DialogTitle.vue': moduleDefault(PassThroughStub),
  '@/components/ui/DialogDescription.vue': moduleDefault(PassThroughStub),
  '@/components/compute/TaskJsonPreview.vue': moduleDefault(TaskJsonPreviewStub),
  '@/composables/useCustomRun': CustomRun,
})
const ComputeSubmitView = compileClientComponent(url('views/ComputeSubmitView.vue'), {
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ groups: ref([]), writable: ref([{ group_id: 'g1' }]), canWrite: () => true }) },
  vue: VueRuntime,
  'vue-router': RouterRuntime,
  '@/lib/contentIdentity': ContentIdentity,
  '@/lib/api': ApiLib,
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  ...ui,
  '@/components/compute/run/RunBasics.vue': card('components/compute/run/RunBasics.vue'),
  '@/components/compute/run/ExecutorCard.vue': moduleDefault(compileClientComponent(url('components/compute/run/ExecutorCard.vue'), withFields)),
  '@/components/compute/run/ScriptCard.vue': card('components/compute/run/ScriptCard.vue'),
  '@/components/compute/run/FilesystemCard.vue': card('components/compute/run/FilesystemCard.vue'),
  '@/components/compute/run/ResourcesCard.vue': card('components/compute/run/ResourcesCard.vue'),
  '@/components/compute/run/PlacementCard.vue': card('components/compute/run/PlacementCard.vue'),
  '@/components/compute/run/RunFooter.vue': card('components/compute/run/RunFooter.vue'),
  '@/components/compute/run/RequestDialog.vue': moduleDefault(RequestDialog),
  '@/components/compute/run/ScriptPickerDialog.vue': moduleDefault(GenericStub),
  '@/components/compute/SaveRunDialog.vue': moduleDefault(GenericStub),
  '@/components/compute/run/SavedRunStart.vue': moduleDefault(GenericStub),
  '@/components/compute/TesDataRefDialog.vue': moduleDefault(TesDataRefDialog),
  '@/components/compute/ComputeGates.vue': moduleDefault(ComputeGates),
  '@/components/compute/RerunPrefillNote.vue': moduleDefault(RerunPrefillNote),
  '@/components/data/CreateCredentialDialog.vue': moduleDefault(GenericStub),
  '@/components/assistant/AskAiButton.vue': moduleDefault(GenericStub),
  '@/composables/useCustomRun': CustomRun,
  '@/composables/useDatabases': { useDatabases: () => ({ rows: ref([]), state: ref('ready'), ensure: () => {} }) },
  '@/composables/useTes': Tes,
  '@/composables/useAruna': arunaModule,
  '@/composables/useComputeDataView': { useComputeDataView: () => ref('tree') },
  '@/composables/useS3': S3,
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({
      nodes: ref([]),
      localNodeId: computed(() => nodeInfo.value?.node.peer_id ?? null),
      isTarget: () => true,
      isLocalNode: (id: string) => id === nodeInfo.value?.node.peer_id,
      nodeById: () => null,
      displayName: (id: string) => id,
    }),
  },
  '@/composables/useRealm': { useRealm: () => ({ realm: ref({ shortName: 'Test realm' }) }) },
  '@/composables/useRunTarget': runTargetModule,
  '@/composables/useAssistantRunForm': { provideRunFormBridge: () => {} },
  '@/lib/runFormBridge': { createRunFormBridge: () => ({}) },
  '@/lib/tes': TesLib,
  '@/lib/notebook/submit': { sessionRuntime: () => null },
  '@/lib/utils': Utils,
  '@/lib/workspaces': Workspaces,
  '@/lib/nativeSubmit': NativeSubmit,
  '@/lib/runTarget': RunTargetLib,
  '@/lib/distribution': DistributionLib,
  '@/lib/jobs': JobsLib,
})
const TaskDetailPanel = compileClientComponent(url('components/compute/TaskDetailPanel.vue'), {
  vue: VueRuntime,
  'vue-router': RouterRuntime,
  '@lucide/vue': icons,
  ...ui,
  '@/components/ui/DetailDialog.vue': moduleDefault(DetailDialogStub),
  '@/components/ui/DialogTitle.vue': moduleDefault(PassThroughStub),
  '@/components/ui/DialogDescription.vue': moduleDefault(PassThroughStub),
  '@/components/ui/IconTile.vue': moduleDefault(GenericStub),
  '@/components/ui/CopyButton.vue': moduleDefault(GenericStub),
  '@/components/ui/DetailList.vue': moduleDefault(
    compileClientComponent(url('components/ui/DetailList.vue'), { vue: VueRuntime }),
  ),
  '@/components/ui/CountedList.vue': moduleDefault(
    compileClientComponent(url('components/ui/CountedList.vue'), {
      vue: VueRuntime,
      '@/components/ui/Button.vue': moduleDefault(ButtonStub),
    }),
  ),
  '@/components/ui/DocsLink.vue': moduleDefault(GenericStub),
  '@/components/ui/Pagination.vue': moduleDefault(GenericStub),
  '@/components/jobs/JobPlacementFigure.vue': moduleDefault(GenericStub),
  '@/components/jobs/JobExecutionsTable.vue': moduleDefault(GenericStub),
  '@/components/jobs/JobKeyWait.vue': moduleDefault(GenericStub),
  '@/components/compute/RunLogDialog.vue': moduleDefault(GenericStub),
  '@/components/compute/TaskHeader.vue': moduleDefault(TaskHeaderStub),
  '@/components/compute/SaveRunDialog.vue': moduleDefault(GenericStub),
  '@/components/compute/RunDatasetForm.vue': moduleDefault(GenericStub),
  '@/components/assistant/AskAiButton.vue': moduleDefault(GenericStub),
  '@/components/onboarding/ClaimWatchStep.vue': moduleDefault(StagesStub),
  '@/components/preview/PreviewBody.vue': moduleDefault(PreviewStub),
  '@/components/data/FileDetailsDialog.vue': moduleDefault(FileDialogStub),
  '@/composables/useTes': Tes,
  '@/composables/useJobs': JobsComposable,
  '@/composables/useAruna': arunaModule,
  '@/composables/useS3': S3,
  '@/composables/useObjectPreview': ObjectPreview,
  '@/composables/useRefresh': RefreshComposable,
  '@/composables/useDeviceStatus': { useDeviceStatus: () => ({ deviceClient: ref(null) }) },
  '@/composables/s3/endpoints': { resolveObjectUrl: () => null },
  '@/lib/crateImport': { downloadCrateJson: () => undefined },
  '@/lib/deviceApi': { getLocalRunCrate: async () => null, requireDevice: () => ({}) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => id, targets: ref([]) }) },
  '@/components/ui/NodeLabel.vue': moduleDefault(GenericStub),
  '@/lib/assistant/objectLinks': ObjectLinks,
  '@/lib/chunk-recovery': ChunkRecovery,
  '@/lib/poll': Poll,
  '@/lib/quickRuntimes': QuickRuntimes,
  '@/lib/jobs': JobsLib,
  '@/lib/applets/builds': Builds,
  '@/lib/fileGroups': FileGroups,
  '@/lib/runCrate': RunCrateLib,
  '@/lib/tes': TesLib,
  '@/lib/notebook/submit': { sessionRuntime: () => null },
  '@/lib/utils': Utils,
})
const TutorialComputeView = compileClientComponent(url('views/TutorialComputeView.vue'), {
  vue: VueRuntime,
  'vue-router': RouterRuntime,
  ...ui,
  '@/views/ComputeSubmitView.vue': moduleDefault(ComputeSubmitView),
  '@/components/compute/TaskDetailPanel.vue': moduleDefault(TaskDetailPanel),
  '@/composables/useAruna': arunaModule,
  '@/composables/useCustomRun': CustomRun,
  '@/composables/useJobs': JobsComposable,
  '@/composables/useRealm': { useRealm: () => ({ realm: ref({ id: 'realm-id', shortName: 'Test realm' }) }) },
  '@/composables/useRunTarget': runTargetModule,
  '@/composables/useS3': S3,
  '@/composables/useTes': Tes,
  '@/composables/useOnboarding': onboardingModule,
  '@/lib/tutorial/fixtures/data': TutorialFixtures,
  '@/lib/tutorial/fixtures/run': TutorialRun,
  '@/lib/tutorial/services/tutorialApi': TutorialApi,
  '@/lib/tutorial/services/tutorialJobClient': TutorialJobClient,
  '@/lib/tutorial/services/tutorialS3': TutorialS3,
  '@/lib/tutorial/steps/compute': TutorialSteps,
  '@/lib/tutorial/session': TutorialSession,
})

const RouteStub = defineComponent(() => () => h('div', 'route'))
const Harness = defineComponent(() => () => h(RouterView))

export interface TutorialMount extends Mounted {
  router: Router
  fetchSpy: ReturnType<typeof vi.fn>
}

// A router navigation resolves after about thirty chained microtasks, so a
// couple of render flushes are not enough to see the route it lands on.
export async function settle() {
  for (let turn = 0; turn < 60; turn++) await Promise.resolve()
  await flush()
}

/** Mounts the tutorial route through a real router, with time under control. */
export async function mountTutorialCompute(path = '/app/tutorial/compute'): Promise<TutorialMount> {
  exitTutorial()
  const fetchSpy = vi.fn()
  vi.stubGlobal('fetch', fetchSpy)
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('document', { hidden: false, querySelectorAll: () => [] })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/app/tutorial/compute', name: 'tutorial-compute', component: TutorialComputeView as Component },
      { path: '/app/compute', name: 'compute', component: RouteStub },
      { path: '/app/compute/new', name: 'compute-new', component: RouteStub },
      { path: '/app/compute/:taskId', name: 'task', component: RouteStub },
      { path: '/app/jobs/:jobId', name: 'job', component: RouteStub },
      { path: '/app/runs/:jobId', name: 'run', component: RouteStub },
      { path: '/app/buckets/:bucketId', name: 'bucket', component: RouteStub },
      { path: '/app/datasets/:id', name: 'dataset', component: RouteStub },
      { path: '/app/buckets', name: 'buckets', component: RouteStub },
    ],
  })
  bindTutorialRouter(router)
  await router.push(path)
  await router.isReady()
  const mounted = await mountApp(Harness, { router })
  await flush()
  return { ...mounted, router, fetchSpy }
}
