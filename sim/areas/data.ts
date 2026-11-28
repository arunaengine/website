// Data routes of the REST API: bucket facts, storage and syncs as the Data pages read them.
// Each route answers only on the node that holds the bucket, as the node does.
import type { StorageDeletionPreflight, StorageDeletionScope } from '../../src/lib/storageDeletion'
import type {
  BucketCheckResponse,
  BucketCompressionResponse,
  BucketEncryptionResponse,
  BucketMetadataAnswer,
  BucketUsageResponse,
  ListGroupBackendsResponse,
  OriginResponse,
  StagingReferencesResponse,
  StorageBucket,
  SyncRelationshipListResponse,
} from '../../src/lib/api'
import { isoTime, paging, readJson, signedIn, type Context, type Handler } from '../context'
import { runOrigin } from '../compute/store'
import { json, refuse } from '../router'
import { producedBy } from '../workflows/store'
import type { Bucket } from '../world'

export const dataRoutes: Record<string, Handler> = {
  'GET /data/buckets/{bucket}/usage': bucketUsage,
  'GET /data/groups/{group_id}/storage/buckets': storageBuckets,
  // The example realm holds no syncs, so the list is truly empty.
  'GET /data/sync/relationships': (context) => (signedIn(context), json({ outgoing: [], incoming: [] } satisfies SyncRelationshipListResponse)),
  'GET /data/buckets/{bucket}/objects/origin': fileOrigin,
  // No simulated bucket is distributed; the node answers an ordinary bucket with 404.
  'GET /data/buckets/{bucket}/distribution': (context) => (ownBucket(context), refuse(404, 'Not found')),
  'GET /data/buckets/{bucket}/storage/encryption': encryption,
  'GET /data/buckets/{bucket}/storage/compression': (context) => json({ bucket: ownBucket(context).name, mode: 'off' } satisfies BucketCompressionResponse),
  // No check has run on a simulated bucket yet.
  'GET /data/buckets/{bucket}/storage/check': (context) => json({ bucket: ownBucket(context).name, progress: null, broken: [], next: null } satisfies BucketCheckResponse),
  // Simulated files are all node-local bytes, none is a reference.
  'GET /data/staging/references': (context) => (ownBucket(context, context.url.searchParams.get('bucket') ?? ''), json({ entries: [] } satisfies StagingReferencesResponse)),
  // Groups keep their files on Aruna storage only: no linked storages and no imports.
  'GET /data/groups/{group_id}/storage/backends': (context) => (groupMember(context), json({ backends: [] } satisfies ListGroupBackendsResponse)),
  'GET /data/groups/{group_id}/storage/imports': (context) => (groupMember(context), json({ imports: [] })),
  'POST /data/storage/deletion/preflight': deletionPreflight,
  // No simulated bucket is a database or links a dataset.
  'GET /data/buckets/{bucket}/metadata': (context) => (ownBucket(context), json({ metadata: null, description: null, description_unavailable: null } satisfies BucketMetadataAnswer)),
}

function groupMember(context: Context) {
  context.state.requireMember(signedIn(context), context.state.group(context.params.group_id!))
}

/** The bucket, readable by the caller and held by the answering node. */
export function ownBucket(context: Context, name = context.params.bucket!): Bucket {
  const person = signedIn(context)
  const bucket = context.state.bucket(name)
  context.state.requireMember(person, context.state.group(bucket.groupId))
  context.state.requireOwner(bucket, context.node, context.url.pathname)
  return bucket
}

function fileOrigin(context: Context): Response {
  const bucket = ownBucket(context)
  const key = context.url.searchParams.get('key') ?? refuse(400, 'Bad request')
  const version = context.state.store.head(bucket, key, context.url.searchParams.get('version_id'))
  if (!version || version.deleteMarker) refuse(404, 'Not found')
  const run = runOrigin(context.state, version.versionId) ?? producedBy(context.state, version.versionId)
  const origin: OriginResponse = {
    version_id: version.versionId,
    created_by: version.createdBy,
    created_at: isoTime(version.lastModifiedMs),
    origin: run ? { kind: 'job', run_id: run.runId, started_by: run.startedBy } : { kind: 'upload', node_id: context.node.id, client: 'portal' },
    hop: null,
    source: null,
    projection: run ? [{ property: 'CreateAction', run_id: run.runId }] : [],
    releases: [],
    releases_complete: true,
  }
  return json(origin)
}

function encryption(context: Context): Response {
  const person = signedIn(context)
  const bucket = ownBucket(context)
  const admin = context.state.group(bucket.groupId).admins.includes(person.id)
  const answer: BucketEncryptionResponse = {
    bucket: bucket.name,
    mode: 'off',
    bucket_id: null,
    storage_generation: 0,
    key_generation: 0,
    public_key: null,
    fingerprint: null,
    cipher: 'chacha20_poly1305',
    block_keys: 'content_derived',
    max_unlock_ms: null,
    unlock: null,
    generations: [],
    holders: null,
    recovery: null,
    transition: null,
    caller: { holder: false, ready_copy: false, admin },
    abe: null,
  }
  return json(answer)
}

// The node evaluates no backlinks for an ordinary bucket here; the references preflight does that.
async function deletionPreflight(context: Context): Promise<Response> {
  const person = signedIn(context)
  const { scope } = await readJson<{ scope: StorageDeletionScope }>(context)
  const bucket = ownBucket(context, scope.bucket)
  const prefix = scope.kind === 'file' ? scope.key : scope.kind === 'prefix' ? scope.prefix : ''
  const versions = context.state.store.listVersions(bucket, prefix).filter((entry) => scope.kind !== 'file' || entry.key === scope.key)
  const heads = new Set<string>()
  let markers = 0
  for (const entry of versions) {
    if (entry.deleteMarker) markers++
    else if (!heads.has(entry.key) && context.state.store.head(bucket, entry.key)?.versionId === entry.versionId) heads.add(entry.key)
  }
  const answer: StorageDeletionPreflight = {
    scope,
    counts: { current_heads: heads.size, noncurrent_versions: versions.length - markers - heads.size, delete_markers: markers, open_multipart_uploads: 0, complete: true },
    sync_relationships_apply_to_bucket_delete: false,
    sync_relationships: [],
    permissions: { read: true, purge: context.state.group(bucket.groupId).admins.includes(person.id) },
    truncation: { truncated: false, versions_truncated: false, multipart_uploads_truncated: false },
    reference_coverage: { complete: false, hidden_references_exist: null, queried_nodes: 0, failed_nodes: 0, index_freshness: 'not_evaluated', excluded: ['realm_backlink_fanout_unavailable', 'imported_relative_or_external_file_ids'] },
  }
  return json(answer)
}

function bucketUsage(context: Context): Response {
  const bucket = ownBucket(context)
  const versions = context.state.store.listVersions(bucket, '')
  const live = context.state.store.liveCount(bucket)
  const stored = versions.filter((entry) => !entry.deleteMarker)
  const usage: BucketUsageResponse = {
    bucket: bucket.name,
    objects: live.objects,
    versions: stored.length,
    delete_markers: versions.length - stored.length,
    open_multipart_uploads: 0,
    logical_bytes: stored.reduce((sum, entry) => sum + entry.size, 0),
    current_bytes: live.bytes,
    referenced_bytes: 0,
    complete: true,
  }
  return json(usage)
}

// Group admins only, as the node gates it; every simulated bucket keeps its files on Aruna storage.
function storageBuckets(context: Context): Response {
  const person = signedIn(context)
  const group = context.state.group(context.params.group_id!)
  context.state.requireGroupAdmin(person, group)
  const { limit } = paging(context.url, 100, 1000)
  const after = context.url.searchParams.get('after') ?? ''
  const own = context.state.world.buckets
    .filter((bucket) => bucket.groupId === group.id && bucket.nodeSlug === context.node.slug && bucket.name > after)
    .sort((left, right) => (left.name < right.name ? -1 : 1))
  const page = own.slice(0, limit).map((bucket): StorageBucket => ({ bucket: bucket.name, backend_id: null, provider_bucket: null, folder: null, shared: false, import_id: null, write_pattern: null }))
  return json({ buckets: page, next: own.length > limit ? page.at(-1)!.bucket : null })
}
