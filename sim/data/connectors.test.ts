// Checks simulated connectors and distributed sets through `handle`: roles, nodes and changes.
import { describe, expect, it } from 'vitest'
import { body, groupId, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from './testing'

describe('connectors', () => {
  it('registers a source and reports it unreachable', async () => {
    const sim = simulation()
    const group = groupId(sim, 'Plant genomics')
    const token = tokenOf(sim, 'Lena Fischer')
    const path = `/data/groups/${group}/connectors`
    expect((await onNode(sim, 'n2', path, { method: 'POST', token, body: JSON.stringify({ name: 'FTP', kind: 'ftp', public_config: {} }) })).status).toBe(400)
    const created = await body(onNode(sim, 'n2', path, { method: 'POST', token, body: JSON.stringify({ name: 'Sequencer', kind: 'http', public_config: { endpoint: 'https://seq.example.org' } }) }))
    expect(created).toMatchObject({ name: 'Sequencer', has_secret_config: false })
    const elsewhere = (await body(onNode(sim, 'n1', path, { token }))).connectors
    expect(elsewhere.map((entry: any) => entry.connector_id)).not.toContain(created.connector_id)
    expect(await body(onNode(sim, 'n2', `${path}/${created.connector_id}/check`, { method: 'POST', token }))).toEqual({ ok: false, error: 'connector is unreachable' })
    expect((await onNode(sim, 'n2', `${path}/${created.connector_id}/entries?path=`, { token })).status).toBe(502)
    expect((await onNode(sim, 'n2', path, { token: tokenOf(sim, 'Tom Becker') })).status).toBe(403)
    sim.state.reset()
    expect((await body(onNode(sim, 'n2', path, { token: tokenOf(sim, 'Lena Fischer') }))).connectors).toEqual([])
  })
})

describe('distributed sets', () => {
  it('advances the revision on every change', async () => {
    const sim = simulation()
    const soil = groupId(sim, 'Soil microbiome')
    const bucket = bucketsOf(sim, 'Soil microbiome')[1]!
    const token = tokenOf(sim, 'Maria Keller')
    const set = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/distribution`, { token }))
    const path = `/data/groups/${soil}/distributed-buckets/${set.set_id}`
    expect((await onNode(sim, bucket.nodeSlug, `${path}/settings`, { method: 'PUT', token: tokenOf(sim, 'Tom Becker'), body: '{}' })).status).toBe(403)
    const changed = await body(onNode(sim, bucket.nodeSlug, `${path}/settings`, { method: 'PUT', token, body: JSON.stringify({ search_index: true }) }))
    expect(changed.revision).toBe(set.revision + 1)
    expect((await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/distribution`, { token }))).revision).toBe(changed.revision)
    const missing = await onNode(sim, bucket.nodeSlug, `/data/groups/${soil}/distributed-buckets/${'0'.repeat(26)}`, { token })
    expect(missing.status).toBe(404)
  })

  it('creates a replica set on two nodes', async () => {
    const sim = simulation()
    const imaging = groupId(sim, 'Imaging core')
    const [first, second] = sim.state.world.nodes
    const token = tokenOf(sim, 'Maria Keller')
    const created = await onNode(sim, 'n1', `/data/groups/${imaging}/distributed-buckets`, { method: 'POST', token, body: JSON.stringify({ bucket: 'imaging-shared-set', layout: 'replica', nodes: [first!.id, second!.id] }) })
    expect(created.status).toBe(201)
    expect((await created.json()).active).toBe(true)
    const status = await body(onNode(sim, second!.slug, '/data/buckets/imaging-shared-set/distribution', { token }))
    expect(status.members.map((member: any) => member.node_id)).toEqual([first!.id, second!.id])
  })
})
