import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'

const authToken = ref('')
const bootstrapped = ref(true)
const currentUser = ref<{ id: string } | null>(null)
const realmReach = ref<'reachable' | 'probing' | 'unreachable'>('unreachable')
const refresh = vi.fn(async () => undefined)
const probeRealm = vi.fn(async () => undefined)
const replace = vi.fn(async () => undefined)

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const Marker = (text: string) => defineComponent(() => () => h('div', text))

const WelcomeSignInView = compileClientComponent(new URL('./WelcomeSignInView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': {
    RouterLink: Passthrough,
    useRoute: () => ({ query: {} }),
    useRouter: () => ({ replace }),
  },
  '@/components/layout/AppLogo.vue': moduleDefault(Empty),
  '@/components/layout/RealmUnreachable.vue': moduleDefault(Marker('Realm unreachable')),
  '@/components/auth/SignInPanel.vue': moduleDefault(Marker('Sign in panel')),
  '@/components/ui/Button.vue': moduleDefault(Passthrough),
  '@/composables/useAruna': {
    useAruna: () => ({ authToken, bootstrapped, currentUser, refresh }),
  },
  '@/lib/desktopBoot': {
    probeRealm,
    realmOrigin: () => 'https://realm.test',
    realmReach,
  },
})

beforeEach(() => {
  authToken.value = ''
  bootstrapped.value = true
  currentUser.value = null
  realmReach.value = 'unreachable'
  refresh.mockReset().mockResolvedValue(undefined)
  probeRealm.mockReset().mockResolvedValue(undefined)
  replace.mockReset().mockResolvedValue(undefined)
})

describe('WelcomeSignInView', () => {
  it('restores a stored sign-in and opens the dashboard once the realm becomes reachable', async () => {
    refresh.mockImplementationOnce(async () => {
      authToken.value = 'stored-token'
      currentUser.value = { id: 'u-1' }
    })
    const { app, root, errors } = await mountApp(WelcomeSignInView)
    expect(content(root)).toContain('Realm unreachable')
    expect(refresh).not.toHaveBeenCalled()

    realmReach.value = 'probing'
    await flush()
    realmReach.value = 'reachable'
    await flush()
    await flush()

    expect(refresh).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith({ name: 'dashboard' })
    expect(errors).toEqual([])
    app.unmount()
  })

  it('stays on the sign-in panel when no valid stored sign-in comes back', async () => {
    const { app, root, errors } = await mountApp(WelcomeSignInView)

    realmReach.value = 'probing'
    await flush()
    realmReach.value = 'reachable'
    await flush()
    await flush()

    expect(refresh).toHaveBeenCalledTimes(1)
    expect(replace).not.toHaveBeenCalled()
    expect(content(root)).toContain('Sign in panel')
    expect(errors).toEqual([])
    app.unmount()
  })
})
