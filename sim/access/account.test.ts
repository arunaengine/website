// Checks simulated account routes through `handle`: S3 keys, sessions, devices and administration.
import { describe, expect, it } from 'vitest'
import { body, call, groupId, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from '../data/testing'

function personId(sim: ReturnType<typeof simulation>, name: string): string {
  return sim.state.world.people.find((person) => person.name === name)!.id
}

describe('S3 keys', () => {
  it('keeps four S3 sessions per user and group on a node and drops the oldest', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const make = async (slug: string, group: string) => (await body(onNode(sim, slug, '/access/s3/sessions', { method: 'POST', token, body: JSON.stringify({ group_id: groupId(sim, group) }) }))).access_key_id as string
    const made: string[] = []
    for (let count = 0; count < 5; count++) made.push(await make('n1', 'Plant genomics'))
    const other = await make('n2', 'Plant genomics')
    const listed = (await body(onNode(sim, 'n1', '/access/s3/sessions', { token }))).sessions.map((entry: { access_key_id: string }) => entry.access_key_id)
    expect(listed.sort()).toEqual(made.slice(1).sort())
    expect((await body(onNode(sim, 'n2', '/access/s3/sessions', { token }))).sessions.map((entry: { access_key_id: string }) => entry.access_key_id)).toEqual([other])
  })

  it('keeps a key on its node until revoked or reset', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const created = await onNode(sim, 'n2', '/access/credentials', { method: 'POST', token, body: JSON.stringify({ group_id: groupId(sim, 'Plant genomics'), expires_in_seconds: 3600 }) })
    expect(created.status).toBe(201)
    const { access_key_id: key, access_secret: secret } = await created.json()
    expect(secret).toHaveLength(40)
    const listed = await body(onNode(sim, 'n2', '/access/credentials', { token }))
    expect(listed.credentials).toEqual([expect.objectContaining({ access_key_id: key, status: 'active' })])
    // Without requested rules the node stores none: the key acts with its owner's rights, not Write.
    expect(listed.credentials[0].path_restrictions).toEqual([])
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

  it('keeps the node limits and writes nothing on a refusal', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const patch = (change: object) => call(sim, '/access/users/me', { method: 'PATCH', token, body: JSON.stringify(change) })
    const status = async (change: object) => (await patch(change)).status
    expect(await status({ set_attributes: { [`ui.desk.${'k'.repeat(121)}`]: 'x' } })).toBe(400)
    expect(await status({ set_attributes: { [`ui.${'k'.repeat(125)}`]: 'x' } })).toBe(200)
    expect(await status({ set_attributes: { 'ui desk': 'x' } })).toBe(400)
    expect(await status({ set_attributes: { 'ui.desk.main': 'ü'.repeat(2049) } })).toBe(400)
    expect(await status({ set_attributes: { 'ui.desk.main': 'ü'.repeat(2048) } })).toBe(200)
    expect(await status({ set_attributes: { 'ui.note': 'line\nbreak' } })).toBe(400)
    expect(await status({ set_attributes: { 'profile.visibility.email': 'everyone' } })).toBe(400)
    const refused = await patch({ name: 'Lena F.', set_attributes: { 'ui.theme': 'dark', 'ui.desk.big': 'x'.repeat(4097) } })
    expect(await refused.json()).toEqual({ error: 'Bad request', code: 'Bad request' })
    const kept = (await body(call(sim, '/access/users/me', { token }))).user
    expect([kept.name, kept.attributes['ui.theme']]).toEqual(['Lena Fischer', undefined])
    // email, affiliation and the two attributes set above already count.
    const many = Object.fromEntries(Array.from({ length: 124 }, (_, index) => [`ui.desk.${index}`, '{}']))
    expect(await status({ set_attributes: many })).toBe(200)
    expect(await status({ set_attributes: { 'ui.desk.extra': '{}' } })).toBe(400)
    expect(await status({ remove_attributes: ['ui.desk.0'], set_attributes: { 'ui.desk.extra': '{}' } })).toBe(200)
  })

  it('shows another person only what they made public', async () => {
    const sim = simulation()
    const jonas = personId(sim, 'Jonas Weber')
    const read = async (name: string) => body(call(sim, `/access/users/${jonas}`, { token: tokenOf(sim, name) }))
    expect(await read('Lena Fischer')).toEqual({ user_id: jonas, name: 'Jonas Weber', subject_ids: [], attributes: {} })
    expect((await read('Maria Keller')).attributes.email).toBe('jonas.weber@example.org')
    expect((await read('Jonas Weber')).attributes.email).toBe('jonas.weber@example.org')
    const search = async () => (await body(call(sim, '/access/users/search?q=jonas.weber@', { token: tokenOf(sim, 'Lena Fischer') }))).users
    expect(await search()).toEqual([])
    const patch = (change: object) => call(sim, '/access/users/me', { method: 'PATCH', token: tokenOf(sim, 'Jonas Weber'), body: JSON.stringify({ set_attributes: change }) })
    await patch({ 'profile.visibility.email': 'public', 'profile.visibility.name': 'private' })
    expect(await read('Lena Fischer')).toEqual({ user_id: jonas, name: jonas, subject_ids: [], attributes: { email: 'jonas.weber@example.org' } })
    expect(await search()).toEqual([{ user_id: jonas, name: jonas }])
  })

  it('applies the same limits to an admin update', async () => {
    const sim = simulation()
    const tom = personId(sim, 'Tom Becker')
    const update = (change: object) => call(sim, `/access/users/${tom}`, { method: 'PATCH', token: tokenOf(sim, 'Maria Keller'), body: JSON.stringify(change) })
    expect((await update({ set_attributes: { department: 'Soil' }, remove_attributes: ['affiliation'] })).status).toBe(200)
    expect((await update({ set_attributes: { department: 'x'.repeat(4097) } })).status).toBe(400)
    const read = await body(call(sim, `/access/users/${tom}`, { token: tokenOf(sim, 'Maria Keller') }))
    expect([read.attributes.department, read.attributes.affiliation]).toEqual(['Soil', undefined])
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
