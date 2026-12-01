import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import { ApiError } from '@/lib/api/client'

const createLoginHandoff = vi.fn()
// The export runs through the real source side over these requests.
const api = vi.hoisted(() => ({ createExport: vi.fn(), createGrant: vi.fn(), pushExport: vi.fn(), getJob: vi.fn() }))
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  createExport: api.createExport,
  createGrant: api.createGrant,
  pushExport: api.pushExport,
}))
vi.mock('@/lib/jobs', async (original) => ({ ...(await original<typeof import('@/lib/jobs')>()), getJob: api.getJob }))
const SourceExport = await import('@/composables/useSourceExport')
const Empty = defineComponent(() => () => null)
const Button = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
const Passthrough = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const LoginConsent = defineComponent({
  props: { busy: Boolean },
  emits: ['allow', 'cancel'],
  setup: (_, { emit }) => () => h('button', { onClick: () => emit('allow') }, 'Allow'),
})
const ExportChoice = defineComponent({
  props: { busy: Boolean },
  emits: ['send', 'cancel'],
  setup: (_, { emit }) => () => h('button', { onClick: () => emit('send', { documentId: 'doc-1', files: ['data/a.csv'] }) }, 'Send'),
})

class FakeLink {
  hasOpener = true
  active = true
  onEnd: ((error: Error) => void) | null = null
  reply = vi.fn()
  refuse = vi.fn()
  announce = () => undefined
  lock = () => undefined
  dispose = () => undefined
  next = vi.fn().mockResolvedValueOnce({ id: 1, origin: 'https://s.example', body: {} }).mockReturnValue(new Promise(() => undefined))
}
let fake = new FakeLink()

const user = { id: 'u@HOME', name: 'Una' }
const sessionEpoch = ref(1)
const loginBody = { kind: 'login', descriptor: {}, nonce: 'n' }
const exportBody = { kind: 'export', descriptor: { payload: { name: 'Archive' } }, intent: { payload: { realm_id: 'SERVING' } } }
let accepted: Record<string, unknown> = loginBody
const View = compileClientComponent(new URL('./FederationPopupView.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Button),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/federation/LoginConsent.vue': moduleDefault(LoginConsent),
  '@/components/federation/ExportChoice.vue': moduleDefault(ExportChoice),
  '@/composables/useAruna': {
    useAruna: () => ({
      currentUser: ref(user),
      realm: ref({ id: 'HOME', name: 'Home', color: '#336699' }),
      setAuthToken: vi.fn(),
      refresh: async () => undefined,
      bootstrapped: ref(true),
      sessionEpoch,
      apiBaseUrl: ref('/api/v1'),
      authToken: ref('T'),
    }),
  },
  '@/composables/aruna/state': { currentTokenKey: () => 'token' },
  '@/lib/api': {
    ApiError,
    apiErrorMessage: (error: Error) => error.message,
    createLoginHandoff,
    getRealmDescriptor: async () => {
      throw new Error('none')
    },
  },
  '@/lib/federation/descriptor': { realmIdText: (id: string) => id },
  '@/lib/federation/handshake': { OpenerLink: function () { return fake } },
  '@/lib/federation/popup': {
    IMPORT_TIMEOUT_MS: 1,
    RequestError: class extends Error {},
    acceptOpener: async () => ({
      realm: { realmId: 'SERVING', name: 'Archive', portalUrl: 'https://s.example/' },
      body: accepted,
    }),
  },
  '@/composables/useSourceExport': SourceExport,
})

beforeEach(() => {
  vi.clearAllMocks()
  fake = new FakeLink()
  accepted = loginBody
  sessionEpoch.value = 1
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn(), close: vi.fn(), open: vi.fn() })
})
afterEach(() => vi.unstubAllGlobals())

describe('FederationPopupView', () => {
  it('replaces the consent controls with the reason once the opener link ended', async () => {
    const mounted = await mountApp(View)
    await flush()
    expect(button(mounted.root, 'Allow')).toBeTruthy()
    fake.onEnd?.(new Error('The other window was closed.'))
    await flush()
    expect(content(mounted.root)).toContain('The other window was closed.')
    expect(() => button(mounted.root, 'Allow')).toThrow()
    mounted.app.unmount()
  })

  it('creates no login handoff when the link ended before the click', async () => {
    const mounted = await mountApp(View)
    await flush()
    fake.active = false
    await click(button(mounted.root, 'Allow'))
    expect(createLoginHandoff).not.toHaveBeenCalled()
    expect(fake.reply).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('The other window was closed.')
    mounted.app.unmount()
  })
})

describe('FederationPopupView export', () => {
  const first = { id: 1, origin: 'https://s.example', body: {} }
  const grant = { payload: { export_job_id: 'job-1', artifact_url: 'https://home.example/artifact' } }
  const deferred = <T>() => {
    let resolve: (value: T) => void = () => {}
    const promise = new Promise<T>((done) => (resolve = done))
    return { promise, resolve }
  }
  // The opener asks once for the export, then follow-ups arrive as given; after them it stays quiet.
  async function open(...followUps: Array<unknown>) {
    accepted = exportBody
    fake.next = vi.fn().mockResolvedValueOnce(first)
    for (const followUp of followUps) {
      if (followUp instanceof Promise) fake.next.mockReturnValueOnce(followUp)
      else fake.next.mockResolvedValueOnce(followUp)
    }
    fake.next.mockReturnValue(new Promise(() => undefined))
    const mounted = await mountApp(View)
    await flush()
    return mounted
  }
  async function settle() {
    for (let turn = 0; turn < 4; turn++) await flush()
  }

  beforeEach(() => {
    api.createExport.mockResolvedValue({ job_id: 'job-1' })
    api.getJob.mockResolvedValue({ state: 'succeeded' })
    api.createGrant.mockResolvedValue(grant)
    api.pushExport.mockResolvedValue({ pushed: true })
  })

  it('exports the chosen files, hands over the grant and serves a push the other realm asks for', async () => {
    const push = { id: 2, origin: 'https://s.example', body: { kind: 'push' } }
    const artifact = { id: 3, origin: 'https://s.example', body: { kind: 'artifact' } }
    const mounted = await open(push, artifact)

    await click(button(mounted.root, 'Send'))
    await settle()

    expect(api.createExport.mock.calls[0][0]).toMatchObject({ document_id: 'doc-1', files: ['data/a.csv'] })
    expect(api.createExport.mock.calls[0][1]).toEqual({ baseUrl: '/api/v1', token: 'T' })
    expect(fake.reply).toHaveBeenCalledWith(first, { grant, files: 1 })
    expect(content(mounted.root)).toContain('Sent to Archive. Keep this window open until the import has started.')
    expect(api.pushExport).toHaveBeenCalledWith('job-1', { descriptor: exportBody.descriptor, intent: exportBody.intent }, { baseUrl: '/api/v1', token: 'T' })
    expect(fake.reply).toHaveBeenCalledWith(push, { pushed: true })
    // The metadata file alone is for an export without files; this one carried one.
    expect(fake.refuse).toHaveBeenCalledWith(artifact, 'This request is not supported.')
    mounted.app.unmount()
  })

  it('hands over no grant when the sign-in changed while it was signed', async () => {
    const signed = deferred<typeof grant>()
    api.createGrant.mockReturnValue(signed.promise)
    const mounted = await open()

    const sending = click(button(mounted.root, 'Send'))
    await settle()
    expect(api.createGrant).toHaveBeenCalledTimes(1)
    sessionEpoch.value = 2
    signed.resolve(grant)
    await sending
    await settle()

    expect(fake.reply).not.toHaveBeenCalled()
    expect(fake.refuse).toHaveBeenCalledWith(first, SourceExport.SESSION_CHANGED, undefined)
    expect(content(mounted.root)).toContain(SourceExport.SESSION_CHANGED)
    expect(content(mounted.root)).not.toContain('Sent to Archive')
    mounted.app.unmount()
  })

  it('refuses a follow-up that arrives after the sign-in changed', async () => {
    const later = deferred<unknown>()
    const push = { id: 2, origin: 'https://s.example', body: { kind: 'push' } }
    const mounted = await open(later.promise)

    await click(button(mounted.root, 'Send'))
    await settle()
    expect(fake.reply).toHaveBeenCalledWith(first, { grant, files: 1 })
    sessionEpoch.value = 2
    later.resolve(push)
    await settle()

    expect(api.pushExport).not.toHaveBeenCalled()
    expect(fake.refuse).toHaveBeenCalledWith(push, SourceExport.SESSION_CHANGED, undefined)
    mounted.app.unmount()
  })

  it('says why the home realm refused the export and tells the other realm', async () => {
    api.createExport.mockRejectedValue(new ApiError(403, 'denied', 'export_denied'))
    const mounted = await open()

    await click(button(mounted.root, 'Send'))
    await settle()

    expect(content(mounted.root)).toContain('Home does not allow this export.')
    expect(fake.refuse).toHaveBeenCalledWith(first, 'Home does not allow this export.', 'export_denied')
    expect(fake.reply).not.toHaveBeenCalled()
    mounted.app.unmount()
  })
})
