// Checks simulated file routes through `handle`: linked datasets, sources, releases and text writes.
import { describe, expect, it } from 'vitest'
import { body, call, groupId, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from './testing'

describe('linked datasets', () => {
  it('finds the datasets that link a folder', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[0]!
    const token = tokenOf(sim, 'Lena Fischer')
    const part = `s3://${bucket.name}/raw/`
    const rocrate = {
      '@context': 'https://w3id.org/ro/crate/1.1/context',
      '@graph': [
        { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' }, conformsTo: { '@id': 'https://w3id.org/ro/crate/1.1' } },
        { '@id': './', '@type': 'Dataset', name: 'Raw reads', description: 'Linked folder', datePublished: '2026-11-01', license: { '@id': 'https://spdx.org/licenses/CC-BY-4.0' }, hasPart: [{ '@id': part }] },
        { '@id': part, '@type': 'Dataset', name: 'raw' },
      ],
    }
    const before = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/datasets?prefix=raw/`, { token }))
    const created = await call(sim, '/metadata', { method: 'POST', token, body: JSON.stringify({ group_id: groupId(sim, 'Plant genomics'), path: 'datasets/raw-reads', rocrate }) })
    expect(created.status).toBe(201)
    const folder = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/datasets?prefix=raw/`, { token }))
    expect(folder.documents).toHaveLength(before.documents.length + 1)
    expect(folder.documents.map((document: any) => document.title)).toContain('Raw reads')
    const file = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/datasets?key=raw/sample.fastq&parts_only=true`, { token }))
    expect(file.documents).toHaveLength(folder.documents.length)
    const root = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/datasets?prefix=`, { token }))
    expect(root.documents).toEqual([])
    expect((await onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/datasets`, { token })).status).toBe(400)
  })
})

describe('incoming paths', () => {
  it('names syncs and storage links', async () => {
    const sim = simulation()
    const target = bucketsOf(sim, 'Plant genomics')[3]!
    const synced = await body(onNode(sim, target.nodeSlug, `/data/buckets/${target.name}/sources`, { token: tokenOf(sim, 'Lena Fischer') }))
    expect(synced.sources).toEqual([expect.objectContaining({ kind: 'sync', mode: 'once' })])
    const linked = bucketsOf(sim, 'Soil microbiome')[2]!
    const stored = await body(onNode(sim, linked.nodeSlug, `/data/buckets/${linked.name}/sources`, { token: tokenOf(sim, 'Tom Becker') }))
    expect(stored.sources).toEqual([expect.objectContaining({ kind: 'storage', key_prefix: 'raw/' })])
  })
})

describe('releases', () => {
  it('publishes and pages a release until reset', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[0]!
    const path = `/data/buckets/${bucket.name}/releases`
    const reader = tokenOf(sim, 'Tom Becker')
    const seeded = await body(onNode(sim, bucket.nodeSlug, path, { token: reader }))
    expect(seeded.releases.map((release: any) => release.label)).toEqual(['v1.0'])
    const request = { key: 'releases/v2.json', label: 'v2', prefix: 'metadata/', upstream: [], preparation: [] }
    expect((await onNode(sim, bucket.nodeSlug, path, { method: 'POST', token: tokenOf(sim, 'Lena Fischer'), body: JSON.stringify(request) })).status).toBe(403)
    const published = await body(onNode(sim, bucket.nodeSlug, path, { method: 'POST', token: tokenOf(sim, 'Jonas Weber'), body: JSON.stringify(request) }))
    expect(published).toMatchObject({ key: 'releases/v2.json', replayed: false })
    const files = await body(onNode(sim, bucket.nodeSlug, `${path}/${published.version_id}/files?key=releases/v2.json&limit=1`, { token: tokenOf(sim, 'Lena Fischer') }))
    expect(files.files).toHaveLength(1)
    expect(files.files[0].key.startsWith('metadata/')).toBe(true)
    sim.state.reset()
    const after = await body(onNode(sim, bucket.nodeSlug, path, { token: tokenOf(sim, 'Tom Becker') }))
    expect(after.releases.map((release: any) => release.label)).toEqual(['v1.0'])
  })
})

describe('text writes', () => {
  it('stores a text file and lists it', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[1]!
    const token = tokenOf(sim, 'Lena Fischer')
    const written = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/objects/text`, { method: 'POST', token, body: JSON.stringify({ key: 'notes/today.md', text: '# Notes', content_type: 'text/markdown' }) }))
    expect(written).toMatchObject({ key: 'notes/today.md', size: 7, content_type: 'text/markdown' })
    const listed = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/objects?prefix=notes/`, { token }))
    expect(listed.objects.map((entry: any) => entry.version_id)).toEqual([written.version_id])
    const large = await onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/objects/text`, { method: 'POST', token, body: JSON.stringify({ key: 'big.txt', text: 'x'.repeat(1024 * 1024 + 1) }) })
    expect(large.status).toBe(413)
  })

  it('pages the object listing', async () => {
    const sim = simulation()
    const bucket = bucketsOf(sim, 'Plant genomics')[1]!
    const token = tokenOf(sim, 'Lena Fischer')
    const first = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/objects?limit=2`, { token }))
    expect(first.objects).toHaveLength(2)
    const second = await body(onNode(sim, bucket.nodeSlug, `/data/buckets/${bucket.name}/objects?limit=2&cursor=${encodeURIComponent(first.next_cursor)}`, { token }))
    expect(second.objects[0].key > first.objects[1].key).toBe(true)
  })
})

describe('identifier rules', () => {
  it('finds an identifier in a key', async () => {
    const sim = simulation()
    const rule = { name: 'BioSample', pattern: '(?P<id>SAMN\\d+)', target: 'key', url_template: 'https://www.ncbi.nlm.nih.gov/biosample/{id}' }
    const found = await body(call(sim, '/data/identifier-rules/test', { method: 'POST', token: tokenOf(sim, 'Lena Fischer'), body: JSON.stringify({ parser: { rules: [rule] }, key: 'raw/SAMN0042.fastq' }) }))
    expect(found.identifiers).toEqual([{ name: 'BioSample', value: 'SAMN0042', url: 'https://www.ncbi.nlm.nih.gov/biosample/SAMN0042', target: 'key' }])
  })
})
