// Checks the simulated node through `handle`: seeds, sign-in, authorization, scenarios and 501 counting.
import { describe, expect, it } from 'vitest'
import { createSimulation, DROP_HEADER, type Simulation } from './node'

const ORIGIN = 'http://127.0.0.1:5173'
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0)

function simulation(seed = 7) {
  const waited: number[] = []
  const sim = createSimulation({ seed, now: () => NOW, wait: async (ms) => void waited.push(ms) })
  return { sim, waited }
}

function tokenOf(sim: Simulation, name: string): string {
  return sim.state.issueToken(sim.state.world.people.find((person) => person.name === name)!)
}

function call(sim: Simulation, path: string, init: RequestInit & { token?: string } = {}) {
  const headers = new Headers(init.headers)
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`)
  if (init.body) headers.set('Content-Type', 'application/json')
  return sim.handle(new Request(`${ORIGIN}${path}`, { ...init, headers }))
}

function groupId(sim: Simulation, name: string): string {
  return sim.state.world.groups.find((group) => group.name === name)!.id
}

describe('area state', () => {
  it('drops on reset', () => {
    const { sim } = simulation()
    const kept = sim.state.area('example', () => ({ writes: 0 }))
    kept.writes = 3
    expect(sim.state.area('example', () => ({ writes: 0 })).writes).toBe(3)
    sim.state.reset()
    expect(sim.state.area('example', () => ({ writes: 0 })).writes).toBe(0)
  })
})

describe('seeded world', () => {
  it('repeats per seed', async () => {
    const first = await (await call(simulation(7).sim, '/api/v1/system/realm')).json()
    const again = await (await call(simulation(7).sim, '/api/v1/system/realm')).json()
    const other = await (await call(simulation(8).sim, '/api/v1/system/realm')).json()
    expect(again).toEqual(first)
    expect(other.realm_id).not.toBe(first.realm_id)
  })

  it('names every node', async () => {
    const realm = await (await call(simulation().sim, '/api/v1/system/realm')).json()
    expect(realm.nodes.map((node: { info: { urls: { api: string } } }) => node.info.urls.api)).toEqual([
      `${ORIGIN}/api/v1`,
      `${ORIGIN}/__sim/nodes/n2/api/v1`,
      `${ORIGIN}/__sim/nodes/n3/api/v1`,
    ])
  })
})

describe('sign-in', () => {
  it('signs in example', async () => {
    const { sim } = simulation()
    const verifier = 'a-verifier-of-enough-length-for-the-example-flow'
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
    const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const page = await (await call(sim, `/__sim/idp/authorize?redirect_uri=${ORIGIN}/auth/callback&state=s1&code_challenge=${challenge}`)).text()
    expect(page).toContain('Choose an example person')
    const subject = sim.state.world.people.find((person) => person.name === 'Lena Fischer')!.subject
    const chosen = await call(sim, `/__sim/idp/choose?redirect_uri=${encodeURIComponent(`${ORIGIN}/auth/callback`)}&state=s1&code_challenge=${challenge}&subject=${subject}`)
    const code = new URL(chosen.headers.get('Location')!).searchParams.get('code')!
    const form = new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier })
    const tokens = await (await call(sim, '/__sim/idp/token', { method: 'POST', body: form.toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).json()
    expect((await call(sim, '/api/v1/access/users/register', { method: 'POST', body: '{}', token: tokens.id_token })).status).toBe(200)
    const issued = await (await call(sim, '/api/v1/access/token', { token: tokens.id_token })).json()
    const me = await (await call(sim, '/api/v1/access/users/me', { token: issued.token })).json()
    expect(me.user.name).toBe('Lena Fischer')
    const reused = await call(sim, '/__sim/idp/token', { method: 'POST', body: form.toString() })
    expect(reused.status).toBe(400)
  })

  it('refuses foreign tokens', async () => {
    const { sim } = simulation()
    expect((await call(sim, '/api/v1/access/users/me')).status).toBe(401)
    expect((await call(sim, '/api/v1/access/users/me', { token: 'a.b.c' })).status).toBe(401)
    const other = tokenOf(simulation(8).sim, 'Lena Fischer')
    expect((await call(sim, '/api/v1/access/users/me', { token: other })).status).toBe(401)
  })
})

describe('authorization', () => {
  it('refuses other groups', async () => {
    const { sim } = simulation()
    const tom = tokenOf(sim, 'Tom Becker')
    const plant = groupId(sim, 'Plant genomics')
    const members = await call(sim, `/api/v1/access/groups/${plant}/members`, { token: tom })
    expect(members.status).toBe(403)
    expect(await members.json()).toEqual({ error: 'Forbidden', code: 'Forbidden' })
    const session = await call(sim, '/api/v1/access/s3/sessions', { method: 'POST', body: JSON.stringify({ group_id: plant }), token: tom })
    expect(session.status).toBe(403)
    const bucket = sim.state.world.buckets.find((entry) => entry.groupId === plant && entry.nodeSlug === 'n1')!
    expect((await call(sim, `/api/v1/data/buckets/${bucket.name}/usage`, { token: tom })).status).toBe(403)
  })

  it('admin rights only', async () => {
    const { sim } = simulation()
    const plant = groupId(sim, 'Plant genomics')
    const rename = (token: string) => call(sim, `/api/v1/access/groups/${plant}`, { method: 'PATCH', body: JSON.stringify({ display_name: 'Plant genetics' }), token })
    expect((await rename(tokenOf(sim, 'Lena Fischer'))).status).toBe(403)
    expect((await rename(tokenOf(sim, 'Jonas Weber'))).status).toBe(200)
    expect((await call(sim, '/api/v1/access/users', { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(403)
    expect((await call(sim, '/api/v1/access/users', { token: tokenOf(sim, 'Maria Keller') })).status).toBe(200)
  })

  it('hides assigned users', async () => {
    const { sim } = simulation()
    const page = await (await call(sim, '/api/v1/access/groups?include=roles', { token: tokenOf(sim, 'Tom Becker') })).json()
    const plant = page.groups.find((group: { display_name: string }) => group.display_name === 'Plant genomics')
    const soil = page.groups.find((group: { display_name: string }) => group.display_name === 'Soil microbiome')
    expect(plant.roles.every((role: object) => !('assigned_users' in role))).toBe(true)
    expect(soil.roles.some((role: { assigned_users?: string[] }) => role.assigned_users?.length)).toBe(true)
  })

  it('answers on owner', async () => {
    const { sim } = simulation()
    const lena = tokenOf(sim, 'Lena Fischer')
    const bucket = sim.state.world.buckets.find((entry) => entry.groupId === groupId(sim, 'Plant genomics') && entry.nodeSlug === 'n2')!
    expect((await call(sim, `/api/v1/data/buckets/${bucket.name}/usage`, { token: lena })).status).toBe(404)
    expect(sim.state.misdirected).toEqual([{ path: `/api/v1/data/buckets/${bucket.name}/usage`, node: 'n1', owner: 'n2' }])
    expect((await call(sim, `/__sim/nodes/n2/api/v1/data/buckets/${bucket.name}/usage`, { token: lena })).status).toBe(200)
  })
})

describe('route table', () => {
  it('counts unsimulated routes', async () => {
    const { sim } = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const listed = await call(sim, '/api/v1/access/users/me/vault', { token })
    expect(listed.status).toBe(501)
    expect((await listed.json()).code).toBe('Not implemented')
    expect((await call(sim, '/api/v1/no/such/route', { token })).status).toBe(501)
    expect(sim.router.table().find((route) => route.key === 'GET /access/users/me/vault')).toMatchObject({ simulated: false, calls: 1, unanswered: 1 })
    expect(sim.router.missedCalls().map((entry) => [entry.path, entry.key])).toEqual(expect.arrayContaining([['/access/users/me/vault', 'GET /access/users/me/vault'], ['/no/such/route', null]]))
  })
})

describe('scenarios', () => {
  it('drops offline node', async () => {
    const { sim } = simulation()
    sim.state.scenario.offlineNode = 'n2'
    expect((await call(sim, '/__sim/nodes/n2/api/v1/system/info')).headers.get(DROP_HEADER)).toBe('1')
    const realm = await (await call(sim, '/api/v1/system/realm')).json()
    expect(realm.nodes.map((node: { present: boolean }) => node.present)).toEqual([true, false, true])
    const search = await (await call(sim, '/api/v1/search/buckets?q=', { token: tokenOf(sim, 'Lena Fischer') })).json()
    expect(search).toMatchObject({ nodes_queried: 3, nodes_failed: 1, failed_nodes: [sim.state.node('n2').id] })
    expect(search.hits.every((hit: { node_id: string }) => hit.node_id !== sim.state.node('n2').id)).toBe(true)
  })

  it('limits next request', async () => {
    const { sim } = simulation()
    sim.state.scenario.rateLimitNext = true
    const limited = await call(sim, '/api/v1/system/info')
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toBe('1')
    expect((await call(sim, '/api/v1/system/info')).status).toBe(200)
  })

  it('slows every answer', async () => {
    const { sim, waited } = simulation()
    sim.state.scenario.slowMs = 1500
    await call(sim, '/api/v1/system/info')
    expect(waited).toEqual([1500])
  })

  it('switches realm size', async () => {
    const { sim } = simulation()
    const control = (body: string) => call(sim, '/__sim', { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
    expect((await control('action=size&value=empty')).status).toBe(303)
    expect(sim.state.world.groups).toEqual([])
    const realm = await (await call(sim, '/api/v1/system/realm')).json()
    expect(realm.public_overview).toMatchObject({ groups: 0, live_datasets: 0 })
    await control('action=size&value=large')
    expect(sim.state.world.groups.length).toBeGreaterThan(40)
  })
})

describe('notifications', () => {
  it('streams unread state', async () => {
    const { sim } = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const stream = await call(sim, '/api/v1/system/notifications/stream', { token })
    const reader = stream.body!.getReader()
    const first = new TextDecoder().decode((await reader.read()).value)
    expect(first).toMatch(/^event: state\ndata: /)
    const unread = JSON.parse(first.split('data: ')[1]!).unread.count
    expect(unread).toBeGreaterThan(0)
    const list = await (await call(sim, '/api/v1/system/notifications', { token })).json()
    await call(sim, '/api/v1/system/notifications/read', { method: 'POST', body: JSON.stringify({ ids: list.notifications.map((entry: { id: string }) => entry.id) }), token })
    // Keep-alive comments may come first, since the test's wait returns at once.
    let next = ''
    for (let turn = 0; turn < 5 && !next.startsWith('event: state'); turn++) next = new TextDecoder().decode((await reader.read()).value)
    expect(JSON.parse(next.split('data: ')[1]!).unread.count).toBe(0)
    await reader.cancel()
  })
})
