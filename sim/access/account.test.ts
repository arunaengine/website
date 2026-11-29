// Checks simulated account routes through `handle`: S3 keys, sessions, devices and administration.
import { describe, expect, it } from 'vitest'
import { body, call, groupId, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from '../data/testing'

function personId(sim: ReturnType<typeof simulation>, name: string): string {
  return sim.state.world.people.find((person) => person.name === name)!.id
}

describe('S3 keys', () => {
  it('keeps a key on its node until revoked or reset', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const created = await onNode(sim, 'n2', '/access/credentials', { method: 'POST', token, body: JSON.stringify({ group_id: groupId(sim, 'Plant genomics'), expires_in_seconds: 3600 }) })
    expect(created.status).toBe(201)
    const { access_key_id: key, access_secret: secret } = await created.json()
    expect(secret).toHaveLength(40)
    const listed = await body(onNode(sim, 'n2', '/access/credentials', { token }))
    expect(listed.credentials).toEqual([expect.objectContaining({ access_key_id: key, status: 'active' })])
    expect((await body(onNode(sim, 'n1', '/access/credentials', { token }))).credentials).toEqual([])
    expect((await onNode(sim, 'n2', '/access/credentials', { method: 'POST', token, body: JSON.stringify({ group_id: groupId(sim, 'Soil microbiome') }) })).status).toBe(403)
    expect((await onNode(sim, 'n2', `/access/credentials/${key}`, { method: 'DELETE', token: tokenOf(sim, 'Tom Becker') })).status).toBe(403)
    expect((await onNode(sim, 'n2', `/access/credentials/${key}`, { method: 'DELETE', token })).status).toBe(204)
    expect((await body(onNode(sim, 'n2', '/access/credentials', { token }))).credentials).toEqual([])
  })

  it('opens NFS stages through the caller own key', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[0]!
    const token = tokenOf(sim, 'Jonas Weber')
    const path = `/data/buckets/${bucket.name}/nfs/stages`
    expect((await onNode(sim, bucket.nodeSlug, `${path}?access_key=AKNONE`, { token })).status).toBe(403)
    const { access_key_id: key } = await body(onNode(sim, bucket.nodeSlug, '/access/credentials', { method: 'POST', token, body: JSON.stringify({ group_id: bucket.groupId }) }))
    expect(await body(onNode(sim, bucket.nodeSlug, `${path}?access_key=${key}`, { token }))).toMatchObject({ items: expect.any(Array), next_cursor: null })
  })
})

describe('sessions', () => {
  it('issues a token that signs in and lists it', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const created = await body(call(sim, '/access/sessions', { method: 'POST', token, body: JSON.stringify({ kind: 'api', label: 'Laptop script', expires_in_seconds: 600 }) }))
    expect(created.label).toBe('Laptop script')
    expect((await body(call(sim, '/access/users/me', { token: created.token }))).user.name).toBe('Lena Fischer')
    const listed = await body(call(sim, '/access/sessions', { token }))
    expect(listed.sessions.map((session: any) => session.label)).toEqual(['Portal sign-in', 'Laptop script'])
    expect((await call(sim, '/access/sessions', { method: 'POST', token, body: JSON.stringify({ kind: 'robot' }) })).status).toBe(400)
  })
})

describe('sessions of several nodes', () => {
  it('lists and revokes a session only on the node that made it', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const made = await body(onNode(sim, 'n2', '/access/sessions', { method: 'POST', token, body: JSON.stringify({ kind: 'api', label: 'Cluster script' }) }))
    expect((await body(onNode(sim, 'n2', '/access/sessions', { token }))).sessions.map((entry: any) => entry.label)).toEqual(['Cluster script'])
    expect((await body(onNode(sim, 'n1', '/access/sessions', { token }))).sessions.map((entry: any) => entry.label)).toEqual(['Portal sign-in'])
    expect((await onNode(sim, 'n1', `/access/sessions/${made.session_id}`, { method: 'DELETE', token })).status).toBe(204)
    expect((await body(onNode(sim, 'n2', '/access/sessions', { token }))).sessions[0].revoked).toBe(false)
    expect((await onNode(sim, 'n2', `/access/sessions/${made.session_id}`, { method: 'DELETE', token })).status).toBe(204)
    expect((await body(onNode(sim, 'n2', '/access/sessions', { token }))).sessions[0].revoked).toBe(true)
  })
})

describe('own attributes', () => {
  it('removes before it sets and keeps the account status out of reach', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const patch = (change: object) => call(sim, '/access/users/me', { method: 'PATCH', token, body: JSON.stringify(change) })
    await patch({ set_attributes: { 'ui.feature.profiles': 'off', 'ui.theme': 'dark' } })
    await patch({ remove_attributes: ['ui.feature.profiles', 'ui.theme'], set_attributes: { 'ui.theme': 'light' } })
    const attributes = (await body(call(sim, '/access/users/me', { token }))).user.attributes
    expect([attributes['ui.feature.profiles'], attributes['ui.theme']]).toEqual([undefined, 'light'])
    expect((await patch({ set_attributes: { 'aruna-engine.org/deactivated': 'true' } })).status).toBe(400)
  })
})

describe('devices', () => {
  it('lists, names and removes the caller devices', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const [device] = (await body(call(sim, '/access/users/me/devices', { token }))).devices
    expect(device.status).toBe('enrolled')
    const named = await body(call(sim, `/access/users/me/devices/${device.node_id}`, { method: 'PATCH', token, body: JSON.stringify({ display_name: 'Lab laptop' }) }))
    expect(named.display_name).toBe('Lab laptop')
    expect((await call(sim, `/access/users/me/devices/${device.id}`, { method: 'DELETE', token: tokenOf(sim, 'Tom Becker') })).status).toBe(404)
    expect((await call(sim, `/access/users/me/devices/${device.id}`, { method: 'DELETE', token })).status).toBe(204)
    expect((await body(call(sim, '/access/users/me/devices', { token }))).devices).toEqual([])
  })
})

describe('account administration', () => {
  it('deactivates an account for realm admins only', async () => {
    const sim = simulation()
    const tom = personId(sim, 'Tom Becker')
    const path = `/access/users/${tom}/status`
    expect((await call(sim, path, { method: 'PUT', token: tokenOf(sim, 'Jonas Weber'), body: JSON.stringify({ active: false }) })).status).toBe(403)
    expect((await call(sim, path, { method: 'PUT', token: tokenOf(sim, 'Maria Keller'), body: JSON.stringify({ active: false }) })).status).toBe(204)
    const read = await body(call(sim, `/access/users/${tom}`, { token: tokenOf(sim, 'Maria Keller') }))
    expect(read.attributes['aruna-engine.org/deactivated']).toBe('true')
    const admin = personId(sim, 'Maria Keller')
    expect((await call(sim, `/access/users/${admin}/status`, { method: 'PUT', token: tokenOf(sim, 'Maria Keller'), body: JSON.stringify({ active: false }) })).status).toBe(409)
  })

  it('merges a second account into the caller', async () => {
    const sim = simulation()
    const jonas = tokenOf(sim, 'Jonas Weber')
    const merged = await body(call(sim, '/access/users/me/merge', { method: 'POST', token: jonas, body: JSON.stringify({ token: tokenOf(sim, 'Tom Becker') }) }))
    expect(merged).toMatchObject({ merged_user_id: personId(sim, 'Tom Becker'), repeated: false, secondaries: 1 })
    const soil = sim.state.world.groups.find((group) => group.name === 'Soil microbiome')!
    expect(soil.members).not.toContain(personId(sim, 'Tom Becker'))
    expect((await body(call(sim, '/access/users/me/merge', { method: 'POST', token: jonas, body: JSON.stringify({ token: tokenOf(sim, 'Tom Becker') }) }))).repeated).toBe(true)
    expect((await call(sim, '/access/users/me/merge', { method: 'POST', token: jonas, body: JSON.stringify({ token: jonas }) })).status).toBe(403)
  })

  it('lists the caller own join requests', async () => {
    const sim = simulation()
    const listed = await body(call(sim, '/access/users/join-requests', { token: tokenOf(sim, 'Tom Becker') }))
    expect(listed.requests).toEqual([expect.objectContaining({ group_display_name: 'Imaging core', status: 'pending' })])
  })
})
