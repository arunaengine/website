import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Api from '@/lib/api'
import type { BucketEncryptionResponse, BucketKeyGeneration, BucketUnlockStatus } from '@/lib/api'
import * as Wording from '@/lib/bucketEncryption'
import * as StateBadge from '@/lib/stateBadge'
import { button, click, compileClientComponent, content, element, flush, mountApp, moduleDefault, nodes } from '@/test/clientRender'

const unlock = vi.fn()
const extend = vi.fn()
const lock = vi.fn()

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const NoticeStub = defineComponent({
  props: { title: String },
  setup: (props, { slots }) => () => h('aside', [props.title, slots.default?.()]),
})
const DialogStub = defineComponent({
  props: { open: Boolean, generation: Number, role: String, nodeManaged: Boolean },
  setup: (props) => () =>
    h('div', props.open ? `unlock dialog for ${props.role} ${props.generation}${props.nodeManaged ? ' managed' : ''}` : ''),
})

const access = compileClientComponent(new URL('./BucketKeyAccess.vue', import.meta.url), {
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [h('h2', props.title), slots.actions?.()]) })),
  vue: VueRuntime,
  '@/components/storage/BucketUnlockDialog.vue': moduleDefault(DialogStub),
  '@/components/ui/Badge.vue': moduleDefault(Slotted('span')),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Select.vue': moduleDefault(Slotted('select')),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (p) => () => h('i', p.label) })),
  '@/lib/bucketEncryption': Wording,
  '@/lib/stateBadge': StateBadge,
})

const LOCKED: BucketUnlockStatus = {
  state: 'locked',
  lock_reason: 'restart',
  locked_at_ms: 1,
  session_id: null,
  unlocked_at_ms: null,
  deadline_ms: null,
  max_deadline_ms: null,
}
const OPEN: BucketUnlockStatus = { ...LOCKED, state: 'unlocked', lock_reason: null, session_id: 'S1', deadline_ms: 9_000 }

function key(generation: number, role: BucketKeyGeneration['role'], unlockState = LOCKED): BucketKeyGeneration {
  return { generation, role, public_key: `PK${generation}`, fingerprint: `fingerprint-${generation}`, unlock: unlockState }
}

function status(overrides: Partial<BucketEncryptionResponse> = {}): BucketEncryptionResponse {
  return {
    bucket: 'reef',
    mode: 'vault_locked',
    bucket_id: 'B1',
    storage_generation: 1,
    key_generation: 2,
    public_key: 'PK2',
    fingerprint: 'fingerprint-2',
    cipher: 'chacha20_poly1305',
    block_keys: 'content_derived',
    max_unlock_ms: null,
    unlock: LOCKED,
    generations: [key(2, 'active')],
    holders: null,
    recovery: null,
    transition: null,
    caller: { holder: true, ready_copy: true, admin: false },
    ...overrides,
  }
}

async function render(value: BucketEncryptionResponse, outcomeUnknown = false) {
  const { root } = await mountApp(access, {
    props: { bucket: 'reef', status: value, busy: false, outcomeUnknown, unlock, extend, lock },
  })
  return root
}

function row(root: Awaited<ReturnType<typeof render>>, generation: number) {
  return element(root, (node) => node.tag === 'li' && node.props['data-generation'] === generation)
}

beforeEach(() => {
  unlock.mockReset()
  extend.mockReset().mockResolvedValue(null)
  lock.mockReset().mockResolvedValue(null)
})

describe('bucket key access', () => {
  it('lists each key the node still needs with its role, fingerprint and lock state', async () => {
    const root = await render(status({ generations: [key(3, 'active', OPEN), key(2, 'source')] }))

    expect(content(row(root, 3))).toContain('Active key')
    expect(content(row(root, 3))).toContain('fingerprint-3')
    expect(content(row(root, 3))).toContain('Timed unlock')
    expect(content(row(root, 2))).toContain('Previous key')
    expect(content(row(root, 2))).toContain('Locked since restart')
    expect(content(row(root, 2))).toContain('needed until the stored versions are rewritten')
  })

  it('lets a key holder unlock the previous key of a bucket whose new writes are not encrypted', async () => {
    const off = status({ mode: 'off', public_key: null, fingerprint: null, unlock: null, generations: [key(1, 'source')] })
    const root = await render({ ...off, caller: { holder: true, ready_copy: false, admin: false } })

    await click(button(row(root, 1), 'Unlock'))

    expect(content(root)).toContain('unlock dialog for source 1')
  })

  it('says an extension the node did not answer may or may not have applied', async () => {
    extend.mockRejectedValueOnce(new Api.ApiError(503, 'unavailable'))
    const root = await render(status({ generations: [key(2, 'active', OPEN)] }))

    await click(button(root, 'Extend'))

    expect(content(root)).toContain('did not confirm this change')
  })

  it('extends the session of the chosen key and words a refused lock', async () => {
    lock.mockRejectedValueOnce(new Api.ApiError(409, 'conflict', 'session_mismatch'))
    const root = await render(status({ generations: [key(3, 'active'), key(2, 'source', OPEN)] }))

    await click(button(row(root, 2), 'Extend'))
    expect(content(root)).toContain('Locks every key of this bucket at once, previous keys included.')
    await click(button(root, 'Lock all keys'))

    expect(extend).toHaveBeenCalledWith(2, undefined)
    expect(lock).toHaveBeenCalledOnce()
    expect(content(root)).toContain('locked or unlocked again meanwhile')
  })

  it('shows the wait on the Extend that was clicked, sends one action and frees it when it fails', async () => {
    let refuse: (err: unknown) => void = () => {}
    extend.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)))
    const root = await render(status({ generations: [key(3, 'active', OPEN), key(2, 'source', OPEN)] }))
    void (button(row(root, 2), 'Extend').props.onClick as () => Promise<void>)()
    await flush()
    expect(button(row(root, 2), 'Extending the unlock').props['aria-busy']).toBe(true)
    expect(button(row(root, 3), 'Extend').props['aria-busy']).toBe(false)
    expect(button(root, 'Lock all keys').props['aria-busy']).toBe(false)
    await click(button(root, 'Lock all keys'))
    expect(lock).not.toHaveBeenCalled()
    refuse(new Api.ApiError(503, 'unavailable'))
    await flush()
    expect(button(row(root, 2), 'Extend').props['aria-busy']).toBe(false)
    expect(content(root)).toContain('did not confirm this change')
  })

  it('keeps the Extend that was sent while a refresh shows the key locked', async () => {
    extend.mockReturnValueOnce(new Promise(() => {}))
    const shown = ref(status({ generations: [key(2, 'active', OPEN)] }))
    const { root } = await mountApp(
      defineComponent(() => () =>
        h(access, { bucket: 'reef', status: shown.value, busy: false, outcomeUnknown: false, unlock, extend, lock }),
      ),
    )
    void (button(row(root, 2), 'Extend').props.onClick as () => Promise<void>)()
    await flush()
    shown.value = status({ generations: [key(2, 'active', LOCKED)] })
    await flush()
    expect(button(row(root, 2), 'Extending the unlock').props['aria-busy']).toBe(true)
  })

  it('shows the wait on Lock all keys while the lock is on its way', async () => {
    lock.mockReturnValueOnce(new Promise(() => {}))
    const root = await render(status({ generations: [key(2, 'active', OPEN)] }))
    void (button(root, 'Lock all keys').props.onClick as () => Promise<void>)()
    await flush()
    expect(button(root, 'Locking the keys').props['aria-busy']).toBe(true)
    expect(button(root, 'Extend').props['aria-busy']).toBe(false)
  })

  it('offers no unlock length on an Aruna-managed bucket', async () => {
    const root = await render(status({ mode: 'node_managed', generations: [key(3, 'active', OPEN), key(2, 'source')] }))

    expect(nodes(root).some((node) => node.props['aria-label'] === 'Extend the unlock by')).toBe(false)
    await click(button(row(root, 2), 'Unlock'))
    expect(content(root)).toContain('unlock dialog for source 2 managed')
  })

  it('locks an Aruna-managed bucket only for somebody who can unlock it again', async () => {
    const open = { mode: 'node_managed' as const, generations: [key(1, 'active', OPEN)] }
    const caller = { holder: true, admin: true, ready_copy: false }
    const stuck = await render(status({ ...open, caller }))
    expect(() => button(stuck, 'Lock all keys')).toThrow()

    const root = await render(status({ ...open, caller: { ...caller, ready_copy: true } }))
    expect(button(root, 'Lock all keys')).toBeDefined()
  })

  it('holds back a second unlock while the last one is unconfirmed', async () => {
    const root = await render(status(), true)

    expect(button(root, 'Unlock').props.disabled).toBe(true)
  })

  it('offers a reader no key action and names a node that listed no generations', async () => {
    const reader = { holder: false, ready_copy: false, admin: false }
    const older = status({ caller: reader, generations: undefined, unlock: OPEN })
    const root = await render(older)

    expect(content(root)).toContain('No key action is open to you right now.')
    expect(content(root)).toContain('did not list its key generations')
    expect(content(row(root, 2))).toContain('Timed unlock')
  })
})
