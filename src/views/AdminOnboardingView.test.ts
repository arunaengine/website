import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, type HostNode } from '@/test/clientRender'
import * as OnboardingConfig from '@/lib/onboarding-config'
import * as Utils from '@/lib/utils'

const bootstrapped = ref(true)
const currentUser = ref<{ id: string } | null>({ id: 'u1' })
const canManageOnboarding = ref(true)
const realmInfo = ref({ nodes: [{ node_id: 'node-local', kind: 'management', info: { urls: { api: 'https://seed.example.org/api/v1' } } }] })
const secrets = ref<Array<Record<string, unknown>>>([])
const listError = ref<string | null>(null)
const mintError = ref<string | null>(null)
const watchState = ref({ phase: 'idle', enrollmentId: null as string | null, claimedBy: null as string | null, claimedIsNode: false, lastError: null })
const onboarding = {
  refreshSecrets: vi.fn(async () => {}),
  mint: vi.fn(),
  revoke: vi.fn(),
  startWatch: vi.fn(),
  resetWatch: vi.fn(),
}

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const titled = (tag: string) => defineComponent({ props: { title: String, message: String }, setup: (props, { slots }) => () => h(tag, [props.title, props.message, slots.default?.(), slots.actions?.()].filter(Boolean)) })
const KindStub = defineComponent({
  props: { options: Array, modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('div', (props.options as Array<{ value: string; title: string }>).map((option) =>
    h('button', { onClick: () => emit('update:modelValue', option.value) }, `Pick ${option.title}`))),
})
const InputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: [String, Number] },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { placeholder: attrs.placeholder, value: props.modelValue, onInput: (value: string) => emit('update:modelValue', value) }),
})
const SnippetStub = defineComponent({ props: { title: String, code: String }, setup: (props) => () => h('pre', { 'data-snippet': props.title }, props.code) })
const WatchStub = defineComponent({ props: { stages: Array }, setup: (props, { slots }) => () => h('ol', [
  ...(props.stages as Array<{ label: string; detail?: string }>).map((stage) => h('li', `${stage.label}${stage.detail ? ` (${stage.detail})` : ''}`)),
  slots.actions?.(),
]) })
const TableStub = defineComponent({ props: { rows: Array }, setup: (props) => () => h('table', (props.rows as Array<{ id: string; ownerLabel?: string; expiresHint?: string }>).map((row) =>
  h('tr', `${row.id} ${row.ownerLabel ?? ''} ${row.expiresHint ?? ''}`))) })

const AdminOnboardingView = compileClientComponent(new URL('./AdminOnboardingView.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/settings/SectionRow.vue': { __esModule: true, default: { props: ['title'], render(): unknown { return (this as unknown as { title: string }).title } } },
  'vue-router': { RouterLink: Passthrough },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/dashboard/PageHeader.vue': moduleDefault(Empty),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/SectionHeading.vue': moduleDefault(titled('h2')),
  '@/components/ui/RefreshButton.vue': moduleDefault(Empty),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/components/ui/Skeleton.vue': moduleDefault(defineComponent(() => () => h('i', 'skeleton'))),
  '@/components/ui/ErrorPanel.vue': moduleDefault(titled('p')),
  '@/components/ui/EmptyState.vue': moduleDefault(titled('p')),
  '@/components/ui/Notice.vue': moduleDefault(titled('div')),
  '@/components/onboarding/WizardSteps.vue': moduleDefault(Empty),
  '@/components/onboarding/KindSelectStep.vue': moduleDefault(KindStub),
  '@/components/onboarding/SecretPanel.vue': moduleDefault(defineComponent({ props: { secret: String }, setup: (props) => () => h('p', `secret ${props.secret}`) })),
  '@/components/onboarding/CodeSnippet.vue': moduleDefault(SnippetStub),
  '@/components/onboarding/ClaimWatchStep.vue': moduleDefault(WatchStub),
  '@/components/onboarding/DeviceLane.vue': moduleDefault(defineComponent(() => () => h('p', 'device lane'))),
  '@/components/onboarding/SecretsTable.vue': moduleDefault(TableStub),
  '@/composables/useAruna': { useAruna: () => ({ apiBaseUrl: ref('https://node.test/api/v1'), bootstrapped, currentUser, canManageOnboarding, nodeInfo: ref({ node: { peer_id: 'node-local' }, services: { interfaces: { rest: { url: '' } } } }), realmInfo }) },
  '@/composables/useRefresh': { useRefresh: (run: () => Promise<void>) => ({ busy: ref(false), refresh: run }) },
  '@/composables/useUserDirectory': { useUserDirectory: () => ({ resolveUsers: vi.fn(), cachedUser: (id: string) => (id === 'owner@r' ? { name: 'Ada' } : null) }) },
  '@/composables/useNodeOnboarding': {
    NEVER_EXPIRES_AFTER: 10_000_000_000,
    secretStatus: () => 'outstanding',
    useNodeOnboarding: () => ({ secrets, listError, listing: ref(false), minting: ref(false), mintError, revokingIds: ref([]), watch: watchState, ...onboarding }),
  },
  '@/lib/onboarding-config': OnboardingConfig,
  '@/components/nodes/node-display': { kindLabel: { server: 'Storage', user: 'Device' }, kindVariant: {} },
  '@/lib/utils': Utils,
  '@/lib/api': { apiOrigin: (base: string) => new URL(base).origin },
})

async function realmLane(root: HostNode) {
  await click(button(root, 'Pick Realm node'))
  await click(button(root, 'Next: Node type'))
  await click(button(root, 'Pick Storage'))
  await click(button(root, 'Next: Create secret'))
}

beforeEach(() => {
  vi.clearAllMocks()
  bootstrapped.value = true
  currentUser.value = { id: 'u1' }
  canManageOnboarding.value = true
  secrets.value = []
  listError.value = null
  mintError.value = null
  watchState.value = { phase: 'idle', enrollmentId: null, claimedBy: null, claimedIsNode: false, lastError: null }
  onboarding.mint.mockResolvedValue({ response: { onboarding_secret: 'aruna-secret-1', expires_at: 2_000_000_000 }, enrollmentId: 'e1' })
})

describe('node onboarding access', () => {
  it('names the missing onboarding permission and reads no secrets', async () => {
    canManageOnboarding.value = false
    const { root, app } = await mountApp(AdminOnboardingView)
    expect(content(root)).toContain('Realm admin access required')
    expect(onboarding.refreshSecrets).not.toHaveBeenCalled()
    app.unmount()
  })
})

describe('adding a realm node', () => {
  it('mints a secret against the published seed, builds the config and starts the watch', async () => {
    const { root, app } = await mountApp(AdminOnboardingView)
    expect(onboarding.refreshSecrets).toHaveBeenCalledOnce()
    expect(button(root, 'Next: Node type').props.disabled).toBe(true)
    await realmLane(root)
    expect(element(root, (node) => node.tag === 'input' && node.props.placeholder === 'https://node.example.org').props.value).toBe('https://seed.example.org')
    await click(button(root, 'Create secret'))
    expect(onboarding.mint).toHaveBeenCalledWith({ seed_url: 'https://seed.example.org', mode: 'Server', expires_in_seconds: 3600 })
    expect(content(root)).toContain('secret aruna-secret-1')

    await click(button(root, 'Next: Configure node'))
    const run = content(element(root, (node) => node.props['data-snippet'] === 'docker run'))
    expect(run).toContain("-e ONBOARDING_SECRET='aruna-secret-1'")
    await click(button(root, 'Start node'))
    expect(onboarding.startWatch).toHaveBeenCalledWith('e1')
    expect(content(root)).toContain('Awaiting node claim')
    app.unmount()
  })

  it('keeps the form with the refusal when minting fails', async () => {
    onboarding.mint.mockImplementation(async () => {
      mintError.value = 'The seed URL is not reachable.'
      throw new Error('refused')
    })
    const { root, app } = await mountApp(AdminOnboardingView)
    await realmLane(root)
    await click(button(root, 'Create secret'))
    expect(content(root)).toContain('The seed URL is not reachable.')
    expect(content(root)).not.toContain('secret aruna-secret-1')
    app.unmount()
  })

  it('tells a sign-up claim apart from a node that joined', async () => {
    const { root, app } = await mountApp(AdminOnboardingView)
    await realmLane(root)
    await click(button(root, 'Create secret'))
    await click(button(root, 'Next: Configure node'))
    await click(button(root, 'Start node'))
    watchState.value = { ...watchState.value, phase: 'waiting-presence', claimedBy: '01JUSER@realm' }
    await flush()
    expect(content(root)).toContain('redeemed at registration (admin claim)')
    expect(content(root)).toContain('Not applicable: the secret was redeemed at sign-up.')
    await click(button(root, 'New node'))
    expect(onboarding.resetWatch).toHaveBeenCalledOnce()
    app.unmount()
  })
})

describe('an enrollment that cannot be found', () => {
  it('says so and names no node', async () => {
    const { root, app } = await mountApp(AdminOnboardingView)
    await realmLane(root)
    await click(button(root, 'Create secret'))
    await click(button(root, 'Next: Configure node'))
    await click(button(root, 'Start node'))
    watchState.value = { ...watchState.value, phase: 'unconfirmed' }
    await flush()
    expect(content(root)).toContain('The enrollment was not found, so the node is not known')
    expect(content(root)).not.toContain('Awaiting node claim')
    expect(content(root)).not.toContain('Open in Status')
    expect(button(root, 'New node')).toBeDefined()
    app.unmount()
  })
})

describe('the outstanding secrets', () => {
  it('leaves out a claimed admin secret and names device owners', async () => {
    secrets.value = [
      { enrollment_id: 'claimed-first', mode: 'Management', expires_at: 20_000_000_000, claimed_node_id: 'u1@r' },
      { enrollment_id: 'open-admin', mode: 'Management', expires_at: 20_000_000_000, claimed_node_id: null },
      { enrollment_id: 'device-1', mode: 'User', expires_at: 2_000_000_000, claimed_node_id: null, owner: 'owner@r' },
    ]
    const { root, app } = await mountApp(AdminOnboardingView)
    const text = content(root)
    expect(text).not.toContain('claimed-first')
    expect(text).toContain('open-admin  initial admin-claim secret')
    expect(text).toContain('device-1 Ada')
    app.unmount()
  })

  it('shows a failed read instead of an empty list', async () => {
    listError.value = 'The node did not answer.'
    const { root, app } = await mountApp(AdminOnboardingView)
    expect(content(root)).toContain('The node did not answer.')
    expect(content(root)).not.toContain('No outstanding onboarding secrets')
    app.unmount()
  })
})
