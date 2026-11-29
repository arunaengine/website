// Checks the simulated promotion through `handle`: who may call it, its answers and the restart.
import { describe, expect, it } from 'vitest'
import type { Simulation } from '../node'
import { body, call, simulation, tokenOf } from '../datasets/testing'

const promote = (sim: Simulation, nodeId: string, token: string) => call(sim, `/system/realm/nodes/${nodeId}/promote`, { method: 'POST', token })
const control = (sim: Simulation, action: string, value: string) =>
  sim.handle(new Request('http://127.0.0.1:5173/__sim', { method: 'POST', body: new URLSearchParams({ action, value }) }))
const kindOf = async (sim: Simulation, nodeId: string) =>
  (await body(call(sim, '/system/realm'))).nodes.find((node: { node_id: string }) => node.node_id === nodeId).kind
const capability = async (sim: Simulation, slug: string) =>
  (await body(sim.handle(new Request(`http://127.0.0.1:5173/__sim/nodes/${slug}/api/v1/system/info`)))).node.capabilities

// A server node whose id sorts after the management node's, so the realm accepts it.
function eligible(sim: Simulation) {
  const owner = sim.state.world.nodes.find((node) => node.kind === 'management')!
  return sim.state.world.nodes.find((node) => node.kind === 'server' && node.id > owner.id)!
}

describe('node promotion', () => {
  it('lets only a realm admin promote, and the node acts as one after its restart', async () => {
    const sim = simulation()
    const node = eligible(sim)
    const admin = tokenOf(sim, 'Maria Keller')
    expect((await promote(sim, node.id, tokenOf(sim, 'Jonas Weber'))).status).toBe(403)
    expect((await promote(sim, node.id, tokenOf(sim, 'Lena Fischer'))).status).toBe(403)
    expect((await promote(sim, 'unknown', admin)).status).toBe(404)
    expect((await promote(sim, sim.state.world.nodes[0]!.id, admin)).status).toBe(409)

    const ready = await promote(sim, node.id, admin)
    expect(ready.status).toBe(200)
    expect(await ready.json()).toEqual({ ready: true })
    expect(await kindOf(sim, node.id)).toBe('management')
    expect(await capability(sim, node.slug)).toBe('server')
    await control(sim, 'restart', node.slug)
    expect(await capability(sim, node.slug)).toBe('management')
  })

  it('answers a waiting, lost, refused and deletion-blocked call as the node does', async () => {
    const sim = simulation()
    const node = eligible(sim)
    const admin = tokenOf(sim, 'Maria Keller')

    await control(sim, 'promotion', 'lost')
    const lost = await promote(sim, node.id, admin)
    expect(lost.status).toBe(502)
    expect((await lost.json()).code).toBe('realm_key_uncertain')
    expect(await kindOf(sim, node.id)).toBe('server')

    await control(sim, 'promotion', 'refused')
    expect((await promote(sim, node.id, admin)).status).toBe(503)
    await control(sim, 'promotion', 'deletion')
    const deletion = await promote(sim, node.id, admin)
    expect(deletion.status).toBe(409)
    expect((await deletion.json()).error).toMatch(/group deletion is pending/)

    await control(sim, 'promotion', 'waiting')
    const waiting = await promote(sim, node.id, admin)
    expect(waiting.status).toBe(202)
    expect(await kindOf(sim, node.id)).toBe('management')
    // A restart before the change reached the node keeps it a server node.
    await control(sim, 'restart', node.slug)
    expect(await capability(sim, node.slug)).toBe('server')
    expect(await body(promote(sim, node.id, admin))).toEqual({ ready: true })

    sim.state.reset()
    expect(await kindOf(sim, node.id)).toBe('server')
  })

  it('refuses an offline node and one whose id sorts before the owner', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const node = eligible(sim)
    await control(sim, 'offline', node.slug)
    expect((await promote(sim, node.id, admin)).status).toBe(503)
    expect(await kindOf(sim, node.id)).toBe('server')
    await control(sim, 'offline', '')
    node.id = '0'
    const owner = await promote(sim, node.id, admin)
    expect(owner.status).toBe(409)
    expect((await owner.json()).error).toMatch(/database requests/)
  })
})
