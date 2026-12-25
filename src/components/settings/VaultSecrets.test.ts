import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as PagedList from '@/composables/usePagedList'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import type { VaultSecretEntry } from '@/lib/vault/crypto'
import * as Utils from '@/lib/utils'

const state = ref<'unlocked' | 'locked'>('unlocked')
const secrets = ref<VaultSecretEntry[]>([])
const payloadBytes = ref(3 * 1024)
const upsertSecret = vi.fn(async (_entry: unknown) => {})
const deleteSecret = vi.fn(async (_id: string) => {})

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const DialogStub = defineComponent({ props: { open: Boolean }, setup: (props, { slots }) => () => (props.open ? h('div', { 'data-dialog': '' }, slots.default?.()) : null) })
const InputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (value: string) => emit('update:modelValue', value) }),
})
const ConfirmStub = defineComponent({
  props: { open: Boolean },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('button', { 'data-confirm': '', onClick: () => emit('confirm') }, 'Confirm') : null),
})

const VaultSecrets = compileClientComponent(new URL('./VaultSecrets.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/CopyButton.vue': moduleDefault(defineComponent({ props: { value: String }, setup: (props) => () => h('button', { 'data-copy': props.value }) })),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogFooter.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent({ props: { total: Number }, emits: ['update:page'], setup: (props, { emit }) => () => h('nav', { 'data-pager': props.total }, [h('button', { 'data-page-2': '', onClick: () => emit('update:page', 2) }, 'Page 2')]) })),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/composables/usePagedList': PagedList,
  '@/composables/useUserVault': { useUserVault: () => ({ state, secrets, payloadBytes, maxPayloadBytes: 64 * 1024, upsertSecret, deleteSecret }) },
  '@/lib/utils': Utils,
})

const entry = (id: string, name: string, value: string): VaultSecretEntry => ({ id, name, value, updatedAt: '2026-12-01T10:00:00.000Z' })
const row = (root: HostNode, name: string) => element(root, (node) => node.props['data-private'] === name)
const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const has = (root: HostNode, key: string) => nodes(root).some((node) => node.props[key] !== undefined)
async function type(node: HostNode, value: string) {
  ;(node.props.onInput as (value: string) => void)(value)
  await flush()
}

beforeEach(() => {
  vi.clearAllMocks()
  state.value = 'unlocked'
  secrets.value = [entry('s2', 'Wifi', 'w1f1'), entry('s1', 'Bank PIN', 'pin-4711')]
  payloadBytes.value = 3 * 1024
})
afterEach(() => {
  vi.useRealTimers()
})

describe('private vault secrets', () => {
  it('lists them by name with the space they take of 64 KiB, values hidden', async () => {
    const { root } = await mountApp(VaultSecrets)

    expect(nodes(root).filter((node) => node.props['data-private'] !== undefined).map((node) => node.props['data-private'])).toEqual(['Bank PIN', 'Wifi'])
    expect(content(marked(root, 'data-capacity'))).toBe('3 KiB / 64 KiB')
    expect(content(root)).not.toContain('pin-4711')
  })

  it('shows a value for 30 seconds and hides it on lock', async () => {
    vi.useFakeTimers()
    const { root } = await mountApp(VaultSecrets)

    await click(marked(row(root, 'Bank PIN'), 'data-show'))
    expect(content(marked(root, 'data-value'))).toBe('pin-4711')
    await vi.advanceTimersByTimeAsync(30_000)
    await flush()
    expect(has(root, 'data-value')).toBe(false)

    await click(marked(row(root, 'Bank PIN'), 'data-show'))
    state.value = 'locked'
    await flush()
    expect(has(root, 'data-value')).toBe(false)
  })

  it('adds one and edits one by id', async () => {
    const { root } = await mountApp(VaultSecrets)
    await click(marked(root, 'data-add-private'))
    expect(marked(root, 'data-save-private').props.disabled).toBe(true)
    await type(element(root, (node) => node.props.id === 'private-name'), 'Door code')
    await type(element(root, (node) => node.props.id === 'private-value'), '0815')
    await click(marked(root, 'data-save-private'))
    expect(upsertSecret).toHaveBeenCalledWith({ id: undefined, name: 'Door code', value: '0815', note: undefined })
    expect(has(root, 'data-dialog')).toBe(false)

    await click(element(row(root, 'Wifi'), (node) => node.tag === 'button' && content(node) === 'Edit'))
    await type(element(root, (node) => node.props.id === 'private-value'), 'new-wifi')
    await click(marked(root, 'data-save-private'))
    expect(upsertSecret).toHaveBeenLastCalledWith({ id: 's2', name: 'Wifi', value: 'new-wifi', note: undefined })
  })

  it('says a full vault in the dialog and keeps it open', async () => {
    upsertSecret.mockRejectedValueOnce(new Error('The vault is full. Delete private secrets or shorten them first.'))
    const { root } = await mountApp(VaultSecrets)
    await click(marked(root, 'data-add-private'))
    await type(element(root, (node) => node.props.id === 'private-name'), 'Big')
    await type(element(root, (node) => node.props.id === 'private-value'), 'x')
    await click(marked(root, 'data-save-private'))

    expect(content(marked(root, 'data-dialog'))).toContain('The vault is full.')
  })

  it('deletes one after a confirmation', async () => {
    const { root } = await mountApp(VaultSecrets)
    await click(element(row(root, 'Wifi'), (node) => node.tag === 'button' && content(node) === 'Delete'))
    expect(deleteSecret).not.toHaveBeenCalled()
    await click(marked(root, 'data-confirm'))
    expect(deleteSecret).toHaveBeenCalledWith('s2')
  })

  it('returns to page one after deleting the only secret on page two', async () => {
    secrets.value = Array.from({ length: 11 }, (_, index) => entry(`s-${index}`, `Secret ${String(index).padStart(2, '0')}`, 'val'))
    deleteSecret.mockImplementationOnce(async (id: string) => {
      secrets.value = secrets.value.filter((item) => item.id !== id)
    })
    const { root } = await mountApp(VaultSecrets)
    await click(marked(root, 'data-page-2'))
    expect(nodes(root).filter((node) => node.props['data-private'] !== undefined)).toHaveLength(1)
    await click(element(row(root, 'Secret 10'), (node) => node.tag === 'button' && content(node) === 'Delete'))
    await click(marked(root, 'data-confirm'))
    expect(nodes(root).filter((node) => node.props['data-private'] !== undefined)).toHaveLength(10)
  })
})
