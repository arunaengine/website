// Checks simulated bucket encryption through `handle`: seeds, unlock, holders and the audit.
import { describe, expect, it } from 'vitest'
import type { Simulation } from '../node'
import { body, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from './testing'

describe('bucket encryption', () => {
  it('repeats per seed', async () => {
    const first = simulation(7)
    const again = simulation(7)
    const bucket = bucketsOf(first, 'Plant genomics')[0]!
    const read = (sim: Simulation) => body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/storage/encryption`, { token: tokenOf(sim, 'Lena Fischer') }))
    const answer = await read(first)
    expect(answer.mode).toBe('node_managed')
    expect(await read(again)).toEqual(answer)
  })

  it('shows a bucket waiting for its key', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Soil microbiome')[0]!
    const token = tokenOf(sim, 'Maria Keller')
    const answer = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/storage/encryption`, { token }))
    expect(answer.mode).toBe('vault_locked')
    expect(answer.unlock).toMatchObject({ state: 'locked', lock_reason: 'restart' })
    expect(answer.caller).toEqual({ holder: true, ready_copy: false, admin: true })
    const unlock = await onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/storage/encryption/unlock?bucket_id=${answer.bucket_id}&generation=1`, { method: 'POST', token, body: new Uint8Array(32) })
    expect(unlock.status).toBe(400)
    expect((await unlock.json()).code).toBe('wrong_key')
  })

  it('keeps holder grants until reset', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Soil microbiome')[0]!
    const token = tokenOf(sim, 'Maria Keller')
    const tom = sim.state.world.people.find((person) => person.name === 'Tom Becker')!
    const path = `/data/buckets/${bucket.name}/storage/encryption/holders`
    const granted = await onNode(sim, bucket.nodeSlug, path, { method: 'POST', token, body: JSON.stringify({ user_id: tom.id }) })
    expect(granted.status).toBe(200)
    const listed = await body(onNode(sim, bucket.nodeSlug, path, { token }))
    expect(listed.holders.map((entry: any) => entry.user_id)).toContain(tom.id)
    const memberToken = tokenOf(sim, 'Jonas Weber')
    expect((await onNode(sim, bucket.nodeSlug, path, { method: 'POST', token: memberToken, body: JSON.stringify({ user_id: tom.id }) })).status).toBe(403)
    sim.state.reset()
    const after = await body(onNode(sim, bucket.nodeSlug, path, { token: tokenOf(sim, 'Maria Keller') }))
    expect(after.holders.map((entry: any) => entry.user_id)).not.toContain(tom.id)
  })

  it('pages the key audit', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Soil microbiome')[0]!
    const token = tokenOf(sim, 'Maria Keller')
    const first = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/storage/encryption/audit?limit=1`, { token }))
    expect(first.events).toHaveLength(1)
    const second = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/storage/encryption/audit?limit=1&cursor=${first.next_cursor}`, { token }))
    expect(second.events[0].event_id).not.toBe(first.events[0].event_id)
    expect(second.next_cursor).toBeUndefined()
  })
})
