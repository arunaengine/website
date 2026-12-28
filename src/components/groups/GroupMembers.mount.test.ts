import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue } from '@/test/clientRender'
import * as Utils from '@/lib/utils'
import { searchUsers } from '@/composables/aruna/users'

vi.mock('@vueuse/core', async (original) => ({ ...(await original<object>()), useDebounceFn: (fn: unknown) => fn }))
const { useUserPicker } = await import('@/composables/useUserPicker')

const search = vi.fn(searchUsers)
const directory = new Map<string, { user_id: string; name: string; attributes: Record<string, string>; merged_into?: string }>()
const addGroupMember = vi.fn(async () => undefined)
const removeGroupMember = vi.fn(async (..._args: unknown[]) => undefined)
const revokeMemberTokens = vi.fn(async (..._args: unknown[]) => ({ revoked: 2, all_tokens: false }))
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String, description: String, error: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => props.open
    ? h('div', { 'data-confirm': props.title }, [props.description, h('button', { onClick: () => emit('confirm') }, 'Confirm'), props.error])
    : null,
})
const Empty = defineComponent(() => () => null)
const Button = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
const Input = defineComponent({
  props: ['modelValue'],
  emits: ['update:modelValue'],
  setup: (props, { emit, attrs }) => () => h('input', {
    ...attrs, value: props.modelValue,
    onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value),
  }),
})
const GroupMembers = compileClientComponent(new URL('./GroupMembers.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/PersonAvatar.vue': moduleDefault({ render: () => null }),
  '@vueuse/core': { useDebounceFn: (fn: unknown) => fn },
  '@/lib/utils': Utils,
  '@/composables/useUserPicker': { useUserPicker },
  '@/composables/useAruna': {
    useAruna: () => ({ searchUsers: search, addGroupMember, removeGroupMember, saving: ref(false), canInspectUsers: ref(false), sessionEpoch: ref(1), currentUser: ref({ id: 'owner' }), realm: ref({ id: 'own' }) }),
  },
  '@/composables/useFederation': { homeRealmLabel: (id: string) => (id.endsWith('@other') ? 'Giessen Data' : null) },
  '@/composables/useUserDirectory': {
    useUserDirectory: () => ({ resolveUser: vi.fn(), resolveUsers: vi.fn(), cachedUser: (id: string) => directory.get(id) }),
  },
  '@/components/ui/Button.vue': moduleDefault(Button),
  '@/components/ui/Notice.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.()))),
  '@/components/ui/DialogContent.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.()))),
  '@/components/ui/DialogDescription.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.()))),
  '@/components/ui/DialogFooter.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.()))),
  '@/components/ui/DialogHeader.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.()))),
  '@/components/ui/DialogTitle.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.()))),
  '@/components/ui/Dialog.vue': moduleDefault(defineComponent({ props: { open: Boolean }, setup: (props, { slots }) => () => (props.open ? h('div', slots.default?.()) : null) })),
  '@/components/ui/DropdownMenu.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.()))),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.()))),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Button),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.()))),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })),
  '@/components/ui/Input.vue': moduleDefault(Input),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/Select.vue': moduleDefault(defineComponent({
    props: ['modelValue', 'options'],
    emits: ['update:modelValue'],
    setup: (props, { emit, attrs }) => () => h('select', { ...attrs, value: props.modelValue, onChange: (value: string) => emit('update:modelValue', value) }),
  })),
  '@/components/ui/AccessBadge.vue': moduleDefault(defineComponent((_, { slots }) => () => h('span', slots.default?.()))),
  '@/components/ui/Popover.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.()))),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (p) => () => h('i', p.label) })),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/composables/aruna/state': { refreshContext: () => ({ epoch: 1, client: { token: 't' } }) },
  '@/lib/api': { revokeMemberTokens },
})

afterEach(() => {
  directory.clear()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('group member picker', () => {
  it('searches outside members using the public directory and adds the selected user', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    const fetch = vi.fn(async (_input: URL) => new Response(JSON.stringify({
      users: [{ user_id: 'invitee', name: 'Invited Member' }], next_start_after: null,
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: Empty }] })
    await router.push('/')
    await router.isReady()
    const mounted = await mountApp(GroupMembers, {
      router,
      props: { groupId: 'g1', members: [], roles: [{ role_id: 'r1', name: 'user' }], canManage: true, canRevoke: true, adding: true },
    })
    await typeValue(element(mounted.root, (node) => node.tag === 'input'), 'Invited')
    await search.mock.results[0]!.value
    await flush()
    const url = new URL(String(fetch.mock.calls[0]![0]))
    expect(url.pathname).toBe('/api/v1/access/users/search')
    expect(url.searchParams.has('group_id')).toBe(false)
    expect(url.searchParams.get('q')).toBe('Invited')
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).includes('Invited Member')))
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'Add member'))
    expect(addGroupMember).toHaveBeenCalledWith('g1', { user_id: 'invitee', role_ids: ['r1'] })
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('asks for a role when the group has no user role', async () => {
    search.mockResolvedValueOnce({ users: [{ user_id: 'invitee', name: 'Invited Member' }], next_start_after: null })
    const mounted = await mountApp(GroupMembers, {
      props: { groupId: 'g1', members: [], roles: [{ role_id: 'ra', name: 'admin' }, { role_id: 'r3', name: 'curators' }], canManage: true, canRevoke: true, adding: true },
    })
    await typeValue(element(mounted.root, (node) => node.tag === 'input'), 'Invited')
    await flush()
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).includes('Invited Member')))
    const add = () => element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'Add member')
    const role = element(mounted.root, (node) => node.tag === 'select')
    expect(role.props.placeholder).toBe('Choose a role')
    expect(add().props.disabled).toBe(true)
    ;(role.props.onChange as (value: string) => void)('r3')
    await flush()
    expect(add().props.disabled).toBe(false)
    await click(add())
    expect(addGroupMember).toHaveBeenCalledWith('g1', { user_id: 'invitee', role_ids: ['r3'] })
    mounted.app.unmount()
  })

  it('starts the next person without the role of the one before', async () => {
    const adding = ref(true)
    const roles = [{ role_id: 'ra', name: 'admin' }, { role_id: 'r3', name: 'user' }]
    const mounted = await mountApp(defineComponent(() => () => h(GroupMembers, { groupId: 'g1', members: [], roles, canManage: true, canRevoke: true, adding: adding.value })))
    const role = () => element(mounted.root, (node) => node.tag === 'select')
    ;(role().props.onChange as (value: string) => void)('ra')
    await flush()
    expect(role().props.value).toBe('ra')
    adding.value = false
    await flush()
    adding.value = true
    await flush()
    expect(role().props.value).toBe('r3')
    mounted.app.unmount()
  })

  it('reaches an eligible person behind a full page of members with Next', async () => {
    const members = Array.from({ length: 20 }, (_, index) => ({ user_id: `m${index}`, name: `Member ${index}`, roles: [{ role_id: 'r1', name: 'user' }] }))
    search
      .mockResolvedValueOnce({ users: members.map((member) => ({ user_id: member.user_id, name: member.name })), next_start_after: 'm19' })
      .mockResolvedValueOnce({ users: [{ user_id: 'new', name: 'Member Newcomer' }], next_start_after: null })
    const mounted = await mountApp(GroupMembers, {
      props: { groupId: 'g1', members, roles: [{ role_id: 'r1', name: 'user' }], canManage: true, canRevoke: true, adding: true },
    })
    await typeValue(element(mounted.root, (node) => node.tag === 'input' && node.props.placeholder === 'At least 2 characters'), 'Member')
    await flush()
    expect(content(mounted.root)).toContain('All listed users are members')

    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'Next'))
    await flush()
    expect(search).toHaveBeenLastCalledWith('Member', 20, 'm19')
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).includes('Member Newcomer')))
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'Add member'))
    expect(addGroupMember).toHaveBeenCalledWith('g1', { user_id: 'new', role_ids: ['r1'] })
    mounted.app.unmount()
  })

  it('finds a member by name, email or role once there are more than ten', async () => {
    const members = Array.from({ length: 11 }, (_, index) => ({ user_id: `m${index}`, name: `Member ${index}`, roles: [{ role_id: 'r1', name: index ? 'user' : 'admin' }] }))
    directory.set('m4', { user_id: 'm4', name: 'Member 4', attributes: { email: 'ada@lab.test' } })
    const mounted = await mountApp(GroupMembers, { props: { groupId: 'g1', members, roles: [], canManage: false, canRevoke: false } })
    const rows = () => nodes(mounted.root).filter((node) => node.tag === 'tr').slice(1).map(content)
    const field = element(mounted.root, (node) => node.tag === 'input')
    expect(rows()).toHaveLength(10)
    await typeValue(field, 'ada@')
    expect(rows()).toEqual([expect.stringContaining('Member 4')])
    await typeValue(field, 'admin')
    expect(rows()).toEqual([expect.stringContaining('Member 0')])
    await typeValue(field, 'nobody')
    expect(content(mounted.root)).toContain('No member matches')
    mounted.app.unmount()
  })

  it('keeps the search field while it holds a text, also with ten members left', async () => {
    const members = ref(Array.from({ length: 11 }, (_, index) => ({ user_id: `m${index}`, name: `Member ${index}`, roles: [{ role_id: 'r1', name: 'user' }] })))
    const mounted = await mountApp(defineComponent(() => () => h(GroupMembers, { groupId: 'g1', members: members.value, roles: [], canManage: false, canRevoke: false })))
    const rows = () => nodes(mounted.root).filter((node) => node.tag === 'tr').slice(1)
    const field = () => nodes(mounted.root).find((node) => node.tag === 'input')
    await typeValue(field()!, 'Member 10')
    members.value = members.value.slice(0, 10)
    await flush()
    expect(content(mounted.root)).toContain('No member matches')
    expect(field()).toBeDefined()
    await typeValue(field()!, '')
    expect(rows()).toHaveLength(10)
    expect(field()).toBeUndefined()
    mounted.app.unmount()
  })

  it('offers only the end of all access to somebody who may not change the members', async () => {
    const members = [{ user_id: 'u1', name: 'Ada', roles: [{ role_id: 'r1', name: 'user' }] }]
    const mounted = await mountApp(GroupMembers, {
      props: { groupId: 'g1', members, roles: [{ role_id: 'r1', name: 'user' }], canManage: false, canRevoke: true },
    })
    expect(content(mounted.root)).toContain('Revoke access')
    expect(content(mounted.root)).not.toContain('Take away role')
    expect(content(mounted.root)).not.toContain('Remove from the group')
    mounted.app.unmount()
  })

  it('shows the wait on the removal that was clicked, sends one at a time and frees it when it fails', async () => {
    let refuse: (err: unknown) => void = () => {}
    removeGroupMember.mockReturnValueOnce(new Promise<undefined>((_, reject) => (refuse = reject)))
    const members = [{ user_id: 'u1', name: 'Ada', roles: [{ role_id: 'r1', name: 'user' }] }]
    const mounted = await mountApp(GroupMembers, {
      props: { groupId: 'g1', members, roles: [{ role_id: 'r1', name: 'user' }], canManage: true, canRevoke: true },
    })
    const removeButton = () => element(mounted.root, (node) => node.tag === 'button' && content(node).includes('Remove'))
    const revoke = () => nodes(mounted.root).find((node) => node.tag === 'button' && node.props['aria-label'] === 'Revoke user')
    expect(revoke()).toBeDefined()
    await click(removeButton())
    expect(removeGroupMember).not.toHaveBeenCalled()
    const dialog = element(mounted.root, (node) => node.props['data-confirm'] === 'Remove Ada')
    await click(element(dialog, (node) => node.tag === 'button'))
    await flush()
    // The row shows the wait in place of its menu, so nothing else can be sent for it.
    expect(content(mounted.root)).toContain('Changing the member')
    expect(revoke()).toBeUndefined()
    expect(removeGroupMember).toHaveBeenCalledTimes(1)
    refuse(new Error('last admin'))
    await flush()
    expect(content(mounted.root)).not.toContain('Changing the member')
    expect(removeButton()).toBeDefined()
    expect(content(mounted.root)).toContain('last admin')
    mounted.app.unmount()
  })

  it('names the account a merged member now belongs to', async () => {
    directory.set('b1@own', { user_id: 'b1@own', name: 'Alice', attributes: {}, merged_into: 'a1@own' })
    const members = [{ user_id: 'b1@own', name: 'Bob', roles: [{ role_id: 'r1', name: 'user' }] }]
    const mounted = await mountApp(GroupMembers, {
      props: { groupId: 'g1', members, roles: [{ role_id: 'r1', name: 'user' }], canManage: false, canRevoke: false },
    })
    expect(content(mounted.root)).toContain('Alice (merged)')
    expect(content(mounted.root)).not.toContain('Bob')
    mounted.app.unmount()
  })

  it('labels admins and revokes the group access of one member after a confirmation', async () => {
    const members = [
      { user_id: 'a1', name: 'Ada', roles: [{ role_id: 'r1', name: 'owners' }], admin: true },
      { user_id: 'u1', name: 'Bob', roles: [{ role_id: 'r2', name: 'user' }], admin: false },
    ]
    const mounted = await mountApp(GroupMembers, {
      props: { groupId: 'g1', members, roles: [{ role_id: 'r2', name: 'user' }], canManage: true, canRevoke: true },
    })
    const row = (name: string) => element(mounted.root, (node) => node.tag === 'tr' && content(node).includes(name))
    expect(content(row('Ada'))).toContain('Admin')
    expect(content(row('Bob'))).not.toContain('Admin')
    await click(element(row('Bob'), (node) => node.tag === 'button' && content(node).includes('Revoke access')))
    expect(revokeMemberTokens).not.toHaveBeenCalled()
    const dialog = element(mounted.root, (node) => node.props['data-confirm'] === 'Revoke access to this group')
    await click(element(dialog, (node) => node.tag === 'button'))
    expect(revokeMemberTokens).toHaveBeenCalledWith('g1', 'u1', { token: 't' })
    expect(content(mounted.root)).toContain('2 tokens of Bob revoked.')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('makes an existing member admin and revokes the admin role again', async () => {
    const roles = [{ role_id: 'ra', name: 'admin' }, { role_id: 'r2', name: 'user' }]
    const members = [
      { user_id: 'a1', name: 'Ada', roles: [{ role_id: 'ra', name: 'admin' }], admin: true },
      { user_id: 'u1', name: 'Bob', roles: [{ role_id: 'r2', name: 'user' }], admin: false },
    ]
    const onChanged = vi.fn()
    const mounted = await mountApp(GroupMembers, { props: { groupId: 'g1', members, roles, canManage: true, onChanged } })
    const row = (name: string) => element(mounted.root, (node) => node.tag === 'tr' && content(node).includes(name))
    expect(content(row('Ada'))).not.toContain('Make admin')
    await click(element(row('Bob'), (node) => node.tag === 'button' && content(node).includes('Make admin')))
    expect(addGroupMember).toHaveBeenCalledWith('g1', { user_id: 'u1', role_ids: ['ra'] })
    expect(onChanged).toHaveBeenCalledTimes(1)
    await click(element(row('Ada'), (node) => node.tag === 'button' && node.props['aria-label'] === 'Revoke admin'))
    expect(removeGroupMember).toHaveBeenCalledWith('g1', 'a1', 'ra')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('shows a refused admin grant and offers no grant without the admin role', async () => {
    addGroupMember.mockRejectedValueOnce(new Error('forbidden'))
    const members = [{ user_id: 'u1', name: 'Bob', roles: [{ role_id: 'r2', name: 'user' }], admin: false }]
    const roles = [{ role_id: 'ra', name: 'admin' }, { role_id: 'r2', name: 'user' }]
    const mounted = await mountApp(GroupMembers, { props: { groupId: 'g1', members, roles, canManage: true } })
    const grant = () => element(mounted.root, (node) => node.tag === 'button' && content(node).includes('Make admin'))
    await click(grant())
    expect(content(mounted.root)).toContain('forbidden')
    expect(grant()).toBeDefined()
    mounted.app.unmount()
    const plain = await mountApp(GroupMembers, { props: { groupId: 'g1', members, roles: [roles[1]], canManage: true } })
    expect(content(plain.root)).not.toContain('Make admin')
    plain.app.unmount()
  })
})
