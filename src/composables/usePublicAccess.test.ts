import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiRole, GroupDetailResponse } from '@/lib/api'

const getGroup = vi.fn()
const createGroupRole = vi.fn()
const deleteGroupRole = vi.fn()
const currentUser = ref<{ id: string } | null>({ id: 'user-1' })

vi.mock('@/composables/useAruna', () => ({
  useAruna: () => ({
    currentUser,
    getGroup,
    createGroupRole,
    deleteGroupRole,
    realmInfo: ref(null),
    nodeInfo: ref(null),
  }),
}))
vi.mock('@/composables/s3/endpoints', () => ({ localNodeId: () => 'node-1' }))

const { usePublicAccess } = await import('@/composables/usePublicAccess')

const ROOT = '/realm-1/g/g-1/data/node-1'
const ADMIN: ApiRole = {
  role_id: 'r-admin',
  name: 'admin',
  permissions: { '/realm-1/g/g-1/**': 'write' },
  assigned_users: ['user-1'],
}

function detail(roles: ApiRole[]): GroupDetailResponse {
  return { display_name: 'Reef lab', group_id: 'g-1', realm_id: 'realm-1', roles }
}

async function settle() {
  for (let i = 0; i < 4; i += 1) await Promise.resolve()
}

beforeEach(() => {
  getGroup.mockReset()
  createGroupRole.mockReset().mockResolvedValue({})
  deleteGroupRole.mockReset().mockResolvedValue(undefined)
  currentUser.value = { id: 'user-1' }
})

describe('usePublicAccess', () => {
  it('creates the public role on the first grant', async () => {
    getGroup.mockResolvedValue(detail([ADMIN]))
    const access = usePublicAccess(ref('g-1'))
    await settle()

    expect(access.canManage.value).toBe(true)
    expect(access.isPublic(null, { kind: 'file', bucket: 'reef', key: 'a.txt' })).toBe(false)

    await access.grant(null, [{ kind: 'folder', bucket: 'reef', key: 'raw/' }])

    expect(createGroupRole).toHaveBeenCalledWith('g-1', {
      name: 'public',
      permissions: { [`${ROOT}/reef/raw/**`]: 'read' },
      assigned_users: [],
      public: true,
    })
    expect(deleteGroupRole).not.toHaveBeenCalled()
    expect(getGroup).toHaveBeenCalledTimes(3)
  })

  it('replaces the existing role and removes the old copy', async () => {
    const existing: ApiRole = {
      role_id: 'r-public',
      name: 'public',
      permissions: { [`${ROOT}/reef/raw/**`]: 'READ' },
      public: true,
    }
    getGroup.mockResolvedValue(detail([ADMIN, existing]))
    const access = usePublicAccess(ref('g-1'))
    await settle()

    expect(access.isPublic('node-1', { kind: 'file', bucket: 'reef', key: 'raw/reads.fastq' })).toBe(true)

    await access.grant(null, [{ kind: 'file', bucket: 'reef', key: 'notes.md' }])

    expect(createGroupRole.mock.calls[0][1].permissions).toEqual({
      [`${ROOT}/reef/raw/**`]: 'read',
      [`${ROOT}/reef/notes.md`]: 'read',
    })
    expect(deleteGroupRole).toHaveBeenCalledWith('g-1', 'r-public')
    expect(createGroupRole.mock.invocationCallOrder[0]).toBeLessThan(
      deleteGroupRole.mock.invocationCallOrder[0],
    )
  })

  it('builds a change on the rules the node holds now', async () => {
    const publicRole = (role_id: string, ...names: string[]): ApiRole => ({
      role_id, name: 'public', permissions: Object.fromEntries(names.map((name) => [`${ROOT}/reef/${name}`, 'read'])), public: true,
    })
    getGroup.mockResolvedValueOnce(detail([ADMIN, publicRole('r-old', 'x', 'y', 'z')]))
    const access = usePublicAccess(ref('g-1'))
    await settle()
    // Another admin took x off since the page read the group.
    getGroup.mockResolvedValue(detail([ADMIN, publicRole('r-new', 'y', 'z')]))

    await access.grant(null, [{ kind: 'file', bucket: 'reef', key: 'n' }])

    expect(Object.keys(createGroupRole.mock.calls[0][1].permissions)).toEqual(['y', 'z', 'n'].map((name) => `${ROOT}/reef/${name}`))
    expect(deleteGroupRole).toHaveBeenCalledWith('g-1', 'r-new')

    getGroup.mockResolvedValue(detail([ADMIN, publicRole('r-newer', 'z', 'n')]))
    await access.revoke(null, [{ kind: 'file', bucket: 'reef', key: 'n' }])

    expect(Object.keys(createGroupRole.mock.calls[1][1].permissions)).toEqual([`${ROOT}/reef/z`])
    expect(deleteGroupRole).toHaveBeenLastCalledWith('g-1', 'r-newer')
  })

  it('changes the role the page shows when another one is named public too', async () => {
    const named = (role_id: string, ...names: string[]): ApiRole => ({
      role_id, name: 'public', permissions: Object.fromEntries(names.map((name) => [`${ROOT}/reef/${name}`, 'read'])), public: true,
    })
    getGroup.mockResolvedValueOnce(detail([ADMIN, named('r-shown', 'a', 'b'), named('r-twin', 'c')]))
    const access = usePublicAccess(ref('g-1'))
    await settle()
    // The node gives the roles in no fixed order.
    getGroup.mockResolvedValue(detail([named('r-twin', 'c'), named('r-shown', 'a', 'b'), ADMIN]))

    await access.revoke(null, [{ kind: 'file', bucket: 'reef', key: 'a' }])

    expect(createGroupRole.mock.calls.map(([, role]) => Object.keys(role.permissions))).toEqual([[`${ROOT}/reef/b`]])
    expect(deleteGroupRole.mock.calls).toEqual([['g-1', 'r-shown']])
  })

  it('changes nothing when several roles are named public and none is on the page', async () => {
    const named = (role_id: string): ApiRole => ({ role_id, name: 'public', permissions: { [`${ROOT}/reef/a`]: 'read' }, public: true })
    getGroup.mockResolvedValueOnce(detail([ADMIN, named('r-old')]))
    const access = usePublicAccess(ref('g-1'))
    await settle()
    getGroup.mockResolvedValue(detail([ADMIN, named('r-1'), named('r-2')]))

    await expect(access.revoke(null, [{ kind: 'file', bucket: 'reef', key: 'a' }])).rejects.toThrow('Reload the page and try again.')
    expect(createGroupRole).not.toHaveBeenCalled()
    expect(deleteGroupRole).not.toHaveBeenCalled()
  })

  it('changes no other public role after the one on the page was deleted', async () => {
    const named = (role_id: string): ApiRole => ({ role_id, name: 'public', permissions: { [`${ROOT}/reef/a`]: 'read' }, public: true })
    getGroup.mockResolvedValueOnce(detail([ADMIN, named('r-shown'), named('r-twin')]))
    const access = usePublicAccess(ref('g-1'))
    await settle()
    getGroup.mockResolvedValue(detail([ADMIN, named('r-twin')]))

    await expect(access.revoke(null, [{ kind: 'file', bucket: 'reef', key: 'a' }])).rejects.toThrow('Reload the page and try again.')
    expect(deleteGroupRole).not.toHaveBeenCalled()
  })

  it('removes a stored rule and not a broader one that its plain name spells', async () => {
    const rules = [`${ROOT}/reef/a[*].txt`, `${ROOT}/reef/a*.txt`]
    const role: ApiRole = { role_id: 'r-1', name: 'public', permissions: Object.fromEntries(rules.map((rule) => [rule, 'read'])), public: true }
    getGroup.mockResolvedValue(detail([ADMIN, role]))
    const access = usePublicAccess(ref('g-1'))
    await settle()

    await access.revokeRule(rules[0])

    expect(Object.keys(createGroupRole.mock.calls[0][1].permissions)).toEqual([rules[1]])
  })

  it('changes nothing when the current rules cannot be read', async () => {
    getGroup.mockResolvedValueOnce(detail([ADMIN]))
    const access = usePublicAccess(ref('g-1'))
    await settle()
    getGroup.mockRejectedValue(new Error('node unreachable'))

    await expect(access.grant(null, [{ kind: 'file', bucket: 'reef', key: 'a' }])).rejects.toThrow('node unreachable')
    expect(createGroupRole).not.toHaveBeenCalled()
  })

  it('keeps a change in its own group when the page moves to another one', async () => {
    getGroup.mockResolvedValue(detail([ADMIN]))
    const groupId = ref('g-1')
    const access = usePublicAccess(groupId)
    await settle()

    const change = access.grant(null, [{ kind: 'file', bucket: 'reef', key: 'a' }])
    groupId.value = 'g-2'
    await change

    expect(createGroupRole.mock.calls.map(([id, role]) => [id, role.permissions])).toEqual([['g-1', { [`${ROOT}/reef/a`]: 'read' }]])
  })

  it('only deletes when the last rule is revoked', async () => {
    getGroup.mockResolvedValue(
      detail([
        ADMIN,
        { role_id: 'r-public', name: 'public', permissions: { [`${ROOT}/reef/raw/**`]: 'read' }, public: true },
      ]),
    )
    const access = usePublicAccess(ref('g-1'))
    await settle()

    await access.revoke(null, [{ kind: 'folder', bucket: 'reef', key: 'raw/' }])

    expect(createGroupRole).not.toHaveBeenCalled()
    expect(deleteGroupRole).toHaveBeenCalledWith('g-1', 'r-public')
  })

  it('keeps the people who hold the public role, also without a rule', async () => {
    const held = (assigned_users: string[]): ApiRole => ({
      role_id: 'r-public', name: 'public', permissions: { [`${ROOT}/reef/a`]: 'read' }, assigned_users, public: true,
    })
    getGroup.mockResolvedValueOnce(detail([ADMIN, held([])]))
    const access = usePublicAccess(ref('g-1'))
    await settle()
    // Another admin gave the role to somebody since the page read the group.
    getGroup.mockResolvedValue(detail([ADMIN, held(['user-2'])]))

    await access.grant(null, [{ kind: 'file', bucket: 'reef', key: 'b' }])
    await access.revoke(null, [{ kind: 'file', bucket: 'reef', key: 'a' }])

    expect(createGroupRole.mock.calls.map(([, role]) => [Object.keys(role.permissions), role.assigned_users])).toEqual([
      [[`${ROOT}/reef/a`, `${ROOT}/reef/b`], ['user-2']],
      [[], ['user-2']],
    ])
  })

  it('names a leftover copy when the old role cannot be removed', async () => {
    getGroup.mockResolvedValue(
      detail([ADMIN, { role_id: 'r-public', name: 'public', permissions: { [`${ROOT}/reef/a`]: 'read' }, public: true }]),
    )
    deleteGroupRole.mockRejectedValue(new Error('forbidden'))
    const access = usePublicAccess(ref('g-1'))
    await settle()

    await expect(access.grant(null, [{ kind: 'file', bucket: 'reef', key: 'b' }])).rejects.toThrow(
      'previous copy could not be removed',
    )
  })

  it('keeps rules while reloading', async () => {
    const existing: ApiRole = { role_id: 'r-public', name: 'public', permissions: { [`${ROOT}/reef/a`]: 'read' }, public: true }
    getGroup.mockResolvedValue(detail([ADMIN, existing]))
    const access = usePublicAccess(ref('g-1'))
    await settle()

    getGroup.mockResolvedValueOnce(detail([ADMIN, existing])).mockReturnValue(new Promise(() => undefined))
    void access.grant(null, [{ kind: 'file', bucket: 'reef', key: 'b' }])
    await settle()

    expect(access.loading.value).toBe(true)
    expect(access.isPublic(null, { kind: 'file', bucket: 'reef', key: 'a' })).toBe(true)
    expect(access.canManage.value).toBe(true)
  })

  it('denies management to a plain member and reloads on a group change', async () => {
    currentUser.value = { id: 'user-2' }
    getGroup.mockResolvedValue(detail([ADMIN]))
    const groupId = ref<string | null>('g-1')
    const access = usePublicAccess(groupId)
    await settle()
    expect(access.canManage.value).toBe(false)

    groupId.value = null
    await settle()
    expect(access.detail.value).toBeNull()
    expect(getGroup).toHaveBeenCalledTimes(1)
  })
})
