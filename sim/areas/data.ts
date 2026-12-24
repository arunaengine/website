// Data routes of the REST API: bucket facts, storage and syncs as the Data pages read them.
// Each route answers only on the node that holds the bucket, as the node does.
import type { StorageDeletionPreflight, StorageDeletionScope } from '../../src/lib/storageDeletion'
import type {
  BucketUsageResponse,
  OriginResponse,
  StagingReferencesResponse,
} from '../../src/lib/api'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { runOrigin } from '../compute/store'
import { json, refuse } from '../router'
import type { ObjectVersion } from '../storage'
import { producedBy } from '../workflows/store'
import type { Bucket } from '../world'
import { bucketRead } from '../data/access'
import { backendRoutes } from '../data/backends'
import { spreadRoutes } from '../data/spread'
import { blobRoutes } from '../data/blobs'
import { bucketRoutes } from '../data/buckets'
import { connectorRoutes } from '../data/connectors'
import { setRoutes } from '../data/sets'
import { syncRoutes } from '../data/syncs'
import { fileRoutes } from '../data/files'
import { jobRoutes } from '../data/jobs'
import { keyRoutes } from '../data/keys'
import { placementRoutes } from '../data/placement'

export const dataRoutes: Record<string, Handler> = {
  'GET /data/buckets/{bucket}/usage': bucketUsage,
  'GET /data/buckets/{bucket}/objects/origin': fileOrigin,
  // Simulated files are all node-local bytes, none is a reference.
  'GET /data/staging/references': (context) => (ownBucket(context, context.url.searchParams.get('bucket') ?? ''), json({ entries: [], complete: true } satisfies StagingReferencesResponse)),
  'POST /data/storage/deletion/preflight': deletionPreflight,
  ...keyRoutes,
  ...bucketRoutes,
  ...placementRoutes,
  ...fileRoutes,
  ...backendRoutes,
  ...spreadRoutes,
  ...connectorRoutes,
  ...setRoutes,
  ...jobRoutes,
  ...syncRoutes,
  ...blobRoutes,
}

/** The bucket, readable by the caller and held by the answering node. */
export function ownBucket(context: Context, name = context.params.bucket!): Bucket {
  return bucketRead(context, name).bucket
}

function fileOrigin(context: Context): Response {
  const bucket = ownBucket(context)
  const key = context.url.searchParams.get('key') ?? refuse(400, 'Bad request')
  const version = context.state.store.head(bucket, key, context.url.searchParams.get('version_id'))
  if (!version || version.deleteMarker) refuse(404, 'Not found')
  return json(originOf(context, version))
}

/** How a stored version came to be: a run's output or an upload through this node. */
export function originOf(context: Context, version: ObjectVersion): OriginResponse {
  const run = runOrigin(context.state, version.versionId) ?? producedBy(context.state, version.versionId)
  return {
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
