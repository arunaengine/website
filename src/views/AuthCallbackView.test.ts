import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import * as RouterRuntime from 'vue-router'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import { DEFAULT_PORTAL_CONFIG, type LoginOption, type PortalRuntimeConfig } from '@/lib/config'

const stage = ref('idle')
const stageError = ref<string | null>(null)
const claimOutcome = ref<string | null>(null)
const claimConsumed = ref(false)
let desktop = true
const completeSignIn = vi.fn(async (_params: URLSearchParams): Promise<string | null> => '/app')
const signIn = vi.fn()
const requestSignIn = vi.fn()
const retryOptions = vi.fn(() => ({ redirectTo: '/app' }))
const joinExistingAccount = vi.fn(async (_login?: LoginOption): Promise<string | null> => '/app')
const createNewAccount = vi.fn(async (): Promise<string | null> => '/app')
const matchBusy = ref(false)
const matchFailure = ref<string | null>(null)
const matchStale = ref(false)
const NFDI: LoginOption = { name: 'NFDI AAI', description: '', logo: '', params: {}, linkParams: {}, upstream: { provider: 'iam4nfdi', bridge: 'https://bridge.test/iam4nfdi' } }
let config: PortalRuntimeConfig = DEFAULT_PORTAL_CONFIG

const EmptyStub = defineComponent(() => () => null)
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })

const LoginOptions = compileClientComponent(new URL('../components/auth/LoginOptions.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/auth/ProviderLogo.vue': moduleDefault(EmptyStub),
  '@/lib/config': { portalConfig: () => config },
})
const AuthCallbackView = compileClientComponent(new URL('./AuthCallbackView.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/auth/LoginOptions.vue': moduleDefault(LoginOptions),
  '@/lib/config': { portalConfig: () => config },
  'vue-router': RouterRuntime,
  '@lucide/vue': icons,
  '@/components/layout/AppLogo.vue': moduleDefault(EmptyStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Notice.vue': moduleDefault(defineComponent((_, { slots }) => () => h('p', slots.default?.()))),
  '@/components/ui/Spinner.vue': moduleDefault(EmptyStub),
  '@/composables/accountMatch': { createNewAccount, joinExistingAccount, matchBusy, matchFailure, matchStale },
  '@/composables/useAuth': { useAuth: () => ({ claimConsumed, claimOutcome, completeSignIn, signIn, requestSignIn, retryOptions, stage, stageError }) },
  '@/lib/desktop': { isDesktop: () => desktop },
})

async function routed(start: string): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/auth/callback', name: 'auth-callback', component: EmptyStub },
      { path: '/app', name: 'dashboard', component: EmptyStub },
      { path: '/welcome', name: 'welcome', component: EmptyStub },
    ],
  })
  await router.push(start)
  await router.isReady()
  return router
}

function codes(): string[] {
  return completeSignIn.mock.calls.map(([params]) => params.get('code') ?? '')
}

beforeEach(() => {
  vi.clearAllMocks()
  config = DEFAULT_PORTAL_CONFIG
  stage.value = 'idle'
  stageError.value = null
  claimOutcome.value = null
  claimConsumed.value = false
  desktop = true
  retryOptions.mockImplementation(() => ({ redirectTo: '/app' }))
  matchFailure.value = null
  matchStale.value = false
})

describe('completing a sign in', () => {
  it('exchanges the code the route carries', async () => {
    const router = await routed('/auth/callback?code=first&state=s1')
    const mounted = await mountApp(AuthCallbackView, { router })

    expect(codes()).toEqual(['first'])
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('dashboard'))
    mounted.app.unmount()
  })

  it('exchanges a second return on the same route', async () => {
    // The shell routes the next callback into this window instead of reloading
    // it, so the view is reused and must not sit on the spent code.
    completeSignIn.mockRejectedValueOnce(new Error('Sign-in was rejected.'))
    const router = await routed('/auth/callback?code=first&state=s1')
    const mounted = await mountApp(AuthCallbackView, { router })
    stage.value = 'error'
    stageError.value = 'Sign-in was rejected.'

    await router.push('/auth/callback?code=second&state=s2')
    await vi.waitFor(() => expect(codes()).toEqual(['first', 'second']))

    expect(stageError.value).toBeNull()
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('dashboard'))
    mounted.app.unmount()
  })

  it('exchanges nothing on the way out', async () => {
    const router = await routed('/auth/callback?code=first&state=s1')
    const mounted = await mountApp(AuthCallbackView, { router })
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('dashboard'))

    expect(codes()).toEqual(['first'])
    mounted.app.unmount()
  })

  it('offers the existing account or a new one when the sign-in matches one', async () => {
    completeSignIn.mockImplementationOnce(async () => {
      stage.value = 'match'
      return null
    })
    const router = await routed('/auth/callback?code=first&state=s1')
    const mounted = await mountApp(AuthCallbackView, { router })
    await vi.waitFor(() => expect(content(mounted.root)).toContain('An account with this email or name already exists'))
    expect(router.currentRoute.value.name).toBe('auth-callback')

    joinExistingAccount.mockResolvedValueOnce(null)
    matchFailure.value = 'That sign-in has no account either.'
    await click(button(mounted.root, 'This is me'))
    expect(joinExistingAccount).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('auth-callback')
    expect(content(mounted.root)).toContain('That sign-in has no account either.')

    await click(button(mounted.root, 'Create a new account'))
    expect(createNewAccount).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('dashboard'))
    mounted.app.unmount()
  })

  it('asks for the login of the existing account when logins are configured', async () => {
    config = { ...DEFAULT_PORTAL_CONFIG, login: { options: [NFDI], accountUrl: '' } }
    completeSignIn.mockImplementationOnce(async () => {
      stage.value = 'match'
      return null
    })
    const router = await routed('/auth/callback?code=first&state=s1')
    const mounted = await mountApp(AuthCallbackView, { router })
    await vi.waitFor(() => expect(content(mounted.root)).toContain('An account with this email or name already exists'))
    await click(button(mounted.root, 'This is me'))
    expect(joinExistingAccount).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Choose how you sign in with it.')
    await click(button(mounted.root, 'NFDI AAI'))
    expect(joinExistingAccount).toHaveBeenCalledWith(NFDI)
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('dashboard'))
    mounted.app.unmount()
  })

  it('asks for a new sign-in when the matched one got too old', async () => {
    completeSignIn.mockImplementationOnce(async () => {
      stage.value = 'match'
      return null
    })
    matchStale.value = true
    const router = await routed('/auth/callback?code=first&state=s1')
    const mounted = await mountApp(AuthCallbackView, { router })
    await vi.waitFor(() => expect(content(mounted.root)).toContain('Sign in again'))
    expect(() => button(mounted.root, 'This is me')).toThrow()
    await click(button(mounted.root, 'Sign in again'))
    expect(requestSignIn).toHaveBeenCalledWith({ redirectTo: '/app' })
    mounted.app.unmount()
  })

  it('tries again with the secret and target of the failed attempt', async () => {
    retryOptions.mockReturnValueOnce({ redirectTo: '/app/settings', onboardingSecret: 'secret-1' } as never)
    completeSignIn.mockImplementationOnce(async () => {
      stage.value = 'error'
      stageError.value = 'Token exchange failed'
      throw new Error('Token exchange failed')
    })
    const router = await routed('/auth/callback?code=first&state=s1')
    const mounted = await mountApp(AuthCallbackView, { router })
    await vi.waitFor(() => expect(content(mounted.root)).toContain('Sign-in failed'))
    await click(button(mounted.root, 'Try again'))
    expect(requestSignIn).toHaveBeenCalledWith({ redirectTo: '/app/settings', onboardingSecret: 'secret-1' })
    mounted.app.unmount()
  })
})

// A failed callback of a sign-in that carried an onboarding secret.
async function claimFailed(outcome: string, error: string, consumed = false) {
  retryOptions.mockImplementation(() => ({ redirectTo: '/app/settings', onboardingSecret: 'secret-1' }))
  completeSignIn.mockImplementationOnce(async () => {
    stage.value = 'error'
    stageError.value = error
    claimOutcome.value = outcome
    claimConsumed.value = consumed
    throw new Error(error)
  })
  const router = await routed('/auth/callback?code=first&state=s1')
  return mountApp(AuthCallbackView, { router })
}

function labels(root: Parameters<typeof content>[0]): string[] {
  return nodes(root).filter((node) => node.tag === 'button').map((node) => content(node).trim())
}

describe('a sign-in with an onboarding secret', () => {
  it('names an ordinary sign-in as a role not claimed and continues to the portal', async () => {
    desktop = false
    retryOptions.mockImplementation(() => ({ redirectTo: '/app/settings' }))
    completeSignIn.mockImplementationOnce(async () => {
      stage.value = 'error'
      stageError.value = 'You are signed in as an ordinary user.'
      claimOutcome.value = 'ordinary'
      return null
    })
    const router = await routed('/auth/callback?code=first&state=s1')
    const mounted = await mountApp(AuthCallbackView, { router })
    await vi.waitFor(() => expect(content(mounted.root)).toContain('Administrator role not active yet'))
    expect(content(mounted.root)).not.toContain('Sign-in failed')
    expect(labels(mounted.root)).toEqual(['Continue to the portal'])
    const link = element(mounted.root, (node) => node.tag === 'a')
    expect(link.props.href).toBe('/app/settings')
    mounted.app.unmount()
  })

  it.each([
    ['blocked', 'This realm already has its first administrator'],
    ['refused', 'The onboarding secret is unknown, expired, already used'],
  ])('offers a sign-in without the %s secret instead of sending it again', async (outcome, hint) => {
    const mounted = await claimFailed(outcome, 'Claiming the administrator role failed (409): taken')
    await vi.waitFor(() => expect(content(mounted.root)).toContain('Sign-in failed'))
    expect(content(mounted.root)).toContain(hint)
    expect(labels(mounted.root)).toEqual(['Sign in without the secret', 'Change realm'])
    await click(button(mounted.root, 'Sign in without the secret'))
    expect(requestSignIn).toHaveBeenCalledWith({ redirectTo: '/app/settings' })
    mounted.app.unmount()
  })

  it('warns that a 500 may have used the secret and keeps both ways on', async () => {
    const mounted = await claimFailed('failed', 'Claiming the administrator role failed (500): broke', true)
    await vi.waitFor(() => expect(content(mounted.root)).toContain('The secret may already be used'))
    expect(labels(mounted.root)).toEqual(['Try again', 'Sign in without the secret', 'Change realm'])
    await click(button(mounted.root, 'Try again'))
    expect(requestSignIn).toHaveBeenCalledWith({ redirectTo: '/app/settings', onboardingSecret: 'secret-1' })
    mounted.app.unmount()
  })

  it('tries a network failure again without the used-secret warning', async () => {
    const mounted = await claimFailed('failed', 'Claiming the administrator role failed: offline')
    await vi.waitFor(() => expect(content(mounted.root)).toContain('Sign-in failed'))
    expect(content(mounted.root)).not.toContain('The secret may already be used')
    expect(labels(mounted.root)).toContain('Try again')
    mounted.app.unmount()
  })

  it('keeps an ordinary failure without the secret choice and lets a guest browse', async () => {
    desktop = false
    completeSignIn.mockImplementationOnce(async () => {
      stage.value = 'error'
      stageError.value = 'State mismatch'
      throw new Error('State mismatch')
    })
    const router = await routed('/auth/callback?code=first&state=s1')
    const mounted = await mountApp(AuthCallbackView, { router })
    await vi.waitFor(() => expect(content(mounted.root)).toContain('Sign-in failed'))
    expect(labels(mounted.root)).toEqual(['Try again', 'Browse as guest'])
    mounted.app.unmount()
  })

  it('says the role is not claimed yet when the sign-in matches an account', async () => {
    retryOptions.mockImplementation(() => ({ redirectTo: '/app', onboardingSecret: 'secret-1' }))
    completeSignIn.mockImplementationOnce(async () => {
      stage.value = 'match'
      return null
    })
    const router = await routed('/auth/callback?code=first&state=s1')
    const mounted = await mountApp(AuthCallbackView, { router })
    await vi.waitFor(() => expect(content(mounted.root)).toContain('The administrator role is not claimed yet.'))
    mounted.app.unmount()
  })
})
