// Checks a bucket's simulated settings through `handle`: writes, reset, roles and nodes.
import { describe, expect, it } from 'vitest'
import { body, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from './testing'

describe('bucket settings', () => {
  it('keeps compression until reset', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[3]!
    const path = `/data/buckets/${bucket.name}/storage/compression`
    const member = await onNode(sim, bucket.nodeSlug, path, { method: 'PUT', token: tokenOf(sim, 'Lena Fischer'), body: JSON.stringify({ mode: 'zstd', level: 5 }) })
    expect(member.status).toBe(403)
    const admin = tokenOf(sim, 'Jonas Weber')
    expect((await onNode(sim, bucket.nodeSlug, path, { method: 'PUT', token: admin, body: JSON.stringify({ mode: 'zstd', level: 30 }) })).status).toBe(400)
    await onNode(sim, bucket.nodeSlug, path, { method: 'PUT', token: admin, body: JSON.stringify({ mode: 'zstd', level: 5 }) })
    expect(await body(onNode(sim, bucket.nodeSlug, path, { token: admin }))).toEqual({ bucket: bucket.name, mode: 'zstd', level: 5 })
    sim.state.reset()
    expect((await body(onNode(sim, bucket.nodeSlug, path, { token: tokenOf(sim, 'Jonas Weber') }))).mode).toBe('off')
  })

  it('answers only on the holding node', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[0]!
    const other = bucket.nodeSlug === 'n1' ? 'n2' : 'n1'
    const response = await onNode(sim, other, `/data/buckets/${bucket.name}/storage/compression`, { token: tokenOf(sim, 'Lena Fischer') })
    expect(response.status).toBe(404)
    expect(sim.state.misdirected.at(-1)).toMatchObject({ node: other, owner: bucket.nodeSlug })
  })

  it('refuses people outside the group', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[1]!
    const response = await onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/storage/compression`, { token: tokenOf(sim, 'Tom Becker') })
    expect(response.status).toBe(403)
  })

  it('names the members of a distributed bucket', async () => {
    const sim = simulation()
    const [, distributed, ordinary] = bucketsOf(sim, 'Soil microbiome')
    const token = tokenOf(sim, 'Tom Becker')
    const home = await body(onNode(sim, distributed!.nodeSlug, `/data/buckets/${distributed!.name}/distribution`, { token }))
    expect(home.members).toHaveLength(2)
    const replica = sim.state.world.nodes.find((node) => node.id === home.members[1].node_id)!
    expect(await body(onNode(sim, replica.slug, `/data/buckets/${distributed!.name}/distribution`, { token }))).toEqual(home)
    expect((await onNode(sim, ordinary!.nodeSlug, `/data/buckets/${ordinary!.name}/distribution`, { token })).status).toBe(404)
  })

  it('describes a database bucket by its dataset', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[2]!
    const answer = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/metadata`, { token: tokenOf(sim, 'Lena Fischer') }))
    expect(answer.metadata).toMatchObject({ database: true })
    expect(answer.metadata.dataset).toMatch(/^[0-9A-Z]{26}$/)
    expect(answer.description.title).toBeTruthy()
  })
})
