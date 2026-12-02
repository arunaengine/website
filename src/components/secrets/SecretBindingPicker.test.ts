import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError, apiErrorMessage } from '@/lib/api/client'
import type { SecretView } from '@/lib/api/secrets'
import type { WorkflowSecretBinding } from '@/lib/api/workflows'

const listUserSecrets = vi.fn()
const listGroupSecrets = vi.fn()
const CLIENT = { baseUrl: 'https://node.test', token: 'T' }

const Empty = defineComponent(() => () => null)
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const SelectStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String, options: Array, placeholder: String, disabled: Boolean },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('select', { ...attrs, value: props.modelValue, options: props.options, placeholder: props.placeholder, disabled: props.disabled, onChange: (value: string) => emit('update:modelValue', value) }),
})
const DialogStub = defineComponent({
  props: { open: Boolean, scope: String },
  emits: ['saved'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-dialog': props.scope }, [h('button', { onClick: () => emit('saved', secret('fresh')) }, 'Save secret')]) : null),
})

const Picker = compileClientComponent(new URL('./SecretBindingPicker.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  './SecretDialog.vue': moduleDefault(DialogStub),
  '@/composables/aruna/state': { nodeClientReady: async () => CLIENT, sessionEpoch: ref(1) },
  '@/lib/api/client': { ApiError, apiErrorMessage },
  '@/lib/api/secrets': { listGroupSecrets, listUserSecrets },
})

function secret(name: string, extra: Partial<SecretView> = {}): SecretView {
  return {
    name, kind: 'bearer', description: '', settings: {}, fields: ['token'], uses: [], readable: false, revision: 'R',
    created_by: 'u1', created_at_ms: 1, updated_by: 'u1', updated_at_ms: 1, ...extra,
  }
}

const select = (root: HostNode, label: string) => element(root, (node) => node.tag === 'select' && node.props['aria-label'] === label)
const settle = async () => {
  for (let index = 0; index < 5; index++) await flush()
}

async function mount(groupId: string | null = 'g1') {
  const value = ref<WorkflowSecretBinding | null>(null)
  const mounted = await mountApp(defineComponent(() => () => h(Picker, { modelValue: value.value, groupId, 'onUpdate:modelValue': (next: WorkflowSecretBinding | null) => (value.value = next) })))
  await settle()
  return { ...mounted, value }
}

beforeEach(() => {
  vi.clearAllMocks()
  listUserSecrets.mockResolvedValue([secret('orcid'), secret('half', { incomplete: true })])
  listGroupSecrets.mockResolvedValue([secret('lab-db', { kind: 'basic', fields: ['password', 'username'] })])
})

describe('the secret binding picker', () => {
  it('offers your own and the group secrets that are complete', async () => {
    const { root } = await mount()

    expect(listGroupSecrets).toHaveBeenCalledWith('g1', CLIENT)
    expect(select(root, 'Stored secret').props.options).toEqual([
      { value: 'user:orcid', label: 'orcid (mine)' },
      { value: 'group:lab-db', label: 'lab-db (group)' },
    ])
  })

  it('binds a one-field secret by name and asks the field of a secret with several', async () => {
    const { root, value } = await mount()

    ;(select(root, 'Stored secret').props.onChange as (value: string) => void)('user:orcid')
    await flush()
    expect(value.value).toEqual({ scope: 'user', name: 'orcid' })
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Field')).toBe(false)

    ;(select(root, 'Stored secret').props.onChange as (value: string) => void)('group:lab-db')
    await flush()
    expect(value.value).toEqual({ scope: 'group', name: 'lab-db', field: 'password' })
    ;(select(root, 'Field').props.onChange as (value: string) => void)('username')
    await flush()
    expect(value.value).toEqual({ scope: 'group', name: 'lab-db', field: 'username' })
  })

  it('offers only your own secrets when the group secrets are closed to you', async () => {
    listGroupSecrets.mockRejectedValue(new ApiError(403, 'not an admin'))
    const { root } = await mount()

    expect(select(root, 'Stored secret').props.options).toEqual([{ value: 'user:orcid', label: 'orcid (mine)' }])
    expect(nodes(root).some((node) => node.props['data-picker-error'] !== undefined)).toBe(false)
  })

  it('says when your secrets could not be read', async () => {
    listUserSecrets.mockRejectedValue(new ApiError(403, 'A user device keeps no secrets'))
    const { root } = await mount(null)

    expect(listGroupSecrets).not.toHaveBeenCalled()
    expect(content(element(root, (node) => node.props['data-picker-error'] !== undefined))).toContain('A user device keeps no secrets')
    expect(select(root, 'Stored secret').props.disabled).toBe(true)
  })

  it('creates a secret in place and binds it', async () => {
    const { root, value } = await mount()
    await click(element(root, (node) => node.props['data-new-secret'] !== undefined))
    expect(element(root, (node) => node.props['data-dialog'] !== undefined).props['data-dialog']).toBe('user')

    listUserSecrets.mockResolvedValue([secret('orcid'), secret('fresh')])
    await click(element(root, (node) => node.tag === 'button' && content(node) === 'Save secret'))
    await settle()

    expect(listUserSecrets).toHaveBeenCalledTimes(2)
    expect(value.value).toEqual({ scope: 'user', name: 'fresh' })
  })
})
