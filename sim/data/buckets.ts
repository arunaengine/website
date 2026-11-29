// A bucket's storage settings: compression, routing rules, the file check, moves, renames,
// the permanent delete preview, the distributed set and the database metadata.
import type {
  BucketCheckResponse,
  BucketCleanupResponse,
  BucketCompressionResponse,
  BucketMetadataAnswer,
  BucketRoutingResponse,
  CheckProgress,
  DatasetDescription,
  DeleteImpact,
  DistributedResponse,
  StorageRoutingRule,
} from '../../src/lib/api'
import { readJson, type Context, type Handler } from '../context'
import { datasetStore } from '../datasets/store'
import { rootOf, textOf } from '../datasets/crate'
import { json, Refusal, refuse } from '../router'
import type { SimState } from '../state'
import { makeUlid } from '../random'
import { bucketAdmin, bucketRead, type BucketAccess } from './access'
import { dataArea } from './model'

export const bucketRoutes: Record<string, Handler> = {
  'GET /data/buckets/{bucket}/storage/compression': (context) => json(compression(bucketRead(context))),
  'PUT /data/buckets/{bucket}/storage/compression': putCompression,
  'GET /data/buckets/{bucket}/storage/routing': (context) => json(routing(context, bucketRead(context))),
  'PUT /data/buckets/{bucket}/storage/routing': putRouting,
  'GET /data/buckets/{bucket}/storage/check': getCheck,
  'POST /data/buckets/{bucket}/storage/check': startCheck,
  'POST /data/buckets/{bucket}/storage/check/cleanup': cleanCheck,
  'GET /data/buckets/{bucket}/storage/move': getMove,
  'POST /data/buckets/{bucket}/storage/move': startMove,
  'POST /data/buckets/{bucket}/storage/rename/preview': (context) => renameKeys(context, true),
  'POST /data/buckets/{bucket}/storage/rename': (context) => renameKeys(context, false),
  'POST /data/buckets/{bucket}/storage/delete/preview': deletePreview,
  'GET /data/buckets/{bucket}/distribution': distribution,
  'GET /data/buckets/{bucket}/metadata': (context) => json(metadataAnswer(context.state, bucketRead(context))),
  'PUT /data/buckets/{bucket}/metadata': putMetadata,
}

function compression(access: BucketAccess): BucketCompressionResponse {
  const setting = access.profile.compression
  const encrypted = access.profile.encryption.mode !== 'off'
  return {
    bucket: access.bucket.name,
    mode: setting.mode,
    ...(setting.mode === 'zstd' ? { level: setting.level ?? 3, ...(encrypted ? { effective_level: Math.min(setting.level ?? 3, 19) } : {}) } : {}),
  }
}

async function putCompression(context: Context): Promise<Response> {
  const access = bucketAdmin(context)
  const body = await readJson<{ mode?: string; level?: number }>(context)
  if (body.mode !== 'off' && body.mode !== 'zstd') refuse(400, 'Unknown mode')
  if (body.mode === 'off' && body.level !== undefined) refuse(400, 'A level needs zstd')
  if (body.level !== undefined && (!Number.isInteger(body.level) || body.level < 1 || body.level > 22)) refuse(400, 'The level is outside 1 to 22')
  access.profile.compression = body.mode === 'zstd' ? { mode: 'zstd', level: body.level ?? 3 } : { mode: 'off' }
  context.state.changed()
  return json(compression(access))
}

// A class name the node table does not know is stored with a warning, as the record replicates.
const KNOWN_CLASSES = new Set(['archive'])

function routing(context: Context, access: BucketAccess): BucketRoutingResponse {
  const warnings = access.profile.routing.flatMap((rule) => (rule.target.class && !KNOWN_CLASSES.has(rule.target.class) ? [`This node has no storage class ${rule.target.class}.`] : []))
  return { bucket: access.bucket.name, rules: access.profile.routing, warnings }
}

async function putRouting(context: Context): Promise<Response> {
  const access = bucketAdmin(context)
  const body = await readJson<{ rules?: StorageRoutingRule[] }>(context)
  const rules = body.rules ?? refuse(400, 'Bad request')
  const backends = dataArea(context.state).backends.filter((backend) => backend.group_id === access.group.id && backend.nodeSlug === context.node.slug)
  const seen = new Set<string>()
  for (const rule of rules) {
    const target = rule.target ?? {}
    if (Boolean(target.backend_id) === Boolean(target.class)) refuse(400, 'A rule target names exactly one backend or class.')
    if (target.backend_id && !backends.some((backend) => backend.backend_id === target.backend_id)) refuse(400, 'The group does not own that backend.')
    const key = `${rule.exact}:${rule.key_prefix}`
    if (seen.has(key)) refuse(400, 'Two rules have the same prefix and match mode.')
    seen.add(key)
  }
  access.profile.routing = rules.map((rule) => ({ key_prefix: rule.key_prefix, exact: Boolean(rule.exact), target: rule.target }))
  context.state.changed()
  return json(routing(context, access))
}

function getCheck(context: Context): Response {
  const access = bucketRead(context)
  const { progress, broken } = access.profile.check
  const limit = Math.min(1000, Math.max(1, Number(context.url.searchParams.get('limit')) || 100))
  const after = context.url.searchParams.get('after') ?? ''
  const rest = broken.filter((entry) => entry.key > after)
  const page = rest.slice(0, limit)
  return json({ bucket: access.bucket.name, progress, broken: page, next: rest.length > limit ? page.at(-1)!.key : null } satisfies BucketCheckResponse)
}

// The check reads every stored version at once; simulated storage never loses a file.
function startCheck(context: Context): Response {
  const access = bucketAdmin(context)
  const now = context.state.now()
  const checked = context.state.store.listVersions(access.bucket, '').filter((entry) => !entry.deleteMarker).length
  const progress: CheckProgress = { checked, broken: 0, failed: 0, started_at_ms: now, finished_at_ms: now }
  access.profile.check = { progress, broken: [] }
  context.state.changed()
  return json(progress)
}

function cleanCheck(context: Context): Response {
  const access = bucketAdmin(context)
  const deleted = access.profile.check.broken.length
  access.profile.check.broken = []
  if (deleted) context.state.changed()
  return json({ bucket: access.bucket.name, deleted, kept: 0, denied: 0, next: null } satisfies BucketCleanupResponse)
}

// Simulated bytes always sit where the bucket's rules send them, so no version is misplaced.
function getMove(context: Context): Response {
  const access = bucketRead(context)
  const last = access.profile.move
  return json({ bucket: access.bucket.name, misplaced: 0, complete: true, ...(last ? { move_prefix: '', progress: last } : {}) })
}

async function startMove(context: Context): Promise<Response> {
  const access = bucketAdmin(context)
  const body = await readJson<{ prefix?: string }>(context).catch(() => ({ prefix: '' }))
  if (access.profile.encryption.mode !== 'off') throw new Refusal(409, 'The bucket is encrypted.', 'bucket_encrypted')
  const now = context.state.now()
  access.profile.move = { migrated: 0, skipped: 0, failed: 0, started_at_ms: now, finished_at_ms: now }
  context.state.changed()
  return json({ bucket: access.bucket.name, prefix: body.prefix ?? '', progress: access.profile.move })
}

function folderOf(text: unknown): string {
  const value = typeof text === 'string' ? text : ''
  if (value && (!value.endsWith('/') || value.startsWith('/') || value.split('/').some((part) => part === '.' || part === '..'))) refuse(400, 'Not a folder')
  return value
}

// The node keeps every version id; the simulated store writes the head anew and removes the old key.
async function renameKeys(context: Context, preview: boolean): Promise<Response> {
  const access = bucketAdmin(context)
  const body = await readJson<{ from?: string; to?: string; keys?: string[] }>(context)
  const from = folderOf(body.from)
  const to = folderOf(body.to)
  if (from === to) refuse(400, 'Both folders are equal')
  const { store } = context.state
  const heads = store.list(access.bucket, from, '', '', 1000)
  const chosen = preview ? heads.objects : heads.objects.filter((entry) => body.keys?.includes(entry.key))
  if (!preview && (body.keys ?? []).some((key) => !key.startsWith(from))) refuse(400, 'A key lies outside the folder')
  const items = chosen.map((head) => {
    const target = to + head.key.slice(from.length)
    const taken = store.head(access.bucket, target)
    return { from: head.key, to: target, versions: store.versions(access.bucket, head.key).map((entry) => entry.versionId), current: head.versionId, deleted: false, files: [], ...(taken && !taken.deleteMarker ? { conflict: 'The new name is taken.' } : {}) }
  })
  if (!preview) {
    if (items.some((item) => item.conflict)) throw new Refusal(409, 'A key has a conflict.', 'Conflict')
    for (const head of chosen) {
      store.copy(head, access.bucket, to + head.key.slice(from.length), access.person.id)
      store.remove(access.bucket, head.key, access.person.id)
    }
    context.state.changed()
  }
  return json({ bucket: access.bucket.name, items, truncated: heads.truncated })
}

async function deletePreview(context: Context): Promise<Response> {
  const access = bucketRead(context)
  const body = await readJson<{ kind?: string; key?: string; limit?: number; after?: string | null }>(context)
  if (!['file', 'folder', 'bucket'].includes(body.kind ?? '')) refuse(400, 'Invalid kind')
  const key = body.key ?? ''
  const versions = context.state.store.listVersions(access.bucket, body.kind === 'bucket' ? '' : key).filter((entry) => body.kind !== 'file' || entry.key === key)
  const stored = versions.filter((entry) => !entry.deleteMarker)
  const limit = Math.min(1000, Math.max(1, body.limit ?? 100))
  const after = body.after ?? ''
  const ordered = stored.map((entry) => ({ id: `${entry.key}\u0000${entry.versionId}`, entry })).sort((left, right) => (left.id < right.id ? -1 : 1)).filter((item) => item.id > after)
  const page = ordered.slice(0, limit)
  const bytes = stored.reduce((sum, entry) => sum + entry.size, 0)
  // Files on Aruna storage are kept per version; a group backend keeps the copy the link names.
  const files = access.profile.backendId ? 0 : stored.length
  const impact: DeleteImpact = {
    files: new Set(stored.map((entry) => entry.key)).size,
    versions: stored.length,
    bytes,
    storage_files: files,
    storage_bytes: files ? bytes : 0,
    kept_files: 0,
    complete: true,
    items: page.map(({ entry }) => ({ key: entry.key, version_id: entry.versionId, bytes: entry.size, storage_file: access.profile.backendId ? null : { path: `${access.bucket.name}/${entry.versionId}`, bytes: entry.size, kept: null } })),
    next: ordered.length > limit ? page.at(-1)!.id : null,
  }
  return json(impact)
}

/** The record revision of each set, advanced by every change of its members or settings. */
export function setRevisions(state: SimState): Map<string, number> {
  return state.area('data-sets', () => new Map<string, number>())
}

/** The set of a distributed bucket; one replica range, coordinated by the bucket's own node. */
export function distributedSet(state: SimState, access: BucketAccess): DistributedResponse | null {
  const replica = access.profile.replica
  if (!replica) return null
  const home = state.node(access.bucket.nodeSlug)
  const other = state.node(replica)
  const setId = makeUlid(access.bucket.createdAtMs, state.seed, 'set', access.bucket.name)
  const member = (node: typeof home, index: number) => ({ member_id: makeUlid(access.bucket.createdAtMs, state.seed, 'member', access.bucket.name, index), node_id: node.id, state: 'ready' as const, coverage: 'all' as const, strategy: 'copy' as const, admitted: true })
  const members = [member(home, 0), member(other, 1)]
  const offline = state.scenario.offlineNode
  return {
    set_id: setId,
    bucket: access.bucket.name,
    group_id: access.group.id,
    publisher: home.id,
    revision: setRevisions(state).get(setId) ?? 3,
    phase: 'active',
    serving: offline !== home.slug,
    conflicted: false,
    configuration_changes_unavailable: false,
    degraded: offline === replica,
    members,
    ranges: [{ range_id: makeUlid(access.bucket.createdAtMs, state.seed, 'range', access.bucket.name), lower: '', upper: null, lineage: null, coordinator: members[0]!.member_id, coordinator_node: home.id, epoch: 1, replicas: [members[1]!.member_id], degraded: offline === replica, unreachable_since_ms: null }],
    recommended_grant: `/${state.world.realmId}/g/${access.group.id}/data/*/${access.bucket.name}/**`,
    transfers: [],
    deletion: null,
    fenced_ranges: [],
    publications_closed: false,
  }
}

// An ordinary bucket answers 404, which the portal reads as "not distributed".
function distribution(context: Context): Response {
  const set = distributedSet(context.state, bucketRead(context))
  return set ? json(set) : refuse(404, 'Not found')
}

/** The dataset a database bucket names: its own, or the first dataset (not Profile) of its group. */
function databaseDocument(state: SimState, access: BucketAccess): string | null {
  const database = access.profile.metadata
  if (!database?.database) return database?.dataset ?? null
  if (!database.dataset) {
    const store = datasetStore(state)
    database.dataset = [...store.documents.values()].filter((document) => document.groupId === access.group.id && !document.path.startsWith('profiles/')).sort((left, right) => (left.id < right.id ? -1 : 1))[0]?.id ?? null
  }
  return database.dataset
}

function metadataAnswer(state: SimState, access: BucketAccess): BucketMetadataAnswer {
  const dataset = databaseDocument(state, access)
  const stored = access.profile.metadata
  if (!stored) return { metadata: null, description: null, description_unavailable: null }
  const metadata = { database: stored.database, parser: null, dataset }
  if (!dataset) return { metadata, description: null, description_unavailable: null }
  const store = datasetStore(state)
  const document = dataset ? store.documents.get(dataset) : undefined
  if (!document) return { metadata, description: null, description_unavailable: 'The linked dataset was not found.' }
  if (!store.canRead(document, access.person)) return { metadata, description: null, description_unavailable: 'You cannot read the linked dataset.' }
  const root = rootOf(store.head(document).crate)
  const description: DatasetDescription = {
    title: textOf(root?.name) || null,
    description: textOf(root?.description) || null,
    version: textOf(root?.version) || null,
    license: textOf((root?.license as { '@id'?: string } | undefined)?.['@id'] ?? root?.license) || null,
    identifiers: [],
  }
  return { metadata, description, description_unavailable: null }
}

async function putMetadata(context: Context): Promise<Response> {
  const access = bucketAdmin(context)
  const body = await readJson<{ metadata?: { database?: boolean; dataset?: string | null } | null }>(context)
  if (!('metadata' in body)) refuse(400, 'Missing metadata')
  if (body.metadata === null) access.profile.metadata = null
  else {
    const dataset = body.metadata?.dataset ?? null
    if (body.metadata?.database && !dataset) refuse(400, 'A database needs a dataset')
    if (dataset) datasetStore(context.state).readable(dataset, access.person)
    access.profile.metadata = { database: Boolean(body.metadata?.database), dataset }
  }
  context.state.changed()
  return json(metadataAnswer(context.state, access))
}
