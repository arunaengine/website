// Checks a group's simulated storage through `handle`: roles, nodes, local probes and links.
import { describe, expect, it } from 'vitest'
import { body, groupId, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from './testing'

describe('group storage', () => {
  it('lists the storage of the holding node to admins only', async () => {
    const sim = simulation()
    const soil = groupId(sim, 'Soil microbiome')
    const stored = bucketsOf(sim, 'Soil microbiome')[0]!
    const admin = tokenOf(sim, 'Maria Keller')
    const here = await body(onNode(sim, stored.nodeSlug, `/data/groups/${soil}/storage/backends`, { token: admin }))
    expect(here.backends.map((backend: any) => backend.name)).toEqual(['Soil lab storage'])
    const other = stored.nodeSlug === 'n1' ? 'n2' : 'n1'
    expect((await body(onNode(sim, other, `/data/groups/${soil}/storage/backends`, { token: admin }))).backends).toEqual([])
    expect((await onNode(sim, stored.nodeSlug, `/data/groups/${soil}/storage/backends`, { token: tokenOf(sim, 'Tom Becker') })).status).toBe(403)
    const buckets = await body(onNode(sim, stored.nodeSlug, `/data/groups/${soil}/storage/buckets`, { token: admin }))
    expect(buckets.buckets.find((entry: any) => entry.bucket === stored.name).backend_id).toBe(here.backends[0].backend_id)
  })

  it('refuses a remote storage it cannot probe', async () => {
    const sim = simulation()
    const response = await onNode(sim, 'n1', `/data/groups/${groupId(sim, 'Imaging core')}/storage/backends`, {
      method: 'POST',
      token: tokenOf(sim, 'Maria Keller'),
      body: JSON.stringify({ name: 'Lab S3', kind: 's3', public_config: { endpoint: 'https://s3.example.org' }, secret_config: { access_key_id: 'a', secret_access_key: 'b' } }),
    })
    expect(response.status).toBe(400)
  })

  it('keeps a local folder storage and a link until reset', async () => {
    const sim = simulation()
    const group = groupId(sim, 'Imaging core')
    const bucket = bucketsOf(sim, 'Imaging core').find((entry) => entry.nodeSlug === 'n1')!
    const token = tokenOf(sim, 'Maria Keller')
    const created = await body(onNode(sim, 'n1', `/data/groups/${group}/storage/backends`, { method: 'POST', token, body: JSON.stringify({ name: 'Microscope share', kind: 'fs', public_config: { root: 'instrument-share', folder: 'scope-2/' }, secret_config: {} }) }))
    expect(created).toMatchObject({ kind: 'fs', disabled: false })
    const link = await onNode(sim, 'n1', `/data/groups/${group}/storage/imports`, { method: 'POST', token, body: JSON.stringify({ backend_id: created.backend_id, backend_prefix: 'scope-2/', bucket: bucket.name, key_prefix: 'scope/' }) })
    expect(link.status).toBe(201)
    const { import_id: importId } = await link.json()
    const run = await body(onNode(sim, 'n1', `/data/groups/${group}/storage/imports/${importId}/run`, { method: 'POST', token }))
    const after = await body(onNode(sim, 'n1', `/data/groups/${group}/storage/imports/${importId}`, { token }))
    expect(after.last_run).toMatchObject({ job_id: run.job_id, state: 'succeeded' })
    const sources = await body(onNode(sim, 'n1', `/data/buckets/${bucket.name}/sources`, { token }))
    expect(sources.sources).toEqual([expect.objectContaining({ kind: 'storage', import_id: importId })])
    expect((await onNode(sim, 'n1', `/data/groups/${group}/storage/backends/${created.backend_id}`, { method: 'DELETE', token })).status).toBe(409)
    sim.state.reset()
    expect((await body(onNode(sim, 'n1', `/data/groups/${group}/storage/imports`, { token: tokenOf(sim, 'Maria Keller') }))).imports).toEqual([])
  })

  it('stores the group default storage per node', async () => {
    const sim = simulation()
    const soil = groupId(sim, 'Soil microbiome')
    const stored = bucketsOf(sim, 'Soil microbiome')[0]!
    const token = tokenOf(sim, 'Maria Keller')
    const [backend] = (await body(onNode(sim, stored.nodeSlug, `/data/groups/${soil}/storage/backends`, { token }))).backends
    const path = `/data/groups/${soil}/storage/routing`
    const saved = await body(onNode(sim, stored.nodeSlug, path, { method: 'PUT', token, body: JSON.stringify({ default_target: { backend_id: backend.backend_id } }) }))
    expect(saved.default_target).toEqual({ backend_id: backend.backend_id })
    const other = stored.nodeSlug === 'n1' ? 'n2' : 'n1'
    expect((await body(onNode(sim, other, path, { token }))).default_target).toBeNull()
    expect((await onNode(sim, other, path, { method: 'PUT', token, body: JSON.stringify({ default_target: { backend_id: backend.backend_id } }) })).status).toBe(400)
  })
})
