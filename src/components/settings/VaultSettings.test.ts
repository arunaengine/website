import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  button,
  click,
  compileClientComponent,
  content,
  element,
  flush,
  moduleDefault,
  mountApp,
  nodes,
  typeValue,
} from '@/test/clientRender'
import type { VaultState } from '@/composables/useUserVault'
import { errorMessage } from '@/lib/utils'

const state = ref<VaultState>('unlocked')
const error = ref<string | null>(null)
const loaded = ref(true)
const loading = ref(false)
const load = vi.fn(async () => {})
const recoveryCode = ref<string | null>(null)
const dismissRecovery = vi.fn(() => {
  recoveryCode.value = null
})
const lock = vi.fn()
const changePassphrase = vi.fn(async (_secret: unknown, _next: string) => {})
const reset = vi.fn(async () => {})
const providers = ref<unknown[]>([{ id: 'p1' }, { id: 'p2' }])
const keypairCount = ref(3)
const activeKeyId = ref<string | null>('key-7')

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const Passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const DialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', { 'data-dialog': '' }, slots.default?.()) : null),
})
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' }, id: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () =>
    h('input', {
      id: props.id,
      value: props.modelValue,
      onInput: (event: { target: { value: unknown } }) => emit('update:modelValue', String(event.target.value ?? '')),
    }),
})
const UnlockStub = defineComponent(() => () => h('div', { 'data-unlock': '' }))
const CreateStub = defineComponent(() => () => h('div', { 'data-create': '' }))

const VaultRecoveryCode = compileClientComponent(new URL('./VaultRecoveryCode.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/CopyButton.vue': moduleDefault(Passthrough),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/composables/useUserVault': { useUserVault: () => ({ recoveryCode, dismissRecovery }) },
})

const PanelStub = defineComponent({
  props: { scope: String, canWrite: Boolean, revision: Number, wipeKey: Number, readableDefault: Boolean, title: String },
  setup: (props) => () => h('div', { 'data-panel': props.scope }, `${props.title} r${props.revision} w${props.wipeKey} ${props.readableDefault ? 'readable' : 'sealed'}`),
})
const NoteStub = defineComponent({ props: { action: String }, setup: (props) => () => h('p', `realm note ${props.action}`) })
const VaultSettings = compileClientComponent(new URL('./VaultSettings.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String, count: String }, setup: (props) => () => h('h3', { 'data-state': props.count ?? 'none' }, `${props.title} ${props.count ?? ''}`) })),
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogFooter.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props) => () => h('span', props.label) })),
  './VaultRealmNote.vue': moduleDefault(NoteStub),
  './VaultUnlockForm.vue': moduleDefault(UnlockStub),
  './VaultCreateForm.vue': moduleDefault(CreateStub),
  './VaultRecoveryCode.vue': moduleDefault(VaultRecoveryCode),
  './VaultSecrets.vue': moduleDefault(defineComponent(() => () => h('div', { 'data-private': '' }))),
  '@/components/secrets/SecretsPanel.vue': moduleDefault(PanelStub),
  '@/composables/useUserVault': {
    useUserVault: () => ({ state, loaded, loading, error, load, lock, changePassphrase, reset, providers, keypairCount, activeKeyId }),
  },
  '@/lib/vault/crypto': { MIN_KEY_HOLDER_PASSPHRASE_LENGTH: 12 },
  '@/lib/utils': { errorMessage },
})

function field(root: Parameters<typeof content>[0], id: string) {
  return element(root, (node) => node.tag === 'input' && node.props.id === id)
}

const stateWord = (root: Parameters<typeof content>[0]) => element(root, (node) => node.props['data-state'] !== undefined).props['data-state']

function dialog(root: Parameters<typeof content>[0]) {
  return element(root, (node) => node.props['data-dialog'] !== undefined)
}

beforeEach(() => {
  state.value = 'unlocked'
  error.value = null
  loaded.value = true
  loading.value = false
  load.mockClear()
  recoveryCode.value = null
  dismissRecovery.mockClear()
  lock.mockClear()
  changePassphrase.mockClear()
  reset.mockClear()
})

describe('VaultSettings', () => {
  it('reads the vault on mount and shows only a spinner until the first answer', async () => {
    state.value = 'absent'
    loaded.value = false
    loading.value = true
    const { root } = await mountApp(VaultSettings)

    expect(load).toHaveBeenCalledOnce()
    expect(content(root)).toContain('Reading your vault')
    expect(stateWord(root)).toBe('none')

    state.value = 'locked'
    loaded.value = true
    loading.value = false
    await flush()
    expect(content(root)).not.toContain('Reading your vault')
    expect(stateWord(root)).toBe('Locked')
  })

  it('shows the recovery code of keys just set up until it was stored', async () => {
    state.value = 'absent'
    const { root } = await mountApp(VaultSettings)

    state.value = 'unlocked'
    recoveryCode.value = 'ABCD-EFGH'
    await flush()
    expect(content(root)).toContain('ABCD-EFGH')
    expect(content(root)).toContain('Keep it somewhere safe')

    await click(button(root, 'I stored it'))
    expect(dismissRecovery).toHaveBeenCalledOnce()
    expect(content(root)).not.toContain('ABCD-EFGH')
  })

  it('offers to choose a passphrase for a user who has no keys on the node', async () => {
    state.value = 'absent'
    const { root } = await mountApp(VaultSettings)

    expect(stateWord(root)).toBe('Not created')
    expect(element(root, (node) => node.props['data-create'] !== undefined)).toBeDefined()
    expect(() => button(root, 'Lock')).toThrow()
  })

  it('says when the node cannot keep keys', async () => {
    state.value = 'unsupported'
    const { root } = await mountApp(VaultSettings)

    expect(content(root)).toContain('This node cannot keep a vault.')
  })

  it('asks for the passphrase while the keys are locked', async () => {
    state.value = 'locked'
    const { root } = await mountApp(VaultSettings)

    expect(content(root)).toContain('Unlock to use saved keys and secrets')
    expect(element(root, (node) => node.props['data-unlock'] !== undefined)).toBeDefined()
    expect(() => button(root, 'Lock')).toThrow()
  })

  it('offers the reset while the vault is locked, for a passphrase that is lost', async () => {
    state.value = 'locked'
    const { root } = await mountApp(VaultSettings)

    await click(button(root, 'Reset'))
    expect(content(dialog(root))).toContain('that only you can open stay locked for good')
    await click(element(dialog(root), (node) => node.tag === 'button' && node.props.variant === 'destructive'))

    expect(reset).toHaveBeenCalledOnce()
  })

  it('locks the keys from the unlocked view', async () => {
    const { root } = await mountApp(VaultSettings)
    expect(content(root)).toContain('Unlocked')

    await click(button(root, 'Lock'))

    expect(lock).toHaveBeenCalledOnce()
  })

  it('changes the passphrase after the new one is typed twice', async () => {
    const { root } = await mountApp(VaultSettings)
    await click(button(root, 'Change passphrase'))
    const box = dialog(root)
    expect(content(box)).toContain('realm note change')

    await typeValue(field(box, 'vault-current'), 'old horse')
    await typeValue(field(box, 'vault-next'), 'new horse battery')
    expect(button(box, 'Change passphrase').props.disabled).toBe(true)
    await typeValue(field(box, 'vault-next-repeat'), 'new horse battery')
    await click(button(box, 'Change passphrase'))

    expect(changePassphrase).toHaveBeenCalledWith({ passphrase: 'old horse' }, 'new horse battery')
    expect(() => dialog(root)).toThrow()
  })

  it('takes the recovery code in place of a forgotten passphrase', async () => {
    const { root } = await mountApp(VaultSettings)
    await click(button(root, 'Change passphrase'))
    await click(button(dialog(root), 'Recovery code'))

    await typeValue(field(dialog(root), 'vault-current'), 'ABCD-EFGH')
    await typeValue(field(dialog(root), 'vault-next'), 'new horse battery')
    await typeValue(field(dialog(root), 'vault-next-repeat'), 'new horse battery')
    await click(button(dialog(root), 'Change passphrase'))

    expect(changePassphrase).toHaveBeenCalledWith({ recoveryCode: 'ABCD-EFGH' }, 'new horse battery')
  })

  it('names what a reset loses before deleting the keys', async () => {
    const { root } = await mountApp(VaultSettings)
    await click(button(root, 'Reset'))

    expect(reset).not.toHaveBeenCalled()
    const text = content(dialog(root))
    expect(text).toContain('Every provider key, key pair and vault secret kept there')
    expect(text).toContain('recovery code stops working')

    await click(element(dialog(root), (node) => node.tag === 'button' && node.props.variant === 'destructive'))

    expect(reset).toHaveBeenCalledOnce()
    expect(() => dialog(root)).toThrow()
  })

  it('shows why the keys could not be read', async () => {
    state.value = 'absent'
    error.value = 'The node is offline.'
    const { root } = await mountApp(VaultSettings)

    expect(content(root)).toContain('could not be read: The node is offline.')
    expect(stateWord(root)).toBe('Unknown')
  })

  it('shows My secrets beside the vault and reads both again on refresh', async () => {
    const revision = ref(0)
    const { root } = await mountApp(defineComponent(() => () => h(VaultSettings, { revision: revision.value })))
    const panel = element(root, (node) => node.props['data-panel'] === 'user')
    expect(content(panel)).toBe('My secrets r0 w0 readable')
    expect(load).toHaveBeenCalledOnce()

    revision.value = 1
    await flush()
    expect(content(panel)).toBe('My secrets r1 w0 readable')
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('counts a lock so My secrets hides shown values', async () => {
    const { root } = await mountApp(VaultSettings)
    const panel = element(root, (node) => node.props['data-panel'] === 'user')

    state.value = 'locked'
    await flush()
    expect(content(panel)).toContain('w1')
  })

  it('names what the unlocked vault holds and opens its private secrets', async () => {
    const { root } = await mountApp(VaultSettings)
    const inventory = content(element(root, (node) => node.props['data-inventory'] !== undefined))

    expect(inventory).toContain('Assistant provider keys2')
    expect(inventory).toContain('Key pairs3')
    expect(inventory).toContain('Active keykey-7')
    expect(element(root, (node) => node.props['data-private'] !== undefined)).toBeDefined()

    state.value = 'locked'
    await flush()
    expect(nodes(root).some((node) => node.props['data-private'] !== undefined || node.props['data-inventory'] !== undefined)).toBe(false)
  })
})
