import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, mountApp, moduleDefault, nodes, type HostNode } from '@/test/clientRender'
import type { ApiUser } from '@/lib/api'
import { ApiError } from '@/lib/api/client'
import * as GroupAdmin from '@/lib/groupAdmin'
import * as Utils from '@/lib/utils'

const USERS: ApiUser[] = [
  { user_id: 'me@r', name: 'Ada', subject_ids: [], attributes: {} },
  { user_id: 'u1@r', name: 'Bob', subject_ids: [], attributes: { email: 'bob@example.test' } },
  { user_id: 'u2@r', name: 'Cleo', subject_ids: [], attributes: { deactivated: '1' } },
  { user_id: 'u3@r', name: 'Dan', subject_ids: [], attributes: { deactivated: '1', merged: 'u1@r' } },
]
const setRealmAdmin = vi.fn(async (..._args: unknown[]): Promise<string[]> => [])
const setAccountActive = vi.fn(async (..._args: unknown[]): Promise<void> => undefined)
const revokeUserTokens = vi.fn(async (..._args: unknown[]): Promise<void> => undefined)
const loadAuthenticated = vi.fn(async () => undefined)
type UserPage = { users: ApiUser[]; next_start_after: string | null }
const listUsers = vi.fn(async (_options: { limit?: number; startAfter?: string; query?: string } = {}): Promise<UserPage> => ({ users: USERS, next_start_after: null }))
const getUser = vi.fn(async (id: string) => USERS.find((user) => user.user_id === id))
const admin = ref(true)
const userInfo = ref<Record<string, unknown> | null>(null)
// WRITE on admin/u/{user}, the grant the node asks for a revoke of every token.
const tokenWriter = ref(true)
// Passes the v-model listener on, so a test can type a search term.
const Field = defineComponent({ inheritAttrs: false, setup: (_, { attrs }) => () => h('input', attrs) })
const Slots = defineComponent((_, { slots }) => () => h('div', Object.values(slots).map((slot) => slot?.())))
const Empty = defineComponent(() => () => null)
const Pass = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const Button = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
const Label = defineComponent({ props: { label: String }, setup: (p) => () => h('i', p.label) })
const Badge = defineComponent({ props: { access: String, label: String }, setup: (p, { slots }) => () => h('span', [p.label ?? p.access, slots.default?.()]) })
const Confirm = defineComponent({
  props: { open: Boolean, description: String, error: String, confirmLabel: String },
  setup: (p, { attrs }) => () =>
    p.open ? h('aside', [h('p', p.description), p.error ? h('p', p.error) : null, h('button', { onClick: attrs.onConfirm }, `Confirm ${p.confirmLabel}`)]) : null,
})
const ui = (name: string, component = Empty) => [`@/components/ui/${name}.vue`, moduleDefault(component)]
const AdminUsersView = compileClientComponent(new URL('./AdminUsersView.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent({
    props: { page: Number, pageSize: Number, total: Number, more: Boolean },
    emits: ['update:page'],
    setup: (props, { emit }) => () => h('footer', [`page ${props.page}, ${props.total} ${props.more ? 'or more' : 'in all'}`, h('button', { 'aria-label': 'Next page', onClick: () => emit('update:page', props.page! + 1) })]),
  })),
  'vue-router': { RouterLink: Pass },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/PersonAvatar.vue': moduleDefault({ render: () => null }),
  '@vueuse/core': { useDebounceFn: (fn: unknown) => fn },
  '@/lib/utils': Utils,
  '@/lib/api': { setRealmAdmin, setAccountActive, revokeUserTokens, DEACTIVATED_ATTRIBUTE: 'deactivated', MERGED_ATTRIBUTE: 'merged', SERVICE_GROUP_ATTRIBUTE: 'service-group', INSTALL_ATTRIBUTE: 'install' },
  '@/lib/groupAdmin': GroupAdmin,
  '@/components/dashboard/PageHeader.vue': moduleDefault(Empty),
  ...Object.fromEntries([
    ui('AccessBadge', Badge), ui('Badge', Pass), ui('Button', Button), ui('RefreshButton'), ui('Dialog', Pass),
    ui('DialogContent', Pass), ui('DialogHeader', Pass), ui('DialogTitle'), ui('DialogDescription'), ui('EmptyState'), ui('ErrorPanel'), ui('Input', Field),
    ui('SectionHeading', Slots), ui('Skeleton'), ui('Spinner', Label), ui('CopyButton'), ui('Notice', Pass),
    ui('DropdownMenu', Pass), ui('DropdownMenuTrigger', Pass), ui('DropdownMenuContent', Pass), ui('DropdownMenuItem', Button),
  ]),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(Confirm),
  '@/composables/aruna/identity': { hasRealmGrant: (suffix: string, need: string) => suffix.startsWith('admin/u/') && need === 'Write' && tokenWriter.value },
  '@/composables/aruna/state': { refreshContext: () => ({ epoch: 1, client: { token: 't' } }), sessionEpoch: ref(1) },
  '@/composables/useAruna': {
    useAruna: () => ({
      bootstrapped: ref(true), currentUser: ref({ id: 'me@r' }), userInfo, canInspectUsers: ref(true), isRealmAdmin: admin,
      apiGroups: ref([]), listUsers, getUser, loadAuthenticated,
    }),
  },
  '@/composables/useAuth': { useAuth: () => ({ isAuthenticated: ref(true) }) },
  '@/composables/useRefresh': { useRefresh: () => ({ busy: ref(false), refresh: vi.fn() }) },
})

afterEach(() => {
  admin.value = true
  tokenWriter.value = true
  userInfo.value = null
  vi.resetAllMocks()
})

const rowOf = (root: HostNode, name: string) => element(root, (node) => node.tag === 'tr' && content(node).includes(name))
const ACTIONS = ['Revoke all tokens', 'Ban', 'Unban']
// The account actions of the details dialog, by their labels.
const actions = (root: HostNode) => nodes(root).filter((node) => node.tag === 'button' && ACTIONS.includes(content(node).trim())).map((node) => content(node).trim())
const action = (root: HostNode, label: string) => element(root, (node) => node.tag === 'button' && content(node).trim() === label)

async function inspect(name: string) {
  const mounted = await mountApp(AdminUsersView)
  await click(element(rowOf(mounted.root, name), (node) => node.tag === 'button' && content(node).includes('Inspect')))
  await flush()
  return mounted
}

describe('service accounts in the user directory', () => {
  const service = (id: string, attributes: Record<string, string>) => ({ user_id: id, name: id, subject_ids: [], attributes })
  const show = async (user: ApiUser) => {
    listUsers.mockResolvedValue({ users: [user], next_start_after: null })
    getUser.mockResolvedValue(user)
    return inspect(user.name)
  }

  it('offers a ban only to an admin of the group that owns the account', async () => {
    const info = (groups: unknown[]) => ({ realm: { realm_id: 'r', roles: [{ role_id: 'a', name: 'realm_admin', permissions: { '/r/admin/**': 'Write' }, assigned_users: ['me@r'] }] }, groups })
    const lab = { group_id: 'lab', roles: [{ role_id: 'b', name: 'admin', permissions: { '/r/g/lab/admin': 'Write' } }] }
    for (const [groups, banned, offered] of [[[], false, []], [[lab], false, ['Ban']], [[], true, []], [[lab], true, ['Unban']]] as const) {
      userInfo.value = info([...groups])
      tokenWriter.value = false
      const mounted = await show(service('bot@r', { 'service-group': 'lab', ...(banned ? { deactivated: '1' } : {}) }))
      expect(actions(mounted.root)).toEqual(offered)
      mounted.app.unmount()
    }
  })

  it('makes no realm admin of the account of a plugin', async () => {
    const mounted = await show(service('plugin@r', { 'service-group': 'lab', install: 'i1' }))
    expect(content(mounted.root)).not.toContain('Make admin')
    mounted.app.unmount()
    const plain = await show(service('bot@r', { 'service-group': 'lab' }))
    expect(content(plain.root)).toContain('Make admin')
    plain.app.unmount()
  })
})

describe('realm admins in the user directory', () => {
  it('names the other realm admins from the own role, until a change answers a newer list', async () => {
    userInfo.value = { realm: { realm_id: 'r', roles: [{ role_id: 'a', name: 'realm_admin', permissions: {}, assigned_users: ['me@r', 'u1@r'] }] }, groups: [] }
    const mounted = await mountApp(AdminUsersView)
    expect(content(rowOf(mounted.root, 'Bob'))).toContain('Realm admin')
    expect(content(rowOf(mounted.root, 'Bob'))).not.toContain('Make admin')
    expect(content(rowOf(mounted.root, 'Cleo'))).toContain('Make admin')
    setRealmAdmin.mockResolvedValueOnce(['me@r'])
    await click(element(rowOf(mounted.root, 'Bob'), (node) => node.props['aria-label'] === 'Remove realm admin'))
    await click(button(mounted.root, 'Confirm Remove realm admin'))
    expect(content(rowOf(mounted.root, 'Bob'))).toContain('Make admin')
    mounted.app.unmount()
  })

  it('makes a user realm admin and removes the role again', async () => {
    const mounted = await mountApp(AdminUsersView)
    const row = (name: string) => element(mounted.root, (node) => node.tag === 'tr' && content(node).includes(name))
    const grant = (name: string) => element(row(name), (node) => node.tag === 'button' && content(node).includes('Make admin'))
    expect(content(row('Ada'))).toContain('Realm admin')
    expect(content(row('Ada'))).not.toContain('Make admin')
    setRealmAdmin.mockResolvedValueOnce(['me@r', 'u1@r'])
    await click(grant('Bob'))
    // Rights over the whole realm are never given by one click.
    expect(setRealmAdmin).not.toHaveBeenCalled()
    await click(button(mounted.root, 'Confirm Make realm admin'))
    expect(setRealmAdmin).toHaveBeenCalledWith('u1@r', true, { token: 't' })
    expect(content(row('Bob'))).toContain('Realm admin')
    setRealmAdmin.mockResolvedValueOnce(['me@r'])
    await click(element(row('Bob'), (node) => node.props['aria-label'] === 'Remove realm admin'))
    await click(button(mounted.root, 'Confirm Remove realm admin'))
    expect(setRealmAdmin).toHaveBeenLastCalledWith('u1@r', false, { token: 't' })
    expect(content(row('Bob')).match(/[Rr]ealm admin/g)).toBeNull()
    expect(content(grant('Bob'))).toContain('Make admin')
    expect(loadAuthenticated).not.toHaveBeenCalled()
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('shows a refused removal and reloads the own roles after removing oneself', async () => {
    const mounted = await mountApp(AdminUsersView)
    const remove = () => element(mounted.root, (node) => node.props['aria-label'] === 'Remove realm admin')
    setRealmAdmin.mockRejectedValueOnce(new Error('The last realm admin cannot be removed'))
    await click(remove())
    await click(button(mounted.root, 'Confirm Remove realm admin'))
    expect(content(mounted.root)).toContain('The last realm admin cannot be removed')
    expect(remove()).toBeTruthy()
    setRealmAdmin.mockResolvedValueOnce(['u1@r'])
    await click(button(mounted.root, 'Confirm Remove realm admin'))
    expect(content(mounted.root)).not.toContain('The last realm admin cannot be removed')
    expect(loadAuthenticated).toHaveBeenCalledTimes(1)
    mounted.app.unmount()
  })

  it('searches the directory by any text, private email included, and pages it by start_after', async () => {
    const mounted = await mountApp(AdminUsersView)
    listUsers
      .mockResolvedValueOnce({ users: [{ user_id: 'c@r', name: 'Carla', subject_ids: [], attributes: { email: 'carla@private.test' } }], next_start_after: 'c@r' })
      .mockResolvedValueOnce({ users: [{ user_id: 'd@r', name: 'Dan', subject_ids: ['s1'], attributes: {} }], next_start_after: null })
    const field = element(mounted.root, (node) => node.tag === 'input' && typeof node.props['onUpdate:modelValue'] === 'function')
    ;(field.props['onUpdate:modelValue'] as (value: string) => void)('private.test')
    for (let tick = 0; tick < 5; tick++) await flush()
    expect(listUsers).toHaveBeenLastCalledWith({ limit: 10, startAfter: undefined, query: 'private.test' })
    expect(content(rowOf(mounted.root, 'Carla'))).toContain('carla@private.test')
    expect(content(mounted.root)).toContain('page 1, 2 or more')

    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Next page'))
    for (let tick = 0; tick < 5; tick++) await flush()
    expect(listUsers).toHaveBeenLastCalledWith({ limit: 10, startAfter: 'c@r', query: 'private.test' })
    expect(content(rowOf(mounted.root, 'Dan'))).not.toContain('linked account')
    expect(content(mounted.root)).toContain('page 2, 11 in all')
    mounted.app.unmount()
  })

  it('asks for a second character instead of searching one', async () => {
    const mounted = await mountApp(AdminUsersView)
    listUsers.mockClear()
    const field = element(mounted.root, (node) => node.tag === 'input' && typeof node.props['onUpdate:modelValue'] === 'function')
    ;(field.props['onUpdate:modelValue'] as (value: string) => void)('c')
    for (let tick = 0; tick < 5; tick++) await flush()
    expect(listUsers).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Type at least 2 characters')

    ;(field.props['onUpdate:modelValue'] as (value: string) => void)('ca')
    for (let tick = 0; tick < 5; tick++) await flush()
    expect(content(mounted.root)).not.toContain('Type at least 2 characters')
    mounted.app.unmount()
  })

  it('offers no admin controls to a directory reader without the realm admin role', async () => {
    admin.value = false
    const mounted = await mountApp(AdminUsersView)
    expect(content(mounted.root)).toContain('Bob')
    expect(content(mounted.root)).not.toContain('Other realm admins not reported')
    expect(content(mounted.root)).not.toContain('Make admin')
    expect(nodes(mounted.root).some((node) => node.props?.['aria-label'] === 'Remove realm admin')).toBe(false)
    mounted.app.unmount()
  })
})

describe('account actions in the user details', () => {
  it('offers a directory reader no account actions and still says a user is banned', async () => {
    admin.value = false
    tokenWriter.value = false
    const bob = await inspect('Bob')
    expect(content(bob.root)).toContain('bob@example.test')
    expect(content(bob.root)).not.toContain('Account actions')
    expect(actions(bob.root)).toEqual([])
    bob.app.unmount()

    const cleo = await inspect('Cleo')
    expect(content(cleo.root)).toContain('Banned from signing in')
    expect(actions(cleo.root)).toEqual([])
    cleo.app.unmount()
  })

  it('offers a holder of the token grant only the revoke', async () => {
    admin.value = false
    const mounted = await inspect('Bob')
    expect(content(mounted.root)).toContain('Account actions')
    expect(actions(mounted.root)).toEqual(['Revoke all tokens'])
    mounted.app.unmount()
  })

  it('offers a realm admin a ban of another user and an unban of a banned one', async () => {
    const bob = await inspect('Bob')
    expect(actions(bob.root)).toEqual(['Revoke all tokens', 'Ban'])
    bob.app.unmount()

    const cleo = await inspect('Cleo')
    expect(actions(cleo.root)).toEqual(['Revoke all tokens', 'Unban'])
    await click(action(cleo.root, 'Unban'))
    expect(setAccountActive).toHaveBeenCalledWith('u2@r', true, { token: 't' })
    cleo.app.unmount()
  })

  it('reads a person again after an unban only while that person is still shown', async () => {
    let answer: () => void = () => {}
    setAccountActive.mockImplementation(() => new Promise<void>((resolve) => (answer = resolve)))
    const { root, app } = await inspect('Cleo')
    void click(action(root, 'Unban'))
    await flush()
    getUser.mockClear()
    answer()
    await flush()
    expect(getUser.mock.calls).toEqual([['u2@r']])

    void click(action(root, 'Unban'))
    await flush()
    await click(element(rowOf(root, 'Bob'), (node) => node.tag === 'button' && content(node).includes('Inspect')))
    answer()
    await flush()
    await flush()
    expect(getUser).toHaveBeenLastCalledWith('u1@r')
    // Bob is not banned, so his actions name a ban.
    expect(actions(root)).toEqual(['Revoke all tokens', 'Ban'])
    app.unmount()
  })

  it('offers no unban of an account that was merged into another one', async () => {
    const dan = await inspect('Dan')
    expect(content(dan.root)).toContain('Merged into another account')
    expect(actions(dan.root)).toEqual(['Revoke all tokens'])
    dan.app.unmount()
  })

  it('offers no ban of oneself or of a known realm admin', async () => {
    const own = await inspect('Ada')
    expect(actions(own.root)).toEqual(['Revoke all tokens'])
    own.app.unmount()

    const mounted = await mountApp(AdminUsersView)
    setRealmAdmin.mockResolvedValueOnce(['me@r', 'u1@r'])
    await click(element(rowOf(mounted.root, 'Bob'), (node) => node.tag === 'button' && content(node).includes('Make admin')))
    await click(button(mounted.root, 'Confirm Make realm admin'))
    await click(element(rowOf(mounted.root, 'Bob'), (node) => node.tag === 'button' && content(node).includes('Inspect')))
    await flush()
    expect(content(mounted.root)).toContain('bob@example.test')
    expect(actions(mounted.root)).toEqual(['Revoke all tokens'])
    mounted.app.unmount()
  })

  it('shows the refusal of a ban the node answers with 409', async () => {
    setAccountActive.mockRejectedValueOnce(new ApiError(409, 'The account holds the realm administrator role'))
    const mounted = await inspect('Bob')
    await click(action(mounted.root, 'Ban'))
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node) === 'Confirm Ban'))
    expect(setAccountActive).toHaveBeenCalledWith('u1@r', false, { token: 't' })
    expect(content(mounted.root)).toContain('The account holds the realm administrator role')
    expect(actions(mounted.root)).toEqual(['Revoke all tokens', 'Ban'])
    mounted.app.unmount()
  })

  it('says before a ban and before a token revoke that the enrolled devices go too', async () => {
    const warning = /devices (are )?removed/
    for (const [name, label] of [['Bob', 'Ban'], ['Bob', 'Revoke all tokens'], ['Ada', 'Revoke all tokens']]) {
      const { root, app } = await inspect(name)
      await click(action(root, label))
      expect.soft(content(root), `${label} ${name}`).toMatch(warning)
      app.unmount()
    }
  })

  it('warns that revoking the own tokens ends the current session', async () => {
    const own = await inspect('Ada')
    await click(action(own.root, 'Revoke all tokens'))
    expect(content(own.root)).toContain('You are signed out everywhere.')
    own.app.unmount()

    const bob = await inspect('Bob')
    await click(action(bob.root, 'Revoke all tokens'))
    expect(content(bob.root)).not.toContain('You are signed out')
    expect(content(bob.root)).toContain('Signed out everywhere.')
    await click(element(bob.root, (node) => node.tag === 'button' && content(node) === 'Confirm Revoke all tokens'))
    expect(revokeUserTokens).toHaveBeenCalledWith('u1@r', { token: 't' })
    bob.app.unmount()
  })
})
