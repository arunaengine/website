import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as PortalEvents from '@/composables/usePortalEvents'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError, apiErrorMessage } from '@/lib/api/client'
import type { SecretView } from '@/lib/api/secrets'
import * as Rules from '@/lib/secretRules'

const createSecret = vi.fn()
const replaceSecret = vi.fn()
const rotateSecret = vi.fn()
const CLIENT = { baseUrl: 'https://node.test', token: 'T' }

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const DialogStub = defineComponent({ props: { open: Boolean }, setup: (props, { slots }) => () => (props.open ? h('div', { 'data-dialog': '' }, slots.default?.()) : null) })
const InputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: [String, Number] },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (value: string) => emit('update:modelValue', value) }),
})
const SelectStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('select', { ...attrs, value: props.modelValue, onChange: (value: string) => emit('update:modelValue', value) }),
})
const SwitchStub = defineComponent({
  inheritAttrs: false,
  props: { checked: Boolean },
  emits: ['update:checked'],
  setup: (props, { attrs, emit }) => () => h('button', { ...attrs, 'data-switch': String(props.checked), onClick: () => emit('update:checked', !props.checked) }),
})

const SecretDialog = compileClientComponent(new URL('./SecretDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogFooter.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/IconButton.vue': moduleDefault(ButtonStub),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
  '@/composables/aruna/state': { nodeClientReady: async () => CLIENT, sessionEpoch: ref(1) },
  '@/composables/usePortalEvents': PortalEvents,
  '@/lib/api/client': { ApiError, apiErrorMessage },
  '@/lib/api/secrets': { createSecret, replaceSecret, rotateSecret },
  '@/lib/secretRules': Rules,
})

function stored(extra: Partial<SecretView> = {}): SecretView {
  return {
    name: 'lab-db', kind: 'fields', description: 'Lab DB', settings: {}, fields: ['username', 'password'], uses: [], readable: false, revision: 'R7',
    created_by: 'u1', created_at_ms: 1, updated_by: 'u1', updated_at_ms: 2, ...extra,
  }
}

async function open(props: Record<string, unknown>) {
  const saved = vi.fn()
  const close = vi.fn()
  const mounted = await mountApp(SecretDialog, { props: { open: true, onSaved: saved, 'onUpdate:open': close, ...props } })
  return { ...mounted, saved, close }
}

const byId = (root: HostNode, id: string) => element(root, (node) => node.tag === 'input' && node.props.id === id)
const byLabel = (root: HostNode, label: string) => element(root, (node) => node.props['aria-label'] === label)
const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
async function type(node: HostNode, value: string) {
  ;(node.props.onInput as (value: string) => void)(value)
  await flush()
}

beforeEach(() => {
  vi.clearAllMocks()
  createSecret.mockImplementation(async (_scope: string, body: { name: string }) => stored({ name: body.name }))
  replaceSecret.mockResolvedValue(stored())
  rotateSecret.mockResolvedValue(stored())
})

describe('the secret dialog', () => {
  it('creates a readable user secret from one value', async () => {
    const { root, saved, close } = await open({ scope: 'user', readableDefault: true })
    expect(marked(root, 'data-switch').props['data-switch']).toBe('true')

    await type(byId(root, 'secret-name'), 'orcid-token')
    await type(byId(root, 'secret-value'), 'T0K3N')
    await click(marked(root, 'data-save'))

    expect(createSecret).toHaveBeenCalledWith('user', {
      name: 'orcid-token', kind: 'fields', description: '', settings: {}, fields: { value: 'T0K3N' }, readable: true,
    }, CLIENT, '')
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ name: 'orcid-token' }))
    expect(close).toHaveBeenCalledWith(false)
  })

  it('names a bad name and an empty value next to the form and sends nothing', async () => {
    const { root } = await open({ scope: 'user' })
    await type(byId(root, 'secret-name'), '-Bad')
    await click(marked(root, 'data-save'))

    expect(content(marked(root, 'data-problem'))).toContain('starting with a letter or digit')
    await type(byId(root, 'secret-name'), 'good')
    expect(content(marked(root, 'data-problem'))).toBe('Every field needs a value.')
    expect(createSecret).not.toHaveBeenCalled()
  })

  it('creates a group secret with several named fields and never sends readable', async () => {
    const { root } = await open({ scope: 'group', groupId: 'g1' })
    expect(nodes(root).some((node) => node.props['data-switch'] !== undefined)).toBe(false)

    await type(byId(root, 'secret-name'), 'lab-db')
    await type(byId(root, 'secret-value'), 'first')
    await click(marked(root, 'data-several'))
    await type(byLabel(root, 'Field 1 name'), 'username')
    await click(element(root, (node) => node.tag === 'button' && content(node).includes('Add field')))
    await type(byLabel(root, 'Field 2 name'), 'password')
    await type(byLabel(root, 'Field 2 value'), 'secret')
    await click(marked(root, 'data-save'))

    expect(createSecret).toHaveBeenCalledWith('group', expect.objectContaining({ name: 'lab-db', fields: { username: 'first', password: 'secret' } }), CLIENT, 'g1')
    expect(createSecret.mock.calls[0][1]).not.toHaveProperty('readable')
  })

  it('keeps the named fields when one value is chosen and taken back', async () => {
    const { root } = await open({ scope: 'group', groupId: 'g1', mode: 'rotate', secret: stored() })
    await type(byLabel(root, 'Field 1 value'), 'first')
    await type(byLabel(root, 'Field 2 value'), 'secret')
    await click(element(root, (node) => node.tag === 'button' && content(node).includes('Use one value')))
    await click(marked(root, 'data-several'))
    await click(marked(root, 'data-save'))

    expect(rotateSecret.mock.calls[0][2]).toEqual({ fields: { username: 'first', password: 'secret' } })
  })

  it('keeps a value typed over the one taken from the first field', async () => {
    const { root } = await open({ scope: 'group', groupId: 'g1', mode: 'rotate', secret: stored() })
    const single = () => element(root, (node) => node.tag === 'button' && content(node).includes('Use one value'))
    await type(byLabel(root, 'Field 1 value'), 'first')
    await click(single())
    await type(byId(root, 'secret-value'), 'typed')
    await click(marked(root, 'data-several'))
    await click(single())
    await click(marked(root, 'data-save'))

    expect(rotateSecret.mock.calls[0][2]).toEqual({ fields: { value: 'typed' } })
  })

  it('asks the header of a header secret and sends it as a setting', async () => {
    const { root } = await open({ scope: 'realm' })
    await type(byId(root, 'secret-name'), 'catalog')
    ;(byLabel(root, 'Kind').props.onChange as (value: string) => void)('header')
    await flush()
    await type(byId(root, 'secret-field-value'), 'key-1')
    await click(marked(root, 'data-save'))
    expect(content(marked(root, 'data-problem'))).toBe('Enter the header setting.')

    await type(byId(root, 'secret-header'), 'X-Api-Key')
    await click(marked(root, 'data-save'))
    expect(createSecret).toHaveBeenCalledWith('realm', expect.objectContaining({ kind: 'header', settings: { header: 'X-Api-Key' }, fields: { value: 'key-1' } }), CLIENT, '')
  })

  it('edits the description at the shown revision and keeps the use rules', async () => {
    const uses = [{ consumer: { plugin: { plugin_id: 'fastq-check', install_id: 'I1' } }, delivery: 'value' }]
    const { root } = await open({ scope: 'group', groupId: 'g1', mode: 'edit', secret: stored({ uses }) })
    expect(content(marked(root, 'data-uses'))).toContain('Plugin fastq-check, reads the value')
    expect(nodes(root).some((node) => node.props.id === 'secret-value')).toBe(false)

    await type(byId(root, 'secret-description'), 'Lab database')
    await click(marked(root, 'data-save'))

    expect(replaceSecret).toHaveBeenCalledWith('group', 'lab-db', { description: 'Lab database', settings: {}, uses }, 'R7', CLIENT, 'g1')
  })

  it('gives a new value under the stored field names', async () => {
    const { root } = await open({ scope: 'user', mode: 'rotate', secret: stored() })
    await type(byLabel(root, 'Field 1 value'), 'u')
    await type(byLabel(root, 'Field 2 value'), 'p')
    await click(marked(root, 'data-save'))

    expect(rotateSecret).toHaveBeenCalledWith('user', 'lab-db', { fields: { username: 'u', password: 'p' } }, 'R7', CLIENT, '')
  })

  it('tells the secret lists of this tab and the other tabs once a secret is saved', async () => {
    const heard: unknown[][] = []
    const stop = PortalEvents.onPortalEvent('secrets', (topics, detail) => heard.push([topics, detail]))
    const { root } = await open({ scope: 'group', groupId: 'g1' })

    await type(byId(root, 'secret-name'), 'lab-db')
    await type(byId(root, 'secret-value'), 'first')
    await click(marked(root, 'data-save'))

    expect(heard).toEqual([[['secrets'], { scope: 'group', groupId: 'g1' }]])
    stop()
  })

  it('says when the secret changed since it was opened', async () => {
    replaceSecret.mockRejectedValue(new ApiError(412, 'stale'))
    const { root, saved } = await open({ scope: 'node', mode: 'edit', secret: stored() })
    await click(marked(root, 'data-save'))

    expect(content(marked(root, 'data-failure'))).toBe('The secret changed since you opened it. Close this and open it again.')
    expect(saved).not.toHaveBeenCalled()
  })
})
