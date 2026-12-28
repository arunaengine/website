import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { baseParse, NodeTypes } from '@vue/compiler-dom'
import { parse } from '@vue/compiler-sfc'
import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import * as RouterRuntime from 'vue-router'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
  type HostNode,
} from '@/test/clientRender'
import * as RouteTab from '@/composables/useRouteTab'
import * as Assignable from '@/lib/profiles/assignable'
import * as Utils from '@/lib/utils'

interface AstNode {
  type: number
  tag?: string
  props?: Array<{
    type: number
    name?: string
    value?: { content: string }
  }>
  children?: AstNode[]
  loc: { source: string }
}

const source = readFileSync(fileURLToPath(new URL('./SettingsView.vue', import.meta.url)), 'utf8')
const parsed = parse(source, { filename: 'SettingsView.vue' })
if (parsed.errors.length) throw parsed.errors[0]
if (!parsed.descriptor.template) throw new Error('SettingsView.vue has no template')
const root = baseParse(parsed.descriptor.template.content) as unknown as AstNode

function staticAttribute(node: AstNode, name: string): string | undefined {
  return node.props?.find((prop) => prop.type === NodeTypes.ATTRIBUTE && prop.name === name)?.value?.content
}

function classTokens(node: AstNode): string[] {
  return staticAttribute(node, 'class')?.split(/\s+/) ?? []
}

function findElementPath(
  node: AstNode,
  predicate: (candidate: AstNode) => boolean,
  ancestors: AstNode[] = [],
): AstNode[] | undefined {
  const path = node.type === NodeTypes.ELEMENT ? [...ancestors, node] : ancestors
  if (node.type === NodeTypes.ELEMENT && predicate(node)) return path
  for (const child of node.children ?? []) {
    const match = findElementPath(child, predicate, path)
    if (match) return match
  }
  return undefined
}

function collectElements(node: AstNode, predicate: (candidate: AstNode) => boolean): AstNode[] {
  const matches: AstNode[] = []
  if (node.type === NodeTypes.ELEMENT && predicate(node)) matches.push(node)
  for (const child of node.children ?? []) matches.push(...collectElements(child, predicate))
  return matches
}

describe('SettingsView responsive geometry', () => {
  it('holds auth-dependent panels behind the bootstrap first-paint gate', () => {
    expect(source).toContain("import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'")
    expect(source).toContain("import { useFirstPaint } from '@/composables/useFirstPaint'")
    expect(source).toContain(
      '() => bootstrapped.value && !loading.value && !authPending.value,',
    )

    const skeleton = source.indexOf('<div v-if="!painted"')
    const firstPanel = source.indexOf('<TabsContent')
    expect(skeleton).toBeGreaterThan(-1)
    expect(firstPanel).toBeGreaterThan(skeleton)
    expect(source).toContain('<template v-else>')
  })

  it('does not contain the removed placeholder control or identifiers', () => {
    const removedLabel = ['Hide sensitive', 'hashes by default'].join(' ')
    const removedCopy = ['Hash display controls', 'are local UI-only preferences.'].join(' ')
    const removedIdentifierParts = [
      ['hide', 'sensitive', 'hash'],
      ['hash', 'preference'],
      ['preferences', 'hash'],
    ]

    expect(source).not.toContain(removedLabel)
    expect(source).not.toContain(removedCopy)
    for (const parts of removedIdentifierParts) expect(source).not.toMatch(new RegExp(parts.join('[._-]?'), 'i'))
    expect(source).not.toContain("@/components/ui/Switch.vue")
    expect(collectElements(root, (node) => node.tag === 'Switch')).toHaveLength(0)
  })

  it('offers every settings section as a shareable tab', () => {
    // Groups live on the Groups page only; old ?tab=groups links redirect there.
    const tabIds = ['profile', 'access', 'devices', 'links', 'notifications', 'assistant', 'keys', 'appearance']
    const tabList = source.match(/const settingsTabs = \[([\s\S]*?)\] as const/)?.[1] ?? ''
    const declaredIds = Array.from(tabList.matchAll(/\{ id: '([^']+)'/g), (match) => match[1])
    const panelIds = collectElements(root, (node) => node.tag === 'TabsContent')
      .map((node) => staticAttribute(node, 'value'))
      .filter((id): id is string => Boolean(id))

    expect(declaredIds).toEqual(tabIds)
    expect(panelIds.sort()).toEqual([...tabIds].sort())
    // Tabs live in ?tab= so a section is a link a person can share or reload into.
    expect(source).toContain('const routeTab = useRouteTab(')
    expect(source).toContain("legacyTabs: Record<string, string> = { sessions: 'access', connection: 'access' }")
    expect(source).not.toContain('settingsSections')
    expect(source).not.toContain('onMobileTabsKeydown')
  })

  it('points the docs button at the topic of the open tab', () => {
    expect(source).toMatch(/<PageHeader title="Settings" [^>]*:docs="TAB_DOCS\[tab\]">/)
    const docs = source.match(/const TAB_DOCS[^=]*= \{([\s\S]*?)\n\}/)?.[1] ?? ''
    const tabs = Array.from(docs.matchAll(/^ {2}'?([a-z-]+)'?:/gm), (match) => match[1])
    expect(tabs).toEqual(['profile', 'access', 'devices', 'links', 'assistant', 'notifications', 'keys', 'appearance'])
  })

  it('offers its tabs as one select on a narrow screen instead of scrolling them', () => {
    const listPath = findElementPath(
      root,
      (node) => node.tag === 'TabsList' && staticAttribute(node, 'aria-label') === 'Settings sections',
    )
    expect(listPath).toBeDefined()
    expect(listPath?.some((node) => classTokens(node).includes('overflow-x-auto'))).toBe(false)
    expect(source).toContain(':picker="settingsTabs.map((entry) => ({ value: entry.id, label: entry.label, icon: entry.icon }))"')
    expect(collectElements(root, (node) => node.tag === 'TabsTrigger')).toHaveLength(1)
    expect(source).not.toContain('@4xl:grid-cols-[260px_1fr]')
    expect(source).not.toContain('lg:grid-cols-[260px_1fr]')
    expect(source).not.toContain('scroll-mt-20')
  })

  it('keeps the assistant tab holding the provider list', () => {
    // The chat's cogwheel links here with ?tab=assistant.
    const panel = collectElements(root, (node) => node.tag === 'TabsContent')
      .find((node) => staticAttribute(node, 'value') === 'assistant')

    expect(panel).toBeDefined()
    expect(collectElements(panel!, (node) => node.tag === 'AssistantProviders')).toHaveLength(1)
    expect(collectElements(panel!, (node) => node.tag === 'McpConnect')).toHaveLength(1)
  })

  it('keeps the provider keys on their own tab', () => {
    // The provider form and the composer link here with ?tab=keys.
    const panel = collectElements(root, (node) => node.tag === 'TabsContent')
      .find((node) => staticAttribute(node, 'value') === 'keys')

    expect(panel).toBeDefined()
    expect(collectElements(panel!, (node) => node.tag === 'VaultSettings')).toHaveLength(1)
    expect(collectElements(root, (node) => node.tag === 'AssistantProviders')).toHaveLength(1)
  })

  it('keeps the watched resources page reachable from the settings header', () => {
    expect(source).toContain("{ name: 'settings-watches' }")
    expect(source).toContain('Watched resources')
  })

})

const isAuthenticated = ref(true)
const authPending = ref(false)
const currentUser = ref<Record<string, unknown> | null>({ id: 'user-1', name: 'Ada' })
const userInfo = ref<Record<string, unknown> | null>({ user: { user_id: 'user-1' } })
const authToken = ref('token')
const apiBaseUrl = ref('/api/v1')
const desktop = ref(false)
const myGroups = ref<Array<Record<string, unknown>>>([])
const discoverableGroups = ref<Array<Record<string, unknown>>>([])

const profiles = ref<Array<Record<string, unknown>>>([])

const realm = ref({ id: 'here' })
const aruna = {
  realm,
  apiBaseUrl,
  authToken,
  currentUser,
  nodeInfo: ref(null),
  userInfo,
  myGroups,
  discoverableGroups,
  profiles,
  credentials: ref([]),
  authError: ref<string | null>(null),
  bootstrapped: ref(true),
  loading: ref(false),
  sessionEpoch: ref(1),
  saving: ref(false),
  refresh: vi.fn(async () => undefined),
  setAuthToken: vi.fn(),
  setApiBaseUrl: vi.fn(),
  updateUserProfile: vi.fn(async () => undefined),
  revokeS3Credential: vi.fn(async () => undefined),
}
const auth = {
  signIn: vi.fn(async () => undefined),
  requestSignIn: vi.fn(async () => undefined),
  isAuthenticated,
  authPending,
  stage: ref('idle'),
  stageError: ref<string | null>(null),
}

const Empty = defineComponent(() => () => null)
const icons = new Proxy({}, { get: () => Empty })
const Passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  setup: (props, { attrs }) => () => h('input', { ...attrs, value: props.modelValue }),
})
const PageHeaderStub = defineComponent({
  props: { title: String },
  setup: (props, { slots }) => () => h('header', [h('h1', props.title), slots.actions?.()]),
})
const TabsStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  setup: (props, { attrs, slots }) => () => h('div', { ...attrs, 'data-active': props.modelValue }, slots.default?.()),
})
const PanelStub = defineComponent({
  props: { value: { type: String, default: '' } },
  setup: (props, { slots }) => () => h('section', { 'data-panel': props.value }, slots.default?.()),
})
const TriggerStub = defineComponent({
  props: { value: { type: String, default: '' } },
  setup: (props, { slots }) => () => h('button', { 'data-tab': props.value }, slots.default?.()),
})
const labelled = (label: string) => defineComponent(() => () => h('div', label))
const RouteStub = defineComponent(() => () => h('div'))
let leaveGuard: (() => boolean | Promise<boolean>) | null = null

const SettingsView = compileClientComponent(new URL('./SettingsView.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent(() => () => null)),
  '@/composables/usePicker': await import('@/composables/usePicker'),
  'vue-router': { ...RouterRuntime, onBeforeRouteLeave: (guard: typeof leaveGuard) => (leaveGuard = guard) },
  '@/components/ui/DiscardDraftConfirm.vue': moduleDefault(defineComponent({
    props: { open: Boolean },
    emits: ['keep', 'discard'],
    setup: (props, { emit }) => () => (props.open ? h('aside', { 'data-leave': '' }, [h('button', { onClick: () => emit('keep') }, 'Keep editing'), h('button', { onClick: () => emit('discard') }, 'Discard')]) : null),
  })),
  '@lucide/vue': icons,
  '@/components/settings/ThemePreview.vue': moduleDefault({ render: () => null }),
  '@/lib/api': { apiOrigin: () => 'https://node.example' },
  '@/lib/desktop': { isDesktop: () => desktop.value },
  '@/components/layout/nav': { SETTINGS_TAB_ANCHORS: { access: 'settings-access', assistant: 'settings-assistant', keys: 'settings-keys' } },
  '@/lib/utils': Utils,
  '@/composables/useRouteTab': RouteTab,
  '@/composables/useAruna': { useAruna: () => aruna },
  '@/lib/profiles/assignable': Assignable,
  '@/composables/useAuth': { useAuth: () => auth },
  '@/composables/useFederation': { homeRealmLabel: (id: string, own: string) => (id.includes('@') && !id.endsWith(`@${own}`) ? 'Marine Data Realm' : null) },
  '@/composables/useTheme': { useTheme: () => ({ mode: ref('system'), setTheme: vi.fn() }) },
  '@/composables/useRefresh': { useRefresh: () => ({ busy: ref(false), refresh: vi.fn() }) },
  '@/composables/useFirstPaint': { useFirstPaint: () => ref(true) },
  '@/composables/useWatches': { useWatches: () => ({ available: ref(false) }) },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/components/dashboard/PageHeader.vue': moduleDefault(PageHeaderStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/RefreshButton.vue': moduleDefault(Empty),
  '@/components/ui/Badge.vue': moduleDefault(Passthrough),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Avatar.vue': moduleDefault(Empty),
  '@/components/ui/AccessBadge.vue': moduleDefault(Empty),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/components/ui/IconTile.vue': moduleDefault(Empty),
  '@/components/settings/SectionRow.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('section', [props.title, slots.actions?.()]) })),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.actions?.()))),
  '@/components/ui/Separator.vue': moduleDefault(Empty),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(Passthrough),
  '@/components/ui/Tabs.vue': moduleDefault(TabsStub),
  '@/components/ui/TabsList.vue': moduleDefault(Passthrough),
  '@/components/ui/TabsTrigger.vue': moduleDefault(TriggerStub),
  '@/components/ui/TabsContent.vue': moduleDefault(PanelStub),
  '@/components/groups/CreateGroupDialog.vue': moduleDefault(Empty),
  '@/components/data/CreateCredentialDialog.vue': moduleDefault(Empty),
  '@/components/onboarding/DevicesPanel.vue': moduleDefault(labelled('Devices panel')),
  '@/components/settings/SessionsPanel.vue': moduleDefault(labelled('Sessions panel')),
  '@/components/mounts/FileServerPanel.vue': moduleDefault(labelled('File server mounts')),
  '@/components/settings/S3SessionsPanel.vue': moduleDefault(defineComponent({
    props: { keys: Boolean },
    setup: (props) => () => h('div', props.keys ? 'S3 access keys' : 'S3 sessions only'),
  })),
  '@/components/settings/FeatureSettings.vue': moduleDefault(Empty),
  '@/components/settings/AssistantProviders.vue': moduleDefault(Empty),
  '@/components/settings/VaultSettings.vue': moduleDefault(Empty),
  '@/components/settings/SharedLinksPanel.vue': moduleDefault(Empty),
  '@/components/settings/NotificationChannels.vue': moduleDefault(labelled('Notification channels')),
  '@/components/settings/McpConnect.vue': moduleDefault(Empty),
  '@/components/federation/LinkAccount.vue': moduleDefault(Empty),
  '@/components/federation/LinkedLogins.vue': moduleDefault(Empty),
  '@/components/auth/ProviderLinks.vue': moduleDefault(Empty),
  '@/components/settings/ConnectTools.vue': moduleDefault(labelled('Connect tools section')),
  '@/lib/chunk-recovery': { asyncChunkError: vi.fn() },
})

async function mount(query: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/app/settings', name: 'settings', component: RouteStub },
      { path: '/app/settings/watches', name: 'settings-watches', component: RouteStub },
      { path: '/app/profiles', name: 'profiles', component: RouteStub },
      { path: '/app/groups/:id', name: 'group', component: RouteStub },
      { path: '/app/users/:id', name: 'user', component: RouteStub },
    ],
  })
  await router.push(`/app/settings${query}`)
  await router.isReady()
  return { ...(await mountApp(SettingsView, { router })), router }
}

function tabsRoot(node: HostNode): HostNode {
  return element(node, (candidate) => candidate.props['data-active'] !== undefined)
}

function panelText(node: HostNode, value: string): string {
  return content(element(node, (candidate) => candidate.props['data-panel'] === value))
}

// The tab setter replaces the route, so wait for the navigation, not a delay.
async function selectTab(router: Router, root: HostNode, value: string) {
  const settled = new Promise<void>((resolve) => {
    const stop = router.afterEach(() => {
      stop()
      resolve()
    })
  })
  ;(tabsRoot(root).props['onUpdate:modelValue'] as (next: string) => void)(value)
  await settled
  await flush()
}

describe('SettingsView access tab', () => {
  beforeEach(() => {
    isAuthenticated.value = true
    authPending.value = false
    currentUser.value = { id: 'user-1', name: 'Ada' }
    userInfo.value = { user: { user_id: 'user-1' } }
  })

  it('opens the devices on a tab of their own', async () => {
    const { root } = await mount('?tab=devices')

    expect(tabsRoot(root).props['data-active']).toBe('devices')
    expect(panelText(root, 'devices')).toContain('Devices panel')
    expect(panelText(root, 'access')).not.toContain('Devices panel')
  })

  it('stacks sign-ins, keys and the folded API connection', async () => {
    const { root, errors } = await mount('?tab=access')

    const text = panelText(root, 'access')
    expect(text).not.toContain('Interoperability')
    // The connection waits folded at the bottom.
    expect(source).toContain('<details data-section-row class="surface group/api')
    const markers = ['Sessions panel', 'S3 access keys', 'API connection']
    const positions = markers.map((marker) => text.indexOf(marker))
    expect(errors).toEqual([])
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((first, second) => first - second))
  })

  it('resolves legacy tab links to the merged panel', async () => {
    for (const query of ['?tab=sessions', '?tab=connection', '?tab=access']) {
      const { root } = await mount(query)
      expect(tabsRoot(root).props['data-active']).toBe('access')
    }
    expect(tabsRoot((await mount('?tab=profile')).root).props['data-active']).toBe('profile')
    expect(tabsRoot((await mount('?tab=nowhere')).root).props['data-active']).toBe('profile')
  })

  it('writes only current ids back to the query', async () => {
    const { root, router } = await mount('?tab=sessions')

    await selectTab(router, root, 'appearance')
    expect(router.currentRoute.value.query.tab).toBe('appearance')

    await selectTab(router, root, 'profile')
    expect(router.currentRoute.value.query.tab).toBeUndefined()
  })

  it('drops the signed-in row the sessions panel repeats', async () => {
    const { root } = await mount('?tab=access')

    const text = panelText(root, 'access')
    expect(text).not.toContain('Signed in as')
    expect(text).not.toContain('Sign out')
    expect(text).toContain('Identity details')
  })

  it('puts the tools and the one key list first in the desktop', async () => {
    desktop.value = true
    const { root } = await mount('?tab=access')
    await flush()
    const text = panelText(root, 'access')
    desktop.value = false

    expect(text.indexOf('Connect tools section')).toBeGreaterThanOrEqual(0)
    expect(text.indexOf('Connect tools section')).toBeLessThan(text.indexOf('API connection'))
    expect(text).not.toContain('S3 access keys')
  })

  it('keeps the web access tab without the desktop tools', async () => {
    const { root } = await mount('?tab=access')
    await flush()
    const text = panelText(root, 'access')

    expect(text).not.toContain('Connect tools section')
    expect(text).toContain('S3 access keys')
  })

  it('offers the API base URL on the web only', async () => {
    expect(panelText((await mount('?tab=access')).root, 'access')).toContain('API base URL')

    desktop.value = true
    const text = panelText((await mount('?tab=access')).root, 'access')
    desktop.value = false
    expect(text).not.toContain('API base URL')
    expect(text).not.toContain('VITE_ARUNA_API_BASE_URL')
    expect(text).toContain('API reference')
  })

  it('leaves the shell base alone when applying in the desktop app', async () => {
    desktop.value = true
    const { root } = await mount('?tab=access')
    // The shell switched from the realm to the local node after the draft was set.
    apiBaseUrl.value = 'http://127.0.0.1:34116/api/v1'
    aruna.setApiBaseUrl.mockClear()
    aruna.setAuthToken.mockClear()

    await click(button(root, 'Apply connection'))
    desktop.value = false
    apiBaseUrl.value = '/api/v1'
    expect(aruna.setApiBaseUrl).not.toHaveBeenCalled()
    expect(aruna.setAuthToken).toHaveBeenCalledWith('token')
  })

  it('keeps the signed-out entry point', async () => {
    isAuthenticated.value = false
    currentUser.value = null
    userInfo.value = null

    const text = panelText((await mount('?tab=access')).root, 'access')
    expect(text).toContain('Not signed in')
    expect(text).toContain('Sign in')
    expect(text).toContain('Onboarding secret')
    expect(text).toContain('Existing API token')
  })

  it('hands the advanced onboarding secret to the sign-in chooser', async () => {
    isAuthenticated.value = false
    currentUser.value = null
    userInfo.value = null
    auth.requestSignIn.mockClear()

    const { root } = await mount('?tab=access')
    const secret = input(root, 'id', 'settings-onboarding')
    ;(secret.props['onUpdate:modelValue'] as (value: string) => void)('secret-1')
    await flush()
    await click(button(root, 'Sign in'))
    expect(auth.requestSignIn).toHaveBeenCalledWith({ onboardingSecret: 'secret-1', redirectTo: '/app/settings' })
  })
})

describe('SettingsView default profile', () => {
  beforeEach(() => {
    myGroups.value = [{ id: 'group-1', name: 'Research group' }]
    profiles.value = [
      { id: 'public', name: 'Public profile', description: '', iconColor: '#fff', managed: true },
      // Another group's private profile: never assignable, under either rule.
      { id: 'other', name: 'Other group profile', description: '', iconColor: '#fff', managed: false, groupId: 'group-2' },
    ]
  })

  it('offers only profiles a dataset could declare', async () => {
    currentUser.value = { id: 'user-1', name: 'Ada' }
    const text = panelText((await mount('?tab=profile')).root, 'profile')

    expect(text).toContain('Public profile')
    expect(text).not.toContain('Other group profile')
    expect(text).toContain('1 profile is not listed here.')
  })

  it('saves only the default profile and keeps unsaved account drafts', async () => {
    currentUser.value = { id: 'user-1', name: 'Ada', email: 'ada@example.test' }
    userInfo.value = { user: { user_id: 'user-1', attributes: { email: 'ada@example.test' } } }
    aruna.updateUserProfile.mockClear().mockImplementationOnce(async () => {
      currentUser.value = { ...currentUser.value, preferredProfileId: 'public' }
    })
    const { root } = await mount('?tab=profile')
    const email = input(root, 'id', 'settings-email')
    ;(email.props['onUpdate:modelValue'] as (value: string) => void)('foo@')
    await flush()

    await click(button(root, 'Public profile'))
    const defaultSection = element(root, (node) => node.tag === 'section' && node.props['aria-labelledby'] === 'settings-default-profile-heading')
    await click(button(defaultSection, 'Save'))

    expect(aruna.updateUserProfile).toHaveBeenCalledWith({
      set_attributes: { 'ui.preferred_profile_path': 'profiles/public' },
    })
    expect(input(root, 'id', 'settings-email').props.value).toBe('foo@')
  })
})

describe('a visitor of another realm', () => {
  it('reads where the profile is kept in place of a form this realm cannot save', async () => {
    const own = currentUser.value
    currentUser.value = { id: '01J@home', name: 'Ada' }
    profiles.value = [{ id: 'public', name: 'Public profile', description: '', iconColor: '#fff', managed: true }]
    const { root } = await mount('?tab=profile')
    const text = panelText(root, 'profile')
    expect(text).toContain('Your profile is kept in Marine Data Realm. Change it there.')
    expect(text).not.toContain('Save')
    expect(text).not.toContain('Public profile')
    currentUser.value = own
    profiles.value = []
  })
})

describe('profile field visibility', () => {
  it('defaults only the name to public and saves explicit visibility choices', async () => {
    currentUser.value = { id: 'user-1', name: 'Ada', email: 'ada@example.test' }
    userInfo.value = { user: { user_id: 'user-1', attributes: { email: 'ada@example.test' } } }
    aruna.updateUserProfile.mockClear()
    const { root, errors } = await mount('?tab=profile')
    const name = element(root, (node) => node.props['aria-label'] === 'Make Full name public')
    const email = element(root, (node) => node.props['aria-label'] === 'Make Email public')
    expect((name as unknown as { checked: boolean }).checked).toBe(true)
    expect((email as unknown as { checked: boolean }).checked).toBe(false)
    for (const [node, checked] of [[name, false], [email, true]] as const) {
      Object.assign(node, { checked })
      for (const listener of node.listeners.get('change') ?? []) listener({ target: node })
    }
    await flush()
    const save = element(root, (node) => node.tag === 'button' && content(node).trim() === 'Save')
    await (save.props.onClick as () => Promise<void>)()
    expect(aruna.updateUserProfile).toHaveBeenCalledWith(expect.objectContaining({
      set_attributes: expect.objectContaining({ 'profile.visibility.name': 'private', 'profile.visibility.email': 'public' }),
    }))
    expect(errors).toEqual([])
  })

  it('sends only the changed fields and removes a cleared one', async () => {
    currentUser.value = { id: 'user-1', name: 'Ada', email: 'ada@example.test', affiliation: 'Old lab' }
    userInfo.value = { user: { user_id: 'user-1', attributes: { email: 'ada@example.test', affiliation: 'Old lab' } } }
    aruna.updateUserProfile.mockClear()
    const { root } = await mount('?tab=profile')
    const set = (id: string, value: string) => (input(root, 'id', id).props['onUpdate:modelValue'] as (value: string) => void)(value)
    set('settings-email', '')
    set('settings-orcid', '0000-0002-1825-0097')
    await flush()
    const save = element(root, (node) => node.tag === 'button' && content(node).trim() === 'Save')
    await (save.props.onClick as () => Promise<void>)()

    expect(aruna.updateUserProfile).toHaveBeenCalledWith({
      set_attributes: { orcid: '0000-0002-1825-0097' },
      remove_attributes: ['email'],
    })
  })

  it('takes no text while the account is saved, as the answer fills the fields again', async () => {
    currentUser.value = { id: 'user-1', name: 'Ada' }
    userInfo.value = { user: { user_id: 'user-1', attributes: {} } }
    const { root } = await mount('?tab=profile')
    const disabled = () => ['name', 'email', 'affiliation', 'orcid'].map((key) => Boolean(input(root, 'id', `settings-${key}`).props.disabled))
    expect(disabled()).toEqual([false, false, false, false])
    aruna.saving.value = true
    await flush()
    expect(disabled()).toEqual([true, true, true, true])
    aruna.saving.value = false
    await flush()
    expect(disabled()).toEqual([false, false, false, false])
  })

  it('offers no visibility for attributes that only the node sets', async () => {
    currentUser.value = { id: 'user-1', name: 'Ada' }
    userInfo.value = { user: { user_id: 'user-1', attributes: { lab: 'Reef', 'aruna-engine.org/email-verified': 'abc' } } }
    const { root } = await mount('?tab=profile')
    const text = panelText(root, 'profile')
    expect(text).toContain('lab')
    expect(text).not.toContain('aruna-engine.org')
  })

  it('asks before unsaved profile fields are left behind', async () => {
    currentUser.value = { id: 'user-1', name: 'Ada' }
    userInfo.value = { user: { user_id: 'user-1', attributes: {} } }
    const { root } = await mount('?tab=profile')
    const asked = () => nodes(root).some((node) => node.props['data-leave'] !== undefined)
    expect(await leaveGuard!()).toBe(true)

    const name = input(root, 'id', 'settings-name')
    ;(name.props['onUpdate:modelValue'] as (value: string) => void)('Grace')
    await flush()
    const stay = leaveGuard!()
    await flush()
    expect(asked()).toBe(true)
    await click(button(root, 'Keep editing'))
    expect(await stay).toBe(false)
    expect(asked()).toBe(false)
    expect(input(root, 'id', 'settings-name').props.value).toBe('Grace')

    const go = leaveGuard!()
    await flush()
    await click(button(root, 'Discard'))
    expect(await go).toBe(true)
  })

  it('keeps unsaved profile edits when another setting refreshes the profile', async () => {
    currentUser.value = { id: 'user-1', name: 'Ada' }
    userInfo.value = { user: { user_id: 'user-1', attributes: {} } }
    const { root } = await mount('?tab=profile')
    const name = element(root, (node) => node.tag === 'input' && node.props.value === 'Ada')
    ;(name.props['onUpdate:modelValue'] as (value: string) => void)('Grace')
    await flush()

    currentUser.value = { id: 'user-1', name: 'Ada' }
    userInfo.value = { user: { user_id: 'user-1', attributes: { 'ui.feature.watches': 'off' } } }
    await flush()

    expect(nodes(root).some((node) => node.tag === 'input' && node.props.value === 'Grace')).toBe(true)
  })
})
