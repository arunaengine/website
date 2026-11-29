// Checks simulated syncs and the sync quarantine through `handle`: creators, nodes and copies.
import { describe, expect, it } from 'vitest'
import { body, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from './testing'

describe('sync relationships', () => {
  it('lists each side on its own node, for the creator only', async () => {
    const sim = simulation()
    const [source, , , target] = bucketsOf(sim, 'Plant genomics')
    const token = tokenOf(sim, 'Jonas Weber')
    const out = await body(onNode(sim, source!.nodeSlug, `/data/sync/relationships?bucket=${source!.name}&direction=out`, { token }))
    expect(out.outgoing).toEqual([expect.objectContaining({ state: 'enabled', mode: 'once' })])
    expect(out.incoming).toEqual([])
    const mirror = await body(onNode(sim, target!.nodeSlug, `/data/sync/relationships?bucket=${target!.name}`, { token }))
    expect(mirror.incoming.map((sync: any) => sync.id)).toEqual([out.outgoing[0].id])
    const failed = (await body(onNode(sim, 'n2', '/data/sync/relationships?direction=out', { token }))).outgoing.find((sync: any) => sync.state === 'failed')
    expect(failed.status.counters.consecutive_failures).toBe(5)
    expect((await body(onNode(sim, source!.nodeSlug, '/data/sync/relationships', { token: tokenOf(sim, 'Lena Fischer') }))).outgoing).toEqual([])
    expect((await onNode(sim, source!.nodeSlug, `/data/sync/relationships/${out.outgoing[0].id}`, { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(403)
  })

  it('copies the files at once and keeps the sync until reset', async () => {
    const sim = simulation()
    const source = bucketsOf(sim, 'Climate models')[0]!
    const target = bucketsOf(sim, 'Climate models')[1]!
    const token = tokenOf(sim, 'Lena Fischer')
    const request = { source: { bucket: source.name, prefix: 'metadata/' }, target: { node_id: sim.state.node(target.nodeSlug).id, bucket: target.name, prefix: 'copied/' }, mode: 'once', reference_handling: 'materialize' }
    const created = await onNode(sim, source.nodeSlug, '/data/sync/relationships', { method: 'POST', token, body: JSON.stringify(request) })
    expect(created.status).toBe(201)
    const sync = await created.json()
    const copied = sim.state.store.list(target, 'copied/', '', '', 100).objects
    expect(copied.length).toBe(sync.status.counters.versions_synced)
    expect(copied.length).toBeGreaterThan(0)
    expect((await onNode(sim, source.nodeSlug, '/data/sync/relationships', { method: 'POST', token, body: JSON.stringify(request) })).status).toBe(409)
    const run = await body(onNode(sim, source.nodeSlug, `/data/sync/relationships/${sync.id}/run`, { method: 'POST', token }))
    expect(run.queued).toBe(0)
    sim.state.reset()
    expect((await onNode(sim, source.nodeSlug, `/data/sync/relationships/${sync.id}`, { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(404)
  })
})

describe('sync quarantine', () => {
  it('shows the rejected object to realm admins on its node', async () => {
    const sim = simulation()
    const target = bucketsOf(sim, 'Plant genomics')[4]!
    const admin = tokenOf(sim, 'Maria Keller')
    const page = await body(onNode(sim, target.nodeSlug, '/data/sync/quarantine', { token: admin }))
    expect(page.records).toEqual([expect.objectContaining({ family: 'object', acknowledged: false })])
    expect(page.usage.records).toBe(1)
    expect((await onNode(sim, target.nodeSlug, '/data/sync/quarantine', { token: tokenOf(sim, 'Jonas Weber') })).status).toBe(403)
    const id = page.records[0].id
    expect((await body(onNode(sim, target.nodeSlug, `/data/sync/quarantine/${id}`, { token: admin }))).event).toContain(target.name)
    expect((await body(onNode(sim, target.nodeSlug, '/data/sync/quarantine', { method: 'DELETE', token: admin }))).pruned).toBe(0)
    await onNode(sim, target.nodeSlug, `/data/sync/quarantine/${id}/acknowledge`, { method: 'POST', token: admin })
    expect((await body(onNode(sim, target.nodeSlug, '/data/sync/quarantine', { method: 'DELETE', token: admin }))).pruned).toBe(1)
    expect((await onNode(sim, target.nodeSlug, '/data/sync/quarantine?cursor=xyz', { token: admin })).status).toBe(400)
  })
})
