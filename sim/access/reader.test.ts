// Walks the route table and calls every changing route as Paul Schneider, who has only the node's
// viewer role in Plant genomics. A route added later without the writer check fails here.
import { describe, expect, it } from 'vitest'
import { createSimulation, type Simulation } from '../node'
import { zipArchive } from '../data/zip'
import { appletArea } from '../applets/store'
import { datasetStore } from '../datasets/store'
import { fileArea } from '../mounts/files'
import { ROUTE_TABLE } from '../routes'

const ORIGIN = 'http://127.0.0.1:5173'
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0)

// Changing routes a viewer may call on origin/main, with the node's reason.
const READER_MAY: Record<string, string> = {
  'POST /access/groups': 'Creating a group is self-service.',
  'POST /access/groups/{id}/leave': 'No group permission: the caller is the only user affected.',
  'POST /access/groups/{id}/join-requests': 'Any realm member may ask to join.',
  'DELETE /access/groups/{id}/join-requests/{request_id}': 'The requester withdraws their own request.',
  'POST /access/credentials': 'READ or WRITE on the group data path; a viewer gets a read-only key.',
  'DELETE /access/credentials/{access_key_id}': 'Revoking one own credential is self-service.',
  'POST /access/s3/sessions': 'A read-only member receives a read-only session.',
  'DELETE /access/s3/sessions/{access_key_id}': 'The session owner revokes it.',
  'POST /access/s3/sessions/{access_key_id}/refresh': 'READ or WRITE on some path under the data root.',
  'POST /compute/automations/{automation_id}/check': 'READ on the automation group.',
  'POST /compute/tools/suggest': 'READ on the group workflows.',
  'POST /compute/tools/extract': 'READ on the group workflows; WRITE only with save.',
  'POST /compute/workflow-runs/plan': 'READ on the group workflows.',
  'POST /compute/workflows/validate': 'READ on the group workflows.',
  'POST /compute/workflows/{workflow_id}/versions/{version}/values/validate': 'Any realm bearer token.',
  'DELETE /compute/jobs/{job_id}': 'Self-scoped: only the submitter, others get 404.',
  'POST /compute/jobs/{job_id}/cancel': 'Self-scoped: only the submitter, others get 404.',
  'POST /compute/jobs/{job_id}/session/cells': 'Self-scoped like cancel.',
  'POST /compute/jobs/{job_id}/session/end': 'Self-scoped like cancel.',
  'POST /compute/jobs/{job_id}/session/inputs': 'Self-scoped like cancel.',
  'POST /compute/jobs/{job_id}/session/interrupt': 'Self-scoped like cancel.',
  'POST /ga4gh/tes/v1/tasks/{id}:cancel': 'Self-scoped like the read.',
  'POST /data/archives/links': 'READ on the files of the archive.',
  'POST /data/buckets/{bucket}/sql': 'READ on the bucket; WRITE only on the bucket of a stored result.',
  'POST /data/identifier-rules/test': 'Any realm bearer token; it tests rules against a text.',
  'POST /metadata/rocrate/uploads': 'An upload names no group; the import checks WRITE.',
  'POST /data/buckets/{bucket}/abe/requests': 'The scope must be covered by current READ authority.',
  'POST /data/buckets/{bucket}/storage/delete/preview': 'READ on the selected scope.',
  'POST /data/storage/deletion/preflight': 'READ on the selected scope.',
  'POST /data/groups/{group_id}/connectors/{connector_id}/check': 'READ on the group data path.',
  'POST /data/nfs/hosts': 'Any caller enrolls a host they own.',
  'PUT /data/nfs/hosts/{host_id}': 'The host owner.',
  'DELETE /data/nfs/hosts/{host_id}': 'The host owner.',
  'POST /data/nfs/mounts': 'The host owner with an own S3 key that may LIST the folder.',
  'DELETE /data/nfs/mounts/{mount_id}': 'The mount owner.',
  'POST /metadata/profile/validation/preview': 'READ on the group metadata path.',
  'POST /metadata/sparql/query': 'A read of what the caller may read.',
  'POST /metadata/{document_id}/sparql/query': 'A read of a document the caller may read.',
  'POST /metadata/{document_id}/profile/validation/revalidate': 'READ on the document.',
  'POST /metadata/{document_id}/rocrate/exports': 'READ on the document.',
  'POST /shares': 'READ on the target for a read share; WRITE only for uploads.',
  'DELETE /shares/{id}': 'Only the creator revokes.',
  'POST /applets/{applet_id}/signin-code': 'Any realm bearer token; the sign-in host asks for the signed-in visitor.',
}

// Areas that change no group's things: the caller's own account, the realm, devices and visits.
const OTHER_AREA = /^\/(access\/users|access\/sessions|access\/onboarding|access\/policies\/(dryrun|validate)|system\/(notifications|assistant)|federation|device|shares\/(open|visit)|git|plugin-hooks)\b/

// The simulated node holds no repository links, and the node answers 404 for an unknown link.
const NO_LINKS = /^\/metadata\/\{document_id\}\/repository\/links\/\{link_id\}/

type Params = Record<string, string>

interface Prepared {
  body?: unknown
  params?: Params
  query?: string
}

function simulation(): Simulation {
  return createSimulation({ seed: 7, now: () => NOW, wait: async () => {} })
}

function token(sim: Simulation, name: string): string {
  return sim.state.issueToken(sim.state.world.people.find((person) => person.name === name)!)
}

function address(slug: string, path: string): string {
  return `${ORIGIN}${slug === 'n1' ? '' : `/__sim/nodes/${slug}`}/api/v1${path}`
}

async function call(sim: Simulation, slug: string, method: string, path: string, bearer: string, body: unknown) {
  const headers = { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }
  return sim.handle(new Request(address(slug, path), { method, headers, body: method === 'GET' ? null : JSON.stringify(body) }))
}

async function asAdmin(sim: Simulation, slug: string, path: string, body?: unknown): Promise<any> {
  const answer = await call(sim, slug, body === undefined ? 'GET' : 'POST', path, token(sim, 'Jonas Weber'), body ?? null)
  if (answer.status >= 300) throw new Error(`No fixture from ${path}: ${answer.status}`)
  return answer.json()
}

// Things of Plant genomics, seeded or made by its group admin, so each route reaches its check.
async function fixture(sim: Simulation): Promise<Params> {
  const { world } = sim.state
  const group = world.groups.find((entry) => entry.name === 'Plant genomics')!
  const bucketOn = (slug: string) => world.buckets.find((entry) => entry.groupId === group.id && entry.nodeSlug === slug)!.name
  const query = `group_id=${group.id}`
  const workflow = (await asAdmin(sim, 'n3', `/compute/workflows?${query}`)).items[0]
  const firing = (await asAdmin(sim, 'n3', `/compute/automation-runs?${query}`)).items[0]
  const tool = (await asAdmin(sim, 'n3', '/compute/tools')).items.find((entry: { group_id: string }) => entry.group_id === group.id)
  const key = await asAdmin(sim, 'n1', '/access/credentials', { group_id: group.id, name: 'Reader check' })
  const purge = await asAdmin(sim, 'n1', '/data/storage/purge/jobs', { scope: { kind: 'file', bucket: bucketOn('n1'), key: 'README.txt' }, idempotency_key: 'fixture' })
  const repository = await asAdmin(sim, 'n1', `/metadata/groups/${group.id}/repositories`, { name: 'Zenodo', kind: 'invenio', endpoint: 'https://zenodo.org' })
  const stage = fileArea(sim.state).stages.find((entry) => world.buckets.some((bucket) => bucket.name === entry.bucket && bucket.groupId === group.id))!
  const document = [...datasetStore(sim.state).documents.values()].find((entry) => entry.groupId === group.id)!
  const applet = appletArea(sim.state).applets.find((entry) => entry.groupId === group.id && entry.hostNode === sim.state.node('n1').id)!
  return {
    group_id: group.id,
    bucket: bucketOn('n1'),
    results: bucketOn('n3'),
    second: bucketOn('n2'),
    second_node: sim.state.node('n2').id,
    workflow_id: workflow.workflow_id,
    version: String(workflow.latest_version),
    run_id: (await asAdmin(sim, 'n3', `/compute/workflow-runs?${query}`)).items[0].run_id,
    automation_id: (await asAdmin(sim, 'n3', `/compute/automations?${query}`)).items[0].automation_id,
    firing_id: firing.firing_id,
    stage: firing.stages[0].name,
    connector_id: (await asAdmin(sim, 'n1', `/data/groups/${group.id}/connectors`)).connectors[0].connector_id,
    repository: repository.connector_id,
    job_id: (await asAdmin(sim, 'n3', '/compute/jobs')).jobs[0].job_id,
    purge: purge.job_id,
    tool_id: tool.tool_id,
    tool_version: tool.version,
    document_id: document.id,
    applet_id: applet.id,
    user_id: world.people.find((entry) => entry.name === 'Lena Fischer')!.id,
    access_key: key.access_key_id,
    stage_bucket: stage.bucket,
    stage_id: stage.stage_id,
    generation: String(stage.generation),
    'id /plugin-installs/': (await asAdmin(sim, 'n1', `/plugin-installs?group=${group.id}`)).installs[0].id,
    'id /data/sync/relationships/': (await asAdmin(sim, 'n1', '/data/sync/relationships')).outgoing[0].id,
    'id /shares/': (await asAdmin(sim, 'n1', '/shares')).shares[0].id,
    'id /access/groups/': group.id,
  }
}

const crate = {
  '@context': 'https://w3id.org/ro/crate/1.1/context',
  '@graph': [
    { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' }, conformsTo: { '@id': 'https://w3id.org/ro/crate/1.1' } },
    { '@id': './', '@type': 'Dataset', name: 'Reader check', description: 'Made by a test.', datePublished: '2026-11-28' },
  ],
}

// What a route needs beyond its path, so a refusal comes from the role and not from the body.
const PREPARE: Record<string, (params: Params, sim: Simulation, bearer: string) => Prepared | Promise<Prepared>> = {
  'POST /applets/{applet_id}/domains': () => ({ body: { host: 'reader.data.example.net' } }),
  'POST /compute/automations': (params) => ({ body: { group_id: params.group_id, name: 'Reader check', spec: { triggers: [{ kind: 'manual' }], stages: [{ name: 'tell', kind: 'notify', audience: 'group_admins', message: 'Hi' }], scope: { audiences: ['group_admins'] } } } }),
  'POST /compute/workflow-runs': (params) => ({ body: { group_id: params.group_id, workflow_id: params.workflow_id, version: params.version, values: {}, output: { bucket: params.results, prefix: 'reader/' } } }),
  'DELETE /compute/tools/{tool_id}/versions/{version}': (params) => ({ params: { version: params.tool_version! } }),
  'POST /data/buckets/{bucket}/nfs/stages/{stage_id}/publish': (params) => ({ params: { bucket: params.stage_bucket! }, body: { access_key: params.access_key, generation: Number(params.generation), destination_key: 'published.txt' } }),
  'DELETE /data/buckets/{bucket}/nfs/stages/{stage_id}': (params) => ({ params: { bucket: params.stage_bucket! }, query: `access_key=${params.access_key}&generation=${params.generation}` }),
  'POST /data/buckets/{bucket}/objects/text': () => ({ body: { key: 'notes/reader.md', text: '# Reader' } }),
  'POST /data/sql/jobs': (params) => ({ body: { bucket: params.bucket, output_bucket: params.bucket, sql: 'select 1', tables: {} } }),
  'POST /data/storage/purge/jobs': (params) => ({ body: { scope: { kind: 'file', bucket: params.bucket, key: 'README.txt' }, idempotency_key: 'reader' } }),
  'POST /data/storage/purge/jobs/{job_id}/{action}': (params) => ({ params: { job_id: params.purge!, action: 'pause' } }),
  'POST /data/sync/relationships': (params) => ({ body: { source: { bucket: params.bucket, prefix: 'metadata/' }, target: { node_id: params.second_node, bucket: params.second, prefix: 'copied/' }, mode: 'once', reference_handling: 'materialize' } }),
  'POST /ga4gh/tes/v1/tasks': (params) => ({ body: { name: 'Count lines', executors: [{ image: 'docker.io/library/alpine:3.20', command: ['wc', '-l', '/inputs/samples.csv'] }], outputs: [{ url: `s3://${params.results}/reader/lines.txt`, path: '/outputs/lines.txt' }], tags: { 'aruna-engine.org/group': params.group_id } } }),
  'POST /metadata': (params) => ({ body: { group_id: params.group_id, path: 'datasets/reader-check', rocrate: crate } }),
  'POST /metadata/references/preflight': (params) => ({ body: { target: { kind: 'bucket_prefix', bucket: params.bucket, prefix: 'metadata/' } } }),
  'POST /metadata/repository/imports': (params) => ({ body: { group_id: params.group_id, connector_id: params.repository } }),
  'POST /metadata/{document_id}/repository/exports': (params) => ({ body: { repository: { group_id: params.group_id, connector_id: params.repository } } }),
  'POST /metadata/rocrate/imports': async (params, sim, bearer) => ({ body: { source: { kind: 'upload', upload_id: await upload(sim, bearer) }, target: { bucket: params.bucket, prefix: 'reader/' }, metadata: { group_id: params.group_id, path: 'datasets/reader-import' } } }),
  'POST /plugins/{name}/installs': (params) => ({ params: { name: 'chat-notify' }, body: { group: params.group_id } }),
  'PUT /system/realm/email': () => ({ body: { host: 'smtp.example.org', port: 587, tls: 'starttls', username: 'aruna', password: 'example-not-real', from: 'Aruna <aruna@example.org>' } }),
  'PUT /system/realm/oidc-providers/{id}': () => ({ params: { id: 'campus' }, body: { issuer: 'https://login.example.org', audience: 'aruna', discovery_url: 'https://login.example.org/.well-known/openid-configuration' } }),
}

async function upload(sim: Simulation, bearer: string): Promise<string> {
  const archive = zipArchive([{ name: 'ro-crate-metadata.json', body: new TextEncoder().encode(JSON.stringify(crate)) }])
  const headers = { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/zip' }
  const answer = await sim.handle(new Request(address('n1', '/metadata/rocrate/uploads'), { method: 'POST', headers, body: archive }))
  return (await answer.json()).upload_id
}

/** The request one person sends to one route, on the node that holds what the route names. */
async function request(sim: Simulation, key: string, bearer: string) {
  const [method, pattern] = key.split(' ') as [string, string]
  const fixed = await fixture(sim)
  const prepared = (await PREPARE[key]?.(fixed, sim, bearer)) ?? {}
  const params = { ...fixed, ...prepared.params }
  const path = pattern.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const idOf = Object.entries(params).find(([entry]) => entry.startsWith('id ') && pattern.startsWith(entry.slice(3)))
    return encodeURIComponent((name === 'id' ? idOf?.[1] : params[name]) ?? `unknown-${name}`)
  })
  const bucket = pattern.includes('{bucket}') ? params.bucket! : null
  const slug = bucket ? sim.state.world.buckets.find((entry) => entry.name === bucket)!.nodeSlug : /^\/(compute|ga4gh)\//.test(pattern) ? 'n3' : 'n1'
  const body = prepared.body ?? { group_id: params.group_id, bucket: params.bucket }
  return call(sim, slug, method, prepared.query ? `${path}?${prepared.query}` : path, bearer, body)
}

function changingRoutes(handled: Set<string>): string[] {
  return ROUTE_TABLE.filter(([method, pattern]) => !['GET', 'HEAD'].includes(method) && !OTHER_AREA.test(pattern) && !NO_LINKS.test(pattern))
    .map(([method, pattern]) => `${method} ${pattern}`)
    .filter((key) => handled.has(key) && !(key in READER_MAY))
}

describe('viewer role', () => {
  it('refuses every change', async () => {
    const probe = simulation()
    const handled = new Set(probe.router.table().filter((entry) => entry.simulated).map((entry) => entry.key))
    const routes = changingRoutes(handled)
    const problems: string[] = []
    for (const key of routes) {
      const sim = simulation()
      const answer = await request(sim, key, token(sim, 'Paul Schneider'))
      if (answer.status !== 403) {
        problems.push(`${key}: reader got ${answer.status} ${(await answer.text()).slice(0, 120)}`)
        continue
      }
      // On a fresh node someone with more rights reaches the same route, so the role refused it.
      const controls = await Promise.all(['Jonas Weber', 'Maria Keller'].map(async (name) => {
        const fresh = simulation()
        return (await request(fresh, key, token(fresh, name))).status
      }))
      if (controls.every((status) => status === 403)) problems.push(`${key}: the admins are refused as well`)
    }
    expect(problems).toEqual([])
    expect(routes.length).toBeGreaterThan(150)
    for (const key of ['POST /applets', 'PUT /applets/{applet_id}/automations', 'PUT /applets/{applet_id}/embedding', 'POST /applets/{applet_id}/pause', 'POST /applets/{applet_id}/takedown']) expect(routes).toContain(key)
  }, 300_000)

  it('reads the group', async () => {
    const sim = simulation()
    const reader = token(sim, 'Paul Schneider')
    const params = await fixture(sim)
    const read = async (slug: string, path: string) => (await call(sim, slug, 'GET', path, reader, null)).status
    expect(await read('n1', `/access/groups/${params.group_id}/members`)).toBe(200)
    expect(await read('n1', `/data/buckets/${params.bucket}/objects`)).toBe(200)
    expect(await read('n3', `/compute/workflows?group_id=${params.group_id}`)).toBe(200)
    expect(await read('n3', `/compute/automations?group_id=${params.group_id}`)).toBe(200)
    expect(await read('n1', `/metadata/${params.document_id}`)).toBe(200)
    expect(await read('n1', `/access/policies/group/${params.group_id}`)).toBe(403)
    const members = await (await call(sim, 'n1', 'GET', `/access/groups/${params.group_id}/members`, reader, null)).json()
    const paul = sim.state.world.people.find((person) => person.name === 'Paul Schneider')!
    expect(members.members.find((entry: { user_id: string }) => entry.user_id === paul.id).roles.map((role: { name: string }) => role.name)).toEqual(['viewer'])
  })

  it('gets a read-only session', async () => {
    const sim = simulation()
    const params = await fixture(sim)
    const session = await (await call(sim, 'n1', 'POST', '/access/s3/sessions', token(sim, 'Paul Schneider'), { group_id: params.group_id })).json()
    const s3 = (method: string, key: string) => sim.handle(new Request(`${ORIGIN}/__sim/nodes/n1/s3/${params.bucket}/${key}`, {
      method,
      headers: { Authorization: `AWS4-HMAC-SHA256 Credential=${session.access_key_id}/20261128/us-east-1/s3/aws4_request, SignedHeaders=host, Signature=0` },
      body: method === 'PUT' ? 'text' : null,
    }))
    expect((await s3('GET', 'metadata/samples.csv')).status).toBe(200)
    expect((await s3('PUT', 'notes/reader.txt')).status).toBe(403)
    expect((await s3('DELETE', 'metadata/samples.csv')).status).toBe(403)
  })
})
