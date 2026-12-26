import * as VueRuntime from 'vue'
import { computed, defineComponent, h, reactive, ref, watch, type Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  button,
  click,
  compileClientComponent,
  content,
  element,
  flush,
  moduleDefault,
  mountApp,
  typeValue,
  type HostNode,
  nodes,
} from '@/test/clientRender'
import * as Editor from '@/lib/crate/editor'
import * as ProfileSeed from '@/lib/crate/profileSeed'
import * as Issues from '@/lib/crate/issues'
import * as Paths from '@/lib/crate/paths'
import * as References from '@/lib/crate/references'
import * as LinkedPart from '@/lib/linkedPart'
import * as DataIdentity from '@/lib/crate/dataIdentity'
import * as Api from '@/lib/api'
import * as Emit from '@/lib/profiles/emit'
import * as Assignable from '@/lib/profiles/assignable'
import { contextTermsOf } from '@/lib/profiles/contextTerms'
import * as EditorTools from '@/lib/assistant/editorTools'
import { PROCESS_RUN_CRATE_PROFILE } from '@/lib/profiles/builtinProfiles'
import * as Utils from '@/lib/utils'
import * as GroupAdmin from '@/lib/groupAdmin'
import { runTool } from '@/test/aiTool'

const route = reactive<{ name: string; params: Record<string, string>; query: Record<string, string> }>({
  name: 'dataset-new',
  params: {},
  query: {},
})
const groups = ref([{ id: 'group-1', name: 'Research group' }])
const profiles = ref<Array<Record<string, unknown>>>([])
const currentUser = ref<{ id?: string; preferredProfileId?: string } | null>(null)
const saving = ref(false)
const apiBaseUrl = ref('https://api.example.test')
const authToken = ref('token')
const createMetadata = vi.fn()
const getMetadataItem = vi.fn()
const fetchRoCrateRaw = vi.fn()
let crateRevision: string | undefined
const replaceMetadataRoCrate = vi.fn()
const getGroup = vi.fn()
const grantPublicRead = vi.fn()
const loadProfileCrate = vi.fn(async () => ({}))
const refreshProfiles = vi.fn(async () => undefined)
const provideEditorBridge = vi.fn()
const routerPush = vi.fn(async (): Promise<unknown> => undefined)
let leaveGuard: (() => Promise<boolean>) | null = null
let updateGuard: (() => Promise<boolean>) | null = null

const previewResult = ref<Api.ProfileValidationPreviewResponse | null>(null)
const previewRunning = ref(false)
const previewWaiting = ref(false)
const previewError = ref<string | null>(null)
const previewUnavailable = ref(false)
const previewForbidden = ref(false)
const previewRejection = ref<unknown>(null)
const verify = vi.fn(async () => true)
const previewDebounced = vi.fn()
const previewNow = vi.fn()
const previewReset = vi.fn()

// One text property is enough to see a profile reach the form; whether it is
// required or recommended decides whether it also blocks the save.
function profileFixture(
  id: string,
  name: string,
  required: string[] = [],
  recommended: string[] = [],
): Record<string, unknown> {
  const propertyRule = (valueName: string, obligation: string) => ({
    id: valueName,
    label: valueName,
    description: '',
    kind: 'text',
    propertyUri: `http://schema.org/${valueName}`,
    valueName,
    obligation,
  })
  return {
    id,
    name,
    documentId: `doc-${id}`,
    managed: true,
    profileUri: `https://example.test/profiles/${id}`,
    propertyRules: [
      ...required.map((valueName) => propertyRule(valueName, 'MUST')),
      ...recommended.map((valueName) => propertyRule(valueName, 'SHOULD')),
    ],
    entityRules: [],
  }
}

function verdict(accepted: boolean): Api.ProfileValidationPreviewResponse {
  return {
    accepted,
    state: accepted ? 'valid' : 'invalid',
    profile_id: 'genomics',
    profile_iri: 'https://example.test/profiles/genomics',
    evaluator: 'craqle',
    findings: accepted
      ? []
      : [{
          code: 'constraint_violation',
          severity: 'violation',
          rule: 'http://www.w3.org/ns/shacl#minCount',
          message: 'A required value is missing.',
          completeness: 'complete',
        }],
    completeness: 'complete',
    structural_violations: [],
  }
}

// A dataset with a name, a description and a Person linked as its author.
function seeded(draft: Editor.CrateDraft): Editor.CrateDraft {
  const named = Editor.updateValue(draft, './', 'name', 0, 'Example dataset')
  const described = Editor.updateValue(named, './', 'description', 0, 'What it holds.')
  const person = Editor.addEntity(described, { type: 'Person', name: 'Ada Lovelace' })
  return Editor.addValue(person.draft, './', 'author', { kind: 'reference', value: person.entity.id })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

function namedCrate(name: string) {
  return Editor.toRoCrate(Editor.updateValue(Editor.newDraft(), './', 'name', 0, name))
}

const pathTaken = ref(false)
const pathChecking = ref(false)
const recheckPath = vi.fn(async () => true)

const EmptyStub = defineComponent(() => () => null)
const ButtonStub = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
// Keeps the route target inspectable: the harness records every prop it sets.
const RouterLinkStub = defineComponent({
  props: { to: { type: Object, required: true } },
  setup: (props, { attrs, slots }) => () => h('a', { ...attrs, to: props.to }, slots.default?.()),
})
const PageHeaderStub = defineComponent({
  props: { title: String },
  setup: (props, { slots }) => () =>
    h('header', [h('h1', props.title), slots.breadcrumbs?.(), slots.description?.(), slots.actions?.()]),
})
// The location dialog, reduced to what the view wires to the draft.
const LocationStub = defineComponent({
  props: {
    open: Boolean,
    draft: { type: Object, required: true },
    mode: { type: String, default: 'create' },
    groupOptions: { type: Array, default: () => [] },
    folder: { type: String, default: '' },
    slug: { type: String, default: '' },
    storage: { type: Object, default: null },
    groupLocation: { type: Object, default: null },
  },
  emits: ['update:open', 'update', 'folder', 'slug', 'create-group', 'storage'],
  setup(props, { emit }) {
    return () => props.open
      ? h('div', [
        h('p', `Location ${props.mode}`),
        h('p', `Storage ${props.storage?.bucket}/${props.storage?.prefix} default ${props.groupLocation?.bucket}`),
        h('input', { 'aria-label': 'Dataset path', value: Paths.joinPath(props.folder, props.slug) }),
        h('input', {
          'aria-label': 'Dataset slug',
          value: props.slug,
          onInput: (event: { target: { value: string } }) => emit('slug', event.target.value),
        }),
        h('button', { onClick: () => emit('folder', 'other') }, 'Pick other folder'),
        h('button', { onClick: () => emit('storage', { bucket: 'raw', prefix: ' shared/ ' }) }, 'Pick storage prefix'),
        h('button', { onClick: () => emit('update', { ...props.draft, visibility: 'public' }) }, 'Make public'),
        ...(props.groupOptions as Array<{ value: string; label: string }>).map((option) =>
          h('button', {
            onClick: () => emit('update', { ...props.draft, groupId: option.value }),
          }, `Move to ${option.label}`)),
      ])
      : null
  },
})
const BrowserStub = defineComponent({
  props: { draft: { type: Object, required: true } },
  setup: (props) => () => h('p', `Entities ${(props.draft as Editor.CrateDraft).entities.length}`),
})
const EditorStub = defineComponent({
  props: {
    draft: { type: Object, required: true },
    profiles: { type: Array, default: () => [] },
    profileId: { type: String, default: '' },
    issues: { type: Array, default: () => [] },
  },
  emits: ['update', 'profile'],
  setup(props, { emit }) {
    const nameIssues = () => (props.issues as Editor.LiveIssue[])
      .filter((issue) => issue.property === 'name')
      .map((issue) => issue.message)
    return () => h('div', [
      h('p', Editor.displayName(Editor.rootEntity(props.draft as Editor.CrateDraft))),
      h('p', `Name issues ${nameIssues().join(' | ')}`),
      h('p', `Document ${(props.draft as Editor.CrateDraft).documentId ?? 'none'}`),
      h('input', {
        'aria-label': 'Dataset name',
        value: Editor.entityName(Editor.rootEntity(props.draft as Editor.CrateDraft)),
        onInput: (event: { target: { value: string } }) => emit('update', Editor.setProperty(
          props.draft as Editor.CrateDraft,
          './',
          'name',
          event.target.value ? [{ kind: 'text', value: event.target.value }] : [],
        )),
      }),
      h('p', `Profiles ${(props.profiles as Array<{ label: string }>).map((profile) => profile.label).join(', ')}`),
      h('p', `Declared ${props.profileId || 'none'}`),
      h('p', `Rows ${Object.keys(Editor.rootEntity(props.draft as Editor.CrateDraft)?.properties ?? {}).sort().join(' ')}.`),
      ...(props.profiles as Array<{ value: string; label: string }>).map((profile) =>
        h('button', { onClick: () => emit('profile', profile.value) }, `Choose ${profile.label}`)),
      h('button', { onClick: () => emit('profile', '') }, 'Choose no profile'),
      h('button', { onClick: () => emit('update', seeded(props.draft as Editor.CrateDraft)) }, 'Seed dataset'),
      h('button', {
        onClick: () => emit('update', Editor.setProperty(props.draft as Editor.CrateDraft, './', 'license', [
          { kind: 'url', value: 'https://creativecommons.org/licenses/by/4.0/' },
        ])),
      }, 'License dataset'),
    ])
  },
})
const GraphStub = defineComponent(() => () => h('p', 'Graph pane'))
// The JSON-LD pane, reduced to an edit and one applied crate that renames the dataset.
const JsonStub = defineComponent({
  emits: ['apply', 'changed'],
  setup: (_, { emit, expose }) => {
    const apply = () => {
      emit('apply', {
        '@context': 'https://w3id.org/ro/crate/1.2/context',
        '@graph': [
          { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' } },
          { '@id': './', '@type': 'Dataset', name: 'Edited as JSON' },
        ],
      })
      return true
    }
    expose({ apply })
    return () => h('div', [
      h('button', { onClick: () => emit('changed', true) }, 'Edit JSON'),
      h('button', { onClick: apply }, 'Apply JSON'),
    ])
  },
})
const JsonConfirmStub = defineComponent({
  props: { open: Boolean },
  emits: ['answer'],
  setup: (props, { emit }) => () => props.open
    ? h('div', ['Apply JSON-LD changes', ...(['apply', 'discard', 'cancel'] as const)
      .map((choice) => h('button', { onClick: () => emit('answer', choice) }, `Answer ${choice}`))])
    : null,
})
const DrawerStub = defineComponent({
  props: {
    issues: { type: Array, default: () => [] },
    nodeIssues: { type: Array, default: () => [] },
  },
  emits: ['next'],
  setup: (props, { emit, slots }) => () => h('div', [
    slots.check?.(),
    slots.default?.(),
    h('button', { onClick: () => emit('next') }, 'Next issue'),
    h('p', `Drawer issues ${(props.issues as unknown[]).length}`),
    h('p', `Drawer says ${(props.issues as Array<{ message: string }>).map((issue) => issue.message).join(' | ')}`),
    h('p', `Node issues ${(props.nodeIssues as Array<{ message: string }>).map((issue) => issue.message).join(', ')}`),
  ]),
})
// The import dialog, reduced to handing the view one parsed crate.
const importDraft = ref<Editor.CrateDraft | null>(null)
const ImportStub = defineComponent({
  emits: ['imported', 'update:open'],
  setup: (_, { emit }) => () => h('button', {
    onClick: () => importDraft.value && emit('imported', importDraft.value),
  }, 'Import crate'),
})
const WithdrawStub = defineComponent({
  props: { documentId: { type: String, default: '' } },
  setup: (props) => () => h('p', `Administration ${props.documentId}`),
})
const NodeCheckStub = defineComponent({
  props: {
    profileName: { type: String, default: '' },
    profileLoading: Boolean,
    profileError: { type: String, default: '' },
  },
  emits: ['retry-profile'],
  setup: (props, { emit }) => () => h('div', [
    h('p', `Checking ${props.profileName || 'no profile'}${props.profileLoading ? ', loading its rules' : ''}`),
    h('p', `Rules ${props.profileError || 'fine'}`),
    h('button', { onClick: () => emit('retry-profile') }, 'Retry profile rules'),
  ]),
})
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', {
    ...attrs,
    value: props.modelValue,
    onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value),
  }),
})
const NoticeStub = defineComponent({
  props: { title: { type: String, default: '' } },
  setup: (props, { slots }) => () => h('div', [props.title, slots.default?.()]),
})

const DiscardStub = defineComponent({
  props: { open: Boolean },
  emits: ['keep', 'discard'],
  setup: (props, { emit }) => () => props.open
    ? h('div', [
        h('span', 'Discard draft'),
        h('button', { onClick: () => emit('keep') }, 'Keep editing'),
        h('button', { onClick: () => emit('discard') }, 'Discard draft'),
      ])
    : null,
})
const DatasetEditorView = compileClientComponent(new URL('./DatasetEditorView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': {
    RouterLink: RouterLinkStub,
    useRoute: () => route,
    useRouter: () => ({ push: routerPush }),
    onBeforeRouteLeave: (guard: () => Promise<boolean>) => { leaveGuard = guard },
    onBeforeRouteUpdate: (guard: () => Promise<boolean>) => { updateGuard = guard },
  },
  '@lucide/vue': new Proxy({}, { get: () => EmptyStub }),
  '@/components/dashboard/PageHeader.vue': moduleDefault(PageHeaderStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(EmptyStub),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(EmptyStub),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(EmptyStub),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(EmptyStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Skeleton.vue': moduleDefault(EmptyStub),
  '@/components/ui/Spinner.vue': moduleDefault(EmptyStub),
  '@/components/ui/ErrorPanel.vue': moduleDefault(EmptyStub),
  '@/components/ui/DiscardDraftConfirm.vue': moduleDefault(DiscardStub),
  '@/components/groups/CreateGroupDialog.vue': moduleDefault(EmptyStub),
  '@/components/metadata/ImportCrateDialog.vue': moduleDefault(ImportStub),
  '@/components/metadata/editor/DatasetLocationDialog.vue': moduleDefault(LocationStub),
  '@/components/metadata/editor/EntityBrowser.vue': moduleDefault(BrowserStub),
  '@/components/metadata/editor/EntityEditor.vue': moduleDefault(EditorStub),
  '@/components/metadata/CrateGraph.vue': moduleDefault(GraphStub),
  '@/components/metadata/editor/IssueDrawer.vue': moduleDefault(DrawerStub),
  '@/components/metadata/editor/JsonLdPane.vue': moduleDefault(JsonStub),
  '@/components/metadata/editor/JsonLdConfirm.vue': moduleDefault(JsonConfirmStub),
  '@/components/metadata/editor/NodeCheckPanel.vue': moduleDefault(NodeCheckStub),
  '@/components/metadata/PidWithdraw.vue': moduleDefault(WithdrawStub),
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ groups: ref([]), writable: ref([{ group_id: 'g1' }]), canWrite: () => true }) },
  '@/composables/useAruna': {
    profileReferenceIri: (profile: { profileUri?: string }) => profile?.profileUri,
    useAruna: () => ({
      groups,
      profiles,
      currentUser,
      createMetadata,
      getMetadataItem,
      fetchRevisedCrate: async (id: string) => ({ rocrate: await fetchRoCrateRaw(id), revision: crateRevision }),
      loadProfileCrate,
      refreshProfiles,
      replaceMetadataRoCrate,
      saving,
      apiBaseUrl,
      authToken,
    }),
  },
  '@/composables/useGroupSelection': {
    useGroupSelection: (selected: Ref<string>) => {
      watch(groups, (available) => {
        if (!selected.value && available.length) selected.value = available[0].id
      }, { immediate: true })
      return {}
    },
  },
  '@/composables/usePathPrefixes': {
    usePathPrefixes: () => ({
      options: computed(() => [{ value: 'datasets', label: 'datasets/' }, { value: '', label: 'Group root' }]),
      preselected: computed(() => 'datasets'),
      documentPaths: computed(() => ['datasets/one']),
      grants: computed(() => []),
      loading: ref(false),
      more: ref(false),
      loadingMore: ref(false),
      loadMore: async () => {},
    }),
  },
  '@/composables/usePathTaken': {
    usePathTaken: () => ({ taken: pathTaken, checking: pathChecking, recheck: recheckPath }),
  },
  '@/composables/useProfilePreview': {
    useProfilePreview: () => ({
      result: previewResult,
      running: previewRunning,
      waiting: previewWaiting,
      error: previewError,
      unavailable: previewUnavailable,
      forbidden: previewForbidden,
      rejection: previewRejection,
      preview: previewDebounced,
      previewNow,
      reset: previewReset,
      verify,
    }),
  },
  '@/composables/aruna/groups': { getGroup },
  '@/composables/usePublicRead': { grantPublicRead },
  '@/lib/groupAdmin': GroupAdmin,
  '@/composables/useDeviceStatus': { useDeviceStatus: () => ({ deviceClient: ref(null) }) },
  '@/components/assistant/AskAiButton.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props) => () => h('button', props.label) })),
  '@/composables/useAssistantEditor': { provideEditorBridge },
  '@/lib/assistant/editorTools': EditorTools,
  '@/lib/desktop': { isDesktop: () => false },
  '@/lib/deviceApi': { previewDeviceDraft: vi.fn(), requireDevice: vi.fn() },
  '@/lib/api': Api,
  '@/lib/utils': Utils,
  '@/lib/profiles/emit': Emit,
  '@/lib/profiles/assignable': Assignable,
  '@/lib/profiles/vocabulary': { loadVocabIndex: () => Promise.resolve(null) },
  '@/lib/crate/editor': Editor,
  '@/lib/crate/profileSeed': ProfileSeed,
  '@/lib/crate/issues': Issues,
  '@/lib/crate/paths': Paths,
  '@/lib/crate/dataIdentity': DataIdentity,
  '@/lib/crate/references': References,
  '@/lib/linkedPart': LinkedPart,
})

// An accepted verdict that still names two files not everyone can read.
function restrictedVerdict(): Api.ProfileValidationPreviewResponse {
  return {
    accepted: true,
    state: 'valid',
    evaluator: 'craqle',
    findings: [],
    completeness: 'complete',
    structural_violations: [],
    restricted_files_complete: true,
    restricted_files: [
      {
        entity_id: 'raw/reads.fastq',
        group_id: 'group-1',
        permission_path: '/realm-1/g/group-1/data/node-1/bucket-a/raw/reads.fastq',
        bucket: 'bucket-a',
        key: 'raw/reads.fastq',
      },
      { entity_id: '#notes' },
    ],
  }
}

async function name(root: Parameters<typeof content>[0], value = 'Draft') {
  await typeValue(element(root, (node) => node.props['aria-label'] === 'Dataset name'), value)
}

async function openLocation(root: Parameters<typeof content>[0]) {
  await click(button(root, 'Change'))
}

function drawerCount(root: Parameters<typeof content>[0]): number {
  return Number(/Drawer issues (\d+)/.exec(content(root))?.[1] ?? -1)
}

function drawerSays(root: Parameters<typeof content>[0]): string {
  return /Drawer says (.*?)Node issues/.exec(content(root))?.[1] ?? ''
}

beforeEach(() => {
  route.name = 'dataset-new'
  route.params = {}
  groups.value = [{ id: 'group-1', name: 'Research group' }]
  profiles.value = []
  currentUser.value = null
  createMetadata.mockReset().mockResolvedValue({ document_id: 'dataset-1' })
  replaceMetadataRoCrate.mockReset().mockResolvedValue({ document_id: 'dataset-1' })
  getMetadataItem.mockReset().mockResolvedValue({
    document_id: 'dataset-1',
    group_id: 'group-1',
    document_path: 'datasets/existing',
    public: false,
  })
  fetchRoCrateRaw.mockReset().mockResolvedValue(Editor.toRoCrate(seeded(Editor.newDraft())))
  crateRevision = undefined
  verify.mockReset().mockResolvedValue(true)
  getGroup.mockReset().mockResolvedValue({ group_id: 'group-1', realm_id: 'realm-1', display_name: 'Research group', roles: [] })
  grantPublicRead.mockReset().mockResolvedValue({ granted: [], unresolved: [] })
  loadProfileCrate.mockReset().mockResolvedValue({})
  route.query = {}
  previewDebounced.mockClear()
  previewNow.mockClear()
  previewReset.mockClear()
  pathTaken.value = false
  pathChecking.value = false
  recheckPath.mockReset().mockResolvedValue(true)
  routerPush.mockClear()
  previewResult.value = null
  previewRejection.value = null
  previewRunning.value = false
  previewWaiting.value = false
  previewError.value = null
  previewUnavailable.value = false
  previewForbidden.value = false
  importDraft.value = null
  leaveGuard = null
  updateGuard = null
})

describe('DatasetEditorView', () => {
  it('opens a new dataset in the editor', async () => {
    const mounted = await mountApp(DatasetEditorView)

    expect(content(mounted.root)).toContain('Entities 1')
    await click(button(mounted.root, 'Seed dataset'))
    await name(mounted.root, 'Reads 2026')

    expect(content(mounted.root)).toContain('Research group')
    expect(content(mounted.root)).toContain('datasets/')
    expect(content(mounted.root)).toContain('reads-2026')
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(false)
    mounted.app.unmount()
  })

  it('starts a new dataset with the bucket root a create link names as its linked part', async () => {
    route.query = { part: 'arn:aruna:r1:n1:s3/lab/', partName: 'lab' }
    const mounted = await mountApp(DatasetEditorView)

    expect(content(mounted.root)).toContain('Entities 2')
    mounted.app.unmount()
  })

  it('summarises the group, the path and the visibility', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await name(mounted.root, 'Reads 2026')

    const link = element(mounted.root, (node) => node.tag === 'a')
    expect(link.props.to).toEqual({ name: 'group', params: { id: 'group-1' } })
    expect(content(link)).toBe('Research group')
    expect(content(mounted.root)).toContain('datasets/reads-2026')
    expect(content(mounted.root)).toContain('VisibilityGroup only')

    await click(button(mounted.root, 'Change'))
    expect(content(mounted.root)).toContain('Location create')
    mounted.app.unmount()
  })

  it('refuses a path the group already uses', async () => {
    pathTaken.value = true
    const mounted = await mountApp(DatasetEditorView)
    await name(mounted.root, 'Reads 2026')

    expect(content(mounted.root)).toContain('already in use')
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(true)
    mounted.app.unmount()
  })

  it('creates nothing while the path is still being checked', async () => {
    pathChecking.value = true
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    expect(createMetadata).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Checking the path')

    pathChecking.value = false
    await flush()
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(false)
    mounted.app.unmount()
  })

  it('creates nothing at a path that turns out used while the draft is validated', async () => {
    const pending = deferred<boolean>()
    verify.mockReturnValue(pending.promise)
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    pathTaken.value = true
    pending.resolve(true)
    await flush()

    expect(createMetadata).not.toHaveBeenCalled()
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(true)
    mounted.app.unmount()
  })

  it('asks for the path once more before the first create', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    recheckPath.mockResolvedValueOnce(false)
    await click(button(mounted.root, 'Create dataset'))
    expect(createMetadata).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('The dataset may already exist.')

    recheckPath.mockImplementationOnce(async () => (pathTaken.value = true))
    await click(button(mounted.root, 'Create dataset'))
    expect(createMetadata).not.toHaveBeenCalled()
    expect(drawerSays(mounted.root)).toContain('Dataset exists at datasets/example-dataset.')
    mounted.app.unmount()
  })

  it('looks for the dataset before it repeats a create that got no answer', async () => {
    createMetadata.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    expect(content(mounted.root)).toContain('Failed to fetch')

    // Still no answer: whether the first create arrived stays unknown.
    recheckPath.mockResolvedValueOnce(false)
    await click(button(mounted.root, 'Create dataset'))
    expect(createMetadata).toHaveBeenCalledTimes(1)
    expect(content(mounted.root)).toContain('The dataset may already exist.')

    recheckPath.mockImplementationOnce(async () => (pathTaken.value = true))
    await click(button(mounted.root, 'Create dataset'))
    expect(createMetadata).toHaveBeenCalledTimes(1)
    expect(drawerSays(mounted.root)).toContain('Dataset exists at datasets/example-dataset.')
    mounted.app.unmount()
  })

  it('creates again once the node knows no dataset at the path', async () => {
    createMetadata.mockRejectedValueOnce(new Api.ApiError(504, 'Gateway timeout'))
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await click(button(mounted.root, 'Create dataset'))

    expect(recheckPath).toHaveBeenCalledTimes(2)
    expect(createMetadata).toHaveBeenCalledTimes(2)
    mounted.app.unmount()
  })

  it('marks a taken path on the name', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await name(mounted.root, 'Reads 2026')
    const before = drawerCount(mounted.root)

    pathTaken.value = true
    await flush()

    expect(content(mounted.root)).toContain(
      'Dataset exists at datasets/reads-2026. Rename or move your draft.',
    )
    expect(drawerCount(mounted.root)).toBe(before + 1)
    mounted.app.unmount()
  })

  it('keeps the admin card out of a new dataset', async () => {
    const mounted = await mountApp(DatasetEditorView)
    expect(content(mounted.root)).not.toContain('Administration')

    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    await flush()

    expect(content(mounted.root)).toContain('Administration dataset-1')
    mounted.app.unmount()
  })

  it('opens the location dialog from the header', async () => {
    const mounted = await mountApp(DatasetEditorView)
    expect(content(mounted.root)).not.toContain('Location create')

    await openLocation(mounted.root)

    expect(content(mounted.root)).toContain('Location create')
    mounted.app.unmount()
  })

  it('offers the dialog when no group is chosen yet', async () => {
    groups.value = []
    const mounted = await mountApp(DatasetEditorView)
    await name(mounted.root, 'Reads')

    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(true)
    await click(button(mounted.root, 'Choose a group'))

    expect(content(mounted.root)).toContain('Location create')
    mounted.app.unmount()
  })

  it('takes the group the dialog reports', async () => {
    groups.value = [{ id: 'group-1', name: 'Research group' }, { id: 'group-2', name: 'Second group' }]
    const mounted = await mountApp(DatasetEditorView)
    await openLocation(mounted.root)

    await click(button(mounted.root, 'Move to Second group'))
    await click(button(mounted.root, 'Seed dataset'))
    await name(mounted.root, 'Reads')
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    expect(createMetadata.mock.calls[0][0]).toMatchObject({ group_id: 'group-2' })
    mounted.app.unmount()
  })

  it('leaves the storage location to the node by default', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    expect(createMetadata.mock.calls[0][0]).not.toHaveProperty('storage_location')
    mounted.app.unmount()
  })

  it('sends a chosen storage location', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await openLocation(mounted.root)
    await click(button(mounted.root, 'Pick storage prefix'))
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    expect(createMetadata.mock.calls[0][0]).toMatchObject({
      storage_location: { bucket: 'raw', prefix: 'shared/' },
    })
    mounted.app.unmount()
  })

  it('prefills the group default and sends nothing while it is unchanged', async () => {
    getGroup.mockResolvedValue({
      group_id: 'group-1', realm_id: 'realm-1', display_name: 'Research group', roles: [],
      dataset_location: { bucket: 'lab', prefix: 'projects/' },
    })
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    await openLocation(mounted.root)

    expect(content(mounted.root)).toContain('Storage lab/projects/ default lab')
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()
    expect(createMetadata.mock.calls[0][0]).not.toHaveProperty('storage_location')
    mounted.app.unmount()
  })

  it('derives the path from the name until the slug is edited', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await openLocation(mounted.root)
    const path = () => element(mounted.root, (node) => node.props['aria-label'] === 'Dataset path')
    const slug = () => element(mounted.root, (node) => node.props['aria-label'] === 'Dataset slug')

    await name(mounted.root, 'Reads 2026')
    expect(path().props.value).toBe('datasets/reads-2026')

    await typeValue(slug(), 'my-reads')
    await name(mounted.root, 'Reads 2027')
    expect(path().props.value).toBe('datasets/my-reads')

    // A picked folder survives later name edits; a cleared slug follows the name again.
    await click(button(mounted.root, 'Pick other folder'))
    await typeValue(slug(), '')
    await name(mounted.root, 'Reads 2028')
    expect(path().props.value).toBe('other/reads-2028')
    mounted.app.unmount()
  })

  it('keeps a slash in the dataset name inside one path segment', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await openLocation(mounted.root)
    const path = () => element(mounted.root, (node) => node.props['aria-label'] === 'Dataset path')

    await name(mounted.root, 'RNA/DNA')
    expect(path().props.value).toBe('datasets/rna-dna')
    mounted.app.unmount()
  })

  it('initializes a new draft from the preferred profile', async () => {
    profiles.value = [{
      id: 'genomics',
      name: 'Genomics',
      managed: true,
      profileUri: 'https://example.test/profiles/genomics',
      propertyRules: [{
        id: 'identifier',
        label: 'Identifier',
        description: '',
        kind: 'text',
        propertyUri: 'http://schema.org/identifier',
        valueName: 'identifier',
        obligation: 'SHOULD',
      }],
      entityRules: [],
    }]
    currentUser.value = { preferredProfileId: 'genomics' }
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    const graph = createMetadata.mock.calls[0][0].rocrate['@graph'] as Array<Record<string, unknown>>
    const root = graph.find((entity) => entity['@id'] === './')
    expect(root).toMatchObject({ conformsTo: { '@id': 'https://example.test/profiles/genomics' } })
    // The seeded identifier row stays empty, so it must not reach the crate.
    expect(root).not.toHaveProperty('identifier')
    mounted.app.unmount()
  })

  it('clears a chosen profile again', async () => {
    profiles.value = [{
      id: 'genomics',
      name: 'Genomics',
      managed: true,
      profileUri: 'https://example.test/profiles/genomics',
      propertyRules: [{
        id: 'identifier',
        label: 'Identifier',
        description: '',
        kind: 'text',
        propertyUri: 'http://schema.org/identifier',
        valueName: 'identifier',
        obligation: 'MUST',
      }],
      entityRules: [],
    }]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Choose Genomics'))
    await click(button(mounted.root, 'Choose no profile'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    const graph = createMetadata.mock.calls[0][0].rocrate['@graph'] as Array<Record<string, unknown>>
    expect(graph.find((entity) => entity['@id'] === './')).not.toHaveProperty('conformsTo')
    expect(content(mounted.root)).toContain('Declared none')
    mounted.app.unmount()
  })

  it('leaves neither profile behind after switching and clearing', async () => {
    const oldProfile = 'https://example.test/profiles/old'
    const newProfile = 'https://example.test/profiles/new'
    profiles.value = [
      { id: 'old', name: 'Old', managed: true, profileUri: oldProfile, propertyRules: [], entityRules: [] },
      { id: 'new', name: 'New', managed: true, profileUri: newProfile, propertyRules: [], entityRules: [] },
    ]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Choose Old'))
    await click(button(mounted.root, 'Choose New'))
    await click(button(mounted.root, 'Choose no profile'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    const graph = createMetadata.mock.calls[0][0].rocrate['@graph'] as Array<Record<string, unknown>>
    expect(JSON.stringify(graph)).not.toContain(oldProfile)
    expect(JSON.stringify(graph)).not.toContain(newProfile)
    mounted.app.unmount()
  })

  it('keeps the preferred profile away after an explicit clear', async () => {
    profiles.value = [{
      id: 'genomics',
      name: 'Genomics',
      managed: true,
      profileUri: 'https://example.test/profiles/genomics',
      propertyRules: [],
      entityRules: [],
    }]
    currentUser.value = { preferredProfileId: 'genomics' }
    const mounted = await mountApp(DatasetEditorView)
    expect(content(mounted.root)).toContain('Declared genomics')

    await click(button(mounted.root, 'Choose no profile'))
    profiles.value = [...profiles.value]
    await flush()

    expect(content(mounted.root)).toContain('Declared none')
    mounted.app.unmount()
  })

  it('clears a stored profile while editing', async () => {
    const spec = 'https://w3id.org/ro/crate/1.1'
    const stored = 'https://example.test/profiles/old'
    profiles.value = [
      { id: 'old', name: 'Old', managed: true, profileUri: stored, propertyRules: [], entityRules: [] },
    ]
    const existing = Editor.setProperty(seeded(Editor.newDraft()), './', 'conformsTo', [spec, stored].map((value) => ({
      kind: 'reference' as const,
      value,
    })))
    fetchRoCrateRaw.mockResolvedValue(Editor.toRoCrate(existing))
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    expect(content(mounted.root)).toContain('Declared old')

    await click(button(mounted.root, 'Choose no profile'))
    expect(content(mounted.root)).toContain('Declared none')
    await click(button(mounted.root, 'Save changes'))
    await flush()

    const saved = replaceMetadataRoCrate.mock.calls[0][1].rocrate['@graph'] as Array<Record<string, unknown>>
    expect(saved.find((entity) => entity['@id'] === './')?.conformsTo).toEqual({ '@id': spec })
    mounted.app.unmount()
  })

  it('clears a stored profile declared by its legacy graph address', async () => {
    const legacy = 'https://w3id.org/aruna/doc-old'
    profiles.value = [
      {
        id: 'old',
        name: 'Old',
        managed: true,
        profileUri: 'https://w3id.org/aruna/profile/doc-old',
        graphIri: legacy,
        propertyRules: [],
        entityRules: [],
      },
    ]
    const existing = Editor.setProperty(seeded(Editor.newDraft()), './', 'conformsTo', [
      { kind: 'reference', value: legacy },
    ])
    fetchRoCrateRaw.mockResolvedValue(Editor.toRoCrate(existing))
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    expect(content(mounted.root)).toContain('Declared old')

    await click(button(mounted.root, 'Choose no profile'))
    expect(content(mounted.root)).toContain('Declared none')
    await click(button(mounted.root, 'Save changes'))
    await flush()

    const saved = replaceMetadataRoCrate.mock.calls[0][1].rocrate['@graph'] as Array<Record<string, unknown>>
    expect(saved.find((entity) => entity['@id'] === './')).not.toHaveProperty('conformsTo')
    mounted.app.unmount()
  })

  it('excludes private profiles from the conformance picker', async () => {
    profiles.value = [
      { id: 'private', name: 'Private profile', managed: false },
      { id: 'public', name: 'Public profile', managed: true },
      { id: 'built-in', name: 'Built-in profile', managed: false, builtIn: true },
    ]
    const mounted = await mountApp(DatasetEditorView)
    const rendered = content(mounted.root)

    expect(rendered).toContain('Public profile')
    expect(rendered).toContain('Built-in profile')
    expect(rendered).not.toContain('Private profile')
    mounted.app.unmount()
  })

  describe('with two profiles of one path name', () => {
    const foreignIri = 'https://example.test/profiles/doc-a'
    const ownIri = 'https://example.test/profiles/doc-b'
    beforeEach(() => {
      profiles.value = [
        { ...profileFixture('genomics', 'Foreign genomics', ['identifier']), documentId: 'doc-a', groupId: 'group-9', profileUri: foreignIri },
        { ...profileFixture('genomics', 'Own genomics', [], ['keywords']), documentId: 'doc-b', groupId: 'group-1', profileUri: ownIri },
      ]
    })

    it('declares the chosen one and its rules', async () => {
      const mounted = await mountApp(DatasetEditorView)
      await click(button(mounted.root, 'Seed dataset'))
      await click(button(mounted.root, 'Choose Own genomics'))
      expect(drawerSays(mounted.root)).not.toContain('Foreign genomics')
      await click(button(mounted.root, 'Create dataset'))
      await flush()

      const graph = createMetadata.mock.calls[0][0].rocrate['@graph'] as Array<Record<string, unknown>>
      expect(graph.find((entity) => entity['@id'] === './')?.conformsTo).toEqual({ '@id': ownIri })
      mounted.app.unmount()
    })

    it('checks a stored dataset by the one it declares and can remove it', async () => {
      fetchRoCrateRaw.mockResolvedValue(Editor.toRoCrate(Editor.setProperty(seeded(Editor.newDraft()), './', 'conformsTo', [
        { kind: 'reference', value: ownIri },
      ])))
      route.name = 'dataset-edit'
      route.params = { id: 'dataset-1' }
      const mounted = await mountApp(DatasetEditorView)
      await flush()
      expect(drawerSays(mounted.root)).not.toContain('Foreign genomics')

      await click(button(mounted.root, 'Choose no profile'))
      await click(button(mounted.root, 'Save changes'))
      await flush()
      expect(JSON.stringify(replaceMetadataRoCrate.mock.calls[0][1].rocrate)).not.toContain(ownIri)
      mounted.app.unmount()
    })

    it('gives the assistant an id for each of them', async () => {
      const mounted = await mountApp(DatasetEditorView)
      const bridge = provideEditorBridge.mock.lastCall![0] as EditorTools.EditorBridge
      const own = bridge.profiles().find((profile) => profile.name === 'Own genomics')!
      const applied = await bridge.applyProfile(own.id) as EditorTools.AppliedProfile
      expect(applied).toMatchObject({ document_id: 'doc-b', name: 'Own genomics' })
      const read = await bridge.readProfile(bridge.summary().profileId) as EditorTools.ProfileDetails
      expect(read).toMatchObject({ document_id: 'doc-b' })
      // The ids it gets back name the same profile in its next call.
      expect([applied.profile_id, read.id]).toEqual([own.id, own.id])
      mounted.app.unmount()
    })
  })

  it('validates the draft before it writes anything', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    expect(verify).toHaveBeenCalledTimes(1)
    const payload = createMetadata.mock.calls[0][0]
    expect(payload).toMatchObject({ group_id: 'group-1', path: 'datasets/example-dataset', public: false })
    const graph = payload.rocrate['@graph'] as Array<Record<string, unknown>>
    expect(graph.find((entity) => entity['@id'] === './')).toMatchObject({
      name: 'Example dataset',
      author: { '@id': '#ada-lovelace' },
    })
    expect(graph.find((entity) => entity['@id'] === '#ada-lovelace')).toMatchObject({ '@type': 'Person' })
    expect(routerPush).toHaveBeenCalledWith({ name: 'dataset', params: { id: 'dataset-1' } })
    mounted.app.unmount()
  })

  it('locks the draft while it saves, so no edit is dropped by the save', async () => {
    let answer: (value: unknown) => void = () => {}
    createMetadata.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    expect(createMetadata).toHaveBeenCalledTimes(1)
    expect(element(mounted.root, (node) => node.tag === 'fieldset').props.disabled).toBe(true)
    await name(mounted.root, 'Typed while saving')
    expect(content(mounted.root)).not.toContain('Typed while saving')
    answer({ document_id: 'dataset-1' })
    await flush()

    expect(createMetadata.mock.calls[0][0].rocrate['@graph'].find((entity: Record<string, unknown>) => entity['@id'] === './')).toMatchObject({ name: 'Example dataset' })
    expect(routerPush).toHaveBeenCalledWith({ name: 'dataset', params: { id: 'dataset-1' } })
    mounted.app.unmount()
  })

  it('opens the dataset it made instead of making a second one', async () => {
    routerPush.mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'))
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    routerPush.mockResolvedValueOnce({ type: 8, message: 'aborted' })
    await click(button(mounted.root, 'Create dataset'))
    expect(createMetadata).toHaveBeenCalledTimes(1)
    expect(routerPush.mock.calls).toEqual([[{ name: 'dataset', params: { id: 'dataset-1' } }], [{ name: 'dataset', params: { id: 'dataset-1' } }]])

    await name(mounted.root, 'Typed later')
    await click(button(mounted.root, 'Create dataset'))
    expect(createMetadata).toHaveBeenCalledTimes(1)
    expect(routerPush).toHaveBeenCalledTimes(2)
    expect(content(mounted.root)).toContain('Saved. Newer edits remain unsaved.')
    mounted.app.unmount()
  })

  it('hands a refused write to the drawer with its code', async () => {
    createMetadata.mockRejectedValue(new Api.ApiError(400, 'Bad request', 'Bad request', { error: 'Bad request' }))
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    expect(content(mounted.root)).toContain('Node issues Bad request')
    expect(routerPush).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('shows a refused preview in the drawer', async () => {
    previewRejection.value = new Api.ApiError(400, 'Bad request', 'Bad request', {
      violations: [{ code: 'missing_root', message: 'No root dataset.' }],
    })
    const mounted = await mountApp(DatasetEditorView)

    expect(content(mounted.root)).toContain('Node issues No root dataset.')
    mounted.app.unmount()
  })

  it('writes nothing when the node rejects the draft', async () => {
    verify.mockResolvedValue(false)
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    expect(verify).toHaveBeenCalledTimes(1)
    expect(createMetadata).not.toHaveBeenCalled()
    expect(routerPush).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('asks a new dataset for no version message', async () => {
    const mounted = await mountApp(DatasetEditorView)
    expect(nodes(mounted.root).some((node) => node.props['aria-label'] === 'Version message')).toBe(false)
    mounted.app.unmount()
  })

  it('keeps the version message through a refusal and sends it trimmed', async () => {
    verify.mockResolvedValueOnce(false)
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    const message = () => element(mounted.root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Version message')
    await typeValue(message(), '  Add the run 42 files ')
    await click(button(mounted.root, 'Save changes'))
    await flush()
    expect(replaceMetadataRoCrate).not.toHaveBeenCalled()
    expect(message().props.value).toBe('  Add the run 42 files ')

    await click(button(mounted.root, 'Save changes'))
    await flush()
    expect(replaceMetadataRoCrate.mock.calls[0][1]).toMatchObject({ message: 'Add the run 42 files' })
    mounted.app.unmount()
  })

  it('pauses a public draft whose files are not readable by everyone', async () => {
    previewResult.value = restrictedVerdict()
    const mounted = await mountApp(DatasetEditorView)
    await openLocation(mounted.root)
    await click(button(mounted.root, 'Make public'))
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    expect(verify).toHaveBeenCalledTimes(1)
    expect(createMetadata).not.toHaveBeenCalled()
    const text = content(mounted.root)
    expect(text).toContain('Not everyone can read these files')
    expect(text).toContain('bucket-a/raw/reads.fastq')
    expect(text).toContain('#notes')
    expect(text).toContain('Research group roles')
    expect(text).not.toContain('Make the data public')

    await click(button(mounted.root, 'Save anyway'))
    await flush()
    expect(createMetadata).toHaveBeenCalledTimes(1)
    expect(createMetadata.mock.calls[0][0]).toMatchObject({ public: true })
    mounted.app.unmount()
  })

  it('lets a group administrator make the listed files public before saving', async () => {
    previewResult.value = restrictedVerdict()
    currentUser.value = { id: 'user-1' }
    getGroup.mockResolvedValue({
      group_id: 'group-1',
      realm_id: 'realm-1',
      display_name: 'Research group',
      roles: [{ role_id: 'r', name: 'admin', permissions: { '/realm-1/g/group-1/**': 'write' }, assigned_users: ['user-1'] }],
    })
    grantPublicRead.mockImplementation(async () => {
      previewResult.value = { ...restrictedVerdict(), restricted_files: [] }
      return { granted: restrictedVerdict().restricted_files, unresolved: [] }
    })
    const mounted = await mountApp(DatasetEditorView)
    await openLocation(mounted.root)
    await click(button(mounted.root, 'Make public'))
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    await click(button(mounted.root, 'Make the data public'))
    await flush()
    expect(grantPublicRead).toHaveBeenCalledWith(expect.stringContaining('Public read: '), restrictedVerdict().restricted_files, 'user-1')
    expect(createMetadata).toHaveBeenCalledTimes(1)
    expect(createMetadata.mock.calls[0][0]).toMatchObject({ public: true })
    mounted.app.unmount()
  })

  it('requires an explicit choice when public-file coverage is incomplete', async () => {
    previewResult.value = { ...restrictedVerdict(), restricted_files: [], restricted_files_complete: false }
    const mounted = await mountApp(DatasetEditorView)
    await openLocation(mounted.root)
    await click(button(mounted.root, 'Make public'))
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    expect(createMetadata).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Some file access could not be checked')
    expect(content(mounted.root)).not.toContain('Make the data public')
    await click(button(mounted.root, 'Save anyway'))
    expect(createMetadata).toHaveBeenCalledTimes(1)
    mounted.app.unmount()
  })

  it('does not silently publish after the preview failed', async () => {
    previewResult.value = null
    const mounted = await mountApp(DatasetEditorView)
    await openLocation(mounted.root)
    await click(button(mounted.root, 'Make public'))
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    expect(createMetadata).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Some file access could not be checked')
    mounted.app.unmount()
  })

  it('locks submission while draft validation is in flight', async () => {
    const verdict = deferred<boolean>()
    verify.mockReturnValue(verdict.promise)
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))

    await click(button(mounted.root, 'Create dataset'))
    expect(button(mounted.root, 'Creating').props.disabled).toBe(true)
    await click(button(mounted.root, 'Creating'))
    expect(verify).toHaveBeenCalledTimes(1)

    verdict.resolve(true)
    await flush()
    expect(createMetadata).toHaveBeenCalledTimes(1)
    mounted.app.unmount()
  })

  it('does not save a draft changed while its public check was in flight', async () => {
    const pending = deferred<boolean>()
    verify.mockReturnValue(pending.promise)
    previewResult.value = { ...restrictedVerdict(), restricted_files: [] }
    const mounted = await mountApp(DatasetEditorView)
    await openLocation(mounted.root)
    await click(button(mounted.root, 'Make public'))
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await typeValue(element(mounted.root, (node) => node.props['aria-label'] === 'Dataset name'), 'Changed draft')
    pending.resolve(true)
    await flush()
    expect(createMetadata).not.toHaveBeenCalled()
    expect(routerPush).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('cancels a save if its location changes during validation', async () => {
    const pending = deferred<boolean>()
    verify.mockReturnValue(pending.promise)
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await openLocation(mounted.root)
    await click(button(mounted.root, 'Pick other folder'))
    pending.resolve(true)
    await flush()
    expect(createMetadata).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('opens the next open issue from the top', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(element(mounted.root, (node) => node.props.role === 'tab' && content(node).trim() === 'Graph'))

    await click(button(mounted.root, 'Create dataset'))
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'Next issue'))

    expect(content(mounted.root)).not.toContain('Graph pane')
    expect(content(mounted.root)).toContain('Seed dataset')
    await click(button(mounted.root, 'Seed dataset'))
    expect(button(mounted.root, 'Next')).toBeTruthy()
    mounted.app.unmount()
  })

  it('offers no next issue once nothing is open', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'License dataset'))

    expect(content(mounted.root)).toContain('Drawer issues 0')
    expect(content(mounted.root)).not.toContain('Next field')
    expect(content(mounted.root)).not.toContain('No open issues')
    mounted.app.unmount()
  })

  it('reads applied JSON-LD back into the editor', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(element(mounted.root, (node) => node.props.role === 'tab' && content(node).trim() === 'JSON-LD'))

    await click(button(mounted.root, 'Apply JSON'))

    expect(content(mounted.root)).toContain('Seed dataset')
    expect(content(mounted.root)).toContain('Edited as JSON')
    expect(content(mounted.root)).toContain('Research group')
    mounted.app.unmount()
  })

  it('asks before leaving edited JSON-LD on another tab', async () => {
    const mounted = await mountApp(DatasetEditorView)
    const tabNamed = (name: string) =>
      element(mounted.root, (node) => node.props.role === 'tab' && content(node).trim() === name)
    await click(tabNamed('JSON-LD'))
    await click(button(mounted.root, 'Edit JSON'))

    await click(tabNamed('Graph'))
    expect(content(mounted.root)).toContain('Apply JSON-LD changes')
    await click(button(mounted.root, 'Answer cancel'))
    expect(content(mounted.root)).toContain('Edit JSON')

    await click(tabNamed('Graph'))
    await click(button(mounted.root, 'Answer discard'))
    expect(content(mounted.root)).toContain('Graph pane')
    expect(content(mounted.root)).not.toContain('Edited as JSON')

    await click(tabNamed('JSON-LD'))
    await click(button(mounted.root, 'Edit JSON'))
    await click(tabNamed('Graph'))
    await click(button(mounted.root, 'Answer apply'))
    expect(content(mounted.root)).toContain('Graph pane')
    expect(content(mounted.root)).toContain('Edited as JSON')
    mounted.app.unmount()
  })

  it('asks about edited JSON-LD before leaving the page', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(element(mounted.root, (node) => node.props.role === 'tab' && content(node).trim() === 'JSON-LD'))
    await click(button(mounted.root, 'Edit JSON'))

    const leaving = leaveGuard!()
    await flush()
    expect(content(mounted.root)).toContain('Apply JSON-LD changes')
    await click(button(mounted.root, 'Answer cancel'))

    expect(await leaving).toBe(false)
    mounted.app.unmount()
  })

  it('swaps the editor for the graph from the top toggle', async () => {
    const mounted = await mountApp(DatasetEditorView)

    await click(element(mounted.root, (node) => node.props.role === 'tab' && content(node).trim() === 'Graph'))

    expect(content(mounted.root)).toContain('Graph pane')
    expect(content(mounted.root)).not.toContain('Seed dataset')
    mounted.app.unmount()
  })

  it('loads an existing dataset and saves the whole crate back', async () => {
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()

    expect(content(mounted.root)).toContain('Example dataset')
    expect(content(mounted.root)).toContain('Entities 2')
    expect(content(mounted.root)).toContain('Document dataset-1')
    await openLocation(mounted.root)
    expect(content(mounted.root)).toContain('Location edit')

    await click(button(mounted.root, 'Save changes'))
    await flush()

    expect(verify).toHaveBeenCalledTimes(1)
    expect(replaceMetadataRoCrate).toHaveBeenCalledWith('dataset-1', {
      rocrate: expect.objectContaining({ '@graph': expect.any(Array) }),
      public: false,
    })
    expect('message' in replaceMetadataRoCrate.mock.calls[0][1]).toBe(false)
    const saved = replaceMetadataRoCrate.mock.calls[0][1].rocrate as Record<string, unknown>
    expect((saved['@graph'] as Array<Record<string, unknown>>).some((entity) => entity['@id'] === '#ada-lovelace')).toBe(true)
    expect(routerPush).toHaveBeenCalledWith({ name: 'dataset', params: { id: 'dataset-1' } })
    mounted.app.unmount()
  })

  it('defines a field of the profile that is added to a stored dataset', async () => {
    const uri = 'https://example.org/study#studyDesign'
    const site = 'https://example.org/study#Site'
    const habitat = 'https://example.org/study#habitat'
    profiles.value = [{
      ...profileFixture('genomics', 'Genomics'),
      contextTerms: { studyDesign: uri, version: 'https://example.org/study#version' },
      entityRules: [{
        id: 'site', label: 'Site', description: '', type: site, className: 'Site',
        propertyRules: [{ id: 'habitat', label: 'Habitat', description: '', kind: 'text', propertyUri: habitat, valueName: 'habitat', obligation: 'SHOULD' }],
      }],
    }]
    const stored = Editor.addValue(seeded(Editor.newDraft()), './', 'version', { kind: 'text', value: '1.0' })
    fetchRoCrateRaw.mockResolvedValue(Editor.toRoCrate(Editor.setProperty(stored, './', 'conformsTo', [
      { kind: 'reference', value: 'https://example.test/profiles/genomics' },
    ])))
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    const bridge = provideEditorBridge.mock.lastCall![0] as EditorTools.EditorBridge
    // The stored version keeps the meaning it has, whatever the profile calls a version.
    bridge.update(Editor.updateValue(bridge.draft(), './', 'description', 0, 'What it holds now.'))
    expect(contextTermsOf(bridge.draft().context)).toEqual({})

    bridge.update(Editor.addValue(bridge.draft(), './', 'studyDesign', { kind: 'text', value: 'Field experiment' }))
    bridge.update(Editor.addEntity(bridge.draft(), { type: site, name: 'Meadow' }).draft)
    await click(button(mounted.root, 'Save changes'))

    const saved = replaceMetadataRoCrate.mock.calls[0][1].rocrate
    expect(saved['@graph']).toContainEqual(expect.objectContaining({ '@id': './', studyDesign: 'Field experiment' }))
    expect(contextTermsOf(saved['@context'])).toEqual({ studyDesign: uri, habitat })
    mounted.app.unmount()
  })

  it('sends the loaded revision with saved changes', async () => {
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    crateRevision = '01JABCDEFGHJKMNPQRSTVWXYZ0'
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    await click(button(mounted.root, 'Save changes'))
    await flush()

    expect(replaceMetadataRoCrate.mock.calls[0][1]).toMatchObject({ expected_revision: '01JABCDEFGHJKMNPQRSTVWXYZ0' })
    mounted.app.unmount()
  })

  it('keeps the draft and the warning after a stale save', async () => {
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    crateRevision = '01JABCDEFGHJKMNPQRSTVWXYZ0'
    replaceMetadataRoCrate.mockRejectedValue(new Api.ApiError(412, 'Precondition failed', 'Precondition failed', { error: 'Precondition failed' }))
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    await click(button(mounted.root, 'Save changes'))
    await flush()

    expect(content(mounted.root)).toContain('Conflict. Nothing saved. Reload the latest version')
    expect(content(mounted.root)).not.toContain('Precondition failed')
    expect(routerPush).not.toHaveBeenCalled()

    await click(button(mounted.root, 'Save changes'))
    await flush()
    const [first, second] = replaceMetadataRoCrate.mock.calls.map((call) => call[1])
    expect(second.rocrate).toEqual(first.rocrate)
    expect(JSON.stringify(first.rocrate)).toContain('Ada Lovelace')
    expect(second.expected_revision).toBe('01JABCDEFGHJKMNPQRSTVWXYZ0')

    // Neither a later failure nor an edit repairs the old base, so the warning stays.
    replaceMetadataRoCrate.mockRejectedValue(new Api.ApiError(500, 'Internal server error', 'Internal server error', { error: 'Internal server error' }))
    await click(button(mounted.root, 'Save changes'))
    await click(button(mounted.root, 'Seed dataset'))
    await flush()
    expect(content(mounted.root)).toContain('Nothing saved.')
    mounted.app.unmount()
  })

  it.each([
    ['a lost answer', new TypeError('Failed to fetch')],
    ['a gateway timeout', new Api.ApiError(504, 'Gateway timeout', 'Gateway timeout', {})],
  ])('does not claim nothing was saved when 412 follows %s', async (_name, lost) => {
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    crateRevision = '01JABCDEFGHJKMNPQRSTVWXYZ0'
    replaceMetadataRoCrate
      .mockRejectedValueOnce(lost)
      .mockRejectedValueOnce(new Api.ApiError(412, 'Precondition failed', 'Precondition failed', { error: 'Precondition failed' }))
    const mounted = await mountApp(DatasetEditorView)
    await flush()

    await click(button(mounted.root, 'Save changes'))
    await flush()
    await click(button(mounted.root, 'Save changes'))
    await flush()

    const text = content(mounted.root)
    expect(text).toContain('may be your earlier save')
    expect(text).not.toContain('Nothing saved')
    mounted.app.unmount()
  })

  it.each([
    [403, 'Forbidden'],
    [500, 'Internal server error'],
  ])('keeps the draft after a save answered with %i', async (status, text) => {
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    replaceMetadataRoCrate.mockRejectedValue(new Api.ApiError(status, text, text, { error: text }))
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    await click(button(mounted.root, 'Save changes'))
    await flush()

    expect(content(mounted.root)).toContain(text)
    expect(routerPush).not.toHaveBeenCalled()
    await click(button(mounted.root, 'Save changes'))
    await flush()
    const [first, second] = replaceMetadataRoCrate.mock.calls.map((call) => call[1])
    expect(second.rocrate).toEqual(first.rocrate)
    expect(JSON.stringify(first.rocrate)).toContain('Ada Lovelace')
    mounted.app.unmount()
  })

  it('names the properties Aruna left out and saves the next edit on top of this one', async () => {
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    replaceMetadataRoCrate.mockResolvedValueOnce({ document_id: 'dataset-1', revision: 'revision-2', unknown_properties: { names: ['depth', 'salinity'], total: 2 } })
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    await click(button(mounted.root, 'Save changes'))
    await flush()
    expect(content(mounted.root)).toContain('Aruna left out 2 properties that no context defines: depth, salinity.')
    expect(routerPush).not.toHaveBeenCalled()
    // It is saved, so leaving asks nothing.
    await expect(leaveGuard?.()).resolves.toBe(true)

    await click(button(mounted.root, 'Save changes'))
    await flush()
    expect(replaceMetadataRoCrate.mock.calls[1][1]).toMatchObject({ expected_revision: 'revision-2' })
    expect(routerPush).toHaveBeenCalledWith({ name: 'dataset', params: { id: 'dataset-1' } })
    mounted.app.unmount()
  })

  it('opens the created dataset from the notice about left out properties', async () => {
    createMetadata.mockResolvedValueOnce({ document_id: 'dataset-9', unknown_properties: { names: ['depth'], total: 1 } })
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()
    expect(content(mounted.root)).toContain('Aruna left out a property that no context defines: depth.')
    expect(routerPush).not.toHaveBeenCalled()
    await click(button(mounted.root, 'Open dataset'))
    expect(routerPush).toHaveBeenCalledWith({ name: 'dataset', params: { id: 'dataset-9' } })
    expect(createMetadata).toHaveBeenCalledTimes(1)
    // What was typed after the save still asks before it goes.
    await name(mounted.root, 'Typed after the save')
    routerPush.mockImplementationOnce(async () => void leaveGuard!())
    await click(button(mounted.root, 'Open dataset'))
    await flush()
    expect(button(mounted.root, 'Discard draft')).toBeDefined()
    mounted.app.unmount()
  })

  it('sends the version message with saved changes', async () => {
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    await typeValue(element(mounted.root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Version message'), 'Fix the license')
    await click(button(mounted.root, 'Save changes'))
    await flush()

    expect(replaceMetadataRoCrate.mock.calls[0][1]).toMatchObject({ public: false, message: 'Fix the license' })
    mounted.app.unmount()
  })

  it('preserves unrelated conformance declarations when changing profiles', async () => {
    const spec = 'https://w3id.org/ro/crate/1.1'
    const community = 'https://example.test/community-profile'
    const oldProfile = 'https://example.test/profiles/old'
    const newProfile = 'https://example.test/profiles/new'
    profiles.value = [
      { id: 'old', name: 'Old', managed: true, profileUri: oldProfile, propertyRules: [], entityRules: [] },
      { id: 'new', name: 'New', managed: true, profileUri: newProfile, propertyRules: [], entityRules: [] },
    ]
    const existing = Editor.setProperty(seeded(Editor.newDraft()), './', 'conformsTo', [
      spec,
      community,
      oldProfile,
    ].map((value) => ({ kind: 'reference' as const, value })))
    fetchRoCrateRaw.mockResolvedValue(Editor.toRoCrate(existing))
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()

    await click(button(mounted.root, 'Choose New'))
    await click(button(mounted.root, 'Save changes'))
    await flush()

    const saved = replaceMetadataRoCrate.mock.calls[0][1].rocrate['@graph'] as Array<Record<string, unknown>>
    expect(saved.find((entity) => entity['@id'] === './')?.conformsTo).toEqual([
      { '@id': spec },
      { '@id': community },
      { '@id': newProfile },
    ])
    mounted.app.unmount()
  })

  it('wears the icon of runs only while it edits the record of a run', async () => {
    const iconFor = async (conformsTo: string) => {
      fetchRoCrateRaw.mockResolvedValue(Editor.toRoCrate(Editor.setProperty(seeded(Editor.newDraft()), './', 'conformsTo', [{ kind: 'reference', value: conformsTo }])))
      route.name = 'dataset-edit'
      route.params = { id: 'dataset-1' }
      const mounted = await mountApp(DatasetEditorView)
      await flush()
      const icon = element(mounted.root, (node) => node.tag === 'header').props.icon
      mounted.app.unmount()
      return Boolean(icon)
    }
    expect(await iconFor('https://w3id.org/ro/wfrun/process/0.5')).toBe(true)
    expect(await iconFor('https://example.test/profiles/genomics')).toBe(false)
  })

  it('ignores a stale editor load after the route changes', async () => {
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    getMetadataItem.mockImplementation(async (id: string) => ({
      document_id: id,
      group_id: 'group-1',
      document_path: `datasets/${id}`,
      public: false,
    }))
    fetchRoCrateRaw.mockImplementation((id: string) => id === 'dataset-a' ? first.promise : second.promise)
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-a' }
    const mounted = await mountApp(DatasetEditorView)

    route.params = { id: 'dataset-b' }
    await flush()
    second.resolve(namedCrate('Dataset B'))
    await flush()
    expect(content(mounted.root)).toContain('Dataset B')

    first.resolve(namedCrate('Dataset A'))
    await flush()
    expect(content(mounted.root)).toContain('Dataset B')
    expect(content(mounted.root)).not.toContain('Dataset A')
    mounted.app.unmount()
  })

  it('ignores a stale save answer for a dataset that is no longer open', async () => {
    const answer = deferred<never>()
    replaceMetadataRoCrate.mockReturnValue(answer.promise)
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-a' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    void click(button(mounted.root, 'Save changes'))
    await flush()

    route.params = { id: 'dataset-b' }
    await flush()
    answer.reject(new Api.ApiError(412, 'Precondition failed', 'Precondition failed', { error: 'Precondition failed' }))
    await flush()

    expect(content(mounted.root)).not.toContain('Nothing saved.')
    mounted.app.unmount()
  })

  it('seeds a picked profile and raises what it expects', async () => {
    profiles.value = [profileFixture('genomics', 'Genomics', ['identifier'])]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    expect(drawerSays(mounted.root)).not.toContain('Genomics requires identifier')

    await click(button(mounted.root, 'Choose Genomics'))

    expect(drawerSays(mounted.root)).toContain('Genomics requires identifier')
    // The rule names the row it seeded; the row does not say it a second time.
    expect(drawerSays(mounted.root)).not.toContain('identifier on Example dataset has no value yet')
    expect(content(mounted.root)).toContain('Checking Genomics')
    mounted.app.unmount()
  })

  it('replaces the findings of the profile it leaves', async () => {
    profiles.value = [
      profileFixture('old', 'Old', ['identifier']),
      profileFixture('new', 'New', ['sampleId']),
    ]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Choose Old'))
    expect(drawerSays(mounted.root)).toContain('Old requires identifier')

    await click(button(mounted.root, 'Choose New'))

    expect(drawerSays(mounted.root)).toContain('New requires sampleId')
    expect(drawerSays(mounted.root)).not.toContain('Old requires identifier')

    await click(button(mounted.root, 'Choose no profile'))

    expect(drawerSays(mounted.root)).not.toContain('requires')
    expect(content(mounted.root)).toContain('Checking no profile')
    mounted.app.unmount()
  })

  it('restores the untouched form after visiting profiles and leaving', async () => {
    profiles.value = [
      profileFixture('pollinator', 'Pollinator', ['measurementTechnique', 'funding'], ['temporalCoverage']),
      profileFixture('workshop', 'Workshop', ['studyDesign'], ['temporalCoverage']),
    ]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    const rowsOf = () => /Rows (.*?)\./.exec(content(mounted.root))?.[1]
    const baseline = { rows: rowsOf(), drawer: drawerSays(mounted.root) }

    await click(button(mounted.root, 'Choose Pollinator'))
    expect(rowsOf()).toContain('measurementTechnique')
    await click(button(mounted.root, 'Choose Workshop'))
    expect(rowsOf()).not.toContain('measurementTechnique')
    expect(rowsOf()).toContain('studyDesign')
    expect(rowsOf()).toContain('temporalCoverage')
    await click(button(mounted.root, 'Choose Pollinator'))
    expect(rowsOf()).not.toContain('studyDesign')
    await click(button(mounted.root, 'Choose no profile'))

    expect(rowsOf()).toBe(baseline.rows)
    expect(drawerSays(mounted.root)).toBe(baseline.drawer)
    expect(drawerSays(mounted.root)).not.toContain('has no value yet')

    await click(button(mounted.root, 'Create dataset'))
    await flush()
    const graph = createMetadata.mock.calls[0][0].rocrate['@graph'] as Array<Record<string, unknown>>
    const root = graph.find((entity) => entity['@id'] === './')
    for (const key of ['measurementTechnique', 'funding', 'temporalCoverage', 'studyDesign', 'conformsTo']) {
      expect(root).not.toHaveProperty(key)
    }
    mounted.app.unmount()
  })

  it('reaches the same form whether a profile is picked directly or after another', async () => {
    profiles.value = [
      profileFixture('pollinator', 'Pollinator', ['measurementTechnique'], ['temporalCoverage']),
      profileFixture('workshop', 'Workshop', ['studyDesign'], ['temporalCoverage']),
    ]
    const direct = await mountApp(DatasetEditorView)
    await click(button(direct.root, 'Seed dataset'))
    await click(button(direct.root, 'Choose Workshop'))
    const after = await mountApp(DatasetEditorView)
    await click(button(after.root, 'Seed dataset'))
    await click(button(after.root, 'Choose Pollinator'))
    await click(button(after.root, 'Choose Workshop'))
    const rowsOf = (root: HostNode) => /Rows (.*?)\./.exec(content(root))?.[1]

    expect(rowsOf(after.root)).toBe(rowsOf(direct.root))
    expect(drawerSays(after.root)).toBe(drawerSays(direct.root))
    expect(drawerSays(after.root)).toContain('Workshop requires studyDesign')
    expect(drawerSays(after.root)).not.toContain('Pollinator')
    direct.app.unmount()
    after.app.unmount()
  })

  it('ignores profile rules that arrive after no profile was chosen', async () => {
    const rules = deferred<unknown>()
    loadProfileCrate.mockReturnValue(rules.promise as Promise<Record<string, never>>)
    profiles.value = [profileFixture('genomics', 'Genomics')]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    const rowsOf = () => /Rows (.*?)\./.exec(content(mounted.root))?.[1]
    const baseline = rowsOf()
    await click(button(mounted.root, 'Choose Genomics'))
    await click(button(mounted.root, 'Choose no profile'))

    rules.resolve({})
    profiles.value = [profileFixture('genomics', 'Genomics', ['identifier'])]
    await flush()

    expect(rowsOf()).toBe(baseline)
    expect(content(mounted.root)).toContain('Declared none')
    expect(drawerSays(mounted.root)).not.toContain('requires')
    mounted.app.unmount()
  })

  it('drops the last verdict and re-checks when the profile changes', async () => {
    profiles.value = [profileFixture('genomics', 'Genomics', [], ['identifier'])]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    previewReset.mockClear()
    previewDebounced.mockClear()

    await click(button(mounted.root, 'Choose Genomics'))

    expect(previewReset).toHaveBeenCalledTimes(1)
    expect(previewDebounced).toHaveBeenCalled()
    expect(previewReset.mock.invocationCallOrder[0])
      .toBeLessThan(previewDebounced.mock.invocationCallOrder[0]!)
    mounted.app.unmount()
  })

  it('re-checks the draft after every edit', async () => {
    const mounted = await mountApp(DatasetEditorView)
    previewDebounced.mockClear()

    // An incomplete draft is the editor's own problem, not the node's.
    await name(mounted.root, 'Reads 2026')
    expect(previewDebounced).not.toHaveBeenCalled()

    await click(button(mounted.root, 'Seed dataset'))
    await name(mounted.root, 'Reads 2027')

    expect(previewDebounced).toHaveBeenCalledTimes(2)
    const graph = previewDebounced.mock.calls[1][0]['@graph'] as Array<Record<string, unknown>>
    expect(graph.find((entity) => entity['@id'] === './')).toMatchObject({ name: 'Reads 2027' })
    mounted.app.unmount()
  })

  it('refuses to submit while a problem stands', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await name(mounted.root, 'Reads 2026')

    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(true)
    expect(drawerSays(mounted.root)).toContain('Describe what the dataset contains.')
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(true)
    await click(button(mounted.root, 'Create dataset'))
    expect(verify).not.toHaveBeenCalled()
    expect(createMetadata).not.toHaveBeenCalled()

    await click(button(mounted.root, 'Seed dataset'))

    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(false)
    expect(drawerSays(mounted.root)).not.toContain('Describe what the dataset contains.')
    mounted.app.unmount()
  })

  it('holds the save back until the node accepts the draft', async () => {
    previewResult.value = verdict(false)
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))

    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(true)
    await click(button(mounted.root, 'Create dataset'))
    expect(createMetadata).not.toHaveBeenCalled()

    previewResult.value = verdict(true)
    await flush()
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    expect(verify).toHaveBeenCalledTimes(1)
    expect(createMetadata).toHaveBeenCalledTimes(1)
    mounted.app.unmount()
  })

  it('waits for a running check before offering the save', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(false)

    previewRunning.value = true
    await flush()

    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(true)
    mounted.app.unmount()
  })

  it('refuses to save a profiled draft the node could not check', async () => {
    profiles.value = [profileFixture('genomics', 'Genomics')]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Choose Genomics'))
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(false)

    previewError.value = 'Validator unavailable.'
    await flush()
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(true)
    expect(content(mounted.root)).toContain('Saving needs validation')

    // Somebody with rights below one folder only may not ask, and the write checks the same rules.
    previewForbidden.value = true
    await flush()
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(false)
    previewForbidden.value = false

    previewError.value = null
    previewUnavailable.value = true
    await flush()
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(true)

    await click(button(mounted.root, 'Choose no profile'))
    await flush()
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(false)
    mounted.app.unmount()
  })

  it('follows the profile an imported crate declares', async () => {
    const oldIri = 'https://example.test/profiles/old'
    profiles.value = [profileFixture('old', 'Old'), profileFixture('new', 'New')]
    importDraft.value = Editor.setProperty(seeded(Editor.newDraft()), './', 'conformsTo', [
      { kind: 'reference', value: oldIri },
    ])
    const mounted = await mountApp(DatasetEditorView)

    await click(button(mounted.root, 'Import crate'))
    expect(content(mounted.root)).toContain('Declared doc-old')

    await click(button(mounted.root, 'Choose New'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    const graph = createMetadata.mock.calls[0][0].rocrate['@graph'] as Array<Record<string, unknown>>
    expect(graph.find((entity) => entity['@id'] === './')?.conformsTo)
      .toEqual({ '@id': 'https://example.test/profiles/new' })
    mounted.app.unmount()
  })

  it('declares an imported profile the node can read', async () => {
    const iri = 'https://example.test/profiles/old'
    profiles.value = [profileFixture('old', 'Old', [], ['identifier'])]
    importDraft.value = Editor.setProperty(seeded(Editor.newDraft()), './', 'conformsTo', [
      { kind: 'url', value: iri },
    ])
    const mounted = await mountApp(DatasetEditorView)

    await click(button(mounted.root, 'Import crate'))
    await flush()
    expect(content(mounted.root)).toContain('Declared doc-old')
    expect(content(mounted.root)).toContain('identifier')
    const checked = previewDebounced.mock.lastCall?.[0]['@graph'] as Array<Record<string, unknown>>
    expect(checked.find((entity) => entity['@id'] === './')?.conformsTo).toEqual({ '@id': iri })

    await click(button(mounted.root, 'Create dataset'))
    await flush()
    const graph = createMetadata.mock.calls[0][0].rocrate['@graph'] as Array<Record<string, unknown>>
    expect(graph.find((entity) => entity['@id'] === './')?.conformsTo).toEqual({ '@id': iri })
    mounted.app.unmount()
  })

  it('recognizes the graph IRI of an imported profile', async () => {
    const graphIri = 'https://example.test/graphs/old'
    profiles.value = [{ ...profileFixture('old', 'Old'), graphIri }]
    importDraft.value = Editor.setProperty(seeded(Editor.newDraft()), './', 'conformsTo', [
      { kind: 'reference', value: graphIri },
    ])
    const mounted = await mountApp(DatasetEditorView)

    await click(button(mounted.root, 'Import crate'))
    await flush()
    expect(content(mounted.root)).toContain('Declared doc-old')

    await click(button(mounted.root, 'Create dataset'))
    await flush()
    const graph = createMetadata.mock.calls[0][0].rocrate['@graph'] as Array<Record<string, unknown>>
    expect(graph.find((entity) => entity['@id'] === './')?.conformsTo)
      .toEqual({ '@id': 'https://example.test/profiles/old' })
    mounted.app.unmount()
  })

  it('resolves a declared profile that loads after the dataset', async () => {
    const stored = Editor.setProperty(seeded(Editor.newDraft()), './', 'conformsTo', [
      { kind: 'reference', value: 'https://example.test/profiles/old' },
    ])
    fetchRoCrateRaw.mockResolvedValue(Editor.toRoCrate(stored))
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    expect(content(mounted.root)).toContain('Declared none')

    profiles.value = [profileFixture('old', 'Old', ['identifier'])]
    await flush()

    expect(content(mounted.root)).toContain('Declared doc-old')
    expect(drawerSays(mounted.root)).toContain('Old requires identifier')
    mounted.app.unmount()
  })

  it('picks the profile a link names', async () => {
    // A create link may carry the profile to start from.
    profiles.value = [profileFixture('genomics', 'Genomics', ['identifier'])]
    route.query = { profile: 'doc-genomics' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()

    expect(content(mounted.root)).toContain('Declared doc-genomics')
    expect(drawerSays(mounted.root)).toContain('Genomics requires identifier')
    mounted.app.unmount()
  })

  it('seeds the form once the profile rules arrive', async () => {
    const rules = deferred<unknown>()
    loadProfileCrate.mockReturnValue(rules.promise as Promise<Record<string, never>>)
    profiles.value = [profileFixture('genomics', 'Genomics')]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Choose Genomics'))

    expect(loadProfileCrate).toHaveBeenCalledWith('doc-genomics', { force: true })
    expect(content(mounted.root)).toContain('loading its rules')
    expect(drawerSays(mounted.root)).not.toContain('Genomics requires')

    rules.resolve({})
    // The lifted rules reach the view through the profile list, as the parse cache does.
    profiles.value = [profileFixture('genomics', 'Genomics', ['identifier'])]
    await flush()

    expect(content(mounted.root)).not.toContain('loading its rules')
    expect(drawerSays(mounted.root)).toContain('Genomics requires identifier')
    mounted.app.unmount()
  })

  it('re-reads a declared profile instead of keeping rules cached earlier in the tab', async () => {
    const stored = Editor.setProperty(seeded(Editor.newDraft()), './', 'conformsTo', [
      { kind: 'reference', value: 'https://example.test/profiles/genomics' },
    ])
    fetchRoCrateRaw.mockResolvedValue(Editor.toRoCrate(stored))
    profiles.value = [profileFixture('genomics', 'Genomics', ['identifier'])]
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    loadProfileCrate.mockClear()
    const mounted = await mountApp(DatasetEditorView)
    await flush()

    expect(loadProfileCrate).toHaveBeenCalledWith('doc-genomics', { force: true })
    mounted.app.unmount()
  })

  it('reports rules that could not be loaded', async () => {
    loadProfileCrate.mockRejectedValueOnce(new Error('offline'))
    profiles.value = [profileFixture('genomics', 'Genomics')]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Choose Genomics'))
    await flush()

    expect(content(mounted.root)).toContain('could not be loaded')
    expect(content(mounted.root)).not.toContain('loading its rules')

    await click(button(mounted.root, 'Retry profile rules'))
    await flush()

    expect(loadProfileCrate).toHaveBeenLastCalledWith('doc-genomics', { force: true })
    expect(content(mounted.root)).toContain('Rules fine')
    mounted.app.unmount()
  })

  it('drops a profile the new group may not use', async () => {
    groups.value = [{ id: 'group-1', name: 'Research group' }, { id: 'group-2', name: 'Second group' }]
    profiles.value = [{ ...profileFixture('own', 'Own profile', ['identifier']), managed: false, groupId: 'group-1' }]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Choose Own profile'))
    expect(content(mounted.root)).toContain('Declared doc-own')

    await openLocation(mounted.root)
    await click(button(mounted.root, 'Move to Second group'))

    expect(content(mounted.root)).toContain('Declared none')
    expect(drawerSays(mounted.root)).not.toContain('Own profile requires')
    mounted.app.unmount()
  })

  it('fills the form when the process run crate is picked', async () => {
    profiles.value = [PROCESS_RUN_CRATE_PROFILE as unknown as Record<string, unknown>]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    expect(content(mounted.root)).toContain('Entities 2')
    previewDebounced.mockClear()

    await click(button(mounted.root, 'Choose Process Run Crate'))

    // The root mentions a run action, which brings its instrument and its agent.
    expect(content(mounted.root)).toContain('Entities 5')
    expect(drawerSays(mounted.root)).toContain('Process Run Crate recommends End time on the run action.')
    expect(drawerSays(mounted.root)).toContain('Process Run Crate recommends Application link on the software application.')
    // Nothing the profile only recommends may hold the save back.
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(false)
    expect(previewDebounced).toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('writes the run action the process run crate created', async () => {
    profiles.value = [PROCESS_RUN_CRATE_PROFILE as unknown as Record<string, unknown>]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Choose Process Run Crate'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()

    const graph = createMetadata.mock.calls[0][0].rocrate['@graph'] as Array<Record<string, unknown>>
    const action = graph.find((entity) => entity['@type'] === 'http://schema.org/CreateAction')
    expect(graph.find((entity) => entity['@id'] === './')?.mentions).toEqual({ '@id': action?.['@id'] })
    expect(action).toHaveProperty('instrument')
    // The recommended rows are still empty prompts, so the crate stays without them.
    expect(action).not.toHaveProperty('endTime')
    mounted.app.unmount()
  })

  it('holds the save back while a required property is missing', async () => {
    profiles.value = [profileFixture('genomics', 'Genomics', ['identifier'])]
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(false)

    await click(button(mounted.root, 'Choose Genomics'))

    expect(button(mounted.root, 'Create dataset').props.disabled).toBe(true)
    expect(drawerSays(mounted.root)).toContain('Genomics requires identifier')
    mounted.app.unmount()
  })

  it('resets the draft when the editor enters create mode', async () => {
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    expect(content(mounted.root)).toContain('Example dataset')

    route.name = 'dataset-new'
    route.params = {}
    await flush()

    expect(content(mounted.root)).toContain('New dataset')
    expect(content(mounted.root)).toContain('Document none')
    expect(content(mounted.root)).not.toContain('Example dataset')
    mounted.app.unmount()
  })

  describe('assistant bridge', () => {
    function lentBridge(): EditorTools.EditorBridge {
      return provideEditorBridge.mock.lastCall![0] as EditorTools.EditorBridge
    }

    it('refreshes the profile list when it opens', async () => {
      refreshProfiles.mockClear()
      const mounted = await mountApp(DatasetEditorView)

      expect(refreshProfiles).toHaveBeenCalledOnce()
      mounted.app.unmount()
    })

    it('answers a profile pick once its rules are loaded and its rows are seeded', async () => {
      const rules = deferred<void>()
      loadProfileCrate.mockImplementation(async () => {
        await rules.promise
        // The lifted rules reach the view through the profile list, as the parse cache does.
        profiles.value = [profileFixture('genomics', 'Genomics', ['identifier'])]
        return {}
      })
      profiles.value = [profileFixture('genomics', 'Genomics')]
      const mounted = await mountApp(DatasetEditorView)
      const bridge = lentBridge()
      let answered = false
      const applied = bridge.applyProfile('genomics').then((result) => {
        answered = true
        return result
      })
      await flush()
      expect(answered).toBe(false)

      rules.resolve()
      const result = await applied as EditorTools.AppliedProfile
      const root = Editor.rootEntity(bridge.draft())

      expect(result).toMatchObject({ profile_id: 'genomics', document_id: 'doc-genomics', name: 'Genomics' })
      expect(result.seeded_root_fields).toContain('identifier')
      expect(result.rules.map((field) => field.property)).toContain('identifier')
      expect(Object.keys(root?.properties ?? {})).toContain('identifier')
      mounted.app.unmount()
    })

    it('refuses a profile pick while the dataset is being saved', async () => {
      profiles.value = [profileFixture('genomics', 'Genomics', ['identifier'])]
      const pending = deferred<unknown>()
      replaceMetadataRoCrate.mockReturnValueOnce(pending.promise)
      route.name = 'dataset-edit'
      route.params = { id: 'dataset-1' }
      const mounted = await mountApp(DatasetEditorView)
      await flush()
      const bridge = lentBridge()
      const before = bridge.draft()

      await click(button(mounted.root, 'Save changes'))
      await flush()
      expect(replaceMetadataRoCrate).toHaveBeenCalledTimes(1)
      expect(await bridge.applyProfile('genomics'))
        .toEqual({ error: 'The draft is being saved. Try again once the save is done.' })
      expect(bridge.draft()).toBe(before)
      expect(bridge.summary().profileId).toBe('')

      pending.resolve({ document_id: 'dataset-1' })
      await flush()
      mounted.app.unmount()
      expect(await bridge.applyProfile('genomics'))
        .toEqual({ error: 'The dataset editor was closed. Open the dataset again before editing.' })
    })

    it('lists every profile with its document id and whether the draft group may declare it', async () => {
      profiles.value = [
        profileFixture('genomics', 'Genomics'),
        { ...profileFixture('foreign', 'Foreign'), managed: false, groupId: 'group-9' },
      ]
      const mounted = await mountApp(DatasetEditorView)

      expect(lentBridge().profiles()).toEqual([
        { id: 'genomics', document_id: 'doc-genomics', name: 'Genomics', assignable: true },
        { id: 'foreign', document_id: 'doc-foreign', name: 'Foreign', assignable: false },
      ])
      mounted.app.unmount()
    })

    it('reads a profile with its rules through the owning group', async () => {
      profiles.value = [{ ...profileFixture('own', 'Own profile', ['identifier']), managed: false, groupId: 'group-1', description: 'Lab rules' }]
      const mounted = await mountApp(DatasetEditorView)
      loadProfileCrate.mockClear()

      const details = await lentBridge().readProfile('doc-own')

      expect(loadProfileCrate).toHaveBeenCalledWith('doc-own', { force: true, groupId: 'group-1' })
      expect(details).toMatchObject({
        id: 'own',
        document_id: 'doc-own',
        name: 'Own profile',
        description: 'Lab rules',
        conforms_to_iri: 'https://example.test/profiles/own',
        assignable: true,
        dataset_property_rules: [expect.objectContaining({ valueName: 'identifier' })],
      })
      expect(await lentBridge().readProfile()).toEqual({ error: 'The draft declares no profile.' })
      mounted.app.unmount()
    })

    it('moves a new draft to another group, path and visibility', async () => {
      groups.value = [{ id: 'group-1', name: 'Research group' }, { id: 'group-2', name: 'Second group' }]
      const mounted = await mountApp(DatasetEditorView)
      const bridge = lentBridge()

      expect(await bridge.setLocation({ group_id: 'group-9' }))
        .toEqual({ error: 'The group "group-9" is not one of the groups you can use.' })
      expect(await bridge.setLocation({ group_id: 'group-2', path: 'raw/Run 7', visibility: 'public' }))
        .toEqual({ group_id: 'group-2', path: 'raw/run-7', visibility: 'public' })
      expect(bridge.summary()).toMatchObject({ groupId: 'group-2', path: 'raw/run-7', visibility: 'public' })
      mounted.app.unmount()
    })

    it('keeps the group and path of a stored dataset', async () => {
      route.name = 'dataset-edit'
      route.params = { id: 'dataset-1' }
      const mounted = await mountApp(DatasetEditorView)
      await flush()
      const bridge = lentBridge()

      expect(await bridge.setLocation({ path: 'datasets/other' }))
        .toEqual({ error: 'Group and path fixed after saving' })
      expect(await bridge.setLocation({ visibility: 'public' }))
        .toMatchObject({ group_id: 'group-1', path: 'datasets/existing', visibility: 'public' })
      mounted.app.unmount()
    })

    it('deletes nothing from a dataset imported while the question about another one waited', async () => {
      const mounted = await mountApp(DatasetEditorView)
      const bridge = lentBridge()
      const authored = Editor.addEntity(bridge.draft(), { type: 'Person', id: '#author', name: 'Ada' }).draft
      bridge.update(authored)
      let answer = (_approved: boolean) => {}
      const ask = () => new Promise<boolean>((resolve) => (answer = resolve))
      const tools = EditorTools.editorTools(bridge, { enabled: () => false, guards: () => true, ask })
      const pending = runTool(tools.delete_entity, { id: '#author' })

      importDraft.value = Editor.addEntity(Editor.newDraft(), { type: 'Person', id: '#author', name: 'Grace' }).draft
      await click(button(mounted.root, 'Import crate'))
      answer(true)

      expect(await pending).toHaveProperty('error')
      expect(Editor.findEntity(bridge.draft(), '#author')).toBeDefined()
      mounted.app.unmount()
    })
  })
})

describe('DatasetEditorView draft guard', () => {
  it('lets an untouched form leave without asking', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await flush()

    await expect(leaveGuard?.()).resolves.toBe(true)
    expect(content(mounted.root)).not.toContain('Discard draft')
    mounted.app.unmount()
  })

  it('counts the profile the page seeds itself as settled', async () => {
    profiles.value = [profileFixture('genomics', 'Genomics', [], ['identifier'])]
    currentUser.value = { preferredProfileId: 'genomics' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    expect(content(mounted.root)).toContain('Declared doc-genomics')

    await expect(leaveGuard?.()).resolves.toBe(true)
    mounted.app.unmount()
  })

  it('asks before leaving with unsaved work and keeps the draft', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))

    const leaving = leaveGuard?.()
    await flush()
    expect(content(mounted.root)).toContain('Discard draft')

    await click(button(mounted.root, 'Keep editing'))
    await expect(leaving).resolves.toBe(false)
    expect(content(mounted.root)).toContain('Example dataset')
    mounted.app.unmount()
  })

  it('leaves for the requested route once the discard is confirmed', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))

    const leaving = leaveGuard?.()
    await flush()
    await click(button(mounted.root, 'Discard draft'))

    await expect(leaving).resolves.toBe(true)
    expect(content(mounted.root)).not.toContain('Discard draft')
    expect(routerPush).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('asks on Discard and then leaves the editor', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))

    await click(button(mounted.root, 'Discard'))
    expect(routerPush).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Discard draft')

    await click(button(mounted.root, 'Discard draft'))
    expect(routerPush).toHaveBeenCalledWith({ name: 'datasets' })
    await expect(leaveGuard?.()).resolves.toBe(true)
    mounted.app.unmount()
  })

  it('asks before another dataset opens on the same route', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))

    const switching = updateGuard?.()
    await flush()
    expect(content(mounted.root)).toContain('Discard draft')

    await click(button(mounted.root, 'Keep editing'))
    await expect(switching).resolves.toBe(false)
    mounted.app.unmount()
  })

  it('asks again when the navigation it allowed did not happen', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    routerPush.mockResolvedValueOnce({ type: 8, message: 'aborted' })

    await click(button(mounted.root, 'Discard'))
    await click(button(mounted.root, 'Discard draft'))
    await flush()

    void leaveGuard?.()
    await flush()
    expect(content(mounted.root)).toContain('Discard draft')
    await click(button(mounted.root, 'Keep editing'))
    mounted.app.unmount()
  })

  it('counts a typed version message as unsaved work and drops it with its dataset', async () => {
    route.name = 'dataset-edit'
    route.params = { id: 'dataset-1' }
    const mounted = await mountApp(DatasetEditorView)
    await flush()
    const message = () => element(mounted.root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Version message')
    await typeValue(message(), 'Fix the license')

    const switching = updateGuard?.()
    await flush()
    expect(content(mounted.root)).toContain('Discard draft')
    await click(button(mounted.root, 'Discard draft'))
    await expect(switching).resolves.toBe(true)

    route.params = { id: 'dataset-2' }
    await flush()
    await flush()
    expect(message().props.value).toBe('')
    mounted.app.unmount()
  })

  it('does not ask on the navigation that follows a save', async () => {
    const mounted = await mountApp(DatasetEditorView)
    await click(button(mounted.root, 'Seed dataset'))
    await click(button(mounted.root, 'Create dataset'))
    await flush()
    expect(routerPush).toHaveBeenCalledWith({ name: 'dataset', params: { id: 'dataset-1' } })

    await expect(leaveGuard?.()).resolves.toBe(true)
    expect(content(mounted.root)).not.toContain('Discard draft')
    mounted.app.unmount()
  })
})
