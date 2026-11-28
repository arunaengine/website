// What a bucket's files are part of and where they came from: linked datasets, incoming paths,
// the runs that wrote them, releases, the object listing, small text writes and identifier rules.
import type {
  BucketRunsResponse,
  DataLinkDocument,
  DataLinksResponse,
  FileSource,
  FileSourcesResponse,
  FoundIdentifier,
  ObjectListResponse,
  PartOfResponse,
  PublishReleaseRequest,
  ReleaseListResponse,
} from '../../src/lib/api'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { runOrigin } from '../compute/store'
import { producedBy } from '../workflows/store'
import { rootOf, textOf, typesOf } from '../datasets/crate'
import { datasetStore } from '../datasets/store'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import { bucketAdmin, bucketRead, type BucketAccess } from './access'
import { dataArea, profileOf } from './model'

export const fileRoutes: Record<string, Handler> = {
  'GET /data/buckets/{bucket}/datasets': bucketLinks,
  'GET /data/buckets/{bucket}/objects/part-of': partOf,
  'GET /data/buckets/{bucket}/sources': (context) => json(sourcesOf(context.state, bucketRead(context))),
  'GET /data/buckets/{bucket}/sources/health': sourceHealth,
  'POST /data/buckets/{bucket}/sources/add': (context) => editSources(context),
  'POST /data/buckets/{bucket}/sources/remove': (context) => editSources(context),
  'GET /data/buckets/{bucket}/runs': bucketRuns,
  'GET /data/buckets/{bucket}/releases': (context) => json(releaseList(context.state, releaseReader(context))),
  'POST /data/buckets/{bucket}/releases': publishRelease,
  'GET /data/buckets/{bucket}/releases/{version_id}/files': releaseFiles,
  'GET /data/buckets/{bucket}/objects': listObjects,
  'POST /data/buckets/{bucket}/objects/text': writeText,
  'POST /data/identifier-rules/test': testRules,
}

interface Link {
  document: DataLinkDocument
}

/** Documents whose entities name `id`, or whose Dataset parts contain it, filtered by READ. */
function linksTo(state: SimState, context: Context, match: (named: string, part: boolean) => boolean): { found: Link[]; hidden: boolean } {
  const person = signedIn(context)
  const store = datasetStore(state)
  const found: Link[] = []
  let hidden = false
  for (const document of [...store.documents.values()].sort((left, right) => (left.id < right.id ? -1 : 1))) {
    const crate = store.head(document).crate
    const links = crate['@graph'].flatMap((entity) => {
      const named = String(entity['@id'])
      const part = typesOf(entity).includes('Dataset') && named.endsWith('/')
      return match(named, part) ? [{ id: named, part, subject_iris: [store.graphIri(document)] }] : []
    })
    if (!links.length) continue
    if (!store.canRead(document, person)) {
      hidden = true
      continue
    }
    const title = textOf(rootOf(crate)?.name) || null
    found.push({ document: { document_id: document.id, group_id: document.groupId, document_path: document.path, graph_iri: store.graphIri(document), title, links } })
  }
  return { found, hidden }
}

function bucketLinks(context: Context): Response {
  const access = bucketRead(context)
  const query = context.url.searchParams
  const key = query.get('key')
  const prefix = query.get('prefix')
  if ((key === null) === (prefix === null)) refuse(400, 'Give either key or prefix')
  const partsOnly = query.get('parts_only') === 'true'
  const base = `s3://${access.bucket.name}/`
  const { found, hidden } = linksTo(context.state, context, (named, part) => {
    if (prefix !== null) return named === base + prefix
    const id = base + key!
    if (part && id.startsWith(named) && named.startsWith(base)) return true
    return !partsOnly && named === id
  })
  const limit = Math.min(100, Math.max(1, Number(query.get('limit')) || 25))
  const after = query.get('after') ?? ''
  const rest = found.map((link) => link.document).filter((document) => document.document_id > after)
  const page = rest.slice(0, limit)
  const offline = context.state.scenario.offlineNode
  const response: DataLinksResponse = { documents: page, next_after: rest.length > limit ? page.at(-1)!.document_id : null, complete: !offline, hidden_references_exist: hidden, nodes_failed: offline ? 1 : 0, pending_materializations: 0, failed_materializations: 0 }
  return json(response)
}

function partOf(context: Context): Response {
  const access = bucketRead(context)
  const key = context.url.searchParams.get('key') ?? refuse(400, 'Bad request')
  const base = `s3://${access.bucket.name}/`
  const id = base + key
  const { found, hidden } = linksTo(context.state, context, (named, part) => part && named.startsWith(base) && id.startsWith(named))
  const datasets = found.slice(0, 10).map(({ document }) => ({ document_id: document.document_id, title: document.title, graph_iri: document.graph_iri, part_ids: document.links.map((link) => link.id) }))
  return json({ datasets, more: found.length > 10, complete: true, hidden_references_exist: hidden, more_datasets: '' } satisfies PartOfResponse)
}

/** Incoming paths: syncs into the bucket and storage links of its group on this node. */
function sourcesOf(state: SimState, access: BucketAccess): FileSourcesResponse {
  const area = dataArea(state)
  const syncs: FileSource[] = area.syncs
    .filter((sync) => sync.targetBucket === access.bucket.name)
    .map((sync) => ({ kind: 'sync', relationship_id: sync.id, source: sync.source, mode: sync.mode }))
  const links: FileSource[] = area.imports
    .filter((entry) => entry.bucket === access.bucket.name)
    .map((entry) => ({ kind: 'storage', import_id: entry.import_id, backend_id: entry.backend_id, backend_prefix: entry.backend_prefix, key_prefix: entry.key_prefix }))
  return { sources: [...syncs, ...links], complete: true }
}

// Simulated files are written to Aruna storage, so no version has an external source.
function sourceHealth(context: Context): Response {
  const access = bucketRead(context)
  const key = context.url.searchParams.get('key') ?? refuse(400, 'Bad request')
  const version = context.state.store.head(access.bucket, key, context.url.searchParams.get('version_id'))
  if (!version || version.deleteMarker) refuse(404, 'Not found')
  return json({ sources: [] })
}

async function editSources(context: Context): Promise<Response> {
  const access = bucketRead(context)
  if (!access.group.members.includes(access.person.id)) refuse(403, 'Forbidden')
  const body = await readJson<{ connector_id?: string; key?: string; prefix?: string }>(context)
  if (context.url.pathname.endsWith('/add')) {
    const connector = dataArea(context.state).connectors.find((entry) => entry.connector_id === body.connector_id && entry.group_id === access.group.id && entry.nodeSlug === context.node.slug)
    if (!connector) refuse(404, 'Connector not found on this node')
  }
  if (access.profile.replica) refuse(409, 'A distributed bucket keeps its sources.')
  const scanned = context.state.store.list(access.bucket, body.prefix ?? '', '', '', 100_000).objects.filter((entry) => !body.key || entry.key === body.key).length
  return json({ scanned, changed: 0, kept_last: 0, kept_unproven: 0, denied: 0, next: null })
}

function bucketRuns(context: Context): Response {
  const access = bucketRead(context)
  const prefix = context.url.searchParams.get('prefix') ?? ''
  const seen = new Map<string, { run_id: string; name: string | null; atMs: number }>()
  for (const head of context.state.store.list(access.bucket, prefix, '', '', 100_000).objects) {
    const run = runOrigin(context.state, head.versionId) ?? producedBy(context.state, head.versionId)
    if (run && !seen.has(run.runId)) seen.set(run.runId, { run_id: run.runId, name: null, atMs: head.lastModifiedMs })
  }
  const runs = [...seen.values()].sort((left, right) => right.atMs - left.atMs).map(({ run_id, name }) => ({ run_id, name }))
  return json({ runs, complete: true } satisfies BucketRunsResponse)
}

interface Release {
  key: string
  versionId: string
  label: string
  prefix: string
  files: Array<{ key: string; versionId: string; size: number }>
}

function releaseStore(state: SimState): Map<string, Release[]> {
  return state.area('data-releases', () => new Map<string, Release[]>())
}

/** The release crate a publication writes: the root pins every file under the prefix. */
function writeRelease(state: SimState, access: BucketAccess, request: { key: string; label: string; prefix: string }): Release {
  const files = state.store.list(access.bucket, request.prefix, '', '', 100_000).objects
    .filter((entry) => entry.key !== request.key)
    .map((entry) => ({ key: entry.key, versionId: entry.versionId, size: entry.size }))
  const crate = {
    '@context': 'https://w3id.org/ro/crate/1.1/context',
    '@graph': [
      { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' }, conformsTo: { '@id': 'https://w3id.org/ro/crate/1.1' } },
      { '@id': './', '@type': 'Dataset', name: `${access.bucket.name} ${request.label}`, version: request.label, hasPart: files.map((file) => ({ '@id': `s3://${access.bucket.name}/${file.key}?versionId=${file.versionId}` })) },
      ...files.map((file) => ({ '@id': `s3://${access.bucket.name}/${file.key}?versionId=${file.versionId}`, '@type': 'File', name: file.key, contentSize: String(file.size) })),
    ],
  }
  const stored = state.store.put(access.bucket, request.key, new TextEncoder().encode(JSON.stringify(crate, null, 2)), 'application/ld+json', access.person.id, { 'aruna-release': request.label })
  const release = { key: request.key, versionId: stored.versionId, label: request.label, prefix: request.prefix, files }
  const list = releaseStore(state).get(access.bucket.name) ?? []
  releaseStore(state).set(access.bucket.name, [...list.filter((entry) => entry.key !== request.key), release])
  return release
}

/** The bucket's releases; a seeded one is published on first read, as a curator once did. */
function releasesOf(state: SimState, access: BucketAccess): Release[] {
  const store = releaseStore(state)
  if (!store.has(access.bucket.name)) {
    store.set(access.bucket.name, [])
    for (const seeded of access.profile.releases) writeRelease(state, { ...access, person: state.world.people.find((person) => person.id === access.group.admins[0]) ?? access.person }, { key: `releases/${seeded.label}.json`, label: seeded.label, prefix: seeded.prefix })
  }
  return store.get(access.bucket.name)!
}

// Listing releases takes only a realm token; the bucket must still be held by this node.
function releaseReader(context: Context): BucketAccess {
  const person = signedIn(context)
  const bucket = context.state.bucket(context.params.bucket!)
  const profile = profileOf(context.state, bucket)
  if (profile.replica !== context.node.slug) context.state.requireOwner(bucket, context.node, context.url.pathname)
  const group = context.state.group(bucket.groupId)
  return { person, bucket, group, profile, admin: group.admins.includes(person.id) }
}

function releaseList(state: SimState, access: BucketAccess): ReleaseListResponse {
  return { bucket: access.bucket.name, releases: releasesOf(state, access).map((release) => ({ key: release.key, version_id: release.versionId, label: release.label, prefix: release.prefix })), complete: true }
}

async function publishRelease(context: Context): Promise<Response> {
  const access = bucketAdmin(context)
  const body = await readJson<PublishReleaseRequest>(context)
  if (!body.key || !body.label?.trim()) refuse(400, 'Bad request')
  if ((body.upstream ?? []).some((entry) => !/^https?:\/\//.test(entry.url))) refuse(400, 'Invalid identifier link')
  const current = releasesOf(context.state, access).find((entry) => entry.key === body.key && entry.label === body.label && entry.prefix === (body.prefix ?? ''))
  if (current) return json({ bucket: access.bucket.name, key: current.key, version_id: current.versionId, files: current.files.length, replayed: true })
  const release = writeRelease(context.state, access, { key: body.key, label: body.label.trim(), prefix: body.prefix ?? '' })
  context.state.changed()
  return json({ bucket: access.bucket.name, key: release.key, version_id: release.versionId, files: release.files.length, replayed: false })
}

function releaseFiles(context: Context): Response {
  const access = bucketRead(context)
  const query = context.url.searchParams
  const release = releasesOf(context.state, access).find((entry) => entry.versionId === context.params.version_id && entry.key === query.get('key')) ?? refuse(404, 'Not found')
  const prefix = query.get('prefix') ?? release.prefix
  const delimiter = query.get('delimiter') ?? ''
  if (delimiter && delimiter !== '/') refuse(400, 'Invalid delimiter')
  const limit = Math.min(1000, Math.max(1, Number(query.get('limit')) || 100))
  const after = query.get('after') ?? ''
  const folders = new Set<string>()
  const files: Release['files'] = []
  for (const file of release.files.filter((entry) => entry.key.startsWith(prefix)).sort((left, right) => (left.key < right.key ? -1 : 1))) {
    const rest = file.key.slice(prefix.length)
    const cut = delimiter ? rest.indexOf('/') : -1
    if (cut >= 0) folders.add(prefix + rest.slice(0, cut + 1))
    else if (file.key > after) files.push(file)
  }
  const page = files.slice(0, limit)
  return json({
    bucket: access.bucket.name,
    key: release.key,
    version_id: release.versionId,
    label: release.label,
    prefix: release.prefix,
    files: page.map((file) => ({ key: file.key, version_id: file.versionId, size: file.size, id: `s3://${access.bucket.name}/${file.key}?versionId=${file.versionId}` })),
    folders: after ? [] : [...folders],
    ...(files.length > limit ? { next: page.at(-1)!.key } : {}),
  })
}

function listObjects(context: Context): Response {
  const access = bucketRead(context)
  const query = context.url.searchParams
  const limit = Math.min(1000, Math.max(1, Number(query.get('limit')) || 100))
  const page = context.state.store.list(access.bucket, query.get('prefix') ?? '', query.get('delimiter') ?? '', query.get('cursor') ?? '', limit)
  const response: ObjectListResponse = {
    bucket: access.bucket.name,
    objects: page.objects.map((entry) => ({ key: entry.key, version_id: entry.versionId, size: entry.size, last_modified: isoTime(entry.lastModifiedMs), content_type: entry.contentType })),
    prefixes: page.prefixes,
    next_cursor: page.truncated ? page.nextToken : null,
  }
  return json(response)
}

const MAX_TEXT_BYTES = 1024 * 1024

async function writeText(context: Context): Promise<Response> {
  const access = bucketRead(context)
  const body = await readJson<{ key?: string; text?: string; content_type?: string }>(context)
  const key = body.key ?? ''
  if (!key || key.startsWith('/') || key.split('/').some((part) => part === '..')) refuse(400, 'The key is not a valid object key')
  const bytes = new TextEncoder().encode(body.text ?? '')
  if (bytes.length > MAX_TEXT_BYTES) refuse(413, 'The text is larger than 1 MiB')
  const type = body.content_type ?? 'text/plain'
  const stored = context.state.store.put(access.bucket, key, bytes, type, access.person.id)
  context.state.changed()
  return json({ bucket: access.bucket.name, key, version_id: stored.versionId, size: bytes.length, content_type: type, node_id: context.node.id })
}

interface RuleBody {
  name: string
  pattern: string
  target: 'key' | 'source_url'
  url_template: string
}

// The node uses Rust regexes; JavaScript reads the named group `(?P<id>...)` as `(?<id>...)`.
async function testRules(context: Context): Promise<Response> {
  signedIn(context)
  const body = await readJson<{ parser?: { rules?: RuleBody[] }; key?: string; source_url?: string | null }>(context)
  const found: FoundIdentifier[] = []
  for (const rule of body.parser?.rules ?? []) {
    let pattern: RegExp
    try {
      pattern = new RegExp(rule.pattern.replace(/\(\?P</g, '(?<'))
    } catch {
      return refuse(400, `Invalid rule ${rule.name}`)
    }
    if (!/^https?:\/\//.test(rule.url_template) || !pattern.source.includes('?<id>')) refuse(400, `Invalid rule ${rule.name}`)
    const text = rule.target === 'key' ? body.key ?? '' : body.source_url ?? ''
    const id = pattern.exec(text)?.groups?.id
    if (id) found.push({ name: rule.name, value: id, url: rule.url_template.replace('{id}', encodeURIComponent(id)), target: rule.target })
  }
  return json({ identifiers: found })
}
