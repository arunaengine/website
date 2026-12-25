import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, apiErrorMessage } from '@/lib/api'
import { button, click, compileClientComponent, flush, moduleDefault, mountApp } from '@/test/clientRender'

const getRealmFederation = vi.fn()
const setRealmFederation = vi.fn()

const Empty = defineComponent(() => () => null)
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const InputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (value: string) => emit('update:modelValue', value) }),
})

const FederationSettings = compileClientComponent(new URL('./FederationSettings.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/Switch.vue': moduleDefault(Empty),
  '@/components/federation/RealmTag.vue': moduleDefault(Empty),
  '@/composables/useAruna': { useAruna: () => ({ realm: ref({ id: 'realm-1' }) }) },
  '@/lib/api': { ApiError, apiErrorMessage, getRealmFederation, setRealmFederation },
  '@/lib/federation/realms': { checkRealm: vi.fn(), knownRealm: () => null },
  '@/composables/aruna/state': {
    assertCurrentSession: vi.fn(),
    federationName: ref(''),
    refreshContext: () => ({ epoch: 1, client: { baseUrl: 'https://api.example.org/api/v1', token: 'T' } }),
    sessionEpoch: ref(1),
  },
})

describe('FederationSettings', () => {
  it('keeps stored contact and login_providers when saving', async () => {
    const stored = {
      name: 'Research Realm',
      description: 'Public description',
      contact: 'admin@example.org',
      login_providers: ['orcid', 'github'],
      api_url: 'https://api.example.org/api/v1',
      portal_url: 'https://portal.example.org',
      registry_url: 'https://registry.example.org',
      registration: 'enabled' as const,
      accepted_realms: { mode: 'any' as const },
    }
    getRealmFederation.mockResolvedValueOnce({ settings: stored, etag: '"etag-1"' })
    setRealmFederation.mockImplementationOnce(async (settings: unknown) => ({ settings, etag: '"etag-2"' }))

    const { root, app } = await mountApp(FederationSettings)
    await flush()
    await click(button(root, 'Save'))

    expect(setRealmFederation).toHaveBeenCalledWith(
      expect.objectContaining({ contact: 'admin@example.org', login_providers: ['orcid', 'github'] }),
      '"etag-1"',
      { baseUrl: 'https://api.example.org/api/v1', token: 'T' },
    )
    app.unmount()
  })
})
