import { describe, expect, it } from 'vitest'
import { ownRolesAllowWrite, ownRolesWrite } from './groupAdmin'

describe('own role grants', () => {
  const role = (permissions: Record<string, string>) => ({ role_id: 'r', name: 'r', permissions })

  it('matches exact and wildcard write grants only', () => {
    expect(ownRolesWrite([role({ '/realm/g/g1/admin': 'WRITE' })], '/realm/g/g1/admin')).toBe(true)
    expect(ownRolesWrite([role({ '/realm/g/g1/**': 'Write' })], '/realm/g/g1/admin')).toBe(true)
    expect(ownRolesWrite([role({ '/realm/g/g1/**': 'Read' })], '/realm/g/g1/admin')).toBe(false)
    expect(ownRolesWrite([role({ '/realm/g/g2/**': 'Write' })], '/realm/g/g1/admin')).toBe(false)
  })

  it('lets a matching DENY win over a WRITE, as the node decides', () => {
    const root = '/realm/g/g1/data/node-2'
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/**': 'Write' })], root)).toBe(true)
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/**': 'Write' }), role({ '/realm/g/g1/data/node-2/**': 'Deny' })], root)).toBe(false)
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/**': 'Write', [root]: 'DENY' })], root)).toBe(false)
    expect(ownRolesAllowWrite([role({ '/realm/g/g1/**': 'Write', '/realm/g/g1/data/node-3/**': 'Deny' })], root)).toBe(true)
  })
})
