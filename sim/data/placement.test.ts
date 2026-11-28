// Checks simulated placement rules through `handle`: policies, bucket defaults, runs and coverage.
import { describe, expect, it } from 'vitest'
import { body, groupId, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from './testing'

describe('placement policies', () => {
  it('lists the realm rules and the group own ones', async () => {
    const sim = simulation()
    const plant = groupId(sim, 'Plant genomics')
    const forGroup = await body(onNode(sim, 'n1', `/data/placement/policies?group_id=${plant}`, { token: tokenOf(sim, 'Lena Fischer') }))
    expect(forGroup.policies.map((policy: any) => policy.owner_group_id).sort()).toEqual([null, plant].sort())
    expect((await onNode(sim, 'n1', '/data/placement/policies', { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(403)
    const soil = await body(onNode(sim, 'n1', `/data/placement/policies?group_id=${groupId(sim, 'Soil microbiome')}`, { token: tokenOf(sim, 'Tom Becker') }))
    expect(soil.policies).toHaveLength(1)
  })

  it('keeps a new policy until reset', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Maria Keller')
    const created = await body(onNode(sim, 'n1', '/data/placement/policies', { method: 'POST', token, body: JSON.stringify({ name: 'Only Giessen', allowed: [{ location: 'Giessen', labels: [] }] }) }))
    const read = await onNode(sim, 'n1', `/data/placement/policies/${created.policy_id}?digest=${created.digest}`, { token: tokenOf(sim, 'Tom Becker') })
    expect((await read.json()).name).toBe('Only Giessen')
    expect((await onNode(sim, 'n1', `/data/placement/policies/${created.policy_id}?digest=${'0'.repeat(64)}`, { token })).status).toBe(404)
    sim.state.reset()
    expect((await onNode(sim, 'n1', `/data/placement/policies/${created.policy_id}?digest=${created.digest}`, { token })).status).toBe(404)
  })

  it('refuses a group rule from a member', async () => {
    const sim = simulation()
    const response = await onNode(sim, 'n1', '/data/placement/policies', { method: 'POST', token: tokenOf(sim, 'Lena Fischer'), body: JSON.stringify({ name: 'Mine', allowed: [{ location: 'Giessen', labels: [] }], owner_group_id: groupId(sim, 'Plant genomics') }) })
    expect(response.status).toBe(403)
  })
})

describe('bucket placement', () => {
  it('applies the default and counts coverage', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[0]!
    const path = `/data/buckets/${bucket.name}/placement`
    const placement = await body(onNode(sim, bucket.nodeSlug, path, { token: tokenOf(sim, 'Lena Fischer') }))
    expect(placement).toMatchObject({ generation: 1 })
    expect(placement.policies[0].name).toBe('Plant genomics on two sites')
    const admin = tokenOf(sim, 'Maria Keller')
    const before = await body(onNode(sim, bucket.nodeSlug, `${path}/coverage?limit=2`, { token: admin }))
    expect(before.observed).toBeGreaterThan(2)
    expect(before.gaps).toHaveLength(2)
    expect(before.cursor).toBeTruthy()
    expect((await onNode(sim, bucket.nodeSlug, `${path}/coverage`, { token: tokenOf(sim, 'Jonas Weber') })).status).toBe(403)
    const run = await body(onNode(sim, bucket.nodeSlug, `${path}/runs`, { method: 'POST', token: tokenOf(sim, 'Jonas Weber'), body: JSON.stringify({ operation_id: 'walk' }) }))
    expect(run).toMatchObject({ status: 'completed', minted: before.observed, covered: 0 })
    const after = await body(onNode(sim, bucket.nodeSlug, `${path}/coverage`, { token: admin }))
    expect(after.gaps).toEqual([])
  })

  it('answers on each member node of a distributed bucket', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Soil microbiome')[1]!
    const token = tokenOf(sim, 'Tom Becker')
    const set = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/distribution`, { token }))
    const replica = sim.state.world.nodes.find((node) => node.id === set.members[1].node_id)!
    expect((await onNode(sim, replica.slug, `/data/buckets/${bucket.name}/placement`, { token })).status).toBe(200)
    expect(sim.state.misdirected).toEqual([])
  })

  it('changes the default with its generation', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[1]!
    const path = `/data/buckets/${bucket.name}/placement`
    const admin = tokenOf(sim, 'Jonas Weber')
    const listed = await body(onNode(sim, 'n1', `/data/placement/policies?group_id=${bucket.groupId}`, { token: admin }))
    const refs = listed.policies.map((policy: any) => ({ policy_id: policy.policy_id, digest: policy.digest }))
    expect((await onNode(sim, bucket.nodeSlug, path, { method: 'PUT', token: tokenOf(sim, 'Lena Fischer'), body: JSON.stringify({ policies: refs }) })).status).toBe(403)
    expect((await onNode(sim, bucket.nodeSlug, path, { method: 'PUT', token: admin, body: JSON.stringify({ policies: refs, expected_generation: 4 }) })).status).toBe(409)
    const stored = await body(onNode(sim, bucket.nodeSlug, path, { method: 'PUT', token: admin, body: JSON.stringify({ policies: refs, expected_generation: 0 }) }))
    expect(stored).toMatchObject({ generation: 1 })
    expect(stored.policies).toHaveLength(2)
    const foreign = bucketsOf(sim, 'Soil microbiome')[1]!
    const refused = await onNode(sim, foreign.nodeSlug, `/data/buckets/${foreign.name}/placement`, { method: 'PUT', token: tokenOf(sim, 'Maria Keller'), body: JSON.stringify({ policies: refs }) })
    expect(refused.status).toBe(400)
  })
})
