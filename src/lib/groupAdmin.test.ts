import { describe, expect, it } from 'vitest'
import { ownRolesAllowWrite, ownRolesWrite, permissionRegex } from './groupAdmin'

describe('own role grants', () => {
  const role = (permissions: Record<string, string>) => ({ role_id: 'r', name: 'r', permissions })

  it('matches exact and wildcard write grants only', () => {
    expect(ownRolesWrite([role({ '/realm/g/g1/admin': 'WRITE' })], '/realm/g/g1/admin')).toBe(true)
    expect(ownRolesWrite([role({ '/realm/g/g1/**': 'Write' })], '/realm/g/g1/admin')).toBe(true)
    expect(ownRolesWrite([role({ '/realm/g/g1/**': 'Read' })], '/realm/g/g1/admin')).toBe(false)
    expect(ownRolesWrite([role({ '/realm/g/g2/**': 'Write' })], '/realm/g/g1/admin')).toBe(false)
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
    expect(permissionRegex('/r/g/g1/data/{a,b}')).toBeNull()
    expect(permissionRegex('/r/g/g1/data/[ab]')).toBeNull()
  })

  it('lets no wildcard DENY be bypassed, and grants only what it can read', () => {
    const root = '/realm/g/g1/data/node-2'
    const write = role({ '/realm/g/g1/**': 'Write' })
    expect(ownRolesAllowWrite([write, role({ '/realm/g/g1/data/*': 'Deny' })], root)).toBe(false)
    expect(ownRolesAllowWrite([write, role({ '/realm/g/*/data/node-?': 'Deny' })], root)).toBe(false)
    expect(ownRolesAllowWrite([write, role({ '/realm/**': 'Deny' })], root)).toBe(false)
    // A DENY the portal cannot read counts as denying; such a grant does not grant.
    expect(ownRolesAllowWrite([write, role({ '/realm/g/g1/data/[nm]ode-2': 'Deny' })], root)).toBe(false)
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/data/{node-2,node-3}': 'Write' })], root)).toBe(false)
    expect(ownRolesAllowWrite([write, role({ '/realm/g/g1/data/node-2/**': 'Deny' })], root)).toBe(true)
  })

  it('lets a matching DENY win over a WRITE, as the node decides', () => {
    const root = '/realm/g/g1/data/node-2'
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/**': 'Write' })], root)).toBe(true)
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/**': 'Write' }), role({ '/realm/g/g1/data/**': 'Deny' })], root)).toBe(false)
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/**': 'Write', [root]: 'DENY' })], root)).toBe(false)
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/**': 'Write', '/realm/g/g1/data/node-3/**': 'Deny' })], root)).toBe(true)
  })
})
