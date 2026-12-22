import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BucketHolderEntry, BucketHoldersResponse } from '@/lib/api'
import * as Wording from '@/lib/bucketEncryption'
import * as StateBadge from '@/lib/stateBadge'
import * as Utils from '@/lib/utils'
import { listedRecovery, recoveryAfter, type HoldersState } from '@/composables/useBucketHolders'
import { button, click, compileClientComponent, content, element, flush, mountApp, moduleDefault } from '@/test/clientRender'

const holders = ref<BucketHoldersResponse | null>(null)
const state = ref<HoldersState>('ready')
const remove = vi.fn()
const grant = vi.fn()
const searchUsers = vi.fn()
vi.mock('@vueuse/core', async (original) => ({ ...(await original<object>()), useDebounceFn: (fn: unknown) => fn }))
const { useUserPicker } = await import('@/composables/useUserPicker')

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const DialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', { 'data-dialog': true }, slots.default?.()) : null),
})

const section = compileClientComponent(new URL('./BucketHoldersSection.vue', import.meta.url), {
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [h('h2', props.title), slots.actions?.()]) })),
  vue: VueRuntime,
  '@vueuse/core': { useDebounceFn: (run: (...args: unknown[]) => unknown) => run },
  '@/components/ui/Badge.vue': moduleDefault(Slotted('span')),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slotted('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slotted('footer')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slotted('header')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/ui/Input.vue': moduleDefault(Slotted('input')),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (p) => () => h('span', p.label) })),
  '@/composables/useAruna': { useAruna: () => ({ searchUsers }) },
  '@/composables/useUserPicker': { useUserPicker },
  '@/composables/useBucketHolders': {
    listedRecovery,
    recoveryAfter,
    useBucketHolders: () => ({ holders, state, error: ref('The directory did not answer.'), load: vi.fn(), grant, remove }),
  },
  '@/lib/bucketEncryption': Wording,
  '@/lib/stateBadge': StateBadge,
  '@/lib/utils': Utils,
})

function holder(userId: string, overrides: Partial<BucketHolderEntry> = {}): BucketHolderEntry {
  return { user_id: userId, name: userId, origin: 'explicit', state: 'ready', has_recovery: false, granted_by: null, granted_at_ms: null, ...overrides }
}

async function render(entries: BucketHolderEntry[], canManage = true, complete = true) {
  const recovery = { state: complete ? ('met' as const) : ('degraded' as const), ready_holders: 2, ready_with_recovery: 0 }
  holders.value = { holders: entries, complete, unresolved: complete ? 0 : 2, recovery, revision: 'rev-1' }
  const source = { client: () => ({}), binder: () => () => true, load: async () => undefined }
  const { root } = await mountApp(section, { props: { bucket: 'reef', canManage, source } })
  return root
}

function rowButton(root: Awaited<ReturnType<typeof render>>, name: string) {
  const row = element(root, (node) => node.tag === 'li' && content(node).startsWith(name))
  return button(row, 'Remove')
}

beforeEach(() => {
  state.value = 'ready'
  remove.mockReset().mockResolvedValue('removed')
  grant.mockReset().mockResolvedValue(true)
  searchUsers.mockReset().mockResolvedValue({ users: [] })
})

describe('bucket key holder list', () => {
  it('shows each holder with origin, readiness and recovery code, and removes only grants', async () => {
    const root = await render([
      holder('Ada', { origin: 'creator', has_recovery: true }),
      holder('Bo', { state: 'missing_key', has_recovery: null }),
      holder('Cy', { state: 'pending' }),
    ])
    const text = content(root)

    expect(text).toContain('Creator')
    expect(text).toContain('No usable key')
    expect(text).toContain('Recovery code: unknown')
    expect(text).toContain('Recovery: Met')
    expect(text).toContain('does not erase copies')
    expect(() => rowButton(root, 'Ada')).toThrow()
    await click(rowButton(root, 'Cy'))
    expect(remove).toHaveBeenCalledWith('Cy', false, 'rev-1')
  })

  it('asks before a removal that breaks recovery and sends the confirmation', async () => {
    const root = await render([holder('Ada'), holder('Bo')])

    await click(rowButton(root, 'Bo'))
    expect(remove).not.toHaveBeenCalled()
    expect(content(root)).toContain('the recovery rule is not met')
    expect(content(root)).toContain('If the remaining usable key is then lost too')
    expect(button(root, 'Remove anyway').props.disabled).toBe(true)
    await click(element(root, (node) => node.tag === 'input' && node.props.type === 'checkbox'))
    await click(button(root, 'Remove anyway'))

    expect(remove).toHaveBeenCalledWith('Bo', true, 'rev-1')
  })

  it('marks a partial list and asks before a removal whose effect cannot be verified', async () => {
    const root = await render([holder('Ada'), holder('Bo')], true, false)

    expect(content(root)).toContain('2 key holders could not be looked up, so this list is partial.')
    expect(content(root)).toContain('Recovery: Unknown')
    await click(rowButton(root, 'Bo'))

    expect(remove).not.toHaveBeenCalled()
    expect(content(root)).toContain('the recovery rule cannot be verified')
    expect(content(root)).toContain('I accept that recovery cannot be verified.')
  })

  it('asks when the node says the removal breaks recovery', async () => {
    remove.mockResolvedValueOnce('confirm')
    const root = await render([holder('Ada'), holder('Bo'), holder('Cy')])

    await click(rowButton(root, 'Cy'))

    expect(remove).toHaveBeenCalledWith('Cy', false, 'rev-1')
    expect(content(root)).toContain('Remove Cy?')
  })

  it('shows the wait on Remove anyway and on a direct Remove, sends each once and frees them on a failure', async () => {
    let refuse: (err: Error) => void = () => {}
    remove.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)))
    const root = await render([holder('Ada'), holder('Bo')])
    await click(rowButton(root, 'Bo'))
    await click(element(root, (node) => node.tag === 'input' && node.props.type === 'checkbox'))
    void (button(root, 'Remove anyway').props.onClick as () => void)()
    await flush()
    const confirm = button(root, 'Removing the key holder')
    expect(confirm.props['aria-busy']).toBe(true)
    expect(rowButton(root, 'Bo').props['aria-busy']).toBe(false)
    ;(confirm.props.onClick as () => void)()
    expect(remove).toHaveBeenCalledTimes(1)
    refuse(new Error('The node did not answer.'))
    await flush()
    expect(button(root, 'Remove anyway').props['aria-busy']).toBe(false)
    expect(button(root, 'Remove anyway').props.disabled).toBe(false)
    expect(content(root)).toContain('The node did not answer.')

    remove.mockReturnValueOnce(new Promise(() => {}))
    const kept = await render([holder('Ada'), holder('Bo'), holder('Cy')])
    void (rowButton(kept, 'Cy').props.onClick as () => void)()
    await flush()
    const row = element(kept, (node) => node.tag === 'li' && content(node).startsWith('Cy'))
    const direct = element(row, (node) => node.tag === 'button')
    expect(direct.props['aria-busy']).toBe(true)
    expect(content(direct)).toContain('Removing the key holder')
  })

  it('keeps the wait of a confirmed removal off the row when the warning is closed meanwhile', async () => {
    let answer: (value: unknown) => void = () => {}
    remove.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const root = await render([holder('Ada'), holder('Bo')])
    await click(rowButton(root, 'Bo'))
    await click(element(root, (node) => node.tag === 'input' && node.props.type === 'checkbox'))
    void (button(root, 'Remove anyway').props.onClick as () => void)()
    await flush()
    await click(button(root, 'Cancel'))
    expect(content(root)).not.toContain('Remove anyway')
    const row = rowButton(root, 'Bo')
    expect(row.props['aria-busy']).toBe(false)
    expect(row.props.disabled).toBe(true)
    expect(content(row)).not.toContain('Removing the key holder')
    answer('removed')
    await flush()
    expect(remove).toHaveBeenCalledWith('Bo', true, 'rev-1')
  })

  it('keeps the wait of a direct Remove off Grant when the chosen user became a holder meanwhile', async () => {
    remove.mockReturnValueOnce(new Promise(() => {}))
    searchUsers.mockResolvedValue({ users: [{ user_id: 'Cy', name: 'Cy' }] })
    const root = await render([holder('Ada'), holder('Bo')])
    const search = element(root, (node) => node.tag === 'input' && node.props.id === 'holder-search')
    ;(search.props['onUpdate:modelValue'] as (value: string) => void)('Cy')
    await flush()
    await click(element(root, (node) => node.tag === 'button' && node.props.type === 'button' && content(node).includes('Cy')))
    // Another admin granted Cy; a refresh lists Cy while Cy is still the chosen user.
    holders.value = { ...holders.value!, holders: [holder('Ada'), holder('Bo'), holder('Cy')] }
    await flush()
    void (rowButton(root, 'Cy').props.onClick as () => void)()
    await flush()
    const grantButton = element(root, (node) => node.tag === 'button' && content(node).trim().endsWith('Grant'))
    expect(grantButton.props['aria-busy']).toBe(false)
    expect(content(grantButton)).not.toContain('Granting')
    expect(search.props.disabled).toBe(false)
  })

  it('shows the wait on Grant, sends it once and frees it when it fails', async () => {
    let refuse: (err: Error) => void = () => {}
    grant.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)))
    searchUsers.mockResolvedValue({ users: [{ user_id: 'u-bo', name: 'Bo' }] })
    const root = await render([holder('Ada')])
    const search = element(root, (node) => node.tag === 'input' && node.props.id === 'holder-search')
    ;(search.props['onUpdate:modelValue'] as (value: string) => void)('Bo')
    await flush()
    await click(element(root, (node) => node.tag === 'button' && node.props.type === 'button' && content(node).includes('Bo')))
    void (button(root, 'Grant').props.onClick as () => Promise<void>)()
    await flush()
    const waiting = button(root, 'Granting')
    expect(waiting.props['aria-busy']).toBe(true)
    expect(waiting.props.disabled).toBe(true)
    expect(search.props.disabled).toBe(true)
    await (waiting.props.onClick as () => Promise<void>)()
    expect(grant).toHaveBeenCalledTimes(1)
    refuse(new Error('The node did not answer.'))
    await flush()
    expect(search.props.disabled).toBe(false)
    expect(button(root, 'Grant').props['aria-busy']).toBe(false)
    expect(button(root, 'Grant').props.disabled).toBe(false)
    expect(content(root)).toContain('The node did not answer.')
  })

  it('offers no changes to a key holder who is not a group admin', async () => {
    const root = await render([holder('Ada'), holder('Bo')], false)

    expect(content(root)).not.toContain('Grant a key holder')
    expect(() => rowButton(root, 'Bo')).toThrow()
  })

  it('never shows a holder list it could not read as empty', async () => {
    state.value = 'failed'
    holders.value = null
    const source = { client: () => ({}), binder: () => () => true, load: async () => undefined }
    const { root } = await mountApp(section, { props: { bucket: 'reef', canManage: true, source } })

    expect(content(root)).toContain('The key holders are unknown.')
    expect(content(root)).not.toContain('no key holders')
  })

  it('shows a running and a failed user search instead of no match', async () => {
    let fail!: (reason: unknown) => void
    searchUsers.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    const root = await render([holder('Ada')])
    const search = element(root, (node) => node.tag === 'input' && node.props.id === 'holder-search')

    ;(search.props['onUpdate:modelValue'] as (value: string) => void)('Bo')
    await flush()
    expect(content(root)).toContain('Searching…')
    fail(new Error('The directory did not answer.'))
    await flush()

    expect(content(root)).toContain('The user search failed: The directory did not answer.')
    expect(content(root)).not.toContain('No matching users.')
  })

  it('reaches a person behind a page of people who hold a key already', async () => {
    const listed = Array.from({ length: 20 }, (_, index) => holder(`H${index}`))
    searchUsers
      .mockResolvedValueOnce({ users: listed.map((entry) => ({ user_id: entry.user_id, name: entry.user_id })), next_start_after: 'H19' })
      .mockResolvedValueOnce({ users: [{ user_id: 'Zed', name: 'Zed' }], next_start_after: null })
    const root = await render(listed)
    const search = element(root, (node) => node.tag === 'input' && node.props.id === 'holder-search')
    ;(search.props['onUpdate:modelValue'] as (value: string) => void)('Ho')
    await flush()
    expect(content(root)).toContain('Everyone on this page holds a key already.')

    await click(button(root, 'Next'))
    expect(searchUsers).toHaveBeenLastCalledWith('Ho', 20, 'H19')
    expect(content(root)).toContain('Zed')
  })

  it('asks again when the holder set changes while the removal warning is open', async () => {
    const root = await render([holder('Ada'), holder('Bo')])
    await click(rowButton(root, 'Bo'))
    await click(element(root, (node) => node.tag === 'input' && node.props.type === 'checkbox'))

    holders.value = { ...holders.value!, revision: 'rev-2' }
    await flush()
    await click(button(root, 'Remove anyway'))

    expect(content(root)).toContain('The key holders changed while this was open.')
    expect(button(root, 'Remove anyway').props.disabled).toBe(true)
    expect(remove).not.toHaveBeenCalled()
  })

  it('claims no key holders only for a complete list', async () => {
    expect(content(await render([]))).toContain('This bucket has no key holders.')

    const partial = content(await render([], true, false))
    expect(partial).toContain('No key holder could be looked up.')
    expect(partial).not.toContain('has no key holders')
  })
})
