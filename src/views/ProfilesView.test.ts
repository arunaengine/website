import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Assignable from '@/lib/profiles/assignable'
import * as Labels from '@/lib/profiles/labels'
import * as ProfileMode from '@/lib/profiles/mode'
import * as Rocrate from '@/lib/profiles/rocrate'
import * as ProfileUri from '@/lib/profiles/uri'
import * as EntityTypes from '@/lib/profiles/entityTypes'
import * as Lift from '@/lib/shacl/lift'
import * as Utils from '@/lib/utils'
import * as FirstPaint from '@/composables/useFirstPaint'
import type { MetadataProfile } from '@/data/types'

const profile: MetadataProfile = {
  id: 'example',
  documentId: 'doc-1',
  name: 'Example profile',
  shortName: 'Example',
  description: 'Stored description',
  domain: 'RO-Crate Profile',
  version: '0.1.0',
  iconColor: '#335DC6',
  entityRules: [],
  propertyRules: [],
  suggestedKeywords: [],
  managed: false,
}

const profiles = ref<MetadataProfile[]>([profile])
const profileItems = ref([{ document_id: 'doc-1', group_id: 'group-1', document_path: 'profiles/example' }])
const currentUser = ref<{ id: string; preferredProfileId?: string } | null>({ id: 'user-1' })
const userInfo = ref({ groups: [{ group_id: 'group-1' }] })
const profileCrateParses = ref<Record<string, unknown>>({ 'doc-1': { entityRules: [] } })
const fullCrates = ref<Record<string, unknown>>({})
const saving = ref(false)
const loading = ref(false)
const bootstrapped = ref(true)
const ruleState = ref('ready')
const routerPush = vi.fn(async () => undefined)
const loadRoCrate = vi.fn()
const updateUserProfile = vi.fn()
const loadProfileCrate = vi.fn(async (_id: string): Promise<object> => ({}))
const route = reactive({ name: 'profiles', params: {} as Record<string, string> })

const EmptyStub = defineComponent(() => () => null)
const icons = new Proxy({}, { get: () => EmptyStub })
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const Passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const PageHeaderStub = defineComponent({
  props: { title: String },
  setup: (props, { slots }) => () => h('header', [h('h1', props.title), slots.actions?.()]),
})

const ProfilesView = compileClientComponent(new URL('./ProfilesView.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Switch.vue': moduleDefault({ render: () => null }),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent(() => () => null)),
  '@/composables/usePicker': await import('@/composables/usePicker'),
  '@/components/ui/Input.vue': moduleDefault(defineComponent(() => () => null)),
  'vue-router': { useRoute: () => route, useRouter: () => ({ push: routerPush }) },
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  '@/components/dashboard/PageHeader.vue': moduleDefault(PageHeaderStub),
  '@/components/ui/InfoHint.vue': moduleDefault(Passthrough),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Dialog.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogClose.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogFooter.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/ShareBar.vue': moduleDefault({ render: () => null }),
  '@/components/ui/SectionHeading.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Passthrough),
  '@/components/ui/ExternalLink.vue': moduleDefault(Passthrough),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/Spinner.vue': moduleDefault(EmptyStub),
  '@/components/ui/EmptyState.vue': moduleDefault(Passthrough),
  '@/components/ui/ListSkeleton.vue': moduleDefault(EmptyStub),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(EmptyStub),
  '@/components/metadata/profile-builder/LiftNotesPanel.vue': moduleDefault(EmptyStub),
  '@/composables/useFirstPaint': FirstPaint,
  '@/composables/useRepository': { useGroupRights: () => ({ writesDocument: (group: string, path: string) => path.startsWith('profiles/') && userInfo.value.groups.some((entry) => entry.group_id === group) }) },
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ writable: VueRuntime.computed(() => userInfo.value.groups) }) },
  '@/composables/useAruna': {
    profileRulesLoadState: (options: { unavailable: boolean }) => (options.unavailable ? 'unavailable' : ruleState.value),
    useAruna: () => ({
      profiles,
      profileItems,
      currentUser,
      userInfo,
      loading,
      bootstrapped,
      updateUserProfile,
      saving,
      loadRoCrate,
      loadProfileCrate,
      profileCrateParses,
      deleteMetadataDocument: vi.fn(),
      fullCrates,
      refreshProfiles: vi.fn(async () => undefined),
    }),
  },
  '@/lib/profiles/assignable': Assignable,
  '@/lib/profiles/labels': Labels,
  '@/lib/profiles/mode': ProfileMode,
  '@/lib/profiles/rocrate': Rocrate,
  '@/lib/profiles/uri': ProfileUri,
  '@/lib/profiles/entityTypes': EntityTypes,
  '@/lib/shacl/lift': Lift,
  '@/lib/utils': Utils,
})

beforeEach(() => {
  routerPush.mockClear()
  profiles.value = [profile]
})

describe('ProfilesView', () => {
  it('marks a group profile and offers to publish it', async () => {
    const mounted = await mountApp(ProfilesView)
    const text = content(mounted.root)

    expect(text).toContain('Group only')
    expect(text).toContain('For this group’s datasets')

    await click(button(mounted.root, 'Make public'))
    expect(routerPush).toHaveBeenCalledWith({
      name: 'profile-edit',
      params: { profileId: 'example' },
      query: { visibility: 'public' },
    })
    mounted.app.unmount()
  })

  it('opens a profile named by its document id, as persistent links do', async () => {
    route.name = 'profile'
    route.params = { profileId: 'doc-1' }
    const mounted = await mountApp(ProfilesView)

    expect(content(mounted.root)).toContain('Example profile')
    expect(content(mounted.root)).not.toContain('Select a profile')
    mounted.app.unmount()
    route.name = 'profiles'
    route.params = {}
  })

  it('opens the document a link names when two groups share its slug', async () => {
    profiles.value = [
      { ...profile, id: 'shared', documentId: 'doc-a', name: 'Alpha profile' },
      { ...profile, id: 'shared', documentId: 'doc-b', name: 'Beta profile' },
    ]
    profileItems.value = [{ document_id: 'doc-b', group_id: 'group-1', document_path: 'profiles/shared' }]
    route.name = 'profile'
    route.params = { profileId: 'doc-b' }
    const mounted = await mountApp(ProfilesView)

    expect(content(nodes(mounted.root).find((node) => node.tag === 'h1')!)).toBe('Profiles')
    const marked = nodes(mounted.root).filter((node) => node.tag === 'button' && node.props['aria-current'] === 'true')
    expect(marked.map((node) => content(node))).toEqual([expect.stringContaining('Beta profile')])
    await click(marked[0])
    expect(routerPush).toHaveBeenCalledWith({ name: 'profile', params: { profileId: 'doc-b' } })
    await click(button(mounted.root, 'Edit'))
    expect(routerPush).toHaveBeenCalledWith({ name: 'profile-edit', params: { profileId: 'doc-b' } })
    mounted.app.unmount()
    profileItems.value = [{ document_id: 'doc-1', group_id: 'group-1', document_path: 'profiles/example' }]
    route.name = 'profiles'
    route.params = {}
  })

  it('keeps profiles of two groups with one path name apart as the default', async () => {
    profiles.value = [
      { ...profile, id: 'shared', documentId: 'doc-a', name: 'Alpha profile' },
      { ...profile, id: 'shared', documentId: 'doc-b', name: 'Beta profile' },
    ]
    route.params = { profileId: 'doc-b' }
    // An older setting that both could mean marks neither.
    currentUser.value = { id: 'user-1', preferredProfileId: 'shared' }
    const mounted = await mountApp(ProfilesView)
    expect(content(mounted.root)).not.toContain('Your default')
    await click(button(mounted.root, 'Set default'))
    expect(updateUserProfile).toHaveBeenCalledWith({ set_attributes: { 'ui.preferred_profile_path': 'profiles/doc-b' } })

    currentUser.value = { id: 'user-1', preferredProfileId: 'doc-b' }
    await flush()
    const marked = nodes(mounted.root).filter((node) => node.tag === 'li' && content(node).includes('Your default'))
    expect(marked.map((node) => content(node))).toEqual([expect.stringContaining('Beta profile')])
    mounted.app.unmount()
    currentUser.value = { id: 'user-1' }
    route.params = {}
  })

  it('marks a public profile as public', async () => {
    profiles.value = [{ ...profile, managed: true }]
    const mounted = await mountApp(ProfilesView)

    expect(content(mounted.root)).toContain('Public')
    expect(() => button(mounted.root, 'Make public')).toThrow()
    mounted.app.unmount()
  })

  it('shows rule counts only once the rules are loaded', async () => {
    let mounted = await mountApp(ProfilesView)
    // A count of zero is left out.
    expect(content(mounted.root)).not.toContain('0 recommended')
    mounted.app.unmount()

    ruleState.value = 'unavailable'
    mounted = await mountApp(ProfilesView)
    expect(content(mounted.root)).not.toContain('recommended')
    expect(content(mounted.root)).not.toContain('Optional')
    mounted.app.unmount()
    ruleState.value = 'ready'
  })

  it('names the version, counts the properties by level and names the required ones in the tooltip', async () => {
    const rule = (label: string, obligation: string) => ({ id: label, label, kind: 'text', valueName: label, obligation })
    profiles.value = [{ ...profile, entityRules: [{ id: 'root', label: 'Root dataset', type: 'https://schema.org/Dataset', propertyRules: [rule('Name', 'MUST'), rule('License', 'SHOULD')] }] as never }]
    const mounted = await mountApp(ProfilesView)
    const text = content(mounted.root)
    expect(text).toContain('Version 0.1.0')
    expect(text).toContain('Required1')
    expect(nodes(mounted.root).find((node) => content(node).trim() === 'Required1' && node.props.title)?.props.title).toBe('Name')
    expect(text).toContain('Recommended1')
    expect(text).not.toContain('Optional')
    mounted.app.unmount()
  })

  it('offers a stored profile for download only as it was read, and counts nothing before', async () => {
    const saved: string[] = []
    vi.stubGlobal('document', { createElement: () => ({ click: () => saved.push('file'), remove: () => {} }), body: { appendChild: () => {} } })
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:', revokeObjectURL: () => {} })
    const stored = { '@graph': [{ '@id': './' }] }
    loadRoCrate.mockRejectedValueOnce(new Error('The node did not answer.')).mockResolvedValueOnce(stored)
    let mounted = await mountApp(ProfilesView)
    await click(nodes(mounted.root).find((node) => node.props.onClick && content(node).includes('Profile RO-Crate'))!)
    expect(saved).toEqual([])
    expect(content(mounted.root)).toContain('The node did not answer.')
    expect(content(mounted.root)).not.toContain('Profile RO-Crate')

    await click(button(mounted.root, 'Retry'))
    await click(nodes(mounted.root).find((node) => node.props.onClick && content(node).includes('Profile RO-Crate'))!)
    expect(saved).toEqual(['file'])
    mounted.app.unmount()
    vi.unstubAllGlobals()

    // A second profile of the list, of which only the summary is known.
    profiles.value = [profile, { ...profile, id: 'unread', documentId: 'doc-2', name: 'Unread profile' }]
    mounted = await mountApp(ProfilesView)
    const row = (name: string) => content(nodes(mounted.root).find((node) => node.tag === 'li' && content(node).includes(name))!)
    expect(row('Example profile')).toContain('0 properties')
    expect(row('Unread profile')).not.toContain('properties')
    mounted.app.unmount()
  })

  it('routes the create and edit actions to the profile wizard', async () => {
    const mounted = await mountApp(ProfilesView)

    await click(button(mounted.root, 'New profile'))
    expect(routerPush).toHaveBeenCalledWith({ name: 'profile-new' })

    await click(button(mounted.root, 'Edit'))
    expect(routerPush).toHaveBeenCalledWith({ name: 'profile-edit', params: { profileId: 'example' } })
    mounted.app.unmount()
  })
})
