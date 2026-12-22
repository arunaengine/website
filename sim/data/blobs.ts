// One stored version: where its copies are, a copy on another node, its pinned bytes, its origin
// by global id, its provenance crate, ZIP downloads of a selection, and a bucket's own dataset.
import type { BlobCopyResponse, BlobLocationsResponse, DescribeBucketRequest, ReplicateBlobRequest } from '../../src/lib/api'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { runOrigin } from '../compute/store'
import { producedBy } from '../workflows/store'
import { datasetStore } from '../datasets/store'
import { rootOf } from '../datasets/crate'
import { json, Refusal, refuse } from '../router'
import type { SimState } from '../state'
import type { ObjectVersion } from '../storage'
import type { Bucket } from '../world'
import { originOf } from '../areas/data'
import { bucketAdmin, bucketRead, bucketWrite, type BucketAccess } from './access'
import { dataArea } from './model'
import { zipArchive, type ZipEntry } from './zip'

export const blobRoutes: Record<string, Handler> = {
  'GET /data/blobs/locations': locations,
  'POST /data/blobs/replicate': replicate,
  // No simulated bucket uses ABE, so no version has an envelope.
  'GET /data/blobs/envelope': (context) => (pinned(context), refuse(404, 'Not found')),
  'GET /data/blobs/content': content,
  'GET /data/origin': (context) => {
    const { version } = globalVersion(context)
    return json(originOf(context, version))
  },
  'GET /data/provenance/crate': provenanceCrate,
  'POST /data/archives/links': archiveLink,
  'GET /data/archives/download': archiveDownload,
  'POST /data/buckets/{bucket}/dataset': describeBucket,
}

/** Extra copies made on request, by version id: the nodes that hold one. */
function copies(state: SimState): Map<string, Set<string>> {
  return state.area('data-copies', () => new Map<string, Set<string>>())
}

function versionOf(context: Context, access: BucketAccess, key: string, versionId: string | null): ObjectVersion {
  if (versionId && !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(versionId)) refuse(400, 'Malformed version id')
  const version = context.state.store.head(access.bucket, key, versionId)
  if (!version) refuse(404, 'The object has no such version')
  return version
}

function locations(context: Context): Response {
  const query = context.url.searchParams
  const access = bucketRead(context, query.get('bucket') ?? '')
  const key = query.get('path') ?? refuse(400, 'Bad request')
  const version = versionOf(context, access, key, query.get('version_id'))
  const backend = dataArea(context.state).backends.find((entry) => entry.backend_id === access.profile.backendId)
  const copy = (slug: string, origin: BlobCopyResponse['origin']): BlobCopyResponse => ({
    node_id: context.state.node(slug).id,
    local: slug === context.node.slug,
    bucket: access.bucket.name,
    key,
    state: version.deleteMarker ? 'not-stored' : context.state.scenario.offlineNode === slug ? 'unreachable' : 'present',
    storage: backend ? 'group-backend' : 'node-managed',
    storage_class: backend ? null : 'default',
    group_backend_id: backend?.backend_id ?? null,
    group_backend_name: backend?.name ?? null,
    origin,
    sync_relationship_id: null,
    compliance: 'allowed',
  })
  const held = [copy(access.bucket.nodeSlug, 'write')]
  if (access.profile.replica) held.push(copy(access.profile.replica, 'replicate'))
  for (const slug of copies(context.state).get(version.versionId) ?? []) if (!held.some((entry) => entry.node_id === context.state.node(slug).id)) held.push(copy(slug, 'replicate'))
  return json({ bucket: access.bucket.name, key, version_id: version.versionId, copies: held, complete: true, limits: [] } satisfies BlobLocationsResponse)
}

// The copy is fetched from the holding node, which is in the realm; it is in place at once.
async function replicate(context: Context): Promise<Response> {
  const body = await readJson<ReplicateBlobRequest>(context)
  const access = bucketWrite(context, body.bucket)
  if (body.version_id && !body.path) refuse(400, 'A version id needs a path.')
  const target = context.state.world.nodes.find((node) => node.id === body.node_id) ?? refuse(400, 'Malformed destination node id')
  const versions = body.path ? [versionOf(context, access, body.path, body.version_id ?? null)] : context.state.store.list(access.bucket, '', '', '', 100_000).objects
  for (const version of versions) {
    const held = copies(context.state).get(version.versionId) ?? new Set<string>()
    held.add(target.slug)
    copies(context.state).set(version.versionId, held)
  }
  context.state.changed()
  return json({ bucket: access.bucket.name, ...(body.path ? { path: body.path } : {}), ...(body.version_id ? { version_id: body.version_id } : {}), target_node_id: target.id }, 202)
}

function pinned(context: Context): { access: BucketAccess; version: ObjectVersion } {
  const query = context.url.searchParams
  const access = bucketRead(context, query.get('bucket') ?? '')
  const versionId = query.get('version_id') ?? refuse(400, 'Malformed version')
  const version = versionOf(context, access, query.get('key') ?? '', versionId)
  if (version.deleteMarker) refuse(404, 'Version missing')
  return { access, version }
}

function content(context: Context): Response {
  const { access, version } = pinned(context)
  if (access.profile.encryption.locked) throw new Refusal(423, 'The bucket is locked.', 'bucket_locked')
  const range = /^bytes=(\d*)-(\d*)$/.exec(context.request.headers.get('Range') ?? '')
  const headers = { 'Content-Type': 'application/octet-stream' }
  if (!range) return new Response(context.state.store.read(version, 0, version.size).slice(), { headers })
  const start = range[1] ? Number(range[1]) : Math.max(0, version.size - Number(range[2]))
  const end = range[1] && range[2] ? Math.min(version.size, Number(range[2]) + 1) : version.size
  if (start >= version.size || start >= end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${version.size}` } })
  return new Response(context.state.store.read(version, start, end).slice(), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end - 1}/${version.size}` } })
}

/**
 * A version named by its global id `https://w3id.org/aruna/data/{realm}/{version}` or by the versioned
 * name of its file `.../arn:aruna:{realm}:{node}:s3/{bucket}/{key}@{version}`, held on this node.
 */
function globalVersion(context: Context): { bucket: Bucket; version: ObjectVersion } {
  const person = signedIn(context)
  const text = context.url.searchParams.get('version') ?? ''
  const match = /^https:\/\/w3id\.org\/aruna\/data\/([^/:]+)\/([0-9A-HJKMNP-TV-Z]{26})$/.exec(text)
    ?? /^https:\/\/w3id\.org\/aruna\/data\/arn:aruna:([^:]+):[^:]+:s3\/.+@([0-9A-HJKMNP-TV-Z]{26})$/.exec(text)
  if (!match || match[1] !== context.state.world.realmId) refuse(400, 'Not a version id')
  const { state } = context
  for (const bucket of state.world.buckets) {
    const version = state.store.listVersions(bucket, '').find((entry) => entry.versionId === match[2])
    if (!version) continue
    if (bucket.nodeSlug !== context.node.slug) refuse(409, 'The read was directed at another node.')
    state.requireMember(person, state.group(bucket.groupId))
    return { bucket, version }
  }
  return refuse(404, 'Version not found')
}

function zipResponse(name: string, entries: ZipEntry[]): Response {
  return new Response(zipArchive(entries), { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' } })
}

function provenanceCrate(context: Context): Response {
  const query = context.url.searchParams
  const versionText = query.get('version')
  const datasetId = query.get('dataset')
  if ((versionText === null) === (datasetId === null)) refuse(400, 'Give either version or dataset')
  const encoder = new TextEncoder()
  if (datasetId !== null) {
    const store = datasetStore(context.state)
    const document = store.readable(datasetId, signedIn(context))
    const crate = store.head(document).crate
    return zipResponse(`provenance-${document.id}.zip`, [{ name: 'ro-crate-metadata.json', body: encoder.encode(JSON.stringify(crate, null, 2)) }])
  }
  const { bucket, version } = globalVersion(context)
  const origin = originOf(context, version)
  const run = runOrigin(context.state, version.versionId) ?? producedBy(context.state, version.versionId)
  const fileId = `${versionText}`
  const graph: Array<Record<string, unknown>> = [
    { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' }, conformsTo: { '@id': 'https://w3id.org/ro/crate/1.1' } },
    { '@id': './', '@type': 'Dataset', name: `Provenance of ${version.key}`, hasPart: [{ '@id': fileId }], mentions: run ? [{ '@id': `#run-${run.runId}` }] : [] },
    { '@id': fileId, '@type': 'File', name: version.key, contentSize: String(version.size), encodingFormat: version.contentType, dateCreated: origin.created_at, isPartOf: { '@id': `s3://${bucket.name}/` } },
  ]
  if (run) graph.push({ '@id': `#run-${run.runId}`, '@type': 'CreateAction', identifier: run.runId, result: [{ '@id': fileId }], agent: { '@id': run.startedBy } })
  return zipResponse(`provenance-${version.versionId}.zip`, [{ name: 'ro-crate-metadata.json', body: encoder.encode(JSON.stringify({ '@context': 'https://w3id.org/ro/crate/1.1/context', '@graph': graph }, null, 2)) }])
}

interface Ticket {
  userId: string
  nodeSlug: string
  expiresAtMs: number
  entries: Array<{ bucket: string; key?: string; prefix?: string }>
}

function tickets(state: SimState): Map<string, Ticket> {
  return state.area('data-tickets', () => new Map<string, Ticket>())
}

const TICKET_MS = 60_000

async function archiveLink(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<{ entries?: Ticket['entries'] }>(context)
  const entries = body.entries ?? []
  if (!entries.length) refuse(400, 'An empty selection')
  for (const entry of entries) {
    if ((entry.key === undefined) === (entry.prefix === undefined)) refuse(400, 'An entry names either a key or a prefix.')
    bucketRead(context, entry.bucket)
  }
  const ticket = context.state.secret(32, 'ticket')
  const expiresAtMs = context.state.now() + TICKET_MS
  tickets(context.state).set(ticket, { userId: person.id, nodeSlug: context.node.slug, expiresAtMs, entries })
  const base = context.node.slug === 'n1' ? '/api/v1' : `/__sim/nodes/${context.node.slug}/api/v1`
  return json({ path: `${base}/data/archives/download?ticket=${ticket}`, expires_at: new Date(expiresAtMs).toISOString() })
}

// The ticket alone authorizes the download, once and within a minute, on the node that issued it.
function archiveDownload(context: Context): Response {
  const ticket = context.url.searchParams.get('ticket') ?? ''
  const stored = tickets(context.state).get(ticket)
  tickets(context.state).delete(ticket)
  if (!stored || stored.nodeSlug !== context.node.slug || stored.expiresAtMs < context.state.now()) refuse(404, 'The ticket was used, expired or never issued.')
  const { store } = context.state
  const files: ZipEntry[] = []
  for (const entry of stored.entries) {
    const bucket = context.state.bucket(entry.bucket)
    const heads = entry.key !== undefined ? [store.head(bucket, entry.key)].filter((head): head is ObjectVersion => Boolean(head)) : store.list(bucket, entry.prefix ?? '', '', '', 100_000).objects
    for (const head of heads) if (!head.deleteMarker) files.push({ name: `${bucket.name}/${head.key}`, body: store.read(head, 0, head.size) })
  }
  return zipResponse('aruna-download.zip', files)
}

async function describeBucket(context: Context): Promise<Response> {
  const access = bucketAdmin(context)
  const body = await readJson<DescribeBucketRequest>(context)
  if (!body.title?.trim() || !body.description?.trim()) refuse(400, 'An empty title or description')
  if ((body.identifiers ?? []).some((entry) => !/^https?:\/\//.test(entry.url))) refuse(400, 'An identifier needs an http or https link.')
  if (access.profile.metadata?.dataset) refuse(409, 'The bucket already links a dataset.')
  const part = `s3://${access.bucket.name}/`
  const root: Record<string, unknown> = {
    '@id': './',
    '@type': 'Dataset',
    name: body.title.trim(),
    description: body.description.trim(),
    datePublished: new Date(context.state.now()).toISOString().slice(0, 10),
    hasPart: [{ '@id': part }],
    ...(body.version ? { version: body.version } : {}),
    ...(body.license ? { license: { '@id': body.license } } : {}),
    ...(body.identifiers?.length ? { identifier: body.identifiers.map((entry) => entry.url) } : {}),
  }
  const crate = {
    '@context': 'https://w3id.org/ro/crate/1.1/context',
    '@graph': [{ '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' }, conformsTo: { '@id': 'https://w3id.org/ro/crate/1.1' } }, root, { '@id': part, '@type': 'Dataset', name: access.bucket.name }],
  }
  const document = datasetStore(context.state).create({ groupId: access.group.id, path: `buckets/${access.bucket.name}`, public: Boolean(body.public), crate: crate as never, by: access.person.id, message: `Describe ${access.bucket.name}` })
  const metadata = { database: access.profile.metadata?.database ?? false, parser: null, dataset: document.id }
  access.profile.metadata = { database: metadata.database, dataset: document.id }
  context.state.changed()
  const described = rootOf(datasetStore(context.state).head(document).crate)
  const description = { title: String(described?.name ?? ''), description: String(described?.description ?? ''), version: body.version ?? null, license: body.license ?? null, identifiers: body.identifiers ?? [] }
  return json({ bucket: access.bucket.name, dataset: document.id, metadata, description }, 201)
}
