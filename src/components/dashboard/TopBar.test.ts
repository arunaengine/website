import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import * as RouterRuntime from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as NodeDisplay from '@/components/nodes/node-display'
import * as Utils from '@/lib/utils'
import { button, click, compileClientComponent, content, element, moduleDefault, mountApp, nodes } from '@/test/clientRender'

const writableGroups = ref([{ group_id: 'g1' }])
const push = vi.fn()
let currentRoute: Record<string, unknown> = { fullPath: '/app' }
const signOut = vi.fn(async () => undefined)
const currentUser = ref<Record<string, unknown> | null>({ id: 'u1', name: 'Test User', email: 'me@example.org' })
const authError = ref<string | null>(null)
const refresh = vi.fn()
const nodeLabel = ref('online')
const nodeState = ref('running')
const watchNode = vi.fn()
const stopNode = vi.fn()
const assistantAvailable = ref(false)
const assistantWarning = ref('')
const openAssistant = vi.fn()
const ensureProviders = vi.fn()
const tes = ref(true)

const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const Marker = (text: string) => defineComponent(() => () => h('div', text))
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const StatusDotStub = defineComponent({
  props: { tone: String, label: String },
  setup: (props) => () => h('span', { 'aria-label': props.label }),
})
const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })

const TopBar = compileClientComponent(new URL('./TopBar.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': {
    ...RouterRuntime,
    RouterLink: defineComponent((_, { slots }) => () => h('a', slots.default?.())),
    useRoute: () => currentRoute,
    useRouter: () => ({ push }),
  },
  '@lucide/vue': icons,
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Avatar.vue': moduleDefault(Passthrough),
  '@/components/ui/Skeleton.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenuLabel.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuSeparator.vue': moduleDefault(Passthrough),
  '@/components/layout/AppLogo.vue': moduleDefault(Marker('logo')),
  '@/components/layout/ContextSwitcher.vue': moduleDefault(Marker('context switcher')),
  '@/components/dashboard/NotificationBell.vue': moduleDefault(Marker('bell')),
  '@/components/dashboard/SearchOverlay.vue': moduleDefault(Marker('datasets')),
  '@/components/ui/StatusDot.vue': moduleDefault(StatusDotStub),
  '@/components/nodes/node-display': NodeDisplay,
  '@/composables/useFederation': { homeRealmLabel: (id: string, own: string) => (id.endsWith(`@${own}`) ? null : 'Giessen Data') },
  '@/composables/useRealm': { useRealm: () => ({ realm: ref({ shortName: 'Testrealm' }), role: ref('realm-member') }) },
  '@/composables/useTheme': { useTheme: () => ({ isDark: ref(false), toggleTheme: vi.fn() }) },
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ writable: writableGroups }) },
  '@/composables/useAruna': {
    useAruna: () => ({ currentUser, authError, loading: ref(false), refresh }),
  },
  '@/composables/useAuth': {
    useAuth: () => ({
      hasSession: ref(true),
      signIn: vi.fn(),
      signOut,
      stage: ref('authenticated'),
      authPending: ref(false),
    }),
  },
  '@/composables/useDeviceStatus': {
    useDeviceStatus: () => ({ label: nodeLabel, state: nodeState, start: watchNode, stop: stopNode }),
  },
  '@/composables/useAssistantChat': {
    useAssistantChat: () => ({
      available: assistantAvailable,
      openPanel: openAssistant,
      ensureProviders,
    }),
  },
  '@/composables/assistantState': { assistantAvailable, assistantUnread: ref(0), assistantWarning },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/lib/config': { featureEnabled: (flag: string) => flag === 'tes' && tes.value },
  '@/lib/utils': Utils,
})

beforeEach(() => {
  push.mockClear()
  signOut.mockClear()
  watchNode.mockClear()
  currentUser.value = { id: 'u1', name: 'Test User', email: 'me@example.org' }
  authError.value = null
  refresh.mockClear()
  assistantAvailable.value = false
  assistantWarning.value = ''
  openAssistant.mockClear()
  tes.value = true
})

function launcher(root: Parameters<typeof content>[0]) {
  return element(root, (node) => node.props['aria-label'] === 'Open the assistant')
}

describe('portal chrome', () => {
  it('keeps the context switcher and offers every create action in one Add menu', async () => {
    const mounted = await mountApp(TopBar)
    const html = content(mounted.root)

    expect(html).toContain('context switcher')
    expect(html).toContain('datasets')
    expect(watchNode).not.toHaveBeenCalled()
    expect(element(mounted.root, (node) => node.props['aria-label'] === 'Add').tag).toBe('button')
    const targets: [string, unknown][] = [
      ['Upload files', { name: 'buckets', query: { addData: '1' } }],
      ['New bucket', { name: 'buckets', query: { create: 'bucket' } }],
      ['New run', { name: 'compute-new' }],
      ['New dataset', { name: 'dataset-new' }],
      ['New group', { name: 'groups', query: { create: 'group' } }],
    ]
    for (const [label, target] of targets) {
      await click(button(mounted.root, label))
      expect(push).toHaveBeenLastCalledWith(target)
    }
    mounted.app.unmount()
  })

  it('keeps the open bucket and folder as the upload target', async () => {
    currentRoute = { name: 'bucket', fullPath: '/app/buckets/b1', query: { prefix: 'raw/', node: 'n2' } }
    const mounted = await mountApp(TopBar)

    await click(button(mounted.root, 'Upload files'))
    expect(push).toHaveBeenLastCalledWith({ query: { prefix: 'raw/', node: 'n2', addData: '1' } })
    mounted.app.unmount()
    currentRoute = { fullPath: '/app' }
  })

  it('leaves New run out without the run service', async () => {
    tes.value = false
    const mounted = await mountApp(TopBar)

    expect(content(mounted.root)).toContain('New bucket')
    expect(content(mounted.root)).not.toContain('New run')
    mounted.app.unmount()
  })

  it('offers only New group to a person who may write in no group', async () => {
    writableGroups.value = []
    try {
      const mounted = await mountApp(TopBar)
      const text = content(mounted.root)
      for (const label of ['Upload files', 'New bucket', 'New run', 'New dataset']) expect(text).not.toContain(label)
      expect(text).toContain('New group')
      mounted.app.unmount()
    } finally {
      writableGroups.value = [{ group_id: 'g1' }]
    }
  })

  it('offers no Add menu without a user', async () => {
    currentUser.value = null
    const mounted = await mountApp(TopBar)

    expect(nodes(mounted.root).some((node) => node.props['aria-label'] === 'Add')).toBe(false)
    mounted.app.unmount()
  })

  it('carries the tour anchors of its own controls', async () => {
    // The search anchor belongs to SearchOverlay, which is stubbed here.
    assistantAvailable.value = true
    const mounted = await mountApp(TopBar)
    const anchors = nodes(mounted.root).map((node) => node.props['data-tour'])

    expect(anchors).toContain('top-create-dataset')
    expect(anchors).toContain('top-account')
    // The floating button is the one way to the assistant beside its page.
    expect(anchors).not.toContain('top-assistant')
    // The account button shows only the avatar on a narrow screen, so it carries its own name.
    const account = nodes(mounted.root).find((node) => node.props['data-tour'] === 'top-account')!
    expect(String(account.props['aria-label'])).toMatch(/^Settings and account of /)
    mounted.app.unmount()
  })

  it('opens the Access tab of the settings from the account menu', async () => {
    const mounted = await mountApp(TopBar)

    await click(button(mounted.root, 'Access'))

    expect(push).toHaveBeenCalledWith({ name: 'settings', query: { tab: 'access' } })
    mounted.app.unmount()
  })

  it('sends a sign-out back to the landing page', async () => {
    const mounted = await mountApp(TopBar)

    await click(button(mounted.root, 'Sign out'))

    expect(signOut).toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith({ name: 'landing' })
    mounted.app.unmount()
  })

  it('offers to retry the account read instead of saying the session expired', async () => {
    currentUser.value = null
    authError.value = 'Request timed out.'
    const mounted = await mountApp(TopBar)
    const text = content(mounted.root)

    expect(text).not.toContain('Session expired')
    expect(text).toContain('Account could not be read')
    await click(button(mounted.root, 'Account could not be read'))
    expect(refresh).toHaveBeenCalledOnce()
    mounted.app.unmount()
  })
})

describe('desktop chrome', () => {
  it('leads with this device, then the group switcher that names the realm', async () => {
    const mounted = await mountApp(TopBar, { props: { variant: 'desktop' } })
    const html = content(mounted.root)

    expect(html).toContain('New dataset')
    expect(html).toContain('online')
    expect(html.indexOf('online')).toBeLessThan(html.indexOf('context switcher'))
    expect(html).not.toContain('Testrealm')
    expect(html).toContain('datasets')
    expect(html).toContain('bell')
    expect(watchNode).toHaveBeenCalled()
    // The plate marks the state with an icon, no dot before the label.
    expect(nodes(mounted.root).some((node) => node.props['data-tone'] === 'done' && String(node.props.class).includes('text-status-ok'))).toBe(true)
    expect(nodes(mounted.root).some((node) => node.props['aria-label'] === 'online')).toBe(false)
    mounted.app.unmount()
  })

  it('follows the node state it is given', async () => {
    nodeLabel.value = 'stopped'
    nodeState.value = 'stopped'

    const mounted = await mountApp(TopBar, { props: { variant: 'desktop' } })

    expect(content(mounted.root)).toContain('stopped')
    mounted.app.unmount()
    nodeLabel.value = 'online'
    nodeState.value = 'running'
  })

  it('sends a sign-out back to the shell sign-in step', async () => {
    const mounted = await mountApp(TopBar, { props: { variant: 'desktop' } })

    await click(button(mounted.root, 'Sign out'))

    expect(signOut).toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith({ name: 'welcome-sign-in' })
    mounted.app.unmount()
  })
})
