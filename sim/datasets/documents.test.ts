// Checks the datasets area through `handle`: seeded documents, paging, writes, views and access.
import { describe, expect, it } from 'vitest'
import { createSimulation, type Simulation } from '../node'

const ORIGIN = 'http://127.0.0.1:5173'
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0)

export function simulation(seed = 7): Simulation {
  let tick = 0
  return createSimulation({ seed, now: () => NOW + ++tick * 1000, wait: async () => undefined })
}

export function tokenOf(sim: Simulation, name: string): string {
  return sim.state.issueToken(sim.state.world.people.find((person) => person.name === name)!)
}

export function call(sim: Simulation, path: string, init: RequestInit & { token?: string } = {}) {
  const headers = new Headers(init.headers)
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`)
  if (init.body) headers.set('Content-Type', 'application/json')
  return sim.handle(new Request(`${ORIGIN}/api/v1${path}`, { ...init, headers }))
}

export async function body<T = any>(response: Promise<Response>): Promise<T> {
  return (await response).json() as Promise<T>
}

export function groupId(sim: Simulation, name: string): string {
  return sim.state.world.groups.find((group) => group.name === name)!.id
}

export async function documentNamed(sim: Simulation, token: string, name: string) {
  const list = await body(call(sim, '/metadata?include=summary&limit=100', { token }))
  return list.documents.find((entry: any) => entry.rocrate_summary['@graph'][1].name === name)
}

describe('seeded documents', () => {
  it('repeats per seed', async () => {
    const first = await body(call(simulation(), '/metadata?include=summary&limit=100', { token: tokenOf(simulation(), 'Lena Fischer') }))
    const sim = simulation()
    const again = await body(call(sim, '/metadata?include=summary&limit=100', { token: tokenOf(sim, 'Lena Fischer') }))
    expect(again).toEqual(first)
    const other = simulation(8)
    const third = await body(call(other, '/metadata?limit=100', { token: tokenOf(other, 'Lena Fischer') }))
    expect(third.documents[0].document_id).not.toBe(first.documents[0].document_id)
  })

  it('shows the full crate', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, token, 'Wheat drought response RNA-seq')
    const full = await body(call(sim, `/metadata/${item.document_id}/rocrate?view=full`, { token }))
    const root = full.rocrate['@graph'].find((entity: any) => entity['@id'] === item.graph_iri)
    expect(root.hasPart.length).toBeGreaterThan(1)
    expect(full.revision).toMatch(/^[0-9A-Z]{26}$/)
    expect(item.rocrate_summary['@graph'][1].hasPart).toBeUndefined()
  })

  it('names stored files', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, token, 'Wheat drought response RNA-seq')
    const full = await body(call(sim, `/metadata/${item.document_id}/rocrate`, { token }))
    const files = full.rocrate['@graph'].filter((entity: any) => entity['@type'] === 'File')
    expect(files.length).toBeGreaterThan(5)
    for (const file of files) {
      const [, bucketName, key] = /^s3:\/\/([^/]+)\/(.+)$/.exec(file['@id'])!
      const bucket = sim.state.bucket(bucketName!)
      expect(sim.state.store.head(bucket, key!)?.size).toBe(Number(file.contentSize))
    }
  })
})

describe('listing', () => {
  it('pages by offset', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Maria Keller')
    const all = await body(call(sim, '/metadata?limit=100', { token }))
    const first = await body(call(sim, '/metadata?limit=2&offset=0', { token }))
    const second = await body(call(sim, '/metadata?limit=2&offset=2', { token }))
    expect(first.total_returned).toBe(2)
    expect(first.total_estimate).toBeUndefined()
    expect([...first.documents, ...second.documents]).toEqual(all.documents.slice(0, 4))
    expect(all.total_estimate).toBe(all.documents.length)
  })

  it('filters by prefix', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const profiles = await body(call(sim, '/metadata?path_prefix=profiles/', { token }))
    expect(profiles.documents.map((entry: any) => entry.document_path)).toEqual(['profiles/plant-field-study'])
  })

  it('refuses unknown include', async () => {
    const sim = simulation()
    expect((await call(sim, '/metadata?include=everything', { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(400)
    expect((await call(sim, '/metadata?order=oldest', { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(400)
  })
})

describe('access', () => {
  it('hides private documents', async () => {
    const sim = simulation()
    const tom = tokenOf(sim, 'Tom Becker')
    const plant = groupId(sim, 'Plant genomics')
    const seen = await body(call(sim, '/metadata?limit=100', { token: tom }))
    expect(seen.documents.some((entry: any) => entry.group_id === plant)).toBe(false)
    const lena = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, lena, 'Wheat drought response RNA-seq')
    expect((await call(sim, `/metadata/${item.document_id}`, { token: tom })).status).toBe(404)
    expect((await call(sim, `/metadata/${item.document_id}/rocrate`)).status).toBe(404)
  })

  it('shows public documents', async () => {
    const sim = simulation()
    const anonymous = await body(call(sim, '/metadata?limit=100'))
    expect(anonymous.documents.length).toBeGreaterThan(0)
    expect(anonymous.documents.every((entry: any) => entry.public)).toBe(true)
    const climate = anonymous.documents.find((entry: any) => entry.group_id === groupId(sim, 'Climate models'))
    expect((await call(sim, `/metadata/${climate.document_id}/rocrate`)).status).toBe(200)
    expect((await call(sim, `/metadata/${climate.document_id}`, { method: 'DELETE', token: tokenOf(sim, 'Tom Becker') })).status).toBe(403)
  })

  it('refuses bad ids', async () => {
    const sim = simulation()
    expect((await call(sim, '/metadata/not-an-id', { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(400)
  })
})

describe('writes', () => {
  const crate = (name: string) => ({
    '@context': 'https://w3id.org/ro/crate/1.2/context',
    '@graph': [
      { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', conformsTo: { '@id': 'https://w3id.org/ro/crate/1.2' }, about: { '@id': './' } },
      { '@id': './', '@type': 'Dataset', name, description: 'Written by a test.', datePublished: '2026-11-28' },
    ],
  })

  it('reads back and resets', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const created = await call(sim, '/metadata', { method: 'POST', token, body: JSON.stringify({ group_id: groupId(sim, 'Plant genomics'), path: 'datasets/test', rocrate: crate('Test dataset') }) })
    expect(created.status).toBe(201)
    const summary = await created.json()
    const read = await body(call(sim, `/metadata/${summary.document_id}/rocrate`, { token }))
    expect(read.rocrate['@graph'][1]['@id']).toBe(summary.graph_iri)
    expect(read.rocrate['@graph'][0].about['@id']).toBe(summary.graph_iri)
    const replaced = await call(sim, `/metadata/${summary.document_id}/rocrate`, { method: 'PUT', token, body: JSON.stringify({ rocrate: crate('Renamed'), expected_revision: read.revision }) })
    expect(replaced.status).toBe(200)
    const stale = await call(sim, `/metadata/${summary.document_id}/rocrate`, { method: 'PUT', token, body: JSON.stringify({ rocrate: crate('Again'), expected_revision: read.revision }) })
    expect(stale.status).toBe(412)
    const again = await body(call(sim, `/metadata/${summary.document_id}/rocrate`, { token }))
    expect(again.rocrate['@graph'][1].name).toBe('Renamed')
    sim.state.reset()
    expect((await call(sim, `/metadata/${summary.document_id}`, { token })).status).toBe(404)
  })

  it('refuses non-members', async () => {
    const sim = simulation()
    const response = await call(sim, '/metadata', { method: 'POST', token: tokenOf(sim, 'Tom Becker'), body: JSON.stringify({ group_id: groupId(sim, 'Plant genomics'), path: 'datasets/x', rocrate: crate('X') }) })
    expect(response.status).toBe(403)
  })

  it('refuses unknown fields', async () => {
    const sim = simulation()
    const response = await call(sim, '/metadata', { method: 'POST', token: tokenOf(sim, 'Lena Fischer'), body: JSON.stringify({ group_id: groupId(sim, 'Plant genomics'), path: 'datasets/x', rocrate: crate('X'), color: 'red' }) })
    expect(response.status).toBe(400)
  })

  it('creates from scaffold', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const scaffold = { group_id: groupId(sim, 'Plant genomics'), path: 'datasets/scaffold', name: 'Scaffolded', description: 'From fields.', date_published: '2026-11-28', license: 'https://creativecommons.org/licenses/by/4.0/' }
    const summary = await body(call(sim, '/metadata', { method: 'POST', token, body: JSON.stringify(scaffold) }))
    const read = await body(call(sim, `/metadata/${summary.document_id}/rocrate`, { token }))
    expect(read.rocrate['@context']).toBe('https://w3id.org/ro/crate/1.3/context')
    expect(read.rocrate['@graph'][1].license).toEqual({ '@id': scaffold.license })
  })

  it('deletes a document', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, token, 'Greenhouse batch 3 notes')
    expect((await call(sim, `/metadata/${item.document_id}`, { method: 'DELETE', token })).status).toBe(204)
    expect((await call(sim, `/metadata/${item.document_id}`, { token })).status).toBe(404)
  })
})

describe('views', () => {
  it('pages data entities', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, token, 'Wheat drought response RNA-seq')
    const first = await body(call(sim, `/metadata/${item.document_id}/rocrate?view=page&limit=1`, { token }))
    expect(first.returned_data_entities).toBe(1)
    expect(first.next_offset).toBe(1)
    const after = await body(call(sim, `/metadata/${item.document_id}/rocrate?view=page&limit=1&after=${encodeURIComponent(first.next_cursor)}`, { token }))
    expect(after.rocrate['@graph'][1].hasPart).not.toEqual(first.rocrate['@graph'][1].hasPart)
    expect((await call(sim, `/metadata/${item.document_id}/rocrate?view=page&offset=1&after=x`, { token })).status).toBe(400)
  })

  it('answers bare crates', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const item = await documentNamed(sim, token, 'Wheat drought response RNA-seq')
    const response = await call(sim, `/metadata/${item.document_id}/rocrate`, { token, headers: { Accept: 'application/ld+json, application/json;q=0.5' } })
    expect(response.headers.get('Content-Type')).toBe('application/ld+json')
    expect((await response.json())['@graph']).toBeDefined()
  })
})
