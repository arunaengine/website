import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError, apiErrorMessage } from '@/lib/api'
import * as Policies from '@/lib/policies'
import type { Policy } from '@/lib/policies'

const getRealmPolicies = vi.fn()
const getGroupPolicies = vi.fn()
const setRealmPolicies = vi.fn()
const setGroupPolicies = vi.fn()
const writesDisabled = ref(false)
const dryRunDrafts: Array<{ draft: Policy[]; dirty: boolean }> = []

const Empty = defineComponent(() => () => null)
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const titled = (tag: string) => defineComponent({ props: { title: String, description: String, message: String }, setup: (props, { slots }) => () => h(tag, [props.title, props.description, props.message, slots.default?.()].filter(Boolean)) })
// A row shows its policy and edits or removes it like the real one.
const RowStub = defineComponent({
  props: { policy: Object, startOpen: Boolean },
  emits: ['update', 'remove'],
  setup: (props, { emit }) => () => {
    const policy = props.policy as Policy
    return h('article', { 'data-name': policy.name, 'data-open': String(Boolean(props.startOpen)) }, [
      h('button', { onClick: () => emit('update', { ...policy, name: 'named', expression: 'true' }) }, `Fill ${policy.name || 'new'}`),
      h('button', { onClick: () => emit('remove') }, `Remove ${policy.name || 'new'}`),
    ])
  },
})
const DryRunStub = defineComponent({ props: { draft: Array, dirty: Boolean }, setup: (props) => () => {
  dryRunDrafts.push({ draft: props.draft as Policy[], dirty: props.dirty })
  return null
} })

const PoliciesSection = compileClientComponent(new URL('./PoliciesSection.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/settings/SectionBar.vue': moduleDefault(defineComponent({ props: { count: String }, setup: (props, { slots }) => () => h('header', { 'data-count': props.count }, [slots.default?.(), slots.actions?.()]) })),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String, count: String }, setup: (props, { slots }) => () => h('header', [props.title, props.count, slots.actions?.()]) })),
  '@/components/settings/SectionRow.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [props.title, 'None', slots.actions?.()]) })),
  '@/components/settings/SettingsFold.vue': moduleDefault(titled('section')),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/components/ui/ErrorPanel.vue': moduleDefault(defineComponent({
    props: { message: String },
    emits: ['retry'],
    setup: (props, { emit }) => () => h('p', [props.message, h('button', { onClick: () => emit('retry') }, 'Try again')]),
  })),
  '@/components/ui/EmptyState.vue': moduleDefault(titled('div')),
  '@/components/ui/Notice.vue': moduleDefault(titled('div')),
  '@/components/policies/PolicyRow.vue': moduleDefault(RowStub),
  '@/components/policies/PolicyDryRun.vue': moduleDefault(DryRunStub),
  '@/lib/api': { ApiError, apiErrorMessage },
  '@/lib/connectivity': { OFFLINE_WRITE_HINT: 'This computer has no connection, writing needs connectivity.', useConnectivity: () => ({ writesDisabled }) },
  '@/composables/usePolicies': {
    isPoliciesUnsupported: (err: unknown) => err instanceof ApiError && (err.status === 404 || err.status === 405),
    isStaleWrite: (err: unknown) => err instanceof ApiError && err.status === 409,
    usePolicies: () => ({ getRealmPolicies, getGroupPolicies, setRealmPolicies, setGroupPolicies, saving: ref(false) }),
  },
  '@/lib/policies': Policies,
})

const STORED: Policy = { policy_id: 'p1', name: 'no-public', kind: 'deny', when: '', expression: 'false', enabled: true }

function rows(root: HostNode): string[] {
  return nodes(root).filter((node) => node.tag === 'article').map((node) => String(node.props['data-name']))
}

function rowOpenStates(root: HostNode): Array<{ name: string; open: string }> {
  return nodes(root)
    .filter((node) => node.tag === 'article')
    .map((node) => ({ name: String(node.props['data-name']), open: String(node.props['data-open']) }))
}

beforeEach(() => {
  vi.clearAllMocks()
  writesDisabled.value = false
  dryRunDrafts.length = 0
  getRealmPolicies.mockResolvedValue({ policies: [STORED], set_hash: 'h1' })
  getGroupPolicies.mockResolvedValue({ policies: [], set_hash: 'g1' })
})

describe('the request policies of a scope', () => {
  it('reads the group set and offers the first policy to an admin', async () => {
    const { root, app } = await mountApp(PoliciesSection, { props: { scope: 'group', groupId: 'g1', canAdmin: true } })
    expect(getGroupPolicies).toHaveBeenCalledWith('g1')
    await click(button(root, 'New policy'))
    expect(rows(root)).toEqual([''])
    expect(button(root, 'Save policies').props.disabled).toBe(true)
    expect(content(root)).toContain('Finish the incomplete policies before saving')
    app.unmount()
  })

  it('saves a finished draft against the hash it read and keeps the new hash', async () => {
    setRealmPolicies.mockResolvedValue({ policies: [STORED, { ...STORED, policy_id: 'p2', name: 'named', expression: 'true' }], set_hash: 'h2' })
    const { root, app } = await mountApp(PoliciesSection, { props: { scope: 'realm', canAdmin: true } })
    expect(rowOpenStates(root)).toEqual([{ name: 'no-public', open: 'false' }])
    await click(button(root, 'New policy'))
    expect(rowOpenStates(root)).toEqual([{ name: 'no-public', open: 'false' }, { name: '', open: 'true' }])
    await click(button(root, 'Fill new'))
    expect(rowOpenStates(root)).toEqual([{ name: 'no-public', open: 'false' }, { name: 'named', open: 'true' }])
    expect(dryRunDrafts.at(-1)?.dirty).toBe(true)
    await click(button(root, 'Save policies'))
    expect(setRealmPolicies).toHaveBeenCalledWith([STORED, { ...Policies.emptyPolicy(), name: 'named', expression: 'true' }], 'h1')
    expect(rows(root)).toEqual(['no-public', 'named'])
    expect(() => button(root, 'Discard changes')).toThrow()
    app.unmount()
  })

  it('keeps the edits after someone else saved first and applies them on their set on Reload', async () => {
    setRealmPolicies.mockRejectedValueOnce(new ApiError(409, 'stale'))
    const { root, app } = await mountApp(PoliciesSection, { props: { scope: 'realm', canAdmin: true } })
    await click(button(root, 'Remove no-public'))
    await click(button(root, 'Save policies'))
    expect(content(root)).toContain('Someone else changed this policy set.')
    expect(rows(root)).toEqual([])
    const theirs = { ...STORED, policy_id: 'p3', name: 'theirs' }
    getRealmPolicies.mockResolvedValue({ policies: [STORED, theirs], set_hash: 'h3' })
    const reloads = nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === 'Reload')
    await click(reloads.at(-1)!)
    expect(rows(root)).toEqual(['theirs'])
    expect(content(root)).not.toContain('Someone else changed this policy set.')
    setRealmPolicies.mockResolvedValueOnce({ policies: [theirs], set_hash: 'h4' })
    await click(button(root, 'Save policies'))
    expect(setRealmPolicies).toHaveBeenLastCalledWith([theirs], 'h3')
    app.unmount()
  })

  it('keeps an edited policy and a new one on top of the newer set', async () => {
    setRealmPolicies.mockRejectedValueOnce(new ApiError(409, 'stale'))
    const { root, app } = await mountApp(PoliciesSection, { props: { scope: 'realm', canAdmin: true } })
    await click(button(root, 'Fill no-public'))
    await click(button(root, 'New policy'))
    await click(button(root, 'Fill new'))
    await click(button(root, 'Save policies'))
    getRealmPolicies.mockResolvedValue({ policies: [{ ...STORED, policy_id: 'p3', name: 'theirs' }, STORED], set_hash: 'h3' })
    const reloads = nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === 'Reload')
    await click(reloads.at(-1)!)
    expect(rowOpenStates(root)).toEqual([{ name: 'theirs', open: 'false' }, { name: 'named', open: 'false' }, { name: 'named', open: 'true' }])
    expect(button(root, 'Save policies').props.disabled).toBe(false)
    app.unmount()
  })

  it('keeps the edits when the reload fails and is tried again', async () => {
    setRealmPolicies.mockRejectedValueOnce(new ApiError(409, 'stale'))
    const { root, app } = await mountApp(PoliciesSection, { props: { scope: 'realm', canAdmin: true } })
    await click(button(root, 'Fill no-public'))
    await click(button(root, 'New policy'))
    await click(button(root, 'Fill new'))
    await click(button(root, 'Save policies'))
    getRealmPolicies.mockRejectedValueOnce(new Error('The node did not answer.'))
    const reloads = nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === 'Reload')
    await click(reloads.at(-1)!)
    expect(content(root)).toContain('The node did not answer.')

    getRealmPolicies.mockResolvedValue({ policies: [{ ...STORED, policy_id: 'p3', name: 'theirs' }, STORED], set_hash: 'h3' })
    await click(button(root, 'Try again'))
    expect(rows(root)).toEqual(['theirs', 'named', 'named'])
    expect(button(root, 'Save policies').props.disabled).toBe(false)
    app.unmount()
  })

  it('keeps an edit that was made while the newer set was read', async () => {
    setRealmPolicies.mockRejectedValueOnce(new ApiError(409, 'stale'))
    const { root, app } = await mountApp(PoliciesSection, { props: { scope: 'realm', canAdmin: true } })
    await click(button(root, 'New policy'))
    await click(button(root, 'Fill new'))
    await click(button(root, 'Save policies'))
    let answer = (_: unknown) => {}
    getRealmPolicies.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const reloads = nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === 'Reload')
    void click(reloads.at(-1)!)
    await flush()
    await click(button(root, 'Remove no-public'))
    answer({ policies: [STORED], set_hash: 'h3' })
    await flush()
    expect(rows(root)).not.toContain('no-public')
    expect(rows(root)).toHaveLength(1)
    app.unmount()
  })

  it('keeps an edit that was made while the refreshed page was read', async () => {
    const revision = ref(0)
    const { root, app } = await mountApp(defineComponent({
      setup: () => () => h(PoliciesSection, { scope: 'realm', canAdmin: true, revision: revision.value }),
    }))
    let answer = (_: unknown) => {}
    getRealmPolicies.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    revision.value++
    await flush()
    await click(button(root, 'New policy'))
    const edited = rows(root).length
    answer({ policies: [STORED], set_hash: 'h3' })
    await flush()
    expect(rows(root)).toHaveLength(edited)
    app.unmount()
  })

  it('takes no edit of one group to another whose policies are read at the second try', async () => {
    getGroupPolicies.mockResolvedValueOnce({ policies: [STORED], set_hash: 'g1' })
    const groupId = ref('g1')
    const { root, app } = await mountApp(defineComponent(() => () => h(PoliciesSection, { scope: 'group', groupId: groupId.value, canAdmin: true })))
    await click(button(root, 'New policy'))
    await click(button(root, 'Fill new'))
    getGroupPolicies.mockRejectedValueOnce(new Error('The node did not answer.'))
    groupId.value = 'g2'
    await flush()
    getGroupPolicies.mockResolvedValueOnce({ policies: [{ ...STORED, policy_id: 'p2', name: 'theirs' }], set_hash: 'g2' })
    await click(button(root, 'Try again'))
    expect(rows(root)).toEqual(['theirs'])
    app.unmount()
  })

  it('drops a save answer that lands after the group changed', async () => {
    let answer: (value: unknown) => void = () => {}
    setGroupPolicies.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    getGroupPolicies.mockImplementation(async (groupId: string) => ({ policies: [{ ...STORED, policy_id: `${groupId}-p`, name: `${groupId}-policy` }], set_hash: groupId }))
    const groupId = ref('g1')
    const Host = defineComponent(() => () => h(PoliciesSection, { scope: 'group', groupId: groupId.value, canAdmin: true }))
    const { root, app } = await mountApp(Host)
    await click(button(root, 'Remove g1-policy'))
    const saving = (button(root, 'Save policies').props.onClick as () => Promise<void>)()
    await flush()
    groupId.value = 'g2'
    await flush()
    expect(rows(root)).toEqual(['g2-policy'])
    answer({ policies: [], set_hash: 'g1-new' })
    await saving
    await flush()
    expect(rows(root)).toEqual(['g2-policy'])
    expect(() => button(root, 'Discard changes')).toThrow()
    app.unmount()
  })

  it('keeps policies stored as off in a fold and edits them at their own place', async () => {
    getRealmPolicies.mockResolvedValue({ policies: [{ ...STORED, policy_id: 'p0', name: 'paused', enabled: false }, STORED], set_hash: 'h1' })
    setRealmPolicies.mockResolvedValue({ policies: [STORED], set_hash: 'h2' })
    const { root, app } = await mountApp(PoliciesSection, { props: { scope: 'realm', canAdmin: true } })
    const fold = nodes(root).find((node) => node.tag === 'details' && content(node).trim().startsWith('1 inactive'))!
    expect(rows(fold)).toEqual(['paused'])
    expect(rows(root)).toEqual(['no-public', 'paused'])
    await click(button(root, 'Remove paused'))
    await click(button(root, 'Save policies'))
    expect(setRealmPolicies).toHaveBeenCalledWith([STORED], 'h1')
    app.unmount()
  })

  it('discards the draft back to the stored set', async () => {
    const { root, app } = await mountApp(PoliciesSection, { props: { scope: 'realm', canAdmin: true } })
    await click(button(root, 'Remove no-public'))
    await click(button(root, 'Discard changes'))
    expect(rows(root)).toEqual(['no-public'])
    app.unmount()
  })

  it('hides itself from a caller who may not read, and names an unserved API', async () => {
    getRealmPolicies.mockRejectedValueOnce(new ApiError(403, 'forbidden'))
    const hidden = await mountApp(PoliciesSection, { props: { scope: 'realm', canAdmin: false } })
    expect(content(hidden.root)).toBe('')
    hidden.app.unmount()

    getRealmPolicies.mockRejectedValueOnce(new ApiError(404, 'missing'))
    const old = await mountApp(PoliciesSection, { props: { scope: 'realm', canAdmin: false } })
    expect(content(old.root)).toContain('This node does not serve request policies')
    old.app.unmount()
  })

  it('blocks saving without a connection and leaves no save controls to a reader', async () => {
    writesDisabled.value = true
    const admin = await mountApp(PoliciesSection, { props: { scope: 'realm', canAdmin: true } })
    await click(button(admin.root, 'Remove no-public'))
    expect(button(admin.root, 'Save policies').props.disabled).toBe(true)
    expect(content(admin.root)).toContain('This computer has no connection, writing needs connectivity.')
    admin.app.unmount()

    const reader = await mountApp(PoliciesSection, { props: { scope: 'realm', canAdmin: false } })
    await flush()
    expect(() => button(reader.root, 'Save policies')).toThrow()
    expect(() => button(reader.root, 'New policy')).toThrow()
    reader.app.unmount()
  })
})
