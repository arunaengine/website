import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Signin from '@/lib/applets/signin'
import { NO_GRANTS } from '@/lib/applets/testing'
import type { AppletRefusal, SigninInfo } from '@/lib/api/applets'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const ConsentStub = defineComponent({
  props: { info: { type: Object, required: true }, error: String, busy: Boolean },
  emits: ['allow'],
  setup: (props, { emit }) => () => h('div', { 'data-consent': (props.info as SigninInfo).host, 'data-busy': String(props.busy), onClick: () => emit('allow') }, props.error ?? ''),
})

const route = reactive({ query: {} as Record<string, string>, fullPath: '/applets/signin' })
const authToken = ref<string | null>('t')
const currentUser = ref<{ id: string; name: string } | null>({ id: 'u-1', name: 'Ada' })
const requestSignIn = vi.fn(async () => undefined)
const getSigninInfo = vi.fn()
const signinCode = vi.fn()
const nodeClientReady = vi.fn(async (node: string | null) => ({ baseUrl: `https://${node ?? 'local'}.example.org/api/v1`, token: 't' }))
const refuse = (refusal: Partial<AppletRefusal>) => Object.assign(new Error('refused'), { refusal })

const View = compileClientComponent(new URL('./AppletSigninView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a'), useRoute: () => route },
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/DocsLink.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ inheritAttrs: false, props: { title: String, description: String }, setup: (props, { attrs, slots }) => () => h('div', attrs, [props.title, ' ', props.description, slots.default?.()]) })),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ inheritAttrs: false, props: { label: String }, setup: (props, { attrs }) => () => h('i', attrs, props.label) })),
  '@/components/applets/VisitorConsent.vue': moduleDefault(ConsentStub),
  '@/composables/useAruna': { useAruna: () => ({ currentUser, realm: ref({ name: 'Reef realm', id: 'realm-0001', color: '#000' }), bootstrapped: ref(true), sessionEpoch: ref(1), authToken, refresh: vi.fn() }) },
  '@/composables/useAuth': { useAuth: () => ({ requestSignIn }) },
  '@/composables/aruna/state': { nodeClientReady },
  '@/lib/api/applets': { appletRefusal: (cause: { refusal?: AppletRefusal }) => cause.refusal ?? null, getSigninInfo, signinCode },
  '@/lib/applets/signin': Signin,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const INFO: SigninInfo = { name: 'Reef upload', slug: 'reef-upload', host: 'reef-upload.apps.example.org', host_node: 'n2', group_id: 'g1', group_name: 'Reef lab', access: 'public', published_by: 'u-2', grants: NO_GRANTS, session_ttl_s: 3600 }
const ASK = { applet: 'a1', host: 'reef-upload.apps.example.org', node: 'n1', state: 's1', return: '/form' }
const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const has = (root: HostNode, key: string) => nodes(root).some((node) => node.props[key] !== undefined)

// Only the newest page stays mounted, so the shared route drives no earlier one.
let previous: { unmount: () => void } | null = null
async function render(query: Record<string, string>) {
  previous?.unmount()
  route.query = query
  const go = vi.fn()
  const { app, root } = await mountApp(View, { props: { go } })
  previous = app
  await flush()
  return { root, go }
}

beforeEach(() => {
  authToken.value = 't'
  currentUser.value = { id: 'u-1', name: 'Ada' }
  getSigninInfo.mockReset().mockResolvedValue(INFO)
  signinCode.mockReset().mockResolvedValue({ code: 'c0de', expires_in: 60 })
  nodeClientReady.mockClear()
  requestSignIn.mockClear()
})

describe('applet sign-in page', () => {
  it('says an address without applet, host or state is not complete and asks nothing', async () => {
    const { root } = await render({ applet: 'a1', host: ASK.host })

    expect(content(marked(root, 'data-applet-refused'))).toContain('This sign-in is not complete')
    expect(getSigninInfo).not.toHaveBeenCalled()
  })

  it('stops a return address outside the applet host before it asks the node', async () => {
    const { root } = await render({ ...ASK, return: 'https://evil.example.com/' })

    expect(has(root, 'data-applet-return-refused')).toBe(true)
    expect(getSigninInfo).not.toHaveBeenCalled()
  })

  it('asks a visitor without a session to sign in and come back', async () => {
    authToken.value = null
    const { root } = await render(ASK)
    await click(element(marked(root, 'data-applet-signin-first'), (node) => node.tag === 'button'))

    expect(requestSignIn).toHaveBeenCalledWith({ redirectTo: '/applets/signin' })
    expect(getSigninInfo).not.toHaveBeenCalled()
  })

  it('sends the code to the host the node names, never the host of the address', async () => {
    getSigninInfo.mockResolvedValueOnce({ ...INFO, host: 'reef-upload.apps.example.org' })
    const { root, go } = await render({ ...ASK, host: 'REEF-UPLOAD.apps.example.org' })
    await click(marked(root, 'data-consent'))

    expect(signinCode).toHaveBeenCalledWith('a1', 'reef-upload.apps.example.org', false, expect.anything())
    expect(go).toHaveBeenCalledWith('https://reef-upload.apps.example.org/_aruna/auth/callback?code=c0de&state=s1&return=%2Fform')
    expect(has(root, 'data-applet-leaving')).toBe(true)
  })

  it('asks the node another node names once, and asks it for the code too', async () => {
    getSigninInfo.mockRejectedValueOnce(refuse({ kind: 'elsewhere', node: 'n2' })).mockResolvedValueOnce(INFO)
    const { root } = await render(ASK)
    await click(marked(root, 'data-consent'))

    expect(nodeClientReady.mock.calls.map((call) => call[0])).toEqual(['n1', 'n2', 'n2'])
  })

  it('says a refusal in plain words and offers another try only where it may help', async () => {
    getSigninInfo.mockRejectedValueOnce(refuse({ kind: 'paused' }))
    const paused = await render(ASK)
    expect(content(marked(paused.root, 'data-applet-refused'))).toContain('This applet is paused')
    expect(nodes(paused.root).some((node) => node.tag === 'button' && content(node).includes('Try again'))).toBe(false)

    getSigninInfo.mockRejectedValueOnce(new Error('offline'))
    const silent = await render(ASK)
    expect(content(marked(silent.root, 'data-applet-refused'))).toContain('The node did not answer')
    await click(element(silent.root, (node) => node.tag === 'button' && content(node).includes('Try again')))
    expect(has(silent.root, 'data-consent')).toBe(true)
  })

  it('says a code that did not come and leaves only on the next Continue', async () => {
    signinCode.mockRejectedValueOnce(new Error('offline'))
    const { root, go } = await render(ASK)
    await click(marked(root, 'data-consent'))

    expect(content(marked(root, 'data-consent'))).toBe('The node did not answer, so no code came. Continue asks again.')
    expect(go).not.toHaveBeenCalled()
    await click(marked(root, 'data-consent'))
    expect(go).toHaveBeenCalledTimes(1)
  })
})
