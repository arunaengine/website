import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, element, moduleDefault, mountApp, nodes } from '@/test/clientRender'

const narrow = ref(true)
const assistantDock = ref(0)
let query: () => string = () => ''
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)

vi.stubGlobal('window', { localStorage: { getItem: () => null, setItem: () => {} } })

const SideNav = compileClientComponent(new URL('./SideNav.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a'), useRoute: () => ({ path: '/app', query: {} }) },
  '@vueuse/core': { useMediaQuery: (asked: () => string) => { query = asked; return narrow } },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/layout/AppLogo.vue': moduleDefault(Empty),
  '@/components/ui/Popover.vue': moduleDefault(Plain('div')),
  '@/components/layout/nav': await import('@/components/layout/nav'),
  '@/composables/useAruna': { useAruna: () => ({ currentUser: ref({ id: 'u1' }), isRealmAdmin: ref(false), canInspectUsers: ref(false) }) },
  '@/composables/useAuth': { useAuth: () => ({ authPending: ref(false) }) },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/assistantState': { assistantOffered: ref(false), assistantDock },
  '@/lib/desktop': { isDesktop: () => false },
  '@/lib/config': { legalLinks: () => [], portalConfig: () => ({ landing: false }), featureEnabled: () => false, computeEnabled: () => false },
})

describe('the side navigation', () => {
  it('opens the rail of a narrow window with Expand, and closes it again', async () => {
    const { root, app } = await mountApp(SideNav)
    const toggle = () => element(root, (node) => node.tag === 'button' && String(node.props['aria-label'] ?? '').endsWith('sidebar'))

    expect(toggle().props['aria-label']).toBe('Expand sidebar')
    expect(toggle().props['aria-expanded']).toBe(false)
    await click(toggle())
    expect(toggle().props['aria-label']).toBe('Collapse sidebar')
    expect(nodes(root).some((node) => node.tag === 'aside' && String(node.props.class).includes('w-56'))).toBe(true)
    await click(toggle())
    expect(toggle().props['aria-label']).toBe('Expand sidebar')
    app.unmount()
  })

  it('counts a docked assistant as a narrower window', async () => {
    const { app } = await mountApp(SideNav)
    expect(query()).toBe('(max-width: 1279.98px)')
    assistantDock.value = 400
    expect(query()).toBe('(max-width: 1679.98px)')
    assistantDock.value = 0
    app.unmount()
  })

  it('mounts and toggles when browser storage is blocked', async () => {
    narrow.value = false
    vi.stubGlobal('window', {
      get localStorage() {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
    })
    try {
      const { root, app, errors } = await mountApp(SideNav)
      const toggle = () => element(root, (node) => node.tag === 'button' && String(node.props['aria-label'] ?? '').endsWith('sidebar'))
      expect(toggle().props['aria-label']).toBe('Collapse sidebar')
      await click(toggle())
      expect(toggle().props['aria-label']).toBe('Expand sidebar')
      expect(errors).toEqual([])
      app.unmount()
    } finally {
      narrow.value = true
      vi.stubGlobal('window', { localStorage: { getItem: () => null, setItem: () => {} } })
    }
  })
})
