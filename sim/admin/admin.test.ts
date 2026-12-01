// Checks the admin area through `handle`: seeds, writes, refusals, paging and secrets shown once.
import { describe, expect, it } from 'vitest'
import { body, call, groupId, simulation, tokenOf } from '../datasets/testing'

const json = (value: unknown) => JSON.stringify(value)
const onNode = (sim: ReturnType<typeof simulation>, slug: string, path: string, token: string, init: RequestInit = {}) =>
  sim.handle(new Request(`http://127.0.0.1:5173/__sim/nodes/${slug}/api/v1${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }))

describe('realm secrets', () => {
  it('lists a secret in use and one never used', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const list = await body(call(sim, '/system/realm/secrets', { token: admin }))
    expect(list.secrets.map((entry: { name: string }) => entry.name)).toEqual(['catalog-key', 'mail-relay'])
    expect(list.secrets[0].uses).toHaveLength(1)
    expect(list.secrets[1].uses).toEqual([])
    expect(await body(call(sim, '/system/realm/secrets', { token: tokenOf(simulation(), 'Maria Keller') }))).toEqual(list)
    expect((await call(sim, '/system/realm/secrets', { token: tokenOf(sim, 'Jonas Weber') })).status).toBe(403)
  })

  it('keeps writes, never the value, until a reset', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Maria Keller')
    const created = await call(sim, '/system/realm/secrets', { token, method: 'POST', body: json({ name: 'archive-token', kind: 'bearer', description: 'Archive', fields: { token: 'example-value-not-real' } }) })
    expect(created.status).toBe(201)
    const secret = await created.json()
    expect(json(secret)).not.toContain('example-value-not-real')
    expect(secret.fields).toEqual(['token'])
    expect((await call(sim, '/system/realm/secrets', { token, method: 'POST', body: json({ name: 'archive-token', kind: 'bearer', fields: { token: 'x' } }) })).status).toBe(409)
    const stale = await call(sim, '/system/realm/secrets/archive-token', { token, method: 'DELETE', headers: { 'If-Match': '"old.revision"' } })
    expect(stale.status).toBe(412)
    expect((await onNode(sim, 'n2', '/system/realm/secrets', token, { method: 'POST', body: json({ name: 'other', kind: 'bearer', fields: { token: 'x' } }) })).status).toBe(403)
    sim.state.reset()
    expect((await call(sim, '/system/realm/secrets/archive-token', { token })).status).toBe(404)
  })
})

describe('onboarding', () => {
  it('shows a new secret once', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Maria Keller')
    const created = await body(call(sim, '/access/onboarding/secrets', { token, method: 'POST', body: json({ seed_url: '', mode: 'Server' }) }))
    expect(created.onboarding_secret).toMatch(/^aruna-onboard-/)
    const list = await body(call(sim, '/access/onboarding/secrets', { token }))
    expect(json(list)).not.toContain(created.onboarding_secret)
    const status = await body(call(sim, `/access/onboarding/secrets/${created.enrollment_id}/status`, { token }))
    expect(status).toMatchObject({ status: 'pending', mode: 'Server' })
    expect(json(status)).not.toContain(created.onboarding_secret)
  })

  it('lets a member enroll a device only', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const device = await body(call(sim, '/access/onboarding/secrets', { token, method: 'POST', body: json({ seed_url: '', mode: 'User' }) }))
    expect(device.enroll_url).toMatch(/^aruna:\/\/enroll\?secret=/)
    expect((await call(sim, '/access/onboarding/secrets', { token, method: 'POST', body: json({ seed_url: '', mode: 'Server' }) })).status).toBe(403)
    expect((await call(sim, '/access/onboarding/secrets', { token })).status).toBe(403)
    expect((await call(sim, `/access/onboarding/secrets/${device.enrollment_id}/status`, { token })).status).toBe(200)
    expect((await call(sim, `/access/onboarding/secrets/${device.enrollment_id}/status`, { token: tokenOf(sim, 'Tom Becker') })).status).toBe(404)
  })

  it('lists live secrets in every state', async () => {
    const sim = simulation()
    const list = await body(call(sim, '/access/onboarding/secrets', { token: tokenOf(sim, 'Maria Keller') }))
    expect(list.secrets.map((entry: { mode: string; claimed_node_id: string | null }) => [entry.mode, Boolean(entry.claimed_node_id)])).toEqual([['User', false], ['Server', false], ['Management', true]])
  })
})

describe('audit log', () => {
  it('pages through several kinds', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Maria Keller')
    const seen: Array<{ audit_id: string; action: string }> = []
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await body(call(sim, `/access/audit${cursor ? `?cursor=${cursor}` : ''}`, { token }))
      expect(page.partial).toBe(true)
      seen.push(...page.records)
      cursor = page.next_cursor
      pages++
    } while (cursor)
    expect(pages).toBeGreaterThan(1)
    expect(new Set(seen.map((row) => row.action)).size).toBeGreaterThan(4)
    expect(seen.map((row) => row.audit_id)).toEqual([...seen.map((row) => row.audit_id)].sort())
    expect((await body(onNode(sim, 'n2', '/access/audit', token))).records).toEqual([])
  })

  it('scopes a group trail to its admins', async () => {
    const sim = simulation()
    const plant = groupId(sim, 'Plant genomics')
    const page = await body(call(sim, `/access/audit?group_id=${plant}&limit=200`, { token: tokenOf(sim, 'Jonas Weber') }))
    expect(page.records.every((row: { group_id: string }) => row.group_id === plant)).toBe(true)
    expect((await call(sim, `/access/audit?group_id=${plant}`, { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(403)
    expect((await call(sim, '/access/audit', { token: tokenOf(sim, 'Jonas Weber') })).status).toBe(403)
    expect(await body(call(sim, '/access/audit?me=true', { token: tokenOf(sim, 'Lena Fischer') }))).toEqual({ records: [], partial: true })
  })
})

describe('policies', () => {
  it('narrows a group and checks a request', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const plant = groupId(sim, 'Plant genomics')
    const group = await body(call(sim, `/access/policies/group/${plant}`, { token: tokenOf(sim, 'Lena Fischer') }))
    expect(group.policies.map((policy: { name: string }) => policy.name)).toEqual(['Signed-in readers only', 'Raw reads stay unchanged'])
    const effective = await body(call(sim, `/access/policies/effective?group_id=${plant}`, { token: admin }))
    expect(effective.policies.map((policy: { scope: string }) => policy.scope)).toEqual(['realm', 'realm', `group(${plant})`, `group(${plant})`])
    const request = { path: `/realm/g/${plant}/data/n1/plant-genomics-raw/reads.fq`, permission: 'write', user: 'someone', scope: 'effective', group_id: plant }
    const denied = await body(call(sim, '/access/policies/dryrun', { token: admin, method: 'POST', body: json(request) }))
    expect(denied).toMatchObject({ denied: true, matched_scope: `group(${plant})`, policy_name: 'Raw reads stay unchanged', reason: 'policy matched' })
    expect(denied.trace.map((entry: { result: string }) => entry.result)).toEqual(['passed', 'skipped_disabled', 'passed', 'denied'])
    const allowed = await body(call(sim, '/access/policies/dryrun', { token: admin, method: 'POST', body: json({ ...request, permission: 'read' }) }))
    expect(allowed.denied).toBe(false)
  })

  it('validates and guards writes', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const check = await body(call(sim, '/access/policies/validate', { token: admin, method: 'POST', body: json({ expression: 'path.startsWith("/x") && colour == "red" && wobble(path)' }) }))
    expect(check).toMatchObject({ valid: true, referenced_variables: ['colour', 'path'], unknown_variables: ['colour'], unknown_functions: ['wobble'] })
    expect((await body(call(sim, '/access/policies/validate', { token: admin, method: 'POST', body: json({ expression: 'path ==' }) }))).valid).toBe(false)
    const current = await body(call(sim, '/access/policies/realm', { token: admin }))
    const saved = await body(call(sim, '/access/policies/realm', { token: admin, method: 'PUT', body: json({ policies: [], expected_hash: current.set_hash }) }))
    expect(saved.policies).toEqual([])
    expect((await call(sim, '/access/policies/realm', { token: admin, method: 'PUT', body: json({ policies: [], expected_hash: current.set_hash }) })).status).toBe(409)
    const plant = groupId(sim, 'Plant genomics')
    expect((await call(sim, `/access/policies/group/${plant}`, { token: tokenOf(sim, 'Lena Fischer'), method: 'PUT', body: json({ policies: [] }) })).status).toBe(403)
    expect((await call(sim, '/access/policies/realm', { token: tokenOf(sim, 'Jonas Weber') })).status).toBe(403)
  })
})

describe('realm settings', () => {
  it('keeps the email profile for admins', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const member = tokenOf(sim, 'Lena Fischer')
    expect(await body(call(sim, '/system/realm/email', { token: member }))).toEqual({ configured: false })
    const stored = await body(call(sim, '/system/realm/email', { token: admin, method: 'PUT', body: json({ host: 'smtp.example.org', port: 587, tls: 'starttls', username: 'aruna', password: 'example-not-real', from: 'Aruna <aruna@example.org>' }) }))
    expect(stored).toMatchObject({ host: 'smtp.example.org', has_password: true })
    expect(json(stored)).not.toContain('example-not-real')
    expect(await body(call(sim, '/system/realm/email', { token: member }))).toEqual({ configured: true })
    expect((await call(sim, '/system/realm/email', { token: member, method: 'PUT', body: json({ host: 'h', tls: 'tls', from: 'a@b.c' }) })).status).toBe(403)
  })

  it('refuses a changed username without a password and a password without a username', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const profile = { host: 'smtp.example.org', port: 587, tls: 'starttls', from: 'Aruna <aruna@example.org>' }
    const put = (extra: Record<string, unknown>) => call(sim, '/system/realm/email', { token: admin, method: 'PUT', body: json({ ...profile, ...extra }) })
    expect((await put({ username: 'aruna' })).status).toBe(400)
    expect((await put({ password: 'example-not-real' })).status).toBe(400)
    expect(await body(call(sim, '/system/realm/email', { token: admin }))).toEqual({ configured: false })

    const stored = await body(put({ username: 'aruna', password: 'example-not-real' }))
    expect((await put({ username: 'mailer' })).status).toBe(400)
    expect((await body(call(sim, '/system/realm/email', { token: admin }))).profile).toEqual(stored)
    expect(await body(put({ username: 'aruna' }))).toMatchObject({ username: 'aruna', has_password: true })
  })

  it('keeps one realm admin and one sign-in provider', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const maria = sim.state.world.people[0]!.id
    const jonas = sim.state.world.people[1]!.id
    expect((await call(sim, `/system/realm/admins/${encodeURIComponent(maria)}`, { token: admin, method: 'DELETE' })).status).toBe(409)
    expect(await body(call(sim, `/system/realm/admins/${encodeURIComponent(jonas)}`, { token: admin, method: 'PUT' }))).toEqual([maria, jonas].sort())
    expect((await call(sim, '/system/realm/oidc-providers/main', { token: admin, method: 'DELETE' })).status).toBe(409)
    const added = await body(call(sim, '/system/realm/oidc-providers/campus', { token: admin, method: 'PUT', body: json({ issuer: 'https://login.example.org', audience: 'aruna', discovery_url: 'https://login.example.org/.well-known/openid-configuration' }) }))
    expect(added.map((entry: { id: string }) => entry.id)).toEqual(['main', 'campus'])
    expect((await call(sim, '/system/realm/oidc-providers/bad', { token: admin, method: 'PUT', body: json({ issuer: 'http://login.example.org', audience: 'a', discovery_url: 'https://x.example.org' }) })).status).toBe(400)
  })

  it('answers placement and statistics to realm admins', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const doc = await body(call(sim, '/system/realm/placement', { token: admin }))
    expect(doc.strategies).toHaveLength(3)
    const removed = await call(sim, '/system/realm/placement', { token: admin, method: 'PATCH', body: json({ mutation: 'remove_strategy', strategy_id: doc.job_family_strategy_id }) })
    expect(removed.status).toBe(409)
    const stats = await body(call(sim, '/system/groups/statistics', { token: admin }))
    const plant = stats.groups.find((entry: { display_name: string }) => entry.display_name === 'Plant genomics')
    const group = sim.state.world.groups.find((entry) => entry.name === 'Plant genomics')!
    expect(plant).toMatchObject({ members: group.members.length, admins: 1 })
    expect(plant.objects).toBeGreaterThan(0)
    expect((await call(sim, '/system/groups/statistics', { token: tokenOf(sim, 'Jonas Weber') })).status).toBe(403)
  })
})
