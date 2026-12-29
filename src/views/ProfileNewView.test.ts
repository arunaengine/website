import * as VueRuntime from 'vue'
import { computed, defineComponent, h, reactive, ref, type Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  button,
  click,
  compileClientComponent,
  content,
  flush,
  input,
  moduleDefault,
  mountApp,
  typeValue,
  type HostNode,
} from '@/test/clientRender'

// The view builds its draft with the real composable, so the composable's own
// useAruna import has to see the same fixtures the view does.
const arunaModule = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock('@/composables/useAruna', () => ({
  useAruna: () => arunaModule.value,
  profileReferenceIri: () => undefined,
}))

// Only the name of the publish folder is taken from the real module.
vi.mock('@/composables/useS3', () => ({}))

import * as ProfileIri from '@/composables/aruna/profileIri'
import * as ProfileMode from '@/lib/profiles/mode'
import * as Api from '@/lib/api'
import * as Rocrate from '@/lib/profiles/rocrate'
import * as Tes from '@/lib/tes'
import * as Utils from '@/lib/utils'
import * as ProfileBuilder from '@/components/metadata/profile-builder/useProfileBuilder'
import * as Blockers from '@/components/metadata/profile-builder/state/blockers'
import { publishFolder } from '@/composables/useProfilePublish'
import { DX_PROFILE, RO_CRATE_PROFILE, type ProfileEntityRule } from '@/lib/profiles/types'
import type { ProfileReferenceWarning } from '@/composables/useProfileReferences'
import type { MetadataProfile } from '@/data/types'

const groups = ref([{ id: 'group-1', name: 'Research group' }])
// The group of the top bar; empty until the memberships are read.
const activeGroupId = ref('')
const profiles = ref<MetadataProfile[]>([])
const profileItems = ref<Array<{ document_id: string; group_id: string }>>([])
const bootstrapped = ref(true)
const refreshProfiles = vi.fn(async (): Promise<void> => undefined)
const saving = ref(false)
const currentUser = ref<{ id: string } | null>({ id: 'user-1' })
const createMetadata = vi.fn()
const replaceMetadataRoCrate = vi.fn()
const loadProfileCrate = vi.fn()
const fetchRoCrateRaw = vi.fn()
let crateRevision: string | undefined
const getMetadataDocument = vi.fn()
const sessionEpoch = ref(0)
const publishProfileArtifacts = vi.fn()
const listBuckets = vi.fn()
const s3Endpoint = ref('https://s3.test')
// The storage of another node that a page opened last.
const openEndpoint = ref('')
const activateContext = vi.fn(async (_target: null, _groupId: string) => undefined)
const route = reactive({
  name: 'profile-new',
  params: {} as Record<string, string>,
  query: {} as Record<string, string>,
})
// The wizard step lives in the query, so a push has to land there for the view
// to move on, exactly as the real router would.
const routerPush = vi.fn(async (to: unknown) => {
  const query = (to as { query?: Record<string, string | undefined> })?.query
  if (!query) return undefined
  route.query = Object.fromEntries(
    Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined),
  )
  return undefined
})
let leaveGuard: (() => Promise<boolean>) | null = null
// The profile IRI the view looks up references for, captured as it is passed.
let referenceIri: Ref<string | null> | null = null
const referenceWarning = ref<ProfileReferenceWarning | null>(null)

arunaModule.value = {
  groups,
  profiles,
  profileItems,
  bootstrapped,
  refreshProfiles,
  createMetadata,
  replaceMetadataRoCrate,
  loadProfileCrate,
  fetchRoCrateRaw,
  fetchRevisedCrate: async (id: string) => ({ rocrate: await fetchRoCrateRaw(id), revision: crateRevision }),
  getMetadataDocument,
  nodeInfo: ref(null),
  sessionEpoch,
  saving,
  currentUser,
}

const EmptyStub = defineComponent(() => () => null)
const icons = new Proxy({}, { get: () => EmptyStub })
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const Passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const RouterLinkStub = defineComponent({
  props: { to: { type: Object, required: true } },
  setup: (_, { slots }) => () => h('a', slots.default?.()),
})
// Stands in for the shared localStorage helpers the intro card remembers with.
const stored = ref('')
const InputStub = defineComponent({
  props: { modelValue: { type: [String, Number], default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', {
    ...attrs,
    value: props.modelValue,
    onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value),
  }),
})
const SelectStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  setup: (props, { attrs }) => () => h('select', { ...attrs, value: props.modelValue }),
})
const NoticeStub = defineComponent({
  props: { title: String, lines: { type: Array, default: () => [] } },
  setup: (props, { slots }) => () => h('div', [
    h('span', props.title),
    ...(props.lines as string[]).map((line) => h('p', line)),
    slots.default?.(),
  ]),
})
const PageHeaderStub = defineComponent({
  props: { title: String, description: String, eyebrow: String },
  setup: (props) => () => h('header', [h('span', props.eyebrow), h('h1', props.title), h('p', props.description)]),
})
const WizardStepsStub = defineComponent({
  props: { steps: { type: Array, default: () => [] }, current: Number },
  setup: (props) => () => h('ol', (props.steps as string[]).map((label, index) =>
    h('li', `${label}${index === props.current ? ' (current)' : ''}`))),
})
const DiscardStub = defineComponent({
  props: { open: Boolean },
  emits: ['keep', 'discard'],
  setup: (props, { emit }) => () => props.open
    ? h('div', [
        h('span', 'Discard draft'),
        h('button', { onClick: () => emit('keep') }, 'Keep editing'),
        h('button', { onClick: () => emit('discard') }, 'Discard'),
      ])
    : null,
})

// Drives the real builder the way the basics step does, so the draft the view
// submits is the one the composable produced.
const BasicsStub = defineComponent({
  props: {
    builder: { type: Object, required: true },
    locked: Boolean,
    referenceWarning: { type: Object, default: null },
  },
  setup: (props) => () => h('div', [
    h('span', props.locked ? 'Basics locked' : 'Basics editable'),
    ...(props.referenceWarning
      ? [
          h('p', (props.referenceWarning as ProfileReferenceWarning).message),
          ...(props.referenceWarning as ProfileReferenceWarning).datasets.map((dataset) => h('a', dataset.title)),
        ]
      : []),
    h('span', `Group ${props.builder.groupId}`),
    h('input', {
      'data-field': 'name',
      value: props.builder.name,
      onInput: (event: { target: { value: string } }) => (props.builder.name = event.target.value),
    }),
    h('input', {
      'data-field': 'description',
      value: props.builder.description,
      onInput: (event: { target: { value: string } }) => (props.builder.description = event.target.value),
    }),
    h('button', { onClick: () => (props.builder.isPublic = !props.builder.isPublic) }, 'Toggle visibility'),
  ]),
})
// Renders the blocker list the view computed, so a test can read the same
// sentences the summary shows.
const ReviewStub = defineComponent({
  props: { blockers: { type: Array, default: () => [] }, warnings: { type: Array, default: () => [] } },
  emits: ['step'],
  setup: (props) => () => h('div', [
    h('p', (props.blockers as Array<{ message: string }>).length
      ? 'Fix before publishing'
      : 'Ready to publish'),
    ...(props.blockers as Array<{ message: string }>).map((blocker) => h('p', blocker.message)),
    ...(props.warnings as string[]).map((warning) => h('p', warning)),
  ]),
})
const RulesStub = defineComponent({
  props: { builder: { type: Object, required: true } },
  setup: (props) => () => h('div', [
    h('span', `Entity rules ${props.builder.entities.length}`),
    h('button', {
      onClick: () => props.builder.addEntityRuleForType('http://schema.org/Person', 'Person'),
    }, 'Add entity rule'),
  ]),
})

const ProfileNewView = compileClientComponent(new URL('./ProfileNewView.vue', import.meta.url), {
  '@/components/ui/SectionSkeleton.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props) => () => h('p', props.label) })),
  '@/components/ui/ErrorPanel.vue': moduleDefault(defineComponent({
    props: { message: String },
    emits: ['retry'],
    setup: (props, { emit }) => () => h('div', [props.message, h('button', { onClick: () => emit('retry') }, 'Try again')]),
  })),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [h('h2', props.title), slots.actions?.()]) })),
  '@/composables/useGroupSelection': { activeGroupId },
  vue: VueRuntime,
  'vue-router': {
    RouterLink: RouterLinkStub,
    useRoute: () => route,
    useRouter: () => ({ push: routerPush }),
    onBeforeRouteLeave: (guard: () => Promise<boolean>) => { leaveGuard = guard },
  },
  '@lucide/vue': icons,
  '@/components/dashboard/PageHeader.vue': moduleDefault(PageHeaderStub),
  '@/components/onboarding/WizardSteps.vue': moduleDefault(WizardStepsStub),
  '@/components/ui/DiscardDraftConfirm.vue': moduleDefault(DiscardStub),
  '@/components/ui/DocsLink.vue': moduleDefault(Passthrough),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Tabs.vue': moduleDefault(Passthrough),
  '@/components/ui/TabsList.vue': moduleDefault(Passthrough),
  '@/components/ui/TabsTrigger.vue': moduleDefault(Passthrough),
  '@/components/ui/TabsContent.vue': moduleDefault(Passthrough),
  '@/components/metadata/profile-builder/ImportProfileSection.vue': moduleDefault(EmptyStub),
  '@/components/metadata/profile-builder/ProfileBasicsStep.vue': moduleDefault(BasicsStub),
  '@/components/metadata/profile-builder/ProfileEntityRulesStep.vue': moduleDefault(RulesStub),
  '@/components/metadata/profile-builder/ProfileReviewStep.vue': moduleDefault(ReviewStub),
  '@/components/metadata/profile-builder/ProfileVisibility.vue': moduleDefault(EmptyStub),
  '@/components/ui/NodeLabel.vue': moduleDefault(EmptyStub),
  '@/components/metadata/profile-builder/state/blockers': Blockers,
  '@/components/metadata/profile-builder/useProfileBuilder': ProfileBuilder,
  '@/components/assistant/AskAiButton.vue': moduleDefault(Passthrough),
  '@/composables/useAssistantProfileForm': { provideProfileFormBridge: () => {} },
  '@/lib/profileFormBridge': { createProfileFormBridge: () => ({}) },
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ groups: ref([]), writable: ref([{ group_id: 'g1' }]), canWrite: () => true }) },
  '@/composables/useAruna': { useAruna: () => arunaModule.value },
  '@/composables/aruna/state': { readStored: () => stored.value, storeValue: (_key: string, value: string) => (stored.value = value) },
  '@/composables/useS3': {
    useS3: () => ({ endpoint: computed(() => openEndpoint.value || s3Endpoint.value), connectedEndpoint: s3Endpoint, activateContext, listBuckets }),
  },
  '@/composables/useProfilePublish': { publishFolder, useProfilePublish: () => ({ publishProfileArtifacts }) },
  '@/composables/useProfileReferences': {
    useProfileReferences: (iri: Ref<string | null>) => {
      referenceIri = iri
      return { warning: referenceWarning, pending: ref(false) }
    },
  },
  '@/composables/aruna/profileIri': ProfileIri,
  '@/lib/api': Api,
  '@/lib/profiles/rocrate': Rocrate,
  '@/lib/profiles/mode': ProfileMode,
  '@/lib/tes': Tes,
  '@/lib/utils': Utils,
})

const rootRule: ProfileEntityRule = {
  id: 'dataset',
  label: 'Root dataset',
  description: '',
  type: 'http://schema.org/Dataset',
  className: 'Dataset',
  propertyRules: [{
    id: 'name',
    label: 'Name',
    description: '',
    kind: 'text',
    propertyUri: 'http://schema.org/name',
    valueName: 'name',
    obligation: 'MUST',
  }],
}

const storedProfile: MetadataProfile = {
  id: 'example',
  documentId: 'doc-1',
  name: 'Example profile',
  shortName: 'Example',
  description: 'Stored description',
  domain: 'RO-Crate Profile',
  version: '0.2.0',
  iconColor: '#335DC6',
  entityRules: [rootRule],
  propertyRules: rootRule.propertyRules,
  suggestedKeywords: [],
  managed: false,
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

/** A new profile starts with its group only, so publishing it for everyone is a choice of its own. */
async function fillPublic(root: Parameters<typeof content>[0]) {
  await fillBasics(root)
  await click(button(root, 'Toggle visibility'))
}

async function fillBasics(root: Parameters<typeof content>[0]) {
  await typeValue(input(root, 'data-field', 'name'), 'Example profile')
  await typeValue(input(root, 'data-field', 'description'), 'What this profile requires.')
}

beforeEach(() => {
  route.name = 'profile-new'
  route.params = {}
  route.query = {}
  groups.value = [{ id: 'group-1', name: 'Research group' }]
  profiles.value = []
  profileItems.value = []
  currentUser.value = { id: 'user-1' }
  saving.value = false
  leaveGuard = null
  createMetadata.mockReset().mockResolvedValue({
    document_id: 'doc-new',
    document_path: 'profiles/example-profile',
    graph_iri: 'https://example.test/profiles/example-profile',
  })
  replaceMetadataRoCrate.mockReset().mockResolvedValue(undefined)
  // A forced load reads the node; any other answers from this tab's earlier copy.
  loadProfileCrate.mockReset().mockImplementation(async (_id: string, options?: { force?: boolean; onRevision?: (revision?: string) => void }) => {
    if (options?.force) options.onRevision?.(crateRevision)
    return {}
  })
  fetchRoCrateRaw.mockReset().mockImplementation(async () => Rocrate.buildProfileCrate({
    slug: 'example', name: storedProfile.name, description: storedProfile.description,
    version: storedProfile.version, datePublished: '2026-09-01', license: 'https://example.org/license',
    entityRules: [rootRule],
  }))
  crateRevision = undefined
  getMetadataDocument.mockReset().mockImplementation(async (id: string) => ({
    public: profiles.value.find((profile) => profile.documentId === id)?.managed,
  }))
  sessionEpoch.value = 0
  publishProfileArtifacts.mockReset().mockResolvedValue(undefined)
  listBuckets.mockReset().mockResolvedValue([])
  s3Endpoint.value = 'https://s3.test'
  openEndpoint.value = ''
  routerPush.mockClear()
  stored.value = ''
  referenceIri = null
  referenceWarning.value = null
})

describe('ProfileNewView create', () => {
  it('submits the draft and opens the new profile', async () => {
    const mounted = await mountApp(ProfileNewView)
    expect(content(mounted.root)).toContain('New profile')

    await fillPublic(mounted.root)
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Add entity rule'))
    expect(content(mounted.root)).toContain('Entity rules 2')
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Publish and make bucket public'))
    await flush()

    const request = createMetadata.mock.calls[0]?.[0]
    expect(request).toMatchObject({
      group_id: 'group-1',
      path: 'profiles/example-profile',
      public: true,
    })
    expect(publishProfileArtifacts).toHaveBeenCalled()
    // The review step lists the buckets of the group without asking for S3 credentials first.
    expect(activateContext).toHaveBeenCalledWith(null, 'group-1')
    expect(listBuckets).toHaveBeenCalled()
    const graph = request.rocrate['@graph'] as Array<Record<string, unknown>>
    expect(graph.find((entity) => entity['@id'] === 'ro-crate-metadata.json')?.conformsTo)
      .toEqual({ '@id': RO_CRATE_PROFILE })
    // The rule added on the second step travels into the submitted crate.
    expect(JSON.stringify(request.rocrate)).toContain('Person')
    expect(graph.find((entity) => entity['@id'] === './')).toMatchObject({
      '@type': ['Dataset', DX_PROFILE],
      name: 'Example profile',
    })
    expect(routerPush).toHaveBeenCalledWith({ name: 'profile', params: { profileId: 'doc-new' } })
    mounted.app.unmount()
  })

  it('gates the summary and the button on one blocker list', async () => {
    // Every scenario asserts the readiness sentence and `disabled` together.
    const scenarios = [
      { name: 'public on a node without S3', setup: () => { s3Endpoint.value = '' }, blocker: 'Publishing a public profile needs S3 storage, and this node advertises no S3 endpoint.' },
      // A name taken while the author was on a later step: step 1 already
      // refuses Next, so the review summary is where it has to show up.
      { name: 'a name already taken', late: true, setup: () => { profiles.value = [storedProfile] }, blocker: 'Profile name already used' },
    ]

    for (const scenario of scenarios) {
      // Each scenario is its own visit, so it starts on the first step again.
      route.query = {}
      s3Endpoint.value = 'https://s3.test'
      profiles.value = []
      if (!scenario.late) scenario.setup()
      const mounted = await mountApp(ProfileNewView)
      await fillPublic(mounted.root)
      await click(button(mounted.root, 'Next'))
      await click(button(mounted.root, 'Next'))
      if (scenario.late) {
        scenario.setup()
        await flush()
      }

      const text = content(mounted.root)
      expect(text, scenario.name).toContain('Fix before publishing')
      expect(text, scenario.name).toContain(scenario.blocker)
      expect(button(mounted.root, 'Publish and make bucket public').props.disabled, scenario.name).toBe(true)
      mounted.app.unmount()
    }
  })

  it('lists the empty fields on the later steps and leads back to them', async () => {
    route.query = { step: '2' }
    const focus = vi.fn()
    const getElementById = vi.fn(() => ({ focus }))
    vi.stubGlobal('document', { getElementById })
    const mounted = await mountApp(ProfileNewView)
    expect(content(mounted.root)).toContain('3 missing in Basics')

    await click(button(mounted.root, 'Description'))
    await flush()
    expect(route.query.step).toBeUndefined()
    expect(content(mounted.root)).toContain('Basics editable')
    expect(content(mounted.root)).not.toContain('missing in Basics')
    expect(getElementById).toHaveBeenCalledWith('profile-description')
    expect(focus).toHaveBeenCalledOnce()
    mounted.app.unmount()
    vi.unstubAllGlobals()
  })

  it('names what becomes public: the own bucket as a whole, any other place by its folder', async () => {
    s3Endpoint.value = 'https://s3.test'
    profiles.value = []
    const mounted = await mountApp(ProfileNewView)
    await fillPublic(mounted.root)
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    expect(content(mounted.root)).toContain('Every file in this bucket becomes public, including files outside this folder')
    // The bucket stands alone; the folder has its own field.
    expect(content(mounted.root)).not.toContain('profiles-group-1/profiles/example-profile/')

    await typeValue(input(mounted.root, 'aria-label', 'Publish destination folder'), '/shared//rules/')
    expect(content(mounted.root)).toContain('Every file in this folder becomes public')
    expect(content(mounted.root)).toContain('shared/rules/')
    expect(button(mounted.root, 'Publish and make folder public').props.disabled).toBe(false)
    mounted.app.unmount()
  })

  it('shows the very folder that is written and opened', async () => {
    const mounted = await mountApp(ProfileNewView)
    await fillPublic(mounted.root)
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    await typeValue(input(mounted.root, 'aria-label', 'Publish destination folder'), 'Field data/rules')
    expect(content(mounted.root)).toContain('Fielddata/rules/')
    expect(content(mounted.root)).not.toContain('Field data/rules/')
    await click(button(mounted.root, 'Publish and make folder public'))
    await flush()
    expect(publishProfileArtifacts.mock.calls[0]![3]).toEqual({ bucket: 'profiles-group-1', prefix: 'Fielddata/rules' })
    mounted.app.unmount()
  })

  it('names the usual folder when nothing of the typed one can be used', async () => {
    const mounted = await mountApp(ProfileNewView)
    await fillPublic(mounted.root)
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    await typeValue(input(mounted.root, 'aria-label', 'Publish destination folder'), 'ÄÖ')
    expect(content(mounted.root)).toMatch(/files outside this folder.*profiles\/[a-z-]+\//s)
    mounted.app.unmount()
  })

  it('takes no change while it publishes, in any step, and opens again when that fails', async () => {
    const mounted = await mountApp(ProfileNewView)
    const locked = (node: HostNode | null): boolean => Boolean(node && (node.props.inert || locked(node.parent)))
    const description = () => input(mounted.root, 'data-field', 'description')
    await fillBasics(mounted.root)
    expect(locked(description())).toBe(false)
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    let refuse: (error: Error) => void = () => {}
    createMetadata.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)))
    // The click ends only with the answer of the node.
    void click(button(mounted.root, 'Publish to group'))
    await flush()
    await click(button(mounted.root, 'Back'))
    expect(locked(button(mounted.root, 'Add entity rule'))).toBe(true)
    await click(button(mounted.root, 'Back'))
    expect(locked(description())).toBe(true)
    refuse(new Error('The node did not answer.'))
    await flush()
    await flush()
    expect(locked(description())).toBe(false)
    expect(description().value).toBe('What this profile requires.')
    mounted.app.unmount()
  })

  it('starts with the group only and creates it without a storage session', async () => {
    const mounted = await mountApp(ProfileNewView)
    await fillBasics(mounted.root)
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))

    expect(content(mounted.root)).toContain('Ready to publish')
    expect(button(mounted.root, 'Publish to group').props.disabled).toBe(false)

    await click(button(mounted.root, 'Publish to group'))
    await flush()
    expect(createMetadata.mock.calls[0]?.[0]).toMatchObject({ public: false })
    expect(publishProfileArtifacts).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('belongs to the group of the top bar and follows it', async () => {
    groups.value = [{ id: 'group-1', name: 'Research group' }, { id: 'group-2', name: 'Second group' }]
    activeGroupId.value = 'group-2'
    const mounted = await mountApp(ProfileNewView)
    expect(content(mounted.root)).toContain('Group group-2')
    activeGroupId.value = 'group-1'
    await flush()
    expect(content(mounted.root)).toContain('Group group-1')
    activeGroupId.value = ''
    mounted.app.unmount()
  })

  it('fills the default group once the group list arrives', async () => {
    groups.value = []
    const mounted = await mountApp(ProfileNewView)
    expect(content(mounted.root)).toContain('Group ')
    expect(content(mounted.root)).not.toContain('Group group-2')

    groups.value = [{ id: 'group-2', name: 'Late group' }]
    await flush()

    expect(content(mounted.root)).toContain('Group group-2')
    mounted.app.unmount()
  })
})

describe('ProfileNewView edit', () => {
  beforeEach(() => {
    route.name = 'profile-edit'
    route.params = { profileId: 'example' }
    profiles.value = [storedProfile]
    profileItems.value = [{ document_id: 'doc-1', group_id: 'group-1' }]
  })

  it('seeds the stored crate and saves it in place', async () => {
    const mounted = await mountApp(ProfileNewView)
    await flush()

    expect(loadProfileCrate).toHaveBeenCalledWith('doc-1', expect.objectContaining({ force: true }))
    const text = content(mounted.root)
    expect(text).toContain('Edit profile')
    expect(text).toContain('Basics locked')
    expect(input(mounted.root, 'data-field', 'name').value).toBe('Example profile')

    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Save profile'))
    await flush()

    expect(replaceMetadataRoCrate).toHaveBeenCalledWith('doc-1', expect.objectContaining({
      rocrate: expect.objectContaining({ '@graph': expect.any(Array) }),
      public: false,
    }))
    expect(createMetadata).not.toHaveBeenCalled()
    expect(routerPush).toHaveBeenCalledWith({ name: 'profile', params: { profileId: 'doc-1' } })
    mounted.app.unmount()
  })

  it('saves on top of the revision the form was filled from', async () => {
    crateRevision = 'revision-1'
    const mounted = await mountApp(ProfileNewView)
    await flush()

    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Save profile'))
    await flush()
    expect(replaceMetadataRoCrate).toHaveBeenCalledWith('doc-1', expect.objectContaining({ expected_revision: 'revision-1' }))
    mounted.app.unmount()
  })

  it('keeps the visibility the node stores when the list is older', async () => {
    getMetadataDocument.mockResolvedValue({ public: true })
    const mounted = await mountApp(ProfileNewView)
    await flush()
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    // It is public already, so the button opens nothing new.
    await click(button(mounted.root, 'Save profile'))
    await flush()
    expect(replaceMetadataRoCrate).toHaveBeenCalledWith('doc-1', expect.objectContaining({ public: true }))
    mounted.app.unmount()
  })

  it('looks up the datasets when the node stores a public profile the list calls group only', async () => {
    getMetadataDocument.mockResolvedValue({ public: true })
    const mounted = await mountApp(ProfileNewView)
    await flush()
    await click(button(mounted.root, 'Toggle visibility'))
    expect(referenceIri?.value).toBe('https://w3id.org/aruna/profile/doc-1')
    mounted.app.unmount()
  })

  it('makes no new profile when the opened one leaves the list', async () => {
    crateRevision = 'revision-1'
    const mounted = await mountApp(ProfileNewView)
    await flush()
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    profiles.value = []
    fetchRoCrateRaw.mockRejectedValueOnce(new Api.ApiError(404, 'Not found'))
    await click(button(mounted.root, 'Save profile'))
    await flush()
    expect(createMetadata).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Profile not found. Changes not saved.')

    // A list that only lags behind the node does not stop the save.
    await click(button(mounted.root, 'Save profile'))
    await flush()
    expect(createMetadata).not.toHaveBeenCalled()
    expect(replaceMetadataRoCrate).toHaveBeenCalledWith('doc-1', expect.objectContaining({ expected_revision: 'revision-1' }))
    mounted.app.unmount()
  })

  it('writes neither files nor profile over a change made since the form was opened', async () => {
    profiles.value = [{ ...storedProfile, managed: true }]
    crateRevision = 'revision-1'
    const mounted = await mountApp(ProfileNewView)
    await flush()
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    crateRevision = 'revision-2'
    await click(button(mounted.root, 'Save profile'))
    await flush()
    expect(replaceMetadataRoCrate).not.toHaveBeenCalled()
    expect(publishProfileArtifacts).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Conflict. Profile not saved. Reload the latest version.')
    mounted.app.unmount()
  })

  it('names the folder that holds the files of the edited profile, also when another one is chosen', async () => {
    openEndpoint.value = 'https://s3.other.test'
    profiles.value = [{ ...storedProfile, managed: true, artifactUrl: 'https://s3.test/shared/profiles/old/mode.json' }]
    const mounted = await mountApp(ProfileNewView)
    await flush()
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    await typeValue(input(mounted.root, 'aria-label', 'Publish destination folder'), 'profiles/new')
    await click(button(mounted.root, 'Save profile'))
    await flush()
    expect(publishProfileArtifacts.mock.calls[0]!.slice(3)).toEqual([{ bucket: 'shared', prefix: 'profiles/new' }, { bucket: 'shared', prefix: 'profiles/old' }])
    mounted.app.unmount()
  })

  it('keeps the folder of a published profile that is saved again', async () => {
    profiles.value = [{ ...storedProfile, managed: true, artifactUrl: 'https://s3.test/shared/profiles/old/mode.json' }]
    const mounted = await mountApp(ProfileNewView)
    await flush()
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    expect(content(mounted.root)).toContain('profiles/old/')
    await click(button(mounted.root, 'Save profile'))
    await flush()
    const folder = { bucket: 'shared', prefix: 'profiles/old' }
    expect(publishProfileArtifacts.mock.calls[0]!.slice(3)).toEqual([folder, folder])
    mounted.app.unmount()
  })

  it('names the conflict when the node refuses the revision', async () => {
    replaceMetadataRoCrate.mockRejectedValue(new Api.ApiError(412, 'Precondition failed', 'Precondition failed', { error: 'Precondition failed' }))
    const mounted = await mountApp(ProfileNewView)
    await flush()
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Save profile'))
    await flush()
    expect(content(mounted.root)).toContain('Conflict. Profile not saved. Reload the latest version.')
    expect(routerPush).not.toHaveBeenCalledWith({ name: 'profile', params: { profileId: 'doc-1' } })
    mounted.app.unmount()
  })

  it('edits the profile a document id names when groups share its slug', async () => {
    profiles.value = [{ ...storedProfile, name: 'Alpha profile', documentId: 'doc-a' }, { ...storedProfile, name: 'Beta profile', documentId: 'doc-b' }]
    route.params = { profileId: 'doc-b' }
    const mounted = await mountApp(ProfileNewView)
    await flush()

    expect(loadProfileCrate).toHaveBeenCalledWith('doc-b', expect.anything())
    expect(input(mounted.root, 'data-field', 'name').value).toBe('Beta profile')

    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Save profile'))
    await flush()
    expect(replaceMetadataRoCrate).toHaveBeenCalledWith('doc-b', expect.anything())
    expect(routerPush).toHaveBeenCalledWith({ name: 'profile', params: { profileId: 'doc-b' } })
    mounted.app.unmount()
  })

  it('preserves unmodeled content through the actual edit and save path', async () => {
    const original = await fetchRoCrateRaw()
    loadProfileCrate.mockResolvedValue(Rocrate.parseProfileCrate(original))
    original['@context'] = [original['@context'], { custom: 'https://example.org/custom/' }]
    original['custom:provenance'] = { source: 'imported', nested: [1, { keep: true }] }
    const entries = original['@graph'] as Record<string, unknown>[]
    const root = entries.find((entry) => entry['@id'] === './')!
    root['custom:note'] = { '@value': 'Keep this', '@language': 'de' }
    root['@type'] = [...root['@type'] as string[], 'https://example.org/CustomProfile']
    root.hasPart = [...root.hasPart as unknown[], { '@id': 'custom.ttl' }]
    const resources = 'http://www.w3.org/ns/dx/prof/hasResource'
    root[resources] = [...root[resources] as unknown[], { '@id': '#custom-artifact' }]
    const custom = [
      { '@id': 'custom.ttl', '@type': 'File', text: 'verbatim custom constraints', 'custom:flag': false },
      { '@id': '#custom-artifact', '@type': 'ResourceDescriptor', hasArtifact: { '@id': 'custom.ttl' } },
      { '@id': '#other', '@type': 'CreativeWork', 'custom:values': [0, false, { nested: ['keep'] }] },
    ]
    entries.push(...custom)
    const metadata = entries.find((entry) => entry['@id'] === 'ro-crate-metadata.json')!
    metadata['custom:identifier'] = 'keep-descriptor'
    const before = structuredClone(original)
    fetchRoCrateRaw.mockResolvedValue(original)
    const mounted = await mountApp(ProfileNewView)
    await flush()
    await typeValue(input(mounted.root, 'data-field', 'name'), 'Edited profile')
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Save profile'))
    await flush()
    expect(fetchRoCrateRaw).toHaveBeenLastCalledWith('doc-1')
    const saved = replaceMetadataRoCrate.mock.calls[0]![1].rocrate
    expect(saved['@context']).toEqual(original['@context'])
    expect(saved['custom:provenance']).toEqual(original['custom:provenance'])
    const savedEntries = saved['@graph'] as Record<string, unknown>[]
    expect(savedEntries.find((entry) => entry['@id'] === './')).toMatchObject({
      name: 'Edited profile', 'custom:note': root['custom:note'],
      datePublished: '2026-09-01', license: { '@id': 'https://example.org/license' },
      '@type': expect.arrayContaining(['https://example.org/CustomProfile']),
      hasPart: expect.arrayContaining([{ '@id': 'custom.ttl' }]),
      [resources]: expect.arrayContaining([{ '@id': '#custom-artifact' }]),
    })
    expect(savedEntries).toEqual(expect.arrayContaining(custom))
    expect(savedEntries.find((entry) => entry['@id'] === 'ro-crate-metadata.json')).toEqual(metadata)
    expect(original).toEqual(before)
    mounted.app.unmount()
  })

  it('refuses an edit seeded only from a summary when the complete profile fails to load', async () => {
    loadProfileCrate.mockRejectedValueOnce(new Error('The complete profile is unavailable'))
    route.query = { step: '3' }
    const mounted = await mountApp(ProfileNewView)
    await flush()
    expect(content(mounted.root)).toContain('The complete profile is unavailable')
    expect(() => button(mounted.root, 'Save profile')).toThrow()

    await click(button(mounted.root, 'Try again'))
    await flush()
    expect(content(mounted.root)).not.toContain('The complete profile is unavailable')
    expect(button(mounted.root, 'Save profile')).toBeDefined()
    mounted.app.unmount()
  })

  it('shows no field before the stored profile is read, so nothing typed is overwritten', async () => {
    const stored = deferred<object>()
    loadProfileCrate.mockReturnValueOnce(stored.promise)
    const mounted = await mountApp(ProfileNewView)
    await flush()
    expect(content(mounted.root)).toContain('Loading the profile')
    expect(() => input(mounted.root, 'data-field', 'name')).toThrow()

    stored.resolve({})
    await flush()
    await flush()
    expect(input(mounted.root, 'data-field', 'name').value).toBe('Example profile')
    mounted.app.unmount()
  })

  it('says when no profile has the asked name and reads the list again', async () => {
    profiles.value = []
    refreshProfiles.mockImplementationOnce(async () => { profiles.value = [storedProfile] })
    const mounted = await mountApp(ProfileNewView)
    expect(content(mounted.root)).toContain('Profile not found.')
    await click(button(mounted.root, 'Try again'))
    await flush()
    await flush()
    expect(input(mounted.root, 'data-field', 'name').value).toBe('Example profile')
    mounted.app.unmount()
  })

  it('keeps the draft and refuses replacement when the original crate cannot load', async () => {
    const mounted = await mountApp(ProfileNewView)
    await flush()
    fetchRoCrateRaw.mockRejectedValue(new Error('Original profile is unavailable'))
    await typeValue(input(mounted.root, 'data-field', 'description'), 'Unsaved changes')
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Save profile'))
    await flush()
    expect(replaceMetadataRoCrate).not.toHaveBeenCalled()
    expect(publishProfileArtifacts).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Original profile is unavailable')
    await click(button(mounted.root, 'Back'))
    await click(button(mounted.root, 'Back'))
    expect(input(mounted.root, 'data-field', 'description').value).toBe('Unsaved changes')
    mounted.app.unmount()
  })

  it.each(['route', 'session'])('refuses a stale original-crate load after the %s changes', async (changed) => {
    const original = await fetchRoCrateRaw()
    const pending = deferred<unknown>()
    const mounted = await mountApp(ProfileNewView)
    await flush()
    fetchRoCrateRaw.mockReturnValue(pending.promise)
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    const save = button(mounted.root, 'Save profile').props.onClick as () => Promise<void>
    const saving = save()
    if (changed === 'route') route.params = {}
    else sessionEpoch.value++
    await flush()
    pending.resolve(original)
    await saving
    expect(replaceMetadataRoCrate).not.toHaveBeenCalled()
    expect(createMetadata).not.toHaveBeenCalled()
    expect(publishProfileArtifacts).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('opens on the public choice when Make public sent the author here', async () => {
    route.query = { visibility: 'public' }
    const mounted = await mountApp(ProfileNewView)
    await flush()

    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Save and make bucket public'))
    await flush()

    expect(replaceMetadataRoCrate).toHaveBeenCalledWith('doc-1', expect.objectContaining({ public: true }))
    mounted.app.unmount()
  })

  it('fences profile seeding when the edit route changes', async () => {
    const otherProfile: MetadataProfile = {
      ...storedProfile,
      id: 'other',
      documentId: 'doc-2',
      name: 'Other profile',
      shortName: 'Other',
    }
    profiles.value = [storedProfile, otherProfile]
    profileItems.value.push({ document_id: 'doc-2', group_id: 'group-1' })
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    loadProfileCrate.mockImplementation((id: string) => id === 'doc-1' ? first.promise : second.promise)
    const mounted = await mountApp(ProfileNewView)

    route.params = { profileId: 'other' }
    await flush()
    second.resolve({})
    await flush()
    expect(input(mounted.root, 'data-field', 'name').value).toBe('Other profile')

    first.resolve({})
    await flush()
    expect(input(mounted.root, 'data-field', 'name').value).toBe('Other profile')
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Save profile'))
    await flush()
    expect(replaceMetadataRoCrate).toHaveBeenCalledWith('doc-2', expect.anything())
    mounted.app.unmount()
  })

  it('warns with the datasets that declare a public profile', async () => {
    profiles.value = [{ ...storedProfile, managed: true }]
    const mounted = await mountApp(ProfileNewView)
    await flush()
    // Still public, so no dataset can be stranded and nothing is looked up.
    expect(referenceIri?.value).toBeNull()

    await click(button(mounted.root, 'Toggle visibility'))
    expect(referenceIri?.value).toBe('https://w3id.org/aruna/profile/doc-1')

    referenceWarning.value = {
      message: '2 datasets declare this profile. Datasets of other groups will no longer be able to save until they remove it or the profile is public again.',
      failed: false,
      incomplete: false,
      datasets: [
        { documentId: 'doc-a', groupId: 'group-2', title: 'Imaging set' },
        { documentId: 'doc-b', groupId: 'group-1', title: 'Sequencing run' },
      ],
    }
    await flush()

    const text = content(mounted.root)
    expect(text).toContain('2 datasets declare this profile.')
    expect(text).toContain('Imaging set')
    expect(text).toContain('Sequencing run')

    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    expect(content(mounted.root)).toContain('2 datasets declare this profile.')
    expect(button(mounted.root, 'Save profile').props.disabled).toBe(false)
    mounted.app.unmount()
  })

  it('looks up nothing unless a stored public profile narrows', async () => {
    // Stored as a group profile: saving it again strands nobody.
    const groupOnly = await mountApp(ProfileNewView)
    await flush()
    expect(referenceIri?.value).toBeNull()
    groupOnly.app.unmount()

    route.name = 'profile-new'
    route.params = {}
    const creating = await mountApp(ProfileNewView)
    await fillBasics(creating.root)
    await click(button(creating.root, 'Toggle visibility'))

    expect(referenceIri?.value).toBeNull()
    expect(content(creating.root)).not.toContain('declare this profile')
    creating.app.unmount()
  })

  it('allows the change when the lookup fails', async () => {
    profiles.value = [{ ...storedProfile, managed: true }]
    const mounted = await mountApp(ProfileNewView)
    await flush()
    await click(button(mounted.root, 'Toggle visibility'))
    referenceWarning.value = {
      message: 'Could not check which datasets declare this profile.',
      failed: true,
      incomplete: false,
      datasets: [],
    }
    await flush()

    expect(content(mounted.root)).toContain('Could not check which datasets declare this profile.')
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    expect(content(mounted.root)).toContain('Could not check which datasets declare this profile.')
    expect(button(mounted.root, 'Save profile').props.disabled).toBe(false)
    mounted.app.unmount()
  })

  it('resets the builder when an edit route becomes create', async () => {
    const mounted = await mountApp(ProfileNewView)
    await flush()
    expect(input(mounted.root, 'data-field', 'name').value).toBe('Example profile')

    route.name = 'profile-new'
    route.params = {}
    await flush()

    expect(content(mounted.root)).toContain('New profile')
    expect(input(mounted.root, 'data-field', 'name').value).toBe('')
    mounted.app.unmount()
  })
})

describe('ProfileNewView draft guard', () => {
  it('asks before leaving with unsaved edits and keeps the draft', async () => {
    const mounted = await mountApp(ProfileNewView)
    await fillBasics(mounted.root)

    const leaving = leaveGuard?.()
    await flush()
    expect(content(mounted.root)).toContain('Discard draft')

    await click(button(mounted.root, 'Keep editing'))
    await expect(leaving).resolves.toBe(false)
    expect(content(mounted.root)).not.toContain('Discard draft')
    mounted.app.unmount()
  })

  it('leaves on discard, and leaves silently after a submit', async () => {
    const mounted = await mountApp(ProfileNewView)
    await fillPublic(mounted.root)

    const leaving = leaveGuard?.()
    await flush()
    await click(button(mounted.root, 'Discard'))
    await expect(leaving).resolves.toBe(true)

    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Next'))
    await click(button(mounted.root, 'Publish and make bucket public'))
    await flush()

    await expect(leaveGuard?.()).resolves.toBe(true)
    expect(content(mounted.root)).not.toContain('Discard draft')
    mounted.app.unmount()
  })

  it('warns before unloading the tab with unsaved edits, and not after a submit', async () => {
    let listener: ((event: { preventDefault: () => void }) => void) | null = null
    const addEventListener = vi.fn((type: string, fn: (event: { preventDefault: () => void }) => void) => {
      if (type === 'beforeunload') listener = fn
    })
    const removeEventListener = vi.fn((type: string, fn: unknown) => {
      if (type === 'beforeunload' && listener === fn) listener = null
    })
    vi.stubGlobal('window', { addEventListener, removeEventListener })
    try {
      const mounted = await mountApp(ProfileNewView)
      const fire = () => {
        const preventDefault = vi.fn()
        listener?.({ preventDefault })
        return preventDefault
      }
      expect(listener).not.toBeNull()
      expect(fire()).not.toHaveBeenCalled()
      await click(button(mounted.root, 'Toggle visibility'))
      expect(fire()).toHaveBeenCalledOnce()
      await click(button(mounted.root, 'Toggle visibility'))
      expect(fire()).not.toHaveBeenCalled()

      await fillPublic(mounted.root)
      expect(fire()).toHaveBeenCalledOnce()

      await click(button(mounted.root, 'Next'))
      await click(button(mounted.root, 'Next'))
      await click(button(mounted.root, 'Publish and make bucket public'))
      await flush()

      expect(fire()).not.toHaveBeenCalled()
      mounted.app.unmount()
      expect(listener).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
