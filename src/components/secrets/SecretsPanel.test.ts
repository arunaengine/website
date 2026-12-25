import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as PagedList from '@/composables/usePagedList'
import * as PortalEvents from '@/composables/usePortalEvents'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError, apiErrorMessage } from '@/lib/api/client'
import type { SecretView } from '@/lib/api/secrets'
import * as Rules from '@/lib/secretRules'
import * as Utils from '@/lib/utils'

const listSecrets = vi.fn()
const deleteSecret = vi.fn()
const readUserSecretValue = vi.fn()
const sessionEpoch = ref(1)
const CLIENT = { baseUrl: 'https://node.test', token: 'T' }

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const InputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (value: string) => emit('update:modelValue', value) }),
})
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String, error: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': '' }, [props.title, props.error, h('button', { onClick: () => emit('confirm') }, 'Confirm delete')]) : null),
})
const dialogs: Array<Record<string, unknown>> = []
const DialogStub = defineComponent({
  props: { open: Boolean, scope: String, groupId: String, mode: String, secret: Object, readableDefault: Boolean },
  setup: (props) => () => {
    if (props.open) dialogs.push({ ...props })
    return null
  },
})

const SecretsPanel = compileClientComponent(new URL('./SecretsPanel.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/settings/SectionRow.vue': { __esModule: true, default: defineComponent({ props: { title: String, note: { type: String, default: 'None' } }, setup: (props, { slots }) => () => h('section', [`${props.title} ${props.note}`, slots.actions?.()]) }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Badge.vue': moduleDefault(defineComponent((_, { slots }) => () => h('b', slots.default?.()))),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/CopyButton.vue': moduleDefault(defineComponent({ props: { value: String, label: String }, setup: (props) => () => h('button', { 'data-copy': props.value }, props.label) })),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', { 'data-empty': '' }, [props.title, slots.default?.()]) })),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent({ props: { total: Number }, emits: ['update:page'], setup: (props, { emit }) => () => h('nav', { 'data-pager': props.total }, [h('button', { 'data-page-2': '', onClick: () => emit('update:page', 2) }, 'Page 2')]) })),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [props.title, slots.actions?.()]) })),
  '@/components/settings/SectionBar.vue': moduleDefault(defineComponent({ props: { count: String }, setup: (props, { slots }) => () => h('header', { 'data-count': props.count }, [slots.default?.(), slots.actions?.()]) })),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props) => () => h('i', props.label) })),
  './SecretDialog.vue': moduleDefault(DialogStub),
  '@/composables/aruna/state': { nodeClientReady: async () => CLIENT, sessionEpoch },
  '@/composables/usePagedList': PagedList,
  '@/composables/usePortalEvents': PortalEvents,
  '@/lib/api/client': { ApiError, apiErrorMessage },
  '@/lib/api/secrets': { deleteSecret, listSecrets, readUserSecretValue },
  '@/lib/secretRules': Rules,
  '@/lib/utils': Utils,
})

function secret(name: string, extra: Partial<SecretView> = {}): SecretView {
  return {
    name, kind: 'bearer', description: '', settings: {}, fields: ['token'], uses: [], readable: false, revision: `R-${name}`,
    created_by: 'u1', created_at_ms: 1, updated_by: 'u1', updated_at_ms: 1_764_000_000_000, ...extra,
  }
}

const row = (root: HostNode, name: string) => element(root, (node) => node.props['data-secret'] === name)
const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const has = (root: HostNode, key: string) => nodes(root).some((node) => node.props[key] !== undefined)
const settle = async () => {
  for (let index = 0; index < 5; index++) await flush()
}

beforeEach(() => {
  vi.clearAllMocks()
  dialogs.length = 0
  sessionEpoch.value = 1
  listSecrets.mockResolvedValue([])
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the secrets panel', () => {
  it('lists the secrets by name with their kind, fields and state, and offers only possible actions', async () => {
    listSecrets.mockResolvedValue([
      secret('zeta', { readable: true, description: 'Catalog token' }),
      secret('alpha', { kind: 'fields', fields: ['user', 'pass'] }),
      secret('syncing', { readable: true, incomplete: true, kind: '' }),
    ])
    const { root } = await mountApp(SecretsPanel, { props: { scope: 'user', canWrite: true, title: 'My secrets' } })
    await settle()

    expect(listSecrets).toHaveBeenCalledWith('user', CLIENT, '')
    expect(nodes(root).filter((node) => node.props['data-secret'] !== undefined).map((node) => node.props['data-secret'])).toEqual(['alpha', 'syncing', 'zeta'])
    expect(content(row(root, 'zeta'))).toContain('Bearer token')
    expect(content(row(root, 'zeta'))).toContain('Sealed to the realm')
    expect(content(row(root, 'zeta'))).toContain('Catalog token')
    expect(content(row(root, 'alpha'))).toContain('user, pass')
    expect(content(row(root, 'syncing'))).toContain('Syncing')
    expect(has(row(root, 'zeta'), 'data-reveal')).toBe(true)
    expect(has(row(root, 'alpha'), 'data-reveal')).toBe(false)
    expect(has(row(root, 'syncing'), 'data-reveal')).toBe(false)
    expect(has(row(root, 'syncing'), 'data-edit')).toBe(false)
    expect(has(row(root, 'syncing'), 'data-delete')).toBe(true)
  })

  it('shows no change actions without the right to write and no read-back outside the user scope', async () => {
    listSecrets.mockResolvedValue([secret('shared', { readable: true })])
    const { root } = await mountApp(SecretsPanel, { props: { scope: 'group', groupId: 'g1' } })
    await settle()

    expect(listSecrets).toHaveBeenCalledWith('group', CLIENT, 'g1')
    expect(has(root, 'data-delete') || has(root, 'data-new-secret') || has(root, 'data-reveal')).toBe(false)
    expect(content(row(root, 'shared'))).not.toContain('Sealed to the realm')
  })

  it('shows a read-back value for 30 seconds and wipes it then', async () => {
    vi.useFakeTimers()
    listSecrets.mockResolvedValue([secret('orcid', { readable: true })])
    readUserSecretValue.mockResolvedValue({ fields: { token: 'T0K3N' }, revision: 'R' })
    const { root } = await mountApp(SecretsPanel, { props: { scope: 'user', canWrite: true } })
    await settle()

    await click(marked(row(root, 'orcid'), 'data-reveal'))
    await settle()
    expect(readUserSecretValue).toHaveBeenCalledWith('orcid', CLIENT)
    expect(content(marked(root, 'data-revealed'))).toContain('T0K3N')
    expect(marked(root, 'data-copy').props['data-copy']).toBe('T0K3N')

    await vi.advanceTimersByTimeAsync(29_000)
    expect(has(root, 'data-revealed')).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    expect(has(root, 'data-revealed')).toBe(false)
    expect(content(root)).not.toContain('T0K3N')
  })

  it('wipes a shown value on hide, on a vault lock and on sign-out', async () => {
    listSecrets.mockResolvedValue([secret('orcid', { readable: true })])
    readUserSecretValue.mockResolvedValue({ fields: { token: 'T0K3N' }, revision: 'R' })
    const wipeKey = ref(0)
    const { root } = await mountApp(defineComponent(() => () => h(SecretsPanel, { scope: 'user', wipeKey: wipeKey.value })))
    await settle()
    const reveal = async () => {
      await click(marked(row(root, 'orcid'), 'data-reveal'))
      await settle()
      expect(has(root, 'data-revealed')).toBe(true)
    }

    await reveal()
    await click(marked(root, 'data-hide'))
    expect(has(root, 'data-revealed')).toBe(false)

    await reveal()
    wipeKey.value = 1
    await flush()
    expect(has(root, 'data-revealed')).toBe(false)

    await reveal()
    sessionEpoch.value = 2
    await settle()
    expect(content(root)).not.toContain('T0K3N')
  })

  it('says why a value could not be read back', async () => {
    listSecrets.mockResolvedValue([secret('orcid', { readable: true })])
    readUserSecretValue.mockRejectedValue(new ApiError(503, 'audit down'))
    const { root } = await mountApp(SecretsPanel, { props: { scope: 'user' } })
    await settle()

    await click(marked(row(root, 'orcid'), 'data-reveal'))
    await settle()
    expect(content(marked(root, 'data-reveal-error'))).toContain('No management node answered')
  })

  it('names a refused and an absent secret store without an empty list', async () => {
    listSecrets.mockRejectedValueOnce(new ApiError(403, 'forbidden'))
    const refused = await mountApp(SecretsPanel, { props: { scope: 'group', groupId: 'g1', canWrite: true } })
    await settle()
    expect(content(marked(refused.root, 'data-refused'))).toBe('Only admins of the group see its secrets.')
    expect(has(refused.root, 'data-empty')).toBe(false)

    listSecrets.mockRejectedValueOnce(new ApiError(404, 'not found'))
    const absent = await mountApp(SecretsPanel, { props: { scope: 'realm', canWrite: true } })
    await settle()
    expect(has(absent.root, 'data-absent')).toBe(true)
    expect(has(absent.root, 'data-new-secret')).toBe(false)
  })

  it('deletes at the listed revision after a confirmation and reads the list again', async () => {
    listSecrets.mockResolvedValueOnce([secret('old')]).mockResolvedValueOnce([])
    const { root } = await mountApp(SecretsPanel, { props: { scope: 'node', canWrite: true } })
    await settle()

    await click(marked(row(root, 'old'), 'data-delete'))
    expect(deleteSecret).not.toHaveBeenCalled()
    await click(element(marked(root, 'data-confirm'), (node) => node.tag === 'button'))
    await settle()

    expect(deleteSecret).toHaveBeenCalledWith('node', 'old', 'R-old', CLIENT, '')
    expect(listSecrets).toHaveBeenCalledTimes(2)
    expect(has(root, 'data-confirm')).toBe(false)
    expect(has(root, 'data-empty')).toBe(true)
  })

  it('opens the dialog to rotate or edit the chosen secret', async () => {
    listSecrets.mockResolvedValue([secret('orcid')])
    const { root } = await mountApp(SecretsPanel, { props: { scope: 'realm', canWrite: true, title: 'Realm secrets' } })
    await settle()

    await click(marked(row(root, 'orcid'), 'data-rotate'))
    expect(dialogs.at(-1)).toMatchObject({ scope: 'realm', mode: 'rotate', secret: expect.objectContaining({ name: 'orcid' }) })
    await click(marked(root, 'data-new-secret'))
    expect(dialogs.at(-1)).toMatchObject({ mode: 'create', secret: null })
  })

  it('pages a long list, searches it, and keeps the newest answer of a refresh', async () => {
    const many = Array.from({ length: 12 }, (_, index) => secret(`key-${String(index).padStart(2, '0')}`))
    listSecrets.mockResolvedValue(many)
    const revision = ref(0)
    const { root } = await mountApp(defineComponent(() => () => h(SecretsPanel, { scope: 'user', revision: revision.value })))
    await settle()
    expect(marked(root, 'data-pager').props['data-pager']).toBe(12)
    expect(nodes(root).filter((node) => node.props['data-secret'] !== undefined)).toHaveLength(10)

    ;(element(root, (node) => node.tag === 'input').props.onInput as (value: string) => void)('key-11')
    await flush()
    expect(nodes(root).filter((node) => node.props['data-secret'] !== undefined).map((node) => node.props['data-secret'])).toEqual(['key-11'])
    expect(has(root, 'data-pager')).toBe(false)

    let late!: (value: SecretView[]) => void
    listSecrets.mockReturnValueOnce(new Promise((resolve) => (late = resolve))).mockResolvedValueOnce([secret('key-11', { description: 'fresh' })])
    revision.value = 1
    await settle()
    revision.value = 2
    await settle()
    late([secret('key-11', { description: 'stale' })])
    await settle()
    expect(content(row(root, 'key-11'))).toContain('fresh')
  })

  it('reads the list again when a secret of its scope changes in another dialog, view or tab', async () => {
    listSecrets.mockResolvedValue([secret('alpha')])
    const mounted = await mountApp(SecretsPanel, { props: { scope: 'group', groupId: 'g-live', canWrite: true } })
    await settle()
    const reads = () => listSecrets.mock.calls.filter(([scope, , group]) => scope === 'group' && group === 'g-live').length
    const before = reads()
    listSecrets.mockResolvedValue([secret('alpha'), secret('beta')])

    PortalEvents.emitPortalEvent('secrets', { scope: 'group', groupId: 'g-other' })
    PortalEvents.emitPortalEvent('secrets', { scope: 'realm', groupId: '' })
    await settle()
    expect(reads()).toBe(before)

    PortalEvents.emitPortalEvent('secrets', { scope: 'group', groupId: 'g-live' })
    await settle()
    expect(reads()).toBe(before + 1)
    expect(row(mounted.root, 'beta')).toBeTruthy()
    mounted.app.unmount()
  })

  it('tells the other secret lists after a delete', async () => {
    listSecrets.mockResolvedValue([secret('alpha')])
    deleteSecret.mockResolvedValue(undefined)
    const heard: unknown[] = []
    const stop = PortalEvents.onPortalEvent('secrets', (_topics, detail) => heard.push(detail))
    const mounted = await mountApp(SecretsPanel, { props: { scope: 'user', canWrite: true } })
    await settle()

    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'Delete'))
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'Confirm delete'))
    await settle()

    expect(deleteSecret).toHaveBeenCalledWith('user', 'alpha', 'R-alpha', CLIENT, '')
    expect(heard).toEqual([{ scope: 'user', groupId: '' }])
    stop()
    mounted.app.unmount()
  })

  it('returns to page one after deleting the only secret on page two', async () => {
    const eleven = Array.from({ length: 11 }, (_, index) => secret(`key-${String(index).padStart(2, '0')}`))
    listSecrets.mockResolvedValueOnce(eleven).mockResolvedValue(eleven.slice(0, 10))
    deleteSecret.mockResolvedValueOnce(undefined)
    const mounted = await mountApp(SecretsPanel, { props: { scope: 'user', canWrite: true } })
    await settle()

    await click(marked(mounted.root, 'data-page-2'))
    expect(nodes(mounted.root).filter((node) => node.props['data-secret'] !== undefined)).toHaveLength(1)

    await click(marked(row(mounted.root, 'key-10'), 'data-delete'))
    await click(element(marked(mounted.root, 'data-confirm'), (node) => node.tag === 'button'))
    await settle()

    expect(nodes(mounted.root).filter((node) => node.props['data-secret'] !== undefined)).toHaveLength(10)
    mounted.app.unmount()
  })
})
