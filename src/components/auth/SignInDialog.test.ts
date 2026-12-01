import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, input, moduleDefault, mountApp, typeValue } from '@/test/clientRender'
import type { SignInOptions } from '@/composables/useAuth'
import { DEFAULT_PORTAL_CONFIG, type LoginOption, type PortalRuntimeConfig } from '@/lib/config'
import type { AcceptedRealmsSetting } from '@/lib/api/federation'
import type { VerifiedRealm } from '@/lib/federation/descriptor'

const signInChoice = ref<SignInOptions | null>(null)
const signIn = vi.fn()
const push = vi.fn()
const loginWithRealm = vi.fn()
let config: PortalRuntimeConfig = DEFAULT_PORTAL_CONFIG
let desktop = false
const realmInfo = ref<{ accepted_realms?: AcceptedRealmsSetting } | null>(null)
const HOME = { realmId: 'home', name: 'Home realm' } as VerifiedRealm
const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
// The stub shows its content only while open, like the real dialog.
const DialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', slots.default?.()) : null),
})
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () =>
    h('input', {
      ...attrs,
      value: props.modelValue,
      onInput: (event: { target: { value: unknown } }) => emit('update:modelValue', String(event.target.value ?? '')),
    }),
})
const PickerStub = defineComponent({
  props: { onlyRealmIds: { type: Array, default: undefined } },
  emits: ['pick'],
  setup: (props, { emit }) => () =>
    h('button', { 'data-only': props.onlyRealmIds?.join(','), onClick: () => emit('pick', HOME) }, 'Pick home realm'),
})
const loginOptions = compileClientComponent(new URL('./LoginOptions.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/auth/ProviderLogo.vue': moduleDefault(defineComponent(() => () => null)),
  '@/lib/config': { portalConfig: () => config },
})
const dialog = compileClientComponent(new URL('./SignInDialog.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRouter: () => ({ push }) },
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/Spinner.vue': moduleDefault(Passthrough),
  '@/components/federation/RealmPicker.vue': moduleDefault(PickerStub),
  '@/components/auth/LoginOptions.vue': moduleDefault(loginOptions),
  '@/composables/signInChoice': { signInChoice },
  '@/composables/useAruna': { useAruna: () => ({ realm: ref({ id: 'here', name: 'Demo realm' }), realmInfo }) },
  '@/composables/useAuth': { useAuth: () => ({ signIn }) },
  '@/composables/useFederation': { loginWithRealm },
  '@/lib/config': { featureEnabled: (key: string) => key === 'desktop' && desktop },
})

function option(name: string, params: Record<string, string> = {}): LoginOption {
  return { name, description: '', logo: '', params, linkParams: {} }
}

async function render() {
  const mounted = await mountApp(defineComponent({ setup: () => () => h(dialog) }))
  await flush()
  return mounted
}

beforeEach(() => {
  signIn.mockReset()
  push.mockReset()
  loginWithRealm.mockReset()
  config = DEFAULT_PORTAL_CONFIG
  desktop = false
  realmInfo.value = { accepted_realms: { mode: 'any' } }
  signInChoice.value = { redirectTo: '/app/data', onboardingSecret: '' }
})

describe('sign-in dialog', () => {
  it('offers the plain realm sign-in and another realm without config', async () => {
    const { root, app } = await render()
    const text = content(root)
    expect(text).toContain('Realm account')
    expect(text).toContain('Another Aruna realm')
    expect(text).toContain('You sign in once with that account to link both.')
    await click(button(root, 'Realm account'))
    expect(signIn).toHaveBeenCalledWith({ redirectTo: '/app/data', onboardingSecret: '' })
    app.unmount()
  })

  it('lists the configured logins and signs in with their params', async () => {
    config = {
      ...DEFAULT_PORTAL_CONFIG,
      login: { options: [option('NFDI AAI', { kc_idp_hint: 'iam4nfdi' }), option('Aruna (legacy)')], accountUrl: '' },
    }
    const { root, app } = await render()
    const text = content(root)
    expect(text).not.toContain('Realm account')
    expect(text.indexOf('Aruna (legacy)')).toBeLessThan(text.indexOf('Another Aruna realm'))
    await click(button(root, 'NFDI AAI'))
    expect(signIn).toHaveBeenCalledWith({ redirectTo: '/app/data', onboardingSecret: '', params: { kc_idp_hint: 'iam4nfdi' } })
    expect(signInChoice.value).toBeNull()
    app.unmount()
  })

  it('signs in with the upstream provider of a login', async () => {
    const upstream = { provider: 'lifescience', bridge: 'https://bridge.test/v3-bridge/lifescience' }
    config = { ...DEFAULT_PORTAL_CONFIG, login: { options: [{ ...option('LifeScience RI'), upstream }], accountUrl: '' } }
    const { root, app } = await render()
    await click(button(root, 'LifeScience RI'))
    expect(signIn).toHaveBeenCalledWith({ redirectTo: '/app/data', onboardingSecret: '', upstream })
    app.unmount()
  })

  it('logs in with another realm from the last row', async () => {
    loginWithRealm.mockResolvedValue(null)
    const { root, app } = await render()
    expect(content(root)).not.toContain('Pick home realm')
    await click(button(root, 'Another Aruna realm'))
    await click(button(root, 'Pick home realm'))
    await flush()
    expect(loginWithRealm).toHaveBeenCalledWith(HOME, 'Demo realm')
    expect(push).toHaveBeenCalledWith('/app/data')
    expect(signInChoice.value).toBeNull()
    expect(signIn).not.toHaveBeenCalled()
    app.unmount()
  })

  it('hides another realm when this realm accepts none or does not say', async () => {
    for (const info of [{ accepted_realms: { mode: 'none' as const } }, {}, null]) {
      realmInfo.value = info
      const { root, app } = await render()
      expect(content(root)).toContain('Realm account')
      expect(content(root)).not.toContain('Another Aruna realm')
      app.unmount()
    }
  })

  it('offers only the accepted realms in the picker', async () => {
    realmInfo.value = { accepted_realms: { mode: 'only', realms: ['home', 'archive'] } }
    const { root, app } = await render()
    await click(button(root, 'Another Aruna realm'))
    expect(button(root, 'Pick home realm').props['data-only']).toBe('home,archive')
    app.unmount()
  })

  it('stays open with the reason when the other realm refuses', async () => {
    loginWithRealm.mockResolvedValue('Demo realm does not take logins from other realms.')
    const { root, app } = await render()
    await click(button(root, 'Another Aruna realm'))
    await click(button(root, 'Pick home realm'))
    await flush()
    expect(content(root)).toContain('Demo realm does not take logins from other realms.')
    expect(push).not.toHaveBeenCalled()
    expect(signInChoice.value).not.toBeNull()
    app.unmount()
  })

  it('takes the onboarding secret into the sign-in and hides another realm', async () => {
    const { root, app } = await render()
    expect(content(root)).not.toContain('Paste onboarding secret')
    await click(button(root, 'First user on a fresh realm?'))
    await typeValue(input(root, 'id', 'signin-dialog-onboarding-secret'), 'secret-1')
    const text = content(root)
    expect(text).not.toContain('Another Aruna realm')
    expect(text).toContain('The first administrator signs in with an identity provider of this realm')
    await click(button(root, 'Realm account'))
    expect(signIn).toHaveBeenCalledWith({ redirectTo: '/app/data', onboardingSecret: 'secret-1' })
    app.unmount()
  })

  it('shows a secret typed before the chooser opened', async () => {
    signInChoice.value = { redirectTo: '/app/settings', onboardingSecret: 'secret-1' }
    const { root, app } = await render()
    expect(input(root, 'id', 'signin-dialog-onboarding-secret').props.value).toBe('secret-1')
    expect(content(root)).not.toContain('Another Aruna realm')
    expect(content(root)).not.toContain('Pick home realm')
    app.unmount()
  })

  it('offers public data without signing in only on the web', async () => {
    const web = await render()
    expect(content(web.root)).toContain('Browse public data without signing in')
    web.app.unmount()
    desktop = true
    const shell = await render()
    expect(content(shell.root)).not.toContain('Browse public data without signing in')
    shell.app.unmount()
  })
})
