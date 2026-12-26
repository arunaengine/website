import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue, type HostNode } from '@/test/clientRender'
import { ApiError, EMAIL_CATEGORIES, type EmailOptIn, type RealmEmailState, type WebhookSubscription } from '@/lib/api'
import * as Utils from '@/lib/utils'

const api = {
  getRealmEmail: vi.fn<() => Promise<RealmEmailState>>(),
  getEmailOptIn: vi.fn<() => Promise<EmailOptIn>>(),
  getWebhook: vi.fn<() => Promise<WebhookSubscription>>(),
  setEmailOptIn: vi.fn(async (request: { categories: string[] }) => ({ categories: [...request.categories].sort(), created_at_ms: 1_700_000_000_000 })),
  deleteEmailOptIn: vi.fn(async () => {}),
  setWebhook: vi.fn(async (url: string) => ({ subscription_id: 'w1', url, event: 'share.upload', created_at_ms: 1_700_000_000_000, secret: 'ab'.repeat(32) })),
  deleteWebhook: vi.fn(async () => {}),
  setRealmEmail: vi.fn(async (request: Record<string, unknown>) => ({ ...PROFILE, ...request, has_password: true })),
  deleteRealmEmail: vi.fn(async () => {}),
}
const PROFILE = { host: 'smtp.example.org', port: 587, tls: 'starttls' as const, username: 'aruna', from: 'Aruna <aruna@example.org>', has_password: true, revision: 'r1', changed_by: 'u1', changed_at_ms: 1 }
const missing = () => Promise.reject(new ApiError(404, 'Not found'))

const sessionEpoch = ref(1)
const currentUser = ref<{ id: string; email: string } | null>({ id: 'u1', email: 'ada@example.org' })
const userInfo = ref<{ user: { attributes: Record<string, string> } } | null>(null)
const isRealmAdmin = ref(false)

const Empty = defineComponent(() => () => null)
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const InputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { id: attrs.id, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const NoticeStub = defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', [props.title, slots.default?.()]) })
const SelectStub = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('select', { value: props.modelValue, onChange: (value: string) => emit('update:modelValue', value) }),
})

const NotificationChannels = compileClientComponent(new URL('./NotificationChannels.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/settings/SectionRow.vue': { __esModule: true, default: defineComponent({ props: { title: String, note: { type: String, default: 'None' } }, setup: (props, { slots }) => () => h('section', [`${props.title} ${props.note}`, slots.actions?.(), slots.default?.()]) }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/composables/useAruna': { useAruna: () => ({ apiBaseUrl: ref('https://node.test'), authToken: ref('T'), currentUser, userInfo, isRealmAdmin, sessionEpoch }) },
  'hash-wasm': { blake3: async (text: string) => `hash of ${text}` },
  '@/lib/api': { ApiError, EMAIL_CATEGORIES, ...api },
  '@/lib/utils': Utils,
})

function field(root: HostNode, id: string): HostNode {
  return element(root, (node) => node.tag === 'input' && node.props.id === id)
}

function checkbox(root: HostNode, label: string): HostNode {
  const row = element(root, (node) => node.tag === 'label' && content(node).trim() === label)
  return nodes(row).find((node) => node.tag === 'input')!
}

async function check(node: HostNode, checked: boolean) {
  ;(node.props.onChange as (event: { target: { checked: boolean } }) => void)({ target: { checked } })
  await flush()
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionEpoch.value = 1
  currentUser.value = { id: 'u1', email: 'ada@example.org' }
  isRealmAdmin.value = false
  userInfo.value = { user: { attributes: { 'aruna-engine.org/email-hash': 'hash of ada@example.org' } } }
  api.getRealmEmail.mockResolvedValue({ configured: true })
  api.getEmailOptIn.mockImplementation(missing)
  api.getWebhook.mockImplementation(missing)
})

describe('notification emails', () => {
  it('says the realm sends no email and leaves the realm setup to admins', async () => {
    api.getRealmEmail.mockResolvedValue({ configured: false })
    const { root, app } = await mountApp(NotificationChannels)
    const text = content(root)
    expect(text).toContain('Off for this realm')
    expect(text).not.toContain('Set up the realm email below')
    expect(text).not.toContain('set it up below')
    expect(text).toContain('Webhook')
    app.unmount()
  })

  it('turns email on with the chosen categories and off again', async () => {
    const { root, app } = await mountApp(NotificationChannels)
    expect(field(root, 'notify-email-address').props.value).toBe('ada@example.org')
    expect(content(root)).toContain('Off')
    await check(checkbox(root, 'Group membership changes'), true)
    await click(button(root, 'Turn on'))
    expect(api.setEmailOptIn).toHaveBeenCalledWith({ address: 'ada@example.org', categories: ['share.upload', 'group.membership'] }, { baseUrl: 'https://node.test', token: 'T' })
    expect(content(root)).toContain('On since')

    await click(button(root, 'Turn off'))
    expect(api.deleteEmailOptIn).toHaveBeenCalledOnce()
    expect(content(root)).toContain('Off')
    app.unmount()
  })

  it('fills in the address of the profile only when it is the verified one', async () => {
    api.getEmailOptIn.mockResolvedValue({ categories: ['share.upload'], created_at_ms: 1 })
    currentUser.value = { id: 'u1', email: ' Ada@example.org' }
    const same = await mountApp(NotificationChannels)
    expect(field(same.root, 'notify-email-address').props.value).toBe(' Ada@example.org')
    same.app.unmount()

    userInfo.value = { user: { attributes: {} } }
    const unverified = await mountApp(NotificationChannels)
    expect(field(unverified.root, 'notify-email-address').props.value).toBe('')
    unverified.app.unmount()

    currentUser.value = { id: 'u1', email: 'other@example.org' }
    const { root, app } = await mountApp(NotificationChannels)
    expect(field(root, 'notify-email-address').props.value).toBe('')
    await check(checkbox(root, 'Group membership changes'), true)
    expect(button(root, 'Save').props.disabled).toBe(true)
    await typeValue(field(root, 'notify-email-address'), 'ada@example.org')
    await click(button(root, 'Save'))
    expect(api.setEmailOptIn).toHaveBeenCalledWith({ address: 'ada@example.org', categories: ['share.upload', 'group.membership'] }, expect.anything())
    app.unmount()
  })

  it('keeps Turn on off without a category and shows a refusal beside the section', async () => {
    api.getEmailOptIn.mockResolvedValue({ categories: ['share.upload'], created_at_ms: 1 })
    api.setEmailOptIn.mockRejectedValueOnce(new ApiError(400, "The address is not the caller's verified address"))
    const { root, app } = await mountApp(NotificationChannels)
    await click(button(root, 'Save'))
    expect(content(root)).toContain("The address is not the caller's verified address")
    await check(checkbox(root, 'Uploads through your shared links'), false)
    expect(button(root, 'Save').props.disabled).toBe(true)
    app.unmount()
  })
})

describe('the webhook', () => {
  it('shows the signing secret once and forgets it on another account', async () => {
    const { root, app } = await mountApp(NotificationChannels)
    await typeValue(field(root, 'notify-webhook-url'), 'https://hooks.example.org/aruna')
    await click(button(root, 'Save'))
    expect(api.setWebhook).toHaveBeenCalledWith('https://hooks.example.org/aruna', expect.anything())
    expect(content(root)).toContain('Signing secret, shown only now')
    expect(content(root)).toContain('ab'.repeat(32))

    api.getWebhook.mockResolvedValue({ subscription_id: 'w1', url: 'https://hooks.example.org/aruna', event: 'share.upload', created_at_ms: 1 })
    sessionEpoch.value = 2
    await flush()
    expect(content(root)).not.toContain('ab'.repeat(32))
    app.unmount()
  })

  it('removes the webhook', async () => {
    api.getWebhook.mockResolvedValue({ subscription_id: 'w1', url: 'https://hooks.example.org/aruna', event: 'share.upload', created_at_ms: 1 })
    const { root, app } = await mountApp(NotificationChannels)
    expect(field(root, 'notify-webhook-url').props.value).toBe('https://hooks.example.org/aruna')
    await click(button(root, 'Remove'))
    expect(api.deleteWebhook).toHaveBeenCalledOnce()
    expect(field(root, 'notify-webhook-url').props.value).toBe('')
    app.unmount()
  })
})

describe('the realm email for realm admins', () => {
  it('keeps the stored password unless a new one is typed, and removes the profile', async () => {
    isRealmAdmin.value = true
    api.getRealmEmail.mockResolvedValue({ configured: true, profile: PROFILE })
    const { root, app } = await mountApp(NotificationChannels)
    expect(field(root, 'notify-realm-host').props.value).toBe('smtp.example.org')
    const saves = () => nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === 'Save')
    await click(saves().at(-1)!)
    expect(api.setRealmEmail).toHaveBeenLastCalledWith({ host: 'smtp.example.org', port: 587, tls: 'starttls', username: 'aruna', from: 'Aruna <aruna@example.org>' }, expect.anything())

    await typeValue(field(root, 'notify-realm-password'), 'new-secret')
    await click(saves().at(-1)!)
    expect(api.setRealmEmail.mock.calls.at(-1)?.[0]).toMatchObject({ password: 'new-secret' })

    for (const badPort of ['abc', '0', '70000']) {
      await typeValue(field(root, 'notify-realm-port'), badPort)
      expect(saves().at(-1)!.props.disabled).toBe(true)
      expect(content(root)).toContain('Port must be 1 to 65535')
    }

    const removes = nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === 'Remove')
    await click(removes.at(-1)!)
    expect(api.deleteRealmEmail).toHaveBeenCalledOnce()
    expect(content(root)).toContain('Email Off for this realm')
    app.unmount()
  })
})

describe('reading the settings', () => {
  it('names a failed read instead of showing empty settings', async () => {
    api.getRealmEmail.mockRejectedValue(new ApiError(503, 'The realm configuration cannot be read now'))
    const { root, app } = await mountApp(NotificationChannels)
    expect(content(root)).toContain('The notification settings could not be read: The realm configuration cannot be read now')
    expect(content(root)).not.toContain('Webhook')
    app.unmount()
  })

  it('drops an answer that lands after the account changed', async () => {
    let answer: (value: RealmEmailState) => void = () => {}
    api.getRealmEmail.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    api.getRealmEmail.mockResolvedValue({ configured: false })
    const { root, app } = await mountApp(NotificationChannels)
    sessionEpoch.value = 2
    await flush()
    answer({ configured: true })
    await flush()
    expect(content(root)).toContain('Off for this realm')
    app.unmount()
  })
})

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

const revision = ref(0)
const Refreshing = defineComponent(() => () => h(NotificationChannels, { refreshRevision: revision.value }))

describe('account switches during a write', () => {
  it('never shows a signing secret that lands for the earlier account and frees the next one', async () => {
    const put = deferred<WebhookSubscription & { secret: string }>()
    api.setWebhook.mockReturnValueOnce(put.promise)
    const { root, app } = await mountApp(NotificationChannels)
    await typeValue(field(root, 'notify-webhook-url'), 'https://hooks.example.org/aruna')
    const saving = (button(root, 'Save').props.onClick as () => Promise<void>)()
    await flush()
    expect(button(root, 'Save').props.disabled).toBe(true)

    userInfo.value = { user: { attributes: { 'aruna-engine.org/email-hash': 'hash of bo@example.org' } } }
    currentUser.value = { id: 'u2', email: 'bo@example.org' }
    await flush()
    expect(field(root, 'notify-webhook-url').props.value).toBe('')
    put.resolve({ subscription_id: 'w1', url: 'https://hooks.example.org/aruna', event: 'share.upload', created_at_ms: 1, secret: 'cd'.repeat(32) })
    await saving
    await flush()
    expect(content(root)).not.toContain('cd'.repeat(32))
    expect(content(root)).not.toContain('Signing secret')
    expect(field(root, 'notify-email-address').props.value).toBe('bo@example.org')
    await typeValue(field(root, 'notify-webhook-url'), 'https://hooks.example.org/bo')
    expect(button(root, 'Save').props.disabled).toBe(false)
    app.unmount()
  })
})

describe('a user device', () => {
  it('names where personal channels live and still shows the realm email', async () => {
    isRealmAdmin.value = true
    api.getRealmEmail.mockResolvedValue({ configured: true, profile: PROFILE })
    api.getEmailOptIn.mockRejectedValue(new ApiError(409, 'user devices keep no notification settings'))
    api.getWebhook.mockRejectedValue(new ApiError(409, 'user devices keep no notification settings'))
    const { root, app } = await mountApp(NotificationChannels)
    const text = content(root)
    expect(text).toContain('Notifications use a realm server')
    expect(text).not.toContain('could not be read')
    expect(nodes(root).some((node) => node.props.id === 'notify-webhook-url' || node.props.id === 'notify-email-address')).toBe(false)
    expect(field(root, 'notify-realm-host').props.value).toBe('smtp.example.org')
    app.unmount()
  })

  it('names a failed webhook read in its own section only', async () => {
    api.getWebhook.mockRejectedValue(new ApiError(503, 'The node is busy'))
    const { root, app } = await mountApp(NotificationChannels)
    expect(content(root)).toContain('Your webhook could not be read: The node is busy')
    expect(field(root, 'notify-email-address').props.value).toBe('ada@example.org')
    expect(nodes(root).some((node) => node.props.id === 'notify-webhook-url')).toBe(false)
    app.unmount()
  })
})

describe('email without a realm mail server', () => {
  it('keeps Turn off for a kept opt-in', async () => {
    api.getRealmEmail.mockResolvedValue({ configured: false })
    api.getEmailOptIn.mockResolvedValue({ categories: ['share.upload'], created_at_ms: 1 })
    const { root, app } = await mountApp(NotificationChannels)
    expect(content(root)).toContain('Off for this realm')
    expect(nodes(root).some((node) => node.tag === 'button' && content(node).trim() === 'Turn on')).toBe(false)
    await click(button(root, 'Turn off'))
    expect(api.deleteEmailOptIn).toHaveBeenCalledOnce()
    expect(nodes(root).some((node) => node.tag === 'button' && content(node).trim() === 'Turn off')).toBe(false)
    app.unmount()
  })

  it('shows a refused address under the address field', async () => {
    api.setEmailOptIn.mockRejectedValueOnce(new ApiError(400, "The address is not the caller's verified address"))
    const { root, app } = await mountApp(NotificationChannels)
    expect(content(root)).toContain('Email address')
    await click(button(root, 'Turn on'))
    const alert = element(root, (node) => node.props.role === 'alert')
    expect(content(alert)).toBe("The address is not the caller's verified address")
    app.unmount()
  })
})

describe('the realm password', () => {
  it('needs a password for a changed username', async () => {
    isRealmAdmin.value = true
    api.getRealmEmail.mockResolvedValue({ configured: true, profile: PROFILE })
    const { root, app } = await mountApp(NotificationChannels)
    const save = () => nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === 'Save').at(-1)!
    await typeValue(field(root, 'notify-realm-user'), 'mailer')
    expect(save().props.disabled).toBe(true)
    expect(content(root)).toContain('A new username needs its password.')
    await typeValue(field(root, 'notify-realm-password'), 'example-not-real')
    expect(save().props.disabled).toBe(false)
    await click(save())
    expect(api.setRealmEmail.mock.calls.at(-1)?.[0]).toMatchObject({ username: 'mailer', password: 'example-not-real' })

    await typeValue(field(root, 'notify-realm-user'), '')
    await typeValue(field(root, 'notify-realm-password'), 'example-not-real')
    expect(save().props.disabled).toBe(true)
    expect(content(root)).toContain('A password needs a username.')
    app.unmount()
  })

  it('needs the password again for another mail server with the same username', async () => {
    isRealmAdmin.value = true
    api.getRealmEmail.mockResolvedValue({ configured: true, profile: PROFILE })
    const { root, app } = await mountApp(NotificationChannels)
    const save = () => nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === 'Save').at(-1)!
    await typeValue(field(root, 'notify-realm-host'), 'smtp.other.example')
    expect(save().props.disabled).toBe(true)
    expect(content(root)).toContain('A changed mail server needs the password.')
    expect(field(root, 'notify-realm-password').props.value).toBe('')

    await typeValue(field(root, 'notify-realm-host'), 'smtp.example.org')
    await typeValue(field(root, 'notify-realm-port'), '465')
    expect(save().props.disabled).toBe(true)

    await typeValue(field(root, 'notify-realm-port'), '587')
    expect(save().props.disabled).toBe(false)
    await click(save())
    expect(api.setRealmEmail.mock.calls.at(-1)?.[0]).not.toHaveProperty('password')

    await typeValue(field(root, 'notify-realm-host'), 'smtp.other.example')
    await typeValue(field(root, 'notify-realm-password'), 'example-not-real')
    await click(save())
    expect(api.setRealmEmail.mock.calls.at(-1)?.[0]).toMatchObject({ host: 'smtp.other.example', username: 'aruna', password: 'example-not-real' })
    app.unmount()
  })
})

describe('refreshing the settings', () => {
  it('keeps the fields a user edited and fills the others', async () => {
    revision.value = 0
    api.getWebhook.mockResolvedValue({ subscription_id: 'w1', url: 'https://hooks.example.org/old', event: 'share.upload', created_at_ms: 1 })
    const { root, app } = await mountApp(Refreshing)
    await typeValue(field(root, 'notify-email-address'), 'Ada@Example.org')
    api.getWebhook.mockResolvedValue({ subscription_id: 'w2', url: 'https://hooks.example.org/new', event: 'share.upload', created_at_ms: 2 })
    revision.value = 1
    await flush()
    expect(field(root, 'notify-email-address').props.value).toBe('Ada@Example.org')
    expect(field(root, 'notify-webhook-url').props.value).toBe('https://hooks.example.org/new')
    app.unmount()
  })

  it('keeps the answer of the newest load when loads overlap', async () => {
    revision.value = 0
    const first = deferred<WebhookSubscription>()
    const second = deferred<WebhookSubscription>()
    api.getWebhook.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { root, app } = await mountApp(Refreshing)
    revision.value = 1
    await flush()
    second.resolve({ subscription_id: 'w2', url: 'https://hooks.example.org/new', event: 'share.upload', created_at_ms: 2 })
    await flush()
    first.resolve({ subscription_id: 'w1', url: 'https://hooks.example.org/old', event: 'share.upload', created_at_ms: 1 })
    await flush()
    expect(field(root, 'notify-webhook-url').props.value).toBe('https://hooks.example.org/new')
    app.unmount()
  })
})
