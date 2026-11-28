// Checks versions, Profile validation, search, counts, backlinks and repositories of the datasets area.
import { describe, expect, it } from 'vitest'
import { body, call, documentNamed, groupId, simulation, tokenOf } from './testing'

const WHEAT = 'Wheat drought response RNA-seq'

describe('versions', () => {
  it('lists newest first', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, token, WHEAT)
    const all = await body(call(sim, `/metadata/${item.document_id}/versions?branch=main`, { token }))
    expect(all.versions).toHaveLength(3)
    expect(all.versions[0].message).toContain('add')
    expect(all.versions[2].message).toBe(`Create ${WHEAT}`)
    expect(all.versions[2].tags).toEqual(['v1.0'])
    const first = await body(call(sim, `/metadata/${item.document_id}/versions?branch=main&limit=2`, { token }))
    const next = await body(call(sim, `/metadata/${item.document_id}/versions?branch=main&limit=2&cursor=${first.next_cursor}`, { token }))
    expect([...first.versions, ...next.versions]).toEqual(all.versions)
    expect(next.next_cursor).toBeNull()
  })

  it('adds one per write', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, token, WHEAT)
    const read = await body(call(sim, `/metadata/${item.document_id}/rocrate`, { token }))
    read.rocrate['@graph'][1].description = 'A new description.'
    const put = await call(sim, `/metadata/${item.document_id}/rocrate`, { method: 'PUT', token, body: JSON.stringify({ rocrate: read.rocrate, message: 'Describe the batches' }) })
    expect(put.status).toBe(200)
    const versions = await body(call(sim, `/metadata/${item.document_id}/versions?branch=main`, { token }))
    expect(versions.versions).toHaveLength(4)
    expect(versions.versions[0].message).toBe('Describe the batches')
    const comparison = await body(call(sim, `/metadata/${item.document_id}/compare?to=${versions.versions[0].version}`, { token }))
    expect(comparison.entities).toEqual([{ id: './', label: WHEAT, change: 'changed', properties: [expect.objectContaining({ name: 'description', after: ['A new description.'] })] }])
    const old = await body(call(sim, `/metadata/${item.document_id}/versions/${versions.versions[1].version}/rocrate`, { token }))
    expect(old.rocrate['@graph'][1].description).not.toBe('A new description.')
  })

  it('merges a draft', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, token, WHEAT)
    const head = (await body(call(sim, `/metadata/${item.document_id}/versions?branch=main&limit=1`, { token }))).versions[0].version
    expect((await call(sim, `/metadata/${item.document_id}/branches`, { method: 'POST', token, body: JSON.stringify({ name: 'draft', from: head }) })).status).toBe(201)
    const crate = (await body(call(sim, `/metadata/${item.document_id}/versions/${head}/rocrate`, { token }))).rocrate
    crate['@graph'][1].name = 'Wheat drought draft'
    expect((await call(sim, `/metadata/${item.document_id}/branches/draft/rocrate`, { method: 'PUT', token, body: JSON.stringify({ rocrate: crate }) })).status).toBe(200)
    const live = await body(call(sim, `/metadata/${item.document_id}/rocrate`, { token }))
    expect(live.rocrate['@graph'][1].name).toBe(WHEAT)
    const merged = await body(call(sim, `/metadata/${item.document_id}/branches/draft/merge`, { method: 'POST', token, body: JSON.stringify({ into: 'main' }), headers: { 'If-Match': `"${head}"` } }))
    expect(merged.fast_forward).toBe(true)
    const after = await body(call(sim, `/metadata/${item.document_id}/rocrate`, { token }))
    expect(after.rocrate['@graph'][1].name).toBe('Wheat drought draft')
    expect((await call(sim, `/metadata/${item.document_id}/branches/main`, { method: 'DELETE', token })).status).toBe(400)
  })

  it('needs a session', async () => {
    const sim = simulation()
    const anonymous = await body(call(sim, '/metadata?limit=100'))
    expect((await call(sim, `/metadata/${anonymous.documents[0].document_id}/versions?branch=main`)).status).toBe(401)
  })
})

describe('validation', () => {
  it('reports the invalid example', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, token, 'Greenhouse batch 3 notes')
    const status = await body(call(sim, `/metadata/${item.document_id}/profile/validation`, { token }))
    expect(status.state).toBe('invalid')
    expect(status.findings.map((finding: any) => finding.path)).toEqual(['http://schema.org/keywords', 'http://schema.org/author'])
    const valid = await documentNamed(sim, token, WHEAT)
    expect((await body(call(sim, `/metadata/${valid.document_id}/profile/validation`, { token }))).state).toBe('valid')
    const run = await documentNamed(sim, token, 'Read quality check of batch 1')
    expect((await body(call(sim, `/metadata/${run.document_id}/profile/validation`, { token }))).profile_revision).toBe('builtin')
  })

  it('refuses an invalid write', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, token, WHEAT)
    const read = await body(call(sim, `/metadata/${item.document_id}/rocrate`, { token }))
    delete read.rocrate['@graph'][1].license
    const refused = await call(sim, `/metadata/${item.document_id}/rocrate`, { method: 'PUT', token, body: JSON.stringify({ rocrate: read.rocrate }) })
    expect(refused.status).toBe(400)
    expect((await refused.json()).findings[0].path).toBe('http://schema.org/license')
    const preview = await body(call(sim, '/metadata/profile/validation/preview', { method: 'POST', token, body: JSON.stringify({ rocrate: read.rocrate, group_id: groupId(sim, 'Plant genomics') }) }))
    expect(preview).toMatchObject({ accepted: false, state: 'invalid' })
    const foreign = await body(call(sim, '/metadata/profile/validation/preview', { method: 'POST', token, body: JSON.stringify({ rocrate: read.rocrate }) }))
    expect(foreign.findings[0].code).toBe('profile_not_registered')
  })
})

describe('search and counts', () => {
  it('finds readable datasets', async () => {
    const sim = simulation()
    const lena = await body(call(sim, '/metadata/search?q=wheat', { token: tokenOf(sim, 'Lena Fischer') }))
    expect(lena.hits[0].title).toBe(WHEAT)
    const tom = await body(call(sim, '/metadata/search?q=wheat', { token: tokenOf(sim, 'Tom Becker') }))
    expect(tom.hits).toEqual([])
    const unified = await body(call(sim, '/search?q=soil&types=documents', { token: tokenOf(sim, 'Tom Becker') }))
    expect(unified.documents.nodes_failed).toBe(0)
    expect(unified.documents.hits.map((hit: any) => hit.title)).toContain('Soil carbon reference set')
    expect((await call(sim, '/metadata/search', { token: tokenOf(sim, 'Tom Becker') })).status).toBe(400)
  })

  it('counts by purpose', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const usage = await body(call(sim, `/access/groups/${groupId(sim, 'Plant genomics')}/usage`, { token }))
    expect(usage).toMatchObject({ dataset_count: 4, profile_count: 1, process_run_count: 2 })
    const realm = await body(call(sim, '/system/realm'))
    expect(realm.public_overview.live_datasets).toBe(12)
    await call(sim, `/metadata/${(await documentNamed(sim, token, WHEAT)).document_id}`, { method: 'DELETE', token })
    expect((await body(call(sim, '/system/realm'))).public_overview.live_datasets).toBe(11)
  })
})

describe('backlinks and audit', () => {
  it('names referencing datasets', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const crate = (await body(call(sim, `/metadata/${(await documentNamed(sim, token, WHEAT)).document_id}/rocrate`, { token }))).rocrate
    const file = crate['@graph'].find((entity: any) => entity['@type'] === 'File')
    const [, bucket, key] = /^s3:\/\/([^/]+)\/(.+)$/.exec(file['@id'])!
    const answer = await body(call(sim, '/metadata/references/preflight', { method: 'POST', token, body: JSON.stringify({ target: { kind: 'bucket_prefix', bucket, prefix: key } }) }))
    expect(answer.targets[0].visible_references.map((entry: any) => entry.title)).toContain(WHEAT)
    expect(answer.complete).toBe(true)
    const outsider = await call(sim, '/metadata/references/preflight', { method: 'POST', token: tokenOf(sim, 'Tom Becker'), body: JSON.stringify({ target: { kind: 'bucket_prefix', bucket, prefix: key } }) })
    expect(outsider.status).toBe(403)
  })

  it('limits audit to admins', async () => {
    const sim = simulation()
    const plant = groupId(sim, 'Plant genomics')
    expect((await call(sim, `/metadata/audit?group_id=${plant}`, { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(403)
    const page = await body(call(sim, `/metadata/audit?group_id=${plant}`, { token: tokenOf(sim, 'Jonas Weber') }))
    expect(page.records[0].operation).toBe('create')
    expect(page.partial).toBe(false)
  })
})

describe('repositories', () => {
  it('keeps connectors', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const plant = groupId(sim, 'Plant genomics')
    expect(await body(call(sim, `/metadata/groups/${plant}/repositories`, { token }))).toEqual({ connectors: [] })
    expect((await call(sim, `/metadata/groups/${plant}/repositories`, { method: 'POST', token, body: JSON.stringify({ name: 'Zenodo', kind: 'invenio', endpoint: 'http://zenodo.org/api/' }) })).status).toBe(400)
    const connector = await body(call(sim, `/metadata/groups/${plant}/repositories`, { method: 'POST', token, body: JSON.stringify({ name: 'Zenodo', kind: 'invenio', endpoint: 'https://zenodo.org/api/' }) }))
    const item = await documentNamed(sim, token, WHEAT)
    const check = await body(call(sim, `/metadata/${item.document_id}/repository/check`, { method: 'POST', token, body: JSON.stringify({ group_id: plant, connector_id: connector.connector_id }) }))
    expect(check.ready).toBe(true)
    const link = await call(sim, `/metadata/${item.document_id}/repository/links`, { method: 'POST', token, body: JSON.stringify({ group_id: plant, connector_id: connector.connector_id, access_token: 'x' }) })
    expect(link.status).toBe(503)
    sim.state.reset()
    expect(await body(call(sim, `/metadata/groups/${plant}/repositories`, { token }))).toEqual({ connectors: [] })
  })

  it('reports minted identifiers', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, token, WHEAT)
    const [view] = await body(call(sim, `/metadata/${item.document_id}/pids`, { token }))
    expect(view).toMatchObject({ provider: 'w3id', state: 'active', value: item.graph_iri })
    expect((await call(sim, `/metadata/${item.document_id}/pids`)).status).toBe(404)
  })
})

describe('sparql', () => {
  it('answers select and ask', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, token, WHEAT)
    const query = 'SELECT ?file ?name WHERE { ?file a <http://schema.org/File> ; <http://schema.org/name> ?name . } ORDER BY ?name LIMIT 2'
    const rows = await body(call(sim, `/metadata/${item.document_id}/sparql/query`, { method: 'POST', token, body: JSON.stringify({ query }) }))
    expect(rows).toMatchObject({ kind: 'Solutions', complete: true })
    expect(rows.value).toHaveLength(2)
    expect(rows.value[0].name <= rows.value[1].name).toBe(true)
    const ask = await body(call(sim, '/metadata/sparql/query', { method: 'POST', token, body: JSON.stringify({ query: `ASK { ?d <http://schema.org/name> "${WHEAT}" }` }) }))
    expect(ask.value).toBe(true)
    const hidden = await body(call(sim, '/metadata/sparql/query', { method: 'POST', token: tokenOf(sim, 'Tom Becker'), body: JSON.stringify({ query: `ASK { ?d <http://schema.org/name> "${WHEAT}" }` }) }))
    expect(hidden.value).toBe(false)
    expect((await call(sim, '/metadata/sparql/query', { method: 'POST', token, body: JSON.stringify({ query: 'CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }' }) })).status).toBe(400)
  })
})
