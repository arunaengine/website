// Checks simulated group administration through `handle`: join requests, roles, statistics and tokens.
import { describe, expect, it } from 'vitest'
import { body, call, groupId, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from '../data/testing'

describe('join requests', () => {
  it('lets an admin approve a pending request', async () => {
    const sim = simulation()
    const imaging = groupId(sim, 'Imaging core')
    const admin = tokenOf(sim, 'Maria Keller')
    expect((await call(sim, `/access/groups/${imaging}/join-requests`, { token: tokenOf(sim, 'Tom Becker') })).status).toBe(403)
    const [request] = (await body(call(sim, `/access/groups/${imaging}/join-requests?status=pending`, { token: admin }))).requests
    const decided = await body(call(sim, `/access/groups/${imaging}/join-requests/${request.request_id}/decide`, { method: 'POST', token: admin, body: JSON.stringify({ approve: true }) }))
    expect(decided.request.status).toBe('approved')
    const members = await body(call(sim, `/access/groups/${imaging}/members`, { token: admin }))
    expect(members.members.map((member: any) => member.name)).toContain('Tom Becker')
    sim.state.reset()
    expect((await call(sim, `/access/groups/${imaging}/members`, { token: tokenOf(sim, 'Tom Becker') })).status).toBe(403)
  })

  it('keeps one pending request per person and lets them withdraw it', async () => {
    const sim = simulation()
    const climate = groupId(sim, 'Climate models')
    const token = tokenOf(sim, 'Tom Becker')
    const first = await body(call(sim, `/access/groups/${climate}/join-requests`, { method: 'POST', token, body: JSON.stringify({ message: 'Please' }) }))
    const again = await body(call(sim, `/access/groups/${climate}/join-requests`, { method: 'POST', token, body: '{}' }))
    expect(again.request_id).toBe(first.request_id)
    expect((await call(sim, `/access/groups/${climate}/join-requests`, { method: 'POST', token: tokenOf(sim, 'Lena Fischer'), body: '{}' })).status).toBe(409)
    expect((await call(sim, `/access/groups/${climate}/join-requests/${first.request_id}`, { method: 'DELETE', token })).status).toBe(204)
    expect((await body(call(sim, '/access/users/join-requests', { token }))).requests.map((entry: any) => entry.group_id)).not.toContain(climate)
  })
})

describe('roles and statistics', () => {
  it('adds a custom role to the group detail', async () => {
    const sim = simulation()
    const plant = groupId(sim, 'Plant genomics')
    const realm = sim.state.world.realmId
    const admin = tokenOf(sim, 'Jonas Weber')
    const request = { name: 'reader', permissions: { [`/${realm}/g/${plant}/data/**`]: 'read' } }
    expect((await call(sim, `/access/groups/${plant}/roles`, { method: 'POST', token: tokenOf(sim, 'Lena Fischer'), body: JSON.stringify(request) })).status).toBe(403)
    const created = await body(call(sim, `/access/groups/${plant}/roles`, { method: 'POST', token: admin, body: JSON.stringify(request) }))
    const detail = await body(call(sim, `/access/groups/${plant}`, { token: admin }))
    expect(detail.roles.map((role: any) => role.name)).toEqual(['admin', 'user', 'viewer', 'reader'])
    expect((await call(sim, `/access/groups/${plant}/roles/${created.role_id}`, { method: 'DELETE', token: admin })).status).toBe(204)
  })

  it('counts a group for its admin and realm admins', async () => {
    const sim = simulation()
    const plant = groupId(sim, 'Plant genomics')
    const stats = await body(call(sim, `/access/groups/${plant}/statistics`, { token: tokenOf(sim, 'Maria Keller') }))
    const group = sim.state.world.groups.find((entry) => entry.id === plant)!
    expect(stats).toMatchObject({ display_name: 'Plant genomics', members: group.members.length, admins: 1, buckets: bucketsOf(sim, 'Plant genomics').filter((bucket) => bucket.nodeSlug === 'n1').length })
    expect(stats.objects).toBeGreaterThan(0)
    expect((await call(sim, `/access/groups/${plant}/statistics`, { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(403)
  })

  it('lists and revokes the S3 keys of a member', async () => {
    const sim = simulation()
    const plant = groupId(sim, 'Plant genomics')
    const lena = tokenOf(sim, 'Lena Fischer')
    await onNode(sim, 'n2', '/access/credentials', { method: 'POST', token: lena, body: JSON.stringify({ group_id: plant }) })
    const admin = tokenOf(sim, 'Jonas Weber')
    const tokens = await body(onNode(sim, 'n2', `/access/groups/${plant}/tokens`, { token: admin }))
    expect(tokens.tokens).toEqual([expect.objectContaining({ kind: 's3_credential', status: 'active' })])
    const lenaId = sim.state.world.people.find((person) => person.name === 'Lena Fischer')!.id
    expect(await body(onNode(sim, 'n2', `/access/groups/${plant}/members/${lenaId}/tokens`, { method: 'DELETE', token: admin }))).toEqual({ revoked: 1, all_tokens: false })
    expect((await body(onNode(sim, 'n2', `/access/groups/${plant}/tokens`, { token: admin }))).tokens[0].status).toBe('revoked')
  })

  it('stores where new datasets keep their files', async () => {
    const sim = simulation()
    const plant = groupId(sim, 'Plant genomics')
    const bucket = bucketsOf(sim, 'Plant genomics')[0]!
    const admin = tokenOf(sim, 'Jonas Weber')
    const saved = await body(onNode(sim, bucket.nodeSlug, `/access/groups/${plant}/storage-location`, { method: 'PUT', token: admin, body: JSON.stringify({ location: { bucket: bucket.name, prefix: 'datasets/' } }) }))
    expect(saved.dataset_location).toEqual({ bucket: bucket.name, prefix: 'datasets/' })
    const other = bucket.nodeSlug === 'n1' ? 'n2' : 'n1'
    expect((await onNode(sim, other, `/access/groups/${plant}/storage-location`, { method: 'PUT', token: admin, body: JSON.stringify({ location: { bucket: bucket.name, prefix: '' } }) })).status).toBe(400)
  })
})
