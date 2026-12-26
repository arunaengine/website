import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Api from '@/lib/api'
import type { BucketEncryptionResponse } from '@/lib/api'
import * as Wording from '@/lib/bucketEncryption'
import { button, click, compileClientComponent, content, element, flush, mountApp, moduleDefault, nodes } from '@/test/clientRender'

const save = vi.fn()
const rotate = vi.fn()

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const NoticeStub = defineComponent({
  props: { lines: Array },
  setup: (props, { slots }) => () =>
    h('aside', [slots.default?.(), ...((props.lines as string[] | undefined) ?? []).map((line) => h('p', line))]),
})
const DialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', { 'data-dialog': true }, slots.default?.()) : null),
})

const RowStub = defineComponent({
  props: { label: String },
  setup: (props, { slots }) => () => h('div', [props.label, slots.hint?.(), slots.default?.(), slots.action?.()]),
})

const settings = compileClientComponent(new URL('./BucketEncryptionSettings.vue', import.meta.url), {
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [h('h2', props.title), slots.actions?.()]) })),
  vue: VueRuntime,
  '@/components/storage/SettingRow.vue': moduleDefault(RowStub),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slotted('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slotted('footer')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slotted('header')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Select.vue': moduleDefault(Slotted('select')),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (p) => () => h('i', p.label) })),
  '@/lib/bucketEncryption': Wording,
})

function status(overrides: Partial<BucketEncryptionResponse> = {}): BucketEncryptionResponse {
  return {
    bucket: 'reef',
    mode: 'node_managed',
    bucket_id: 'B1',
    storage_generation: 1,
    key_generation: 5,
    public_key: 'PK',
    fingerprint: 'ff',
    cipher: 'chacha20_poly1305',
    block_keys: 'content_derived',
    max_unlock_ms: null,
    unlock: { state: 'locked', lock_reason: 'manual', locked_at_ms: 1, session_id: null, unlocked_at_ms: null, deadline_ms: null, max_deadline_ms: null },
    holders: null,
    recovery: null,
    transition: null,
    caller: { holder: true, ready_copy: true, admin: true },
    ...overrides,
  }
}

const UNLOCKED = { state: 'unlocked' as const, lock_reason: null, locked_at_ms: null, session_id: 'S', unlocked_at_ms: 1, deadline_ms: null, max_deadline_ms: null }

const shown = ref<BucketEncryptionResponse | null>(null)
const tables = ref(false)
const Host = defineComponent(() => () => h(settings, { status: shown.value, busy: false, save, rotate, tableBucket: tables.value }))

async function render(value: BucketEncryptionResponse) {
  shown.value = value
  const { root } = await mountApp(Host)
  return root
}

/** The node answers again, as after a refresh or another admin's change. */
async function replace(value: BucketEncryptionResponse) {
  shown.value = value
  await flush()
}

function selected(root: Awaited<ReturnType<typeof render>>, label: string): unknown {
  return element(root, (node) => node.tag === 'select' && node.props['aria-label'] === label).props.modelValue
}

function dialog(root: Awaited<ReturnType<typeof render>>) {
  return element(root, (node) => node.props['data-dialog'] === true)
}

async function choose(root: Awaited<ReturnType<typeof render>>, label: string, value: string) {
  const select = element(root, (node) => node.tag === 'select' && node.props['aria-label'] === label)
  ;(select.props['onUpdate:modelValue'] as (next: string) => void)(value)
  await flush()
}

beforeEach(() => {
  save.mockReset().mockResolvedValue(undefined)
  rotate.mockReset().mockResolvedValue(undefined)
})

describe('bucket encryption settings', () => {
  it('holds back a change that needs the key while the bucket is locked', async () => {
    const root = await render(status())

    await choose(root, 'Encryption mode', 'vault_locked')

    expect(content(root)).toContain('Unlock the bucket first')
    expect(content(root)).toContain('the node copy is removed')
    expect(button(root, 'Save').props.disabled).toBe(true)
    expect(button(root, 'Rotate key').props.disabled).toBe(true)
  })

  it('confirms a change with its notes and sends the storage generation it saw', async () => {
    const root = await render(status({ mode: 'off', unlock: null }))

    await choose(root, 'Encryption mode', 'vault_locked')
    await click(button(root, 'Save'))
    expect(content(root)).toContain('no unlock is needed')
    expect(content(root)).toContain('A node restart locks the bucket.')
    await click(button(dialog(root), 'Save'))

    expect(save).toHaveBeenCalledWith({
      mode: 'vault_locked',
      cipher: 'chacha20_poly1305',
      block_keys: 'content_derived',
      max_unlock_ms: null,
      expected_generation: 1,
    })
  })

  it('drops the longest unlock when the bucket becomes Aruna-managed', async () => {
    const root = await render(status({ mode: 'vault_locked', unlock: UNLOCKED, max_unlock_ms: 3_600_000 }))
    expect(selected(root, 'Longest unlock')).toBe('3600000')

    await choose(root, 'Encryption mode', 'node_managed')
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Longest unlock')).toBe(false)
    await click(button(root, 'Save'))
    await click(button(dialog(root), 'Save'))

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ mode: 'node_managed', max_unlock_ms: null }))
  })

  it('rotates an unlocked bucket after the backup warning and words a refusal', async () => {
    rotate.mockRejectedValueOnce(new Api.ApiError(409, 'busy', 'open_uploads'))
    const root = await render(status({ unlock: UNLOCKED }))

    await click(button(root, 'Rotate key'))
    expect(content(root)).toContain('does not invalidate an old backup')
    await click(button(dialog(root), 'Rotate'))

    expect(rotate).toHaveBeenCalledWith(1)
    expect(content(root)).toContain('Uploads to this bucket are still open')
  })

  it('shows the wait on the confirmed Rotate, sends it once and frees it when it fails', async () => {
    let refuse: (err: unknown) => void = () => {}
    rotate.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)))
    const root = await render(status({ unlock: UNLOCKED }))
    await click(button(root, 'Rotate key'))
    void (button(dialog(root), 'Rotate').props.onClick as () => Promise<void>)()
    await flush()
    const waiting = button(dialog(root), 'Rotating the key')
    expect(waiting.props['aria-busy']).toBe(true)
    expect(waiting.props.disabled).toBe(true)
    await (waiting.props.onClick as () => Promise<void>)()
    expect(rotate).toHaveBeenCalledTimes(1)
    refuse(new Api.ApiError(409, 'busy', 'open_uploads'))
    await flush()
    expect(button(dialog(root), 'Rotate').props['aria-busy']).toBe(false)
    expect(button(dialog(root), 'Rotate').props.disabled).toBe(false)
    expect(content(root)).toContain('Uploads to this bucket are still open')
  })

  it('keeps the wait of a closed confirmation off the next one', async () => {
    rotate.mockReturnValueOnce(new Promise(() => {}))
    const root = await render(status({ unlock: UNLOCKED }))
    await click(button(root, 'Rotate key'))
    void (button(dialog(root), 'Rotate').props.onClick as () => Promise<void>)()
    await flush()
    await click(button(dialog(root), 'Cancel'))
    await click(button(root, 'Rotate key'))
    const next = button(dialog(root), 'Rotate')
    expect(next.props['aria-busy']).toBe(false)
    expect(next.props.disabled).toBe(true)
    expect(content(dialog(root))).not.toContain('Rotating the key')
  })

  it('names the storage generation after a cipher change left the key generation as it was', async () => {
    const root = await render(status({ unlock: UNLOCKED }))
    await replace(status({ unlock: UNLOCKED, cipher: 'aes256_gcm', storage_generation: 2 }))

    await choose(root, 'Block keys', 'unique')
    await click(button(root, 'Save'))
    await click(button(dialog(root), 'Save'))
    await click(button(root, 'Rotate key'))
    await click(button(dialog(root), 'Rotate'))

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ cipher: 'aes256_gcm', expected_generation: 2 }))
    expect(rotate).toHaveBeenCalledWith(2)
  })

  it('keeps a changed draft when the node answers again, and follows it otherwise', async () => {
    const root = await render(status({ mode: 'vault_locked', unlock: UNLOCKED }))

    await choose(root, 'Encryption mode', 'off')
    await replace(status({ mode: 'vault_locked', unlock: UNLOCKED }))
    expect(selected(root, 'Encryption mode')).toBe('off')

    await click(button(root, 'Discard'))
    await replace(status({ mode: 'vault_locked', unlock: UNLOCKED, max_unlock_ms: 3_600_000 }))
    expect(selected(root, 'Longest unlock')).toBe('3600000')
  })

  it('offers no vault-locked mode for a table bucket', async () => {
    const root = await render(status())
    const modes = () => (element(root, (node) => node.props['aria-label'] === 'Encryption mode').props.options as { value: string }[]).map((option) => option.value)
    expect(modes()).toContain('vault_locked')
    tables.value = true
    try {
      await flush()
      expect(modes()).toEqual(['off', 'node_managed'])
    } finally {
      tables.value = false
    }
  })

  it('leaves the longest unlock out of a change that does not touch it', async () => {
    const root = await render(status({ mode: 'vault_locked', unlock: UNLOCKED }))

    await choose(root, 'Cipher', 'aes256_gcm')
    await click(button(root, 'Save'))
    await click(button(dialog(root), 'Save'))
    expect(save.mock.calls[0]![0]).not.toHaveProperty('max_unlock_ms')

    await choose(root, 'Longest unlock', '3600000')
    await click(button(root, 'Save'))
    await click(button(dialog(root), 'Save'))
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ max_unlock_ms: 3_600_000 }))
  })

  it('lets the untouched fields of a draft follow the node', async () => {
    const root = await render(status({ mode: 'vault_locked', unlock: UNLOCKED }))

    await choose(root, 'Cipher', 'aes256_gcm')
    await replace(status({ mode: 'vault_locked', unlock: UNLOCKED, max_unlock_ms: 3_600_000 }))

    expect(selected(root, 'Cipher')).toBe('aes256_gcm')
    expect(selected(root, 'Longest unlock')).toBe('3600000')
  })

  it('asks again when the bucket changes while a confirmation is open', async () => {
    const root = await render(status({ unlock: UNLOCKED }))

    await click(button(root, 'Rotate key'))
    await replace(status({ unlock: UNLOCKED, key_generation: 6 }))

    expect(content(dialog(root))).toContain('review the change again')
    expect(button(dialog(root), 'Rotate').props.disabled).toBe(true)
    await click(button(dialog(root), 'Rotate'))
    expect(rotate).not.toHaveBeenCalled()
  })
})
