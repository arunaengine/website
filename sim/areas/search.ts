// Realm-wide search over buckets, objects, groups and users; an offline node counts as failed.
import type {
  BucketSearchHit,
  BucketSearchResponse,
  ObjectSearchHit,
  ObjectSearchResponse,
  UnifiedSearchResponse,
} from '../../src/lib/api'
import { isoTime, paging, signedIn, type Context, type Handler } from '../context'
import { searchDocuments } from '../datasets/checks'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import type { Bucket, Person } from '../world'

export const searchRoutes: Record<string, Handler> = {
  'GET /search/buckets': (context) => json(bucketSearch(context)),
  'GET /search/objects': objectSearch,
  'GET /search': unifiedSearch,
}

/** Buckets whose group the person belongs to, on nodes that answer right now. */
export function readableBuckets(state: SimState, person: Person): Bucket[] {
  const groups = new Set(state.world.groups.filter((group) => group.members.includes(person.id)).map((group) => group.id))
  return state.world.buckets.filter((bucket) => groups.has(bucket.groupId) && bucket.nodeSlug !== state.scenario.offlineNode)
}

export function bucketHit(state: SimState, bucket: Bucket): BucketSearchHit {
  const node = state.node(bucket.nodeSlug)
  return {
    arn: `arn:aruna:${state.world.realmId}:${node.id}:s3/${bucket.name}`,
    bucket: bucket.name,
    node_id: node.id,
    group_id: bucket.groupId,
    group_name: state.world.groups.find((group) => group.id === bucket.groupId)?.name ?? null,
    created_at: isoTime(bucket.createdAtMs),
  }
}

function coverage(state: SimState) {
  const offline = state.world.nodes.filter((node) => node.slug === state.scenario.offlineNode)
  return { nodes_queried: state.world.nodes.length, nodes_failed: offline.length, failed_nodes: offline.map((node) => node.id) }
}

function bucketSearch(context: Context): BucketSearchResponse {
  const person = signedIn(context)
  const { url, state } = context
  const term = (url.searchParams.get('q') ?? '').trim().toLowerCase()
  const groupId = url.searchParams.get('group_id')
  const { limit, offset } = paging(url, 10, 50)
  // No simulated bucket is a database yet, so that search finds none.
  const matches = url.searchParams.get('database') === 'true'
    ? []
    : readableBuckets(state, person).filter((bucket) => (!groupId || bucket.groupId === groupId) && bucket.name.includes(term))
  const page = matches.slice(offset, offset + limit)
  const next = offset + limit < matches.length ? String(offset + limit) : null
  return { hits: page.map((bucket) => bucketHit(state, bucket)), ...coverage(state), next_cursor: next }
}

function objectSearch(context: Context): Response {
  const person = signedIn(context)
  const { url, state } = context
  const term = (url.searchParams.get('q') ?? '').trim().toLowerCase()
  if (!term) refuse(400, 'Bad request')
  const only = url.searchParams.get('bucket')
  const { limit, offset } = paging(url, 10, 100)
  const mode = (url.searchParams.get('mode') ?? 'distributed_best_effort') as ObjectSearchResponse['coverage']['mode']
  const hits: ObjectSearchHit[] = []
  for (const bucket of readableBuckets(state, person)) {
    if (only && bucket.name !== only) continue
    for (const version of state.store.list(bucket, '', '', '', Number.MAX_SAFE_INTEGER).objects) {
      if (!version.key.toLowerCase().includes(term)) continue
      hits.push({ kind: 'object', mode, issuer_node_id: state.node(bucket.nodeSlug).id, group_id: bucket.groupId, bucket: bucket.name, key: version.key, size: version.size, updated_at: isoTime(version.lastModifiedMs) })
    }
  }
  const page = hits.slice(offset, offset + limit)
  const failed = coverage(state)
  const now = isoTime(state.now())
  const response: ObjectSearchResponse = {
    hits: page,
    next_cursor: offset + limit < hits.length ? String(offset + limit) : null,
    coverage: {
      scope: 'realm',
      mode,
      index_freshness: { source: 'simulated', as_of: now },
      nodes_queried: failed.nodes_queried,
      nodes_failed: failed.nodes_failed,
      failed_partitions: failed.failed_nodes,
      omitted_partitions: 0,
      complete: failed.nodes_failed === 0,
      truncated: false,
      partitions: state.world.nodes.map((node) => ({ node_id: node.id, observed_at: now, truncated: false })),
    },
  }
  return json(response)
}

function unifiedSearch(context: Context): Response {
  const person = signedIn(context)
  const { url, state } = context
  const types = (url.searchParams.get('types') ?? 'documents,buckets,groups,users').split(',')
  const term = (url.searchParams.get('q') ?? '').trim().toLowerCase()
  const { limit } = paging(url, 10, 100)
  const response: UnifiedSearchResponse = {}
  if (types.includes('documents')) {
    const hits = searchDocuments(state, person, { q: term, conformsTo: url.searchParams.get('conforms_to'), groupId: url.searchParams.get('group_id') })
    response.documents = { hits: hits.slice(0, limit), next_cursor: null, nodes_queried: state.world.nodes.length, nodes_failed: state.scenario.offlineNode ? 1 : 0, truncated: false }
  }
  if (types.includes('buckets')) {
    const hits = readableBuckets(state, person).filter((bucket) => bucket.name.includes(term)).slice(0, limit)
    response.buckets = { hits: hits.map((bucket) => bucketHit(state, bucket)), ...coverage(state), next_cursor: null }
  }
  if (types.includes('groups')) {
    const hits = state.world.groups.filter((group) => group.name.toLowerCase().includes(term)).slice(0, limit)
    response.groups = { hits: hits.map((group) => ({ group_id: group.id, display_name: group.name })), next_cursor: null }
  }
  if (types.includes('users')) {
    const hits = state.world.people.filter((entry) => entry.name.toLowerCase().includes(term)).slice(0, limit)
    response.users = { hits: hits.map((entry) => ({ user_id: entry.id, name: entry.name })), next_cursor: null }
  }
  return json(response)
}
