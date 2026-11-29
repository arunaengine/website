// Checks simulated realm settings through `handle`: feature policy, portal switches, quota and federation.
import { describe, expect, it } from 'vitest'
import { body, call, groupId, simulation, tokenOf } from '../datasets/testing'

describe('feature policy', () => {
  it('turns a feature off for one group', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const plant = groupId(sim, 'Plant genomics')
    const policy = { features: { notebooks: { mode: 'scoped', default: true, groups: { [plant]: false } }, assistant: { mode: 'forced_off' } } }
    expect((await call(sim, '/system/realm/features', { method: 'PUT', token: tokenOf(sim, 'Jonas Weber'), body: JSON.stringify(policy) })).status).toBe(403)
    expect((await call(sim, '/system/realm/features', { method: 'PUT', token: admin, body: JSON.stringify({ features: { teleport: { mode: 'forced_off' } } }) })).status).toBe(400)
    await call(sim, '/system/realm/features', { method: 'PUT', token: admin, body: JSON.stringify(policy) })
    const forGroup = await body(call(sim, `/system/realm/features/effective?group_id=${plant}`, { token: tokenOf(sim, 'Lena Fischer') }))
    expect(forGroup.features.notebooks).toEqual({ state: 'off', reason: 'group' })
    expect(forGroup.features.assistant).toEqual({ state: 'off', reason: 'realm' })
    const realm = await body(call(sim, '/system/realm/features/effective', { token: tokenOf(sim, 'Lena Fischer') }))
    expect(realm.features.notebooks).toEqual({ state: 'on', reason: 'realm' })
    sim.state.reset()
    const started = (await body(call(sim, '/system/realm/features', { token: tokenOf(sim, 'Maria Keller') }))).features
    expect(Object.keys(started).sort()).toEqual(['applets', 'automations'])
  })

  it('turns dependents off with the feature they need', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const soil = groupId(sim, 'Soil microbiome')
    await call(sim, '/system/realm/portal-features', { method: 'PUT', token: admin, body: JSON.stringify({ features: { compute: false } }) })
    const legacy = await body(call(sim, '/system/realm/features/effective', { token: tokenOf(sim, 'Tom Becker') }))
    expect(legacy.features.runs).toEqual({ state: 'off', reason: 'realm' })
    expect(legacy.features.automations).toEqual({ state: 'off', reason: 'dependency', dependency: 'workflows' })
    const automations = { mode: 'scoped', default: true, groups: {} }
    const policy = { features: { automations, runs: { mode: 'scoped', default: true, groups: {} }, workflows: { mode: 'scoped', default: true, groups: { [soil]: false } } } }
    await call(sim, '/system/realm/features', { method: 'PUT', token: admin, body: JSON.stringify(policy) })
    expect((await body(call(sim, '/system/realm/portal-features', { token: admin }))).features.compute).toBe(true)
    // A realm admin reads a group without being a member of it; another member is refused.
    const forSoil = await body(call(sim, `/system/realm/features/effective?group_id=${soil}`, { token: admin }))
    expect(forSoil.features.workflows).toEqual({ state: 'off', reason: 'group' })
    expect(forSoil.features.notebooks).toEqual({ state: 'on', reason: 'default' })
    expect(forSoil.features.automations).toEqual({ state: 'off', reason: 'dependency', dependency: 'workflows' })
    // Without the realm's own setting both start off, as on the node.
    await call(sim, '/system/realm/features', { method: 'PUT', token: admin, body: JSON.stringify({ features: {} }) })
    const plain = await body(call(sim, '/system/realm/features/effective', { token: admin }))
    expect([plain.features.applets, plain.features.automations]).toEqual([{ state: 'off', reason: 'default' }, { state: 'off', reason: 'default' }])
    expect((await call(sim, `/system/realm/features/effective?group_id=${soil}`, { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(403)
  })

  it('keeps the portal switches for every member to read', async () => {
    const sim = simulation()
    await call(sim, '/system/realm/portal-features', { method: 'PUT', token: tokenOf(sim, 'Maria Keller'), body: JSON.stringify({ features: { applets: false } }) })
    expect(await body(call(sim, '/system/realm/portal-features', { token: tokenOf(sim, 'Tom Becker') }))).toEqual({ features: { applets: false } })
  })
})

describe('realm quota', () => {
  it('warns a group that reached its threshold', async () => {
    const sim = simulation()
    const plant = groupId(sim, 'Plant genomics')
    const admin = tokenOf(sim, 'Maria Keller')
    const realm = await body(call(sim, '/system/realm', { token: admin }))
    const quota = { ...realm.quota, group_overrides: [{ group_id: plant, quota_bytes: 1024, grace_factor_percent: null }] }
    expect((await call(sim, '/system/realm/quota', { method: 'PUT', token: admin, body: JSON.stringify({ ...quota, warn_threshold_percent: 0 }) })).status).toBe(400)
    await call(sim, '/system/realm/quota', { method: 'PUT', token: admin, body: JSON.stringify(quota) })
    const usage = await body(call(sim, `/access/groups/${plant}/usage`, { token: tokenOf(sim, 'Lena Fischer') }))
    expect(usage.quota).toMatchObject({ quota_bytes: 1024, ceiling_bytes: 1126, warning: true })
    expect((await body(call(sim, '/system/realm'))).quota).toBeUndefined()
  })
})

describe('federation settings', () => {
  it('stores the settings behind their ETag', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const missing = await call(sim, '/system/realm/federation', { token: admin })
    expect((await missing.json()).code).toBe('federation_unset')
    const settings = { name: 'Example realm', api_url: 'https://api.example.org', portal_url: 'https://portal.example.org', registry_url: null, registration: 'disabled', accepted_realms: { mode: 'none' } }
    const first = await call(sim, '/system/realm/federation', { method: 'PUT', token: admin, headers: { 'If-None-Match': '*' }, body: JSON.stringify(settings) })
    const etag = first.headers.get('ETag')!
    expect(first.status).toBe(200)
    expect((await call(sim, '/system/realm/federation', { method: 'PUT', token: admin, headers: { 'If-Match': '"stale"' }, body: JSON.stringify(settings) })).status).toBe(412)
    const second = await call(sim, '/system/realm/federation', { method: 'PUT', token: admin, headers: { 'If-Match': etag }, body: JSON.stringify({ ...settings, name: 'Renamed realm' }) })
    expect((await second.json()).name).toBe('Renamed realm')
    expect((await call(sim, '/system/realm/federation', { token: tokenOf(sim, 'Jonas Weber') })).status).toBe(403)
  })
})
