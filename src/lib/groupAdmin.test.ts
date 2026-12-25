import { describe, expect, it } from 'vitest'
import { hasGroupWrite, isGroupAdmin, isRunAccount, isRunRole, ownRolesAllowWrite, ownRolesWrite, permissionRegex } from './groupAdmin'

describe('accounts of workflows and applets', () => {
  const id = '01MAJT80K1NXM1NRM30FPWY001'
  it('are told from people by the id they share with their only role', () => {
    expect(isRunAccount({ user_id: `${id}@realm`, roles: [{ role_id: id, name: 'automation Morning count' }] })).toBe(true)
    expect(isRunAccount({ user_id: `${id}@realm`, roles: [{ role_id: 'r1', name: 'automation of the lab' }] })).toBe(false)
    expect(isRunAccount({ user_id: `${id}@realm`, roles: [] })).toBe(false)
    expect(isRunAccount({ user_id: `${id}@realm`, roles: [{ role_id: id, name: 'x' }, { role_id: 'r1', name: 'user' }] })).toBe(false)
  })

  it('bring a role that only they hold', () => {
    expect(isRunRole({ role_id: id, assigned_users: [`${id}@realm`] })).toBe(true)
    expect(isRunRole({ role_id: 'r1', assigned_users: [`${id}@realm`] })).toBe(false)
    expect(isRunRole({ role_id: id, assigned_users: [] })).toBe(false)
  })
})

describe('own role grants', () => {
  const role = (permissions: Record<string, string>) => ({ role_id: 'r', name: 'r', permissions })

  it('matches exact and wildcard write grants only', () => {
    expect(ownRolesWrite([role({ '/realm/g/g1/admin': 'WRITE' })], '/realm/g/g1/admin')).toBe(true)
    expect(ownRolesWrite([role({ '/realm/g/g1/**': 'Write' })], '/realm/g/g1/admin')).toBe(true)
    expect(ownRolesWrite([role({ '/realm/g/g1/**': 'Read' })], '/realm/g/g1/admin')).toBe(false)
    expect(ownRolesWrite([role({ '/realm/g/g2/**': 'Write' })], '/realm/g/g1/admin')).toBe(false)
    expect(ownRolesWrite([role({ '/realm/g/g1/data/raw [[]x[]]/**': 'Write' })], '/realm/g/g1/data/raw [x]/a')).toBe(true)
  })

  it('matches patterns as the node\'s glob matcher does', () => {
    const match = (pattern: string, path: string) => permissionRegex(pattern)!.test(path)
    expect(match('/r/g/g1/data/*', '/r/g/g1/data/node-2')).toBe(true)
    // `*` and `?` stay within one segment; only a whole `**` segment spans them.
    expect(match('/r/g/g1/*', '/r/g/g1/data/node-2')).toBe(false)
    expect(match('/r/g/g1/*/node-?', '/r/g/g1/data/node-2')).toBe(true)
    expect(match('/r/g/**/node-2', '/r/g/g1/data/node-2')).toBe(true)
    expect(match('**/node-2', '/r/g/g1/data/node-2')).toBe(true)
    expect(match('/r/g/g1/**', '/r/g/g1/data/node-2')).toBe(true)
    // `a/**` reaches below `a`, not `a` itself; an escaped star is a star.
    expect(match('/r/g/g1/data/node-2/**', '/r/g/g1/data/node-2')).toBe(false)
    expect(match('/r/g/g1/data/node\\*', '/r/g/g1/data/node-2')).toBe(false)
    expect(match('/r/g/g1/data/node\\*', '/r/g/g1/data/node*')).toBe(true)
  })

  it('collapses adjacent recursive segments and never throws', () => {
    const match = (pattern: string, path: string) => permissionRegex(pattern)!.test(path)
    expect(match('/r/g/g1/data/**/**', '/r/g/g1/data/node-2')).toBe(true)
    expect(match('/r/g/g1/data/**/**', '/r/g/g1/data/node-2/lake/a')).toBe(true)
    expect(match('/r/g/g1/data/**/**', '/r/g/g1/data')).toBe(false)
    expect(match('**/**', '/r/g/g1')).toBe(true)
    expect(match('/r/**/**/node-2', '/r/g/g1/data/node-2')).toBe(true)
    // Patterns the node refuses fall back without an exception.
    for (const bad of ['/r/data/node-[34', '/r/data/{a,b', '/r/data/a}', '/r/data/[z-a]', '/r/data/x\\', '/r/data/[[:alpha:]]']) {
      expect(() => permissionRegex(bad), bad).not.toThrow()
      expect(permissionRegex(bad), bad).toBeNull()
    }
  })

  it('reads classes and alternatives as the node does', () => {
    const match = (pattern: string, path: string) => permissionRegex(pattern)!.test(path)
    expect(['node-2', 'node-3', 'node-4'].map((node) => match('/r/data/node-[34]', `/r/data/${node}`))).toEqual([false, true, true])
    expect(['node-1', 'node-5', 'node-9'].map((node) => match('/r/data/node-[2-6]', `/r/data/${node}`))).toEqual([false, true, false])
    expect(['node-1', 'node-5'].map((node) => match('/r/data/node-[!2-6]', `/r/data/${node}`))).toEqual([true, false])
    expect(match('/r/data/node-[^2-6]', '/r/data/node-1')).toBe(true)
    // A class never matches the separator, negated or not.
    expect(match('/r/data[/]x', '/r/data/x')).toBe(false)
    expect(match('/r/data[!a]x', '/r/data/x')).toBe(false)
    expect(['node-1', 'node-2', 'node-3'].map((node) => match('/r/data/{node-1,node-3}', `/r/data/${node}`))).toEqual([true, false, true])
    expect(match('/r/{data/{node-1,node-2},admin}/**', '/r/data/node-2/x')).toBe(true)
    expect(match('/r/{data/{node-1,node-2},admin}/**', '/r/data/node-3/x')).toBe(false)
    expect(match('/r/{a,b}/{c,d}', '/r/b/c')).toBe(true)
    expect(match('/r/data/a,b', '/r/data/a,b')).toBe(true)
  })

  it('lets no wildcard DENY be bypassed, and grants only what it can read', () => {
    const root = '/realm/g/g1/data/node-2'
    const write = role({ '/realm/g/g1/**': 'Write' })
    expect(ownRolesAllowWrite([write, role({ '/realm/g/g1/data/*': 'Deny' })], root)).toBe(false)
    expect(ownRolesAllowWrite([write, role({ '/realm/g/*/data/node-?': 'Deny' })], root)).toBe(false)
    expect(ownRolesAllowWrite([write, role({ '/realm/**': 'Deny' })], root)).toBe(false)
    expect(ownRolesAllowWrite([write, role({ '/realm/g/g1/data/[nm]ode-2': 'Deny' })], root)).toBe(false)
    // A deny of other nodes leaves this one, and alternatives grant what they name.
    expect(ownRolesAllowWrite([write, role({ '/realm/g/g1/data/node-[34]': 'Deny' })], root)).toBe(true)
    expect(ownRolesAllowWrite([write, role({ '/realm/g/g1/data/node-[34]': 'Deny' })], '/realm/g/g1/data/node-3')).toBe(false)
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/data/{node-2,node-3}': 'Write' })], root)).toBe(true)
    // A DENY the portal cannot read counts as denying; such a grant does not grant.
    expect(ownRolesAllowWrite([write, role({ '/realm/g/g1/data/node-[34': 'Deny' })], root)).toBe(false)
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/data/{node-2,node-3': 'Write' })], root)).toBe(false)
    expect(ownRolesAllowWrite([write, role({ '/realm/g/g1/data/node-2/**': 'Deny' })], root)).toBe(true)
  })

  it('lets a matching DENY win over a WRITE, as the node decides', () => {
    const root = '/realm/g/g1/data/node-2'
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/**': 'Write' })], root)).toBe(true)
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/**': 'Write' }), role({ '/realm/g/g1/data/**': 'Deny' })], root)).toBe(false)
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/**': 'Write', [root]: 'DENY' })], root)).toBe(false)
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/**': 'Write', '/realm/g/g1/data/node-3/**': 'Deny' })], root)).toBe(true)
  })

  it('requires write on /admin itself for isGroupAdmin, not only /admin/**', () => {
    const detail = (permissions: Record<string, string>) => ({
      display_name: 'Lab',
      group_id: 'g1',
      realm_id: 'realm',
      roles: [{ role_id: 'r', name: 'r', permissions, assigned_users: ['u1'] }],
    })
    expect(isGroupAdmin(detail({ '/realm/g/g1/admin/**': 'Write' }), 'u1')).toBe(false)
    expect(isGroupAdmin(detail({ '/realm/g/g1/admin': 'Write' }), 'u1')).toBe(true)
    expect(isGroupAdmin(detail({ '/realm/g/g1/**': 'Write' }), 'u1')).toBe(true)
  })

  it('lets a direct DENY override WRITE in hasGroupWrite, ownRolesWrite and isGroupAdmin', () => {
    const allow = { role_id: 'r1', name: 'full', permissions: { '/realm/g/g1/**': 'Write' }, assigned_users: ['u1'] }
    const denyData = { role_id: 'r2', name: 'block-data', permissions: { '/realm/g/g1/data/**': 'Deny' }, assigned_users: ['u1'] }
    const denyAdmin = { role_id: 'r3', name: 'block-admin', permissions: { '/realm/g/g1/admin': 'Deny' }, assigned_users: ['u1'] }
    const publicWrite = { role_id: 'r4', name: 'public', permissions: { '/realm/g/g1/data/**': 'Write' }, public: true, assigned_users: [] }

    expect(hasGroupWrite({ display_name: 'Lab', group_id: 'g1', realm_id: 'realm', roles: [allow, denyData] }, '/realm/g/g1/data/**', 'u1')).toBe(false)
    expect(ownRolesWrite([allow, denyData], '/realm/g/g1/data/**')).toBe(false)
    expect(isGroupAdmin({ display_name: 'Lab', group_id: 'g1', realm_id: 'realm', roles: [allow, denyAdmin] }, 'u1')).toBe(false)
    expect(hasGroupWrite({ display_name: 'Lab', group_id: 'g1', realm_id: 'realm', roles: [publicWrite] }, '/realm/g/g1/data/**', 'u1')).toBe(false)
  })
})
