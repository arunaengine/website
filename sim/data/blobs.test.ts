// Checks simulated version routes through `handle`: copies, pinned bytes, ZIP downloads and datasets.
import { describe, expect, it } from 'vitest'
import { body, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from './testing'

describe('blob copies', () => {
  it('names the copies of a distributed bucket and adds one on request', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Soil microbiome')[1]!
    const token = tokenOf(sim, 'Tom Becker')
    const where = await body(onNode(sim, bucket.nodeSlug, `/data/blobs/locations?bucket=${bucket.name}&path=README.txt`, { token }))
    expect(where.copies.map((copy: any) => copy.origin)).toEqual(['write', 'replicate'])
    const plain = bucketsOf(sim, 'Soil microbiome')[0]!
    const free = sim.state.world.nodes.find((node) => node.slug !== plain.nodeSlug)!
    const asked = await onNode(sim, plain.nodeSlug, '/data/blobs/replicate', { method: 'POST', token, body: JSON.stringify({ bucket: plain.name, path: 'README.txt', node_id: free.id }) })
    expect(asked.status).toBe(202)
    const after = await body(onNode(sim, plain.nodeSlug, `/data/blobs/locations?bucket=${plain.name}&path=README.txt`, { token }))
    expect(after.copies.map((copy: any) => copy.node_id)).toContain(free.id)
  })

  it('streams a pinned range and refuses a locked bucket', async () => {
    const sim = simulation()
    const open = bucketsOf(sim, 'Plant genomics')[1]!
    const token = tokenOf(sim, 'Lena Fischer')
    const head = sim.state.store.head(open, 'README.txt')!
    const part = await onNode(sim, open.nodeSlug, `/data/blobs/content?bucket=${open.name}&key=README.txt&version_id=${head.versionId}`, { token, headers: { Range: 'bytes=0-9' } })
    expect(part.status).toBe(206)
    expect((await part.arrayBuffer()).byteLength).toBe(10)
    const locked = bucketsOf(sim, 'Soil microbiome')[2]!
    const lockedHead = sim.state.store.head(locked, 'README.txt')!
    const refused = await onNode(sim, locked.nodeSlug, `/data/blobs/content?bucket=${locked.name}&key=README.txt&version_id=${lockedHead.versionId}`, { token: tokenOf(sim, 'Tom Becker') })
    expect(refused.status).toBe(423)
  })
})

describe('version origin', () => {
  it('answers a global id on the holding node only', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[1]!
    const token = tokenOf(sim, 'Lena Fischer')
    const head = sim.state.store.head(bucket, 'README.txt')!
    const id = encodeURIComponent(`https://w3id.org/aruna/data/${sim.state.world.realmId}/${head.versionId}`)
    expect((await body(onNode(sim, bucket.nodeSlug, `/data/origin?version=${id}`, { token }))).version_id).toBe(head.versionId)
    // A crate names the file of a version instead, and the node reads that form too.
    const node = sim.state.world.nodes.find((entry) => entry.slug === bucket.nodeSlug)!
    const file = encodeURIComponent(`https://w3id.org/aruna/data/arn:aruna:${sim.state.world.realmId}:${node.id}:s3/${bucket.name}/README.txt@${head.versionId}`)
    expect((await body(onNode(sim, bucket.nodeSlug, `/data/origin?version=${file}`, { token }))).version_id).toBe(head.versionId)
    const other = bucket.nodeSlug === 'n1' ? 'n3' : 'n1'
    expect((await onNode(sim, other, `/data/origin?version=${id}`, { token })).status).toBe(409)
    const crate = await onNode(sim, bucket.nodeSlug, `/data/provenance/crate?version=${id}`, { token })
    expect(crate.headers.get('Content-Type')).toBe('application/zip')
    expect(new Uint8Array(await crate.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]))
  })
})

describe('archive links', () => {
  it('downloads a selection once with its ticket', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[1]!
    const token = tokenOf(sim, 'Lena Fischer')
    const link = await body(onNode(sim, bucket.nodeSlug, '/data/archives/links', { method: 'POST', token, body: JSON.stringify({ entries: [{ bucket: bucket.name, prefix: 'metadata/' }] }) }))
    const url = `http://127.0.0.1:5173${link.path}`
    const first = await sim.handle(new Request(url))
    expect(first.status).toBe(200)
    const bytes = new Uint8Array(await first.arrayBuffer())
    expect(new TextDecoder().decode(bytes)).toContain(`${bucket.name}/metadata/samples.csv`)
    expect((await sim.handle(new Request(url))).status).toBe(404)
  })
})

describe('bucket datasets', () => {
  it('creates and links a dataset that describes a bucket', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[1]!
    const path = `/data/buckets/${bucket.name}/dataset`
    const request = JSON.stringify({ title: 'Plant images', description: 'Leaf images of the 2026 trial.', identifiers: [], public: false })
    expect((await onNode(sim, bucket.nodeSlug, path, { method: 'POST', token: tokenOf(sim, 'Lena Fischer'), body: request })).status).toBe(403)
    const created = await onNode(sim, bucket.nodeSlug, path, { method: 'POST', token: tokenOf(sim, 'Jonas Weber'), body: request })
    expect(created.status).toBe(201)
    const { dataset } = await created.json()
    const metadata = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/metadata`, { token: tokenOf(sim, 'Lena Fischer') }))
    expect(metadata).toMatchObject({ metadata: { dataset }, description: { title: 'Plant images' } })
    expect((await onNode(sim, bucket.nodeSlug, path, { method: 'POST', token: tokenOf(sim, 'Jonas Weber'), body: request })).status).toBe(409)
  })
})
