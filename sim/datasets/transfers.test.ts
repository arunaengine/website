// Checks RO-Crate exports and imports through `handle`, followed under `/compute/jobs`.
import { describe, expect, it } from 'vitest'
import { createSimulation } from '../node'
import { zipArchive, zipEntries } from '../data/zip'
import { body, call, groupId, tokenOf } from './testing'

function clocked() {
  const clock = { now: Date.UTC(2026, 10, 28, 12, 0, 0) }
  return { sim: createSimulation({ seed: 7, now: () => clock.now, wait: async () => undefined }), clock }
}

describe('RO-Crate export', () => {
  it('gives a downloadable crate once the job finished', async () => {
    const { sim, clock } = clocked()
    const token = tokenOf(sim, 'Lena Fischer')
    const [document] = (await body(call(sim, '/metadata?limit=1', { token }))).documents
    const submitted = await call(sim, `/metadata/${document.document_id}/rocrate/exports`, { method: 'POST', token, body: JSON.stringify({ idempotency_key: 'export-1' }) })
    expect(submitted.status).toBe(202)
    const job = await submitted.json()
    expect((await call(sim, `/compute/jobs/${job.job_id}/artifacts/rocrate`, { token })).status).toBe(404)
    clock.now += 10_000
    const status = await body(call(sim, `/compute/jobs/${job.job_id}`, { token }))
    expect(status).toMatchObject({ kind: 'export_rocrate', state: 'succeeded' })
    const artifact = await call(sim, `/compute/jobs/${job.job_id}/artifacts/rocrate`, { token })
    expect(artifact.headers.get('Content-Disposition')).toContain('.zip')
    const entries = await zipEntries(new Uint8Array(await artifact.arrayBuffer()))
    expect(entries.map((entry) => entry.name)).toContain('ro-crate-metadata.json')
    expect(status.result.artifact.size).toBeGreaterThan(0)
    const report = await body(call(sim, `/compute/jobs/${job.job_id}/report`, { token }))
    expect(report.report_digest).toBe(status.result.report_digest)
    const again = await body(call(sim, `/metadata/${document.document_id}/rocrate/exports`, { method: 'POST', token, body: JSON.stringify({ idempotency_key: 'export-1' }) }))
    expect(again).toMatchObject({ job_id: job.job_id, created: false })
    expect((await call(sim, `/compute/jobs/${job.job_id}/artifacts/rocrate`, { token: tokenOf(sim, 'Tom Becker') })).status).toBe(404)
  })
})

describe('RO-Crate import', () => {
  it('writes the files and creates the dataset', async () => {
    const { sim, clock } = clocked()
    const token = tokenOf(sim, 'Lena Fischer')
    const plant = groupId(sim, 'Plant genomics')
    const bucket = sim.state.world.buckets.find((entry) => entry.groupId === plant && entry.nodeSlug === 'n1')!
    const crate = {
      '@context': 'https://w3id.org/ro/crate/1.1/context',
      '@graph': [
        { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' }, conformsTo: { '@id': 'https://w3id.org/ro/crate/1.1' } },
        { '@id': './', '@type': 'Dataset', name: 'Imported leaves', description: 'From a lab notebook.', datePublished: '2026-11-20', license: { '@id': 'https://spdx.org/licenses/CC-BY-4.0' }, hasPart: [{ '@id': 'data/leaf.csv' }] },
        { '@id': 'data/leaf.csv', '@type': 'File', name: 'leaf.csv' },
      ],
    }
    const encoder = new TextEncoder()
    const archive = zipArchive([
      { name: 'notebook/ro-crate-metadata.json', body: encoder.encode(JSON.stringify(crate)) },
      { name: 'notebook/data/leaf.csv', body: encoder.encode('leaf,area\n1,4.2\n') },
      { name: 'notebook/extra.txt', body: encoder.encode('not listed') },
    ])
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/vnd.eln+zip' }
    const upload = await sim.handle(new Request('http://127.0.0.1:5173/api/v1/metadata/rocrate/uploads', { method: 'POST', headers, body: archive }))
    expect(upload.status).toBe(201)
    const { upload_id: uploadId } = await upload.json()
    const request = { source: { kind: 'upload', upload_id: uploadId }, target: { bucket: bucket.name, prefix: 'imported/' }, metadata: { group_id: plant, path: 'datasets/imported-leaves', public: false } }
    const submitted = await body(call(sim, '/metadata/rocrate/imports', { method: 'POST', token, body: JSON.stringify(request) }))
    expect((await call(sim, '/metadata/rocrate/imports', { method: 'POST', token, body: JSON.stringify(request) })).status).toBe(404)
    clock.now += 10_000
    const status = await body(call(sim, `/compute/jobs/${submitted.job_id}`, { token }))
    expect(status.result).toMatchObject({ entries_total: 2, imported: 1, unlisted: 1, failed: 0 })
    expect(new TextDecoder().decode(sim.state.store.read(sim.state.store.head(bucket, 'imported/data/leaf.csv')!, 0, 100))).toContain('4.2')
    const created = await body(call(sim, `/metadata/${status.result.document_id}/rocrate`, { token }))
    expect(created.rocrate['@graph'].map((entity: any) => entity['@id'])).toContain(`s3://${bucket.name}/imported/data/leaf.csv`)
  })
})
