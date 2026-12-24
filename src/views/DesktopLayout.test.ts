import * as VueRuntime from 'vue'
import { createSSRApp, defineComponent, h, ref, type Component } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Nav from '@/components/layout/nav'
import * as State from '@/composables/aruna/state'
import * as Utils from '@/lib/utils'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import { bootRestoring } from '@/composables/aruna/restoreGate'

const route = { name: 'dashboard', path: '/app', hash: '' }
const permissions = {
  isRealmAdmin: ref(false),
  canInspectUsers: ref(false),
  isManagementNode: ref(false),
  currentUser: ref({ id: 'u1' }),
  authToken: ref('t'),
}
const probeRealm = vi.fn(async () => undefined)
const appQuit = vi.fn(async () => undefined)
const watchNode = vi.fn()
const unwatchNode = vi.fn()
const realmReach = ref('reachable')
const nodeStatus = ref<{
  enrolled: boolean
  realmMismatch?: { expected: string; actual: string; realmUrl: string } | null
  updateRequired?: { local: string; realm: string } | null
} | null>(null)
const nodeState = ref<'stopped' | 'starting' | 'running' | 'error' | 'unknown'>('unknown')
const nodeLoaded = ref(false)
let desktopMode = false
const pageLoader = vi.fn(async () => ({}))
const resolveRoute = vi.fn((_to: string) => ({ matched: [{ components: { default: pageLoader } }] }))

const RouterLinkStub = defineComponent({
  props: { to: { type: [String, Object], required: true } },
  setup(props, { slots }) {
    return () => h('a', { href: typeof props.to === 'string' ? props.to : '#' }, slots.default?.())
  },
})
const EmptyStub = defineComponent(() => () => null)
const SlotStub = defineComponent((_, { slots }) => () => slots.default?.())
const pageOpened = vi.fn()
const RouterViewStub = defineComponent(() => {
  pageOpened()
  return () => h('div', 'routed-view')
})
const NodeDownStub = defineComponent(() => () => h('div', 'node-down'))
const UpdateStub = defineComponent({
  props: { local: String, realm: String },
  setup: (props) => () => h('div', `update-required ${props.local} ${props.realm}`),
})
const RealmUnreachableStub = defineComponent(() => () => h('div', 'realm-unreachable'))
const SideNavStub = defineComponent((_, { slots }) => () => h('aside', slots.footer?.({ collapsed: false })))
// Records the variant it was handed, which is how the desktop chrome is chosen.
const TopBarStub = defineComponent({
  props: { variant: { type: String, default: 'portal' } },
  setup: (props) => () => h('div', `topbar:${props.variant}`),
})
const icons = new Proxy({}, { get: () => EmptyStub })
let legal: Array<{ label: string; href: string; external: boolean }> = []
const portalConfig = () => ({
  apiBaseUrl: '/api/v1',
  authCallbackOrigin: '',
  features: {} as Record<string, boolean>,
  terminology: { gatewayUrl: 'https://terminology.example/api-gateway' },
})

const Notice = compileClientComponent(new URL('../components/ui/Notice.vue', import.meta.url), {
  '@lucide/vue': new Proxy({}, { get: () => ({ render: () => null }) }),
  vue: VueRuntime,
  '@/lib/utils': Utils,
})

const layoutModules = {
  vue: VueRuntime,
  'vue-router': {
    RouterLink: RouterLinkStub,
    RouterView: RouterViewStub,
    useRoute: () => route,
    useRouter: () => ({ push: () => {}, resolve: resolveRoute }),
  },
  '@lucide/vue': icons,
  '@/components/layout/SideNav.vue': moduleDefault(SideNavStub),
  '@/components/dashboard/TopBar.vue': moduleDefault(TopBarStub),
  '@/components/layout/GlobalErrorBanner.vue': moduleDefault(EmptyStub),
  '@/components/layout/RealmUnreachable.vue': moduleDefault(RealmUnreachableStub),
  '@/components/layout/NodeDown.vue': moduleDefault(NodeDownStub),
  '@/views/desktop/UpdateRequiredView.vue': moduleDefault(UpdateStub),
  '@/components/data/TransfersPanel.vue': moduleDefault(EmptyStub),
  '@/components/storage/KeyIssueNotice.vue': moduleDefault(EmptyStub),
  '@/components/assistant/AssistantLauncher.vue': moduleDefault(EmptyStub),
  '@/components/assistant/AssistantPanel.vue': moduleDefault(EmptyStub),
  '@/components/docs/TourOverlay.vue': moduleDefault(EmptyStub),
  '@/composables/uploadQueueState': { uploadQueueItems: ref([]) },
  '@/lib/chunk-recovery': { asyncChunkError: vi.fn() },
  '@/components/ui/Notice.vue': moduleDefault(Notice),
  '@/components/ui/Spinner.vue': moduleDefault(EmptyStub),
  '@/composables/aruna/restoreGate': { bootRestoring },
  '@/composables/aruna/state': State,
  '@/composables/useAruna': { useAruna: () => ({ ...permissions, bootstrapped: ref(true) }) },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/components/layout/FeatureHidden.vue': moduleDefault(SlotStub),
  '@/composables/assistantState': {
    assistantOffered: ref(false),
    assistantOpen: ref(false),
    assistantPageOpen: ref(false),
    assistantUnread: ref(0),
    assistantWarning: ref(''),
  },
  '@/composables/useTour': { bindTourRouter: () => {}, tourActive: ref(false) },
  // No Desk shows in these tests, so the assistant has no window there and the floating panel is the chat.
  '@/composables/useAssistantDesk': { useAssistantDesk: () => ({ chatWindow: ref(null) }) },
  '@/lib/tutorial/session': { bindTutorialRouter: () => {}, tutorialActive: ref(false) },
  '@/composables/useDeviceStatus': {
    useDeviceStatus: () => ({
      status: nodeStatus,
      state: nodeState,
      loaded: nodeLoaded,
      deviceClient: ref(null),
      start: watchNode,
      stop: unwatchNode,
    }),
  },
  '@/lib/config': { featureEnabled: () => true, portalConfig, legalLinks: () => legal },
  '@/lib/desktop': { isDesktop: () => desktopMode },
  '@/lib/desktopBridge': { appQuit },
  '@/lib/desktopBoot': { probeRealm, realmReach },
  '@/lib/utils': Utils,
  '@/components/layout/nav': Nav,
  '@/components/dashboard/MobileNav.vue': moduleDefault(EmptyStub),
  '@/components/federation/LinkOffer.vue': moduleDefault(EmptyStub),
}
const DesktopLayoutClient = compileClientComponent(new URL('./DesktopLayout.vue', import.meta.url), layoutModules)
const AppLayoutClient = compileClientComponent(new URL('./AppLayout.vue', import.meta.url), layoutModules)

let DesktopLayout: Component
let AppLayout: Component

beforeAll(async () => {
  vi.doMock('vue-router', () => ({
    RouterLink: RouterLinkStub,
    RouterView: RouterViewStub,
    useRoute: () => route,
    useRouter: () => ({ resolve: vi.fn(() => ({ fullPath: '/app', matched: [] })) }),
  }))
  vi.doMock('@/composables/useAruna', () => ({ useAruna: () => permissions }))
  vi.doMock('@/composables/usePortalFeatures', () => ({ usePortalFeatures: () => ({ shown: () => true }) }))
  vi.doMock('@/components/layout/FeatureHidden.vue', () => ({ default: SlotStub }))
  vi.doMock('@/composables/assistantState', () => ({
    assistantOffered: ref(false),
    assistantOpen: ref(false),
    assistantPageOpen: ref(false),
    assistantUnread: ref(0),
    assistantWarning: ref(''),
  }))
  vi.doMock('@/composables/useTour', () => ({ bindTourRouter: () => {}, tourActive: ref(false) }))
  vi.doMock('@/lib/tutorial/session', () => ({ bindTutorialRouter: () => {}, tutorialActive: ref(false) }))
  vi.doMock('@/composables/useDeviceStatus', () => ({
    useDeviceStatus: () => ({
      status: nodeStatus,
      state: nodeState,
      loaded: nodeLoaded,
      deviceClient: ref(null),
      start: watchNode,
      stop: unwatchNode,
    }),
  }))
  vi.doMock('@/lib/config', () => ({ featureEnabled: () => true, portalConfig, legalLinks: () => legal }))
  vi.doMock('@/lib/desktopBridge', () => ({ appQuit }))
  vi.doMock('@/lib/desktopBoot', () => ({ probeRealm, realmReach }))
  vi.doMock('@/components/dashboard/TopBar.vue', () => ({ default: TopBarStub }))
  vi.doMock('@/components/dashboard/MobileNav.vue', () => ({ default: EmptyStub }))
  vi.doMock('@/components/layout/AppLogo.vue', () => ({ default: EmptyStub }))
  vi.doMock('@/components/layout/GlobalErrorBanner.vue', () => ({ default: EmptyStub }))
  vi.doMock('@/components/layout/RealmUnreachable.vue', () => ({ default: RealmUnreachableStub }))
  vi.doMock('@/components/federation/LinkOffer.vue', () => ({ default: defineComponent(() => () => null) }))
  vi.doMock('@/components/layout/NodeDown.vue', () => ({ default: NodeDownStub }))
  vi.doMock('@/views/desktop/UpdateRequiredView.vue', () => ({ default: UpdateStub }))
  vi.doMock('@/components/data/TransfersPanel.vue', () => ({ default: EmptyStub }))
  vi.doMock('@/components/storage/KeyIssueNotice.vue', () => ({ default: EmptyStub }))
  vi.doMock('@/components/assistant/AssistantLauncher.vue', () => ({ default: EmptyStub }))
  vi.doMock('@/components/assistant/AssistantPanel.vue', () => ({ default: EmptyStub }))
  vi.doMock('@/components/docs/TourOverlay.vue', () => ({ default: EmptyStub }))
  DesktopLayout = (await import('./DesktopLayout.vue')).default
  AppLayout = (await import('./AppLayout.vue')).default
})

beforeEach(() => {
  for (const permission of Object.values(permissions)) permission.value = false
  route.name = 'dashboard'
  route.path = '/app'
  route.hash = ''
  realmReach.value = 'reachable'
  nodeStatus.value = null
  nodeState.value = 'unknown'
  nodeLoaded.value = false
  appQuit.mockReset().mockResolvedValue(undefined)
  desktopMode = false
  bootRestoring.value = false
  pageLoader.mockClear()
  resolveRoute.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function destinations(html: string): string[] {
  return [...new Set(Array.from(html.matchAll(/href="(\/app(?:\/[^"?]*)?)/g), (match) => match[1] as string))]
}

describe('desktop shell', () => {
  it('lists the web entries plus This computer above Groups', async () => {
    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(destinations(html)).toEqual([
      '/app',
      '/app/buckets',
      '/app/datasets',
      '/app/profiles',
      '/app/compute',
      '/app/device',
      '/app/groups',
      '/app/status',
      '/app/settings',
      '/app/docs/v1',
    ])
    expect(html.match(/role="separator"/g)).toHaveLength(1)
    for (const gone of ['Sync', 'Activity', 'Tools', 'Runs']) expect(html).not.toContain(`>${gone}<`)
    expect(html).toContain('This computer')
    expect(html).toContain('Groups')
    expect(html).toContain('Status')
  })

  it('shows only the update screen when the realm runs another version', async () => {
    nodeStatus.value = { enrolled: true, updateRequired: { local: '3.0.0-alpha.131', realm: '3.0.0-alpha.133' } }

    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(html).toContain('update-required 3.0.0-alpha.131 3.0.0-alpha.133')
    expect(html).not.toContain('routed-view')
    expect(html).not.toContain('topbar:desktop')
    expect(destinations(html)).toEqual([])
  })

  it('keeps the shell while the versions match', async () => {
    nodeStatus.value = { enrolled: true, updateRequired: null }

    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(html).not.toContain('update-required')
    expect(html).toContain('routed-view')
  })

  it('carries one flat list with no group headings', async () => {
    permissions.isRealmAdmin.value = true

    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(html.match(/<ul/g)).toHaveLength(1)
    for (const heading of ['Machine', 'Realm', 'Help']) expect(html).not.toContain(heading)
  })

  it('wears the desktop chrome and no way back to a landing page', async () => {
    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(html).toContain('topbar:desktop')
    expect(html).not.toContain('Back to landing')
    expect(html).toContain('Skip to content')
  })

  it('renders the quit entry only in the desktop shell', async () => {
    const desktop = await renderToString(createSSRApp(DesktopLayout))
    const portal = await renderToString(createSSRApp(AppLayout))

    expect(desktop).toContain('Quit Aruna Desktop')
    expect(portal).not.toContain('Quit Aruna Desktop')
  })

  it('ends every portal page with one line of legal links above the mobile bar and the assistant button', async () => {
    expect(await renderToString(createSSRApp(AppLayout))).toMatch(/<main[^>]*class="[^"]*pb-32 md:pb-20/)

    legal = [
      { label: 'Imprint', href: 'https://uni.example.org/imprint', external: true },
      { label: 'Terms', href: '/legal/1', external: false },
    ]
    try {
      const html = await renderToString(createSSRApp(AppLayout))
      const line = html.match(/<\/main>(?:<!--.*?-->)?<nav aria-label="Legal" class="([^"]*)">(.*?)<\/nav>/s)

      expect(html).not.toMatch(/<main[^>]*class="[^"]*pb-20/)
      expect(line?.[1]).toContain('pb-32')
      expect(line?.[1]).toContain('md:pb-20')
      expect(line?.[2]).toMatch(/href="https:\/\/uni\.example\.org\/imprint"[^>]*>Imprint<\/a>/)
      expect(line?.[2]).toMatch(/href="\/legal\/1"[^>]*>Terms<\/a>/)
    } finally {
      legal = []
    }
  })

  it('loads the main pages once at idle time on desktop and never in the browser', async () => {
    const idle = vi.fn((run: () => void) => run())
    vi.stubGlobal('window', { requestIdleCallback: idle })
    desktopMode = true
    const desktop = await mountApp(DesktopLayoutClient)

    expect(idle).toHaveBeenCalledOnce()
    expect(resolveRoute).toHaveBeenCalledWith('/app/device')
    expect(pageLoader).toHaveBeenCalledTimes(10)
    desktop.app.unmount()

    desktopMode = false
    idle.mockClear()
    pageLoader.mockClear()
    const browser = await mountApp(DesktopLayoutClient)

    expect(idle).not.toHaveBeenCalled()
    expect(pageLoader).not.toHaveBeenCalled()
    browser.app.unmount()
  })

  it('asks the shell to quit and stays busy when it accepts', async () => {
    const mounted = await mountApp(DesktopLayoutClient)

    await click(button(mounted.root, 'Quit Aruna Desktop'))

    expect(appQuit).toHaveBeenCalledOnce()
    expect(content(mounted.root)).toContain('Quitting…')
    mounted.app.unmount()
  })

  it('returns the quit entry with the shell error on failure', async () => {
    appQuit.mockRejectedValueOnce(new Error('The shell refused to quit.'))
    const mounted = await mountApp(DesktopLayoutClient)

    await click(button(mounted.root, 'Quit Aruna Desktop'))

    expect(content(mounted.root)).toContain('Quit Aruna Desktop')
    expect(content(mounted.root)).toContain('The shell refused to quit.')
    mounted.app.unmount()
  })

  it('adds the admin destinations a realm admin may reach', async () => {
    permissions.isRealmAdmin.value = true
    permissions.canInspectUsers.value = true

    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(destinations(html)).toEqual(expect.arrayContaining(['/app/admin', '/app/admin/users']))
    expect(html.match(/role="separator"/g)).toHaveLength(2)
    expect(html).toContain('Admin')
    expect(html).not.toContain('Quarantine')
  })

  it('carries one navigation and no mobile bar', async () => {
    // The bottom bar belongs to the browser portal; the shell is one window,
    // and it renders the More sheet that would come with it.
    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(html.match(/<nav/g)).toHaveLength(1)
    expect(html).not.toContain('More')
    expect(html).not.toContain('md:hidden')
  })

  it.each(['stopped', 'error'] as const)('blocks routed views when an enrolled node is %s', async (state) => {
    nodeLoaded.value = true
    nodeStatus.value = { enrolled: true }
    nodeState.value = state

    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(html).toContain('node-down')
    expect(html).not.toContain('routed-view')
  })

  it('blocks routed views for a stopped recreated realm', async () => {
    nodeLoaded.value = true
    nodeStatus.value = {
      enrolled: false,
      realmMismatch: {
        expected: 'old-realm',
        actual: 'new-realm',
        realmUrl: 'https://realm.example',
      },
    }
    nodeState.value = 'stopped'

    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(html).toContain('node-down')
    expect(html).not.toContain('routed-view')
  })

  it('keeps routed views reachable while the node is running', async () => {
    nodeLoaded.value = true
    nodeStatus.value = { enrolled: true }
    nodeState.value = 'running'

    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(html).toContain('routed-view')
    expect(html).not.toContain('node-down')
  })

  it('keeps routed views reachable before the device is enrolled', async () => {
    nodeLoaded.value = true
    nodeStatus.value = { enrolled: false }
    nodeState.value = 'stopped'

    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(html).toContain('routed-view')
    expect(html).not.toContain('node-down')
  })

  it('keeps This device reachable while the enrolled node is down', async () => {
    route.name = 'device'
    route.path = '/app/device'
    nodeLoaded.value = true
    nodeStatus.value = { enrolled: true }
    nodeState.value = 'error'

    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(html).toContain('routed-view')
    expect(html).not.toContain('node-down')
  })

  it('starts routed views only after the stored sign-in is back', async () => {
    bootRestoring.value = true
    expect(await renderToString(createSSRApp(AppLayout))).not.toContain('routed-view')
    expect(await renderToString(createSSRApp(DesktopLayout))).not.toContain('routed-view')

    bootRestoring.value = false
    expect(await renderToString(createSSRApp(AppLayout))).toContain('routed-view')
    expect(await renderToString(createSSRApp(DesktopLayout))).toContain('routed-view')
  })

  it.each([['portal', AppLayoutClient], ['desktop', DesktopLayoutClient]])('closes the open page of the %s shell when another tab signs its account out, and for nothing less', async (_shell, layout) => {
    const { startRenewal } = await import('@/composables/aruna/renewal')
    const { announceSignOut, setApiBaseUrl, setAuthToken } = await import('@/composables/aruna/session')
    const mint = (sub: string, iat: number) => `x.${btoa(JSON.stringify({ sub, iat, exp: iat + 86_400 }))}.x`
    const now = Math.floor(Date.now() / 1000)
    const [first, renewed, again] = [mint('ada', now), mint('ada', now + 1), mint('ada', now + 2)]
    const stored: Record<string, string> = {}
    let listener: (event: unknown) => void = () => undefined
    let messages: unknown[] = []
    const write = (key: string, newValue: string | null) => {
      messages.push({ key, oldValue: stored[key] ?? null, newValue })
      if (newValue === null) delete stored[key]
      else stored[key] = newValue
    }
    const { app } = await mountApp(layout)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })))
    vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {} })
    vi.stubGlobal('window', {
      location: { origin: 'https://portal.test' },
      addEventListener: (_type: string, added: typeof listener) => (listener = added),
      removeEventListener: () => {},
      localStorage: { getItem: (key: string) => stored[key] ?? null, setItem: write, removeItem: (key: string) => write(key, null) },
    })
    // The other tab writes, then this tab hears of it; `later` is stored before it does.
    const elsewhere = async (token: string, later = '') => {
      const here = State.authToken.value
      messages = []
      if (token) window.localStorage.setItem(State.currentTokenKey()!, token)
      else {
        setAuthToken('')
        announceSignOut(here)
      }
      State.authToken.value = here
      if (later) stored[State.currentTokenKey()!] = later
      messages.forEach(listener)
      await flush()
    }
    State.realmInfo.value = { realm_id: 'R', nodes: [] } as never
    setAuthToken(first)
    const stop = startRenewal()
    await flush()
    pageOpened.mockClear()

    await elsewhere(renewed)
    expect(State.authToken.value).toBe(renewed)
    // The same person signed in again before this tab woke up, then the shell moved to another node.
    await elsewhere('', again)
    expect(State.authToken.value).toBe(again)
    setApiBaseUrl('https://node.test/api/v1', { keepToken: true })
    await flush()
    State.realmInfo.value = { realm_id: 'R', nodes: [] } as never
    setAuthToken(again)
    await flush()
    expect(pageOpened).not.toHaveBeenCalled()

    await elsewhere('')
    expect(State.authToken.value).toBe('')
    expect(pageOpened).toHaveBeenCalledTimes(1)
    stop()
    app.unmount()
  })

  it('keeps the realm failure page ahead of the node failure page', async () => {
    realmReach.value = 'unreachable'
    nodeLoaded.value = true
    nodeStatus.value = { enrolled: true }
    nodeState.value = 'stopped'

    const html = await renderToString(createSSRApp(DesktopLayout))

    expect(html).toContain('realm-unreachable')
    expect(html).not.toContain('node-down')
  })
})
