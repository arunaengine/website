// Sync relationships between buckets of the realm, and the rejected sync events a node keeps.
// Both ends are realm nodes, so a sync copies its files at once; only metadata replicates by itself.
import type {
  CreateSyncRelationshipRequest,
  SyncRelationship,
  SyncRelationshipDetail,
  SyncRelationshipListResponse,
  UpdateSyncRelationshipRequest,
} from '../../src/lib/api'
import type { QuarantineInspect, QuarantinePage, QuarantineRecord } from '../../src/lib/quarantine'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import { writersOf, type Bucket, type Person } from '../world'
import { bucketRead, noContent, realmConfig } from './access'
import { dataArea, type QuarantineRow, type SimSync } from './model'

export const syncRoutes: Record<string, Handler> = {
  'GET /data/sync/relationships': listSyncs,
  'POST /data/sync/relationships': createSync,
  'GET /data/sync/relationships/{id}': (context) => json(detail(context.state, ownSync(context, false))),
  'PATCH /data/sync/relationships/{id}': updateSync,
  'DELETE /data/sync/relationships/{id}': deleteSync,
  'POST /data/sync/relationships/{id}/run': (context) => {
    const sync = ownSync(context, true)
    const queued = copyFiles(context.state, sync, signedIn(context))
    return json({ relationship_id: sync.id, queued })
  },
  'GET /data/sync/quarantine': listQuarantine,
  'DELETE /data/sync/quarantine': pruneQuarantine,
  'GET /data/sync/quarantine/{record_id}': (context) => {
    const row = ownRow(context)
    return json({ record: recordOf(row), event: row.event } satisfies QuarantineInspect)
  },
  'POST /data/sync/quarantine/{record_id}/acknowledge': (context) => {
    const row = ownRow(context)
    row.acknowledged = true
    context.state.changed()
    return json(recordOf(row))
  },
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/
const HEX = /^(?:[0-9a-f]{2})+$/i

function view(sync: SimSync): SyncRelationship {
  const { sourceBucket: _source, targetBucket: _target, pendingJobs: _pending, ...rest } = sync
  return rest
}

function prefixOf(arn: string): string {
  return arn.split(':s3/')[1]?.split('/').slice(1).join('/') ?? ''
}

function overlaps(left: string, right: string): boolean {
  return left.startsWith(right) || right.startsWith(left)
}

function ends(state: SimState, sync: SimSync): { source: Bucket | undefined; target: Bucket | undefined } {
  const find = (name: string) => state.world.buckets.find((bucket) => bucket.name === name)
  return { source: find(sync.sourceBucket), target: find(sync.targetBucket) }
}

function listSyncs(context: Context): Response {
  const person = signedIn(context)
  const query = context.url.searchParams
  const bucket = query.get('bucket')
  const prefix = query.get('prefix')
  if (bucket === '' || prefix === '') refuse(400, 'The bucket or prefix filter was present but empty')
  const direction = query.get('direction') ?? 'both'
  const own = dataArea(context.state).syncs.filter((sync) => sync.created_by === person.id)
  const pick = (side: 'source' | 'target') =>
    own.filter((sync) => {
      const end = ends(context.state, sync)[side]
      if (end?.nodeSlug !== context.node.slug) return false
      if (bucket && end.name !== bucket) return false
      return prefix === null || overlaps(prefixOf(side === 'source' ? sync.source : sync.target), prefix)
    }).map(view)
  const answer: SyncRelationshipListResponse = { outgoing: direction === 'in' ? [] : pick('source'), incoming: direction === 'out' ? [] : pick('target') }
  return json(answer)
}

/** Only the creator reads or changes a relationship; a change asks the node that holds the source. */
function ownSync(context: Context, sourceSide: boolean): SimSync {
  const person = signedIn(context)
  if (!ULID.test(context.params.id!)) refuse(400, 'Not a relationship id')
  const sync = dataArea(context.state).syncs.find((entry) => entry.id === context.params.id)
  const { source, target } = sync ? ends(context.state, sync) : { source: undefined, target: undefined }
  const held = source?.nodeSlug === context.node.slug || (!sourceSide && target?.nodeSlug === context.node.slug)
  if (!sync || !held) return refuse(404, 'Not found')
  if (sync.created_by !== person.id) refuse(403, 'The relationship was created by another user.')
  if (sourceSide) bucketRead(context, source!.name)
  return sync
}

function detail(state: SimState, sync: SimSync): SyncRelationshipDetail {
  const lag = sync.pendingJobs ? state.now() - Date.parse(sync.status.last_synced_at ?? sync.created_at) : null
  return { relationship: view(sync), pending_jobs: sync.pendingJobs, oldest_lag_ms: lag, last_synced_at: sync.status.last_synced_at ?? null, last_error: sync.status.last_error ?? null }
}

/** Copies the source's current files the target lacks; a reference sync copies nothing. */
function copyFiles(state: SimState, sync: SimSync, person: Person): number {
  const { source, target } = ends(state, sync)
  if (!source || !target || sync.mode === 'reference' || sync.state === 'paused') return 0
  const from = prefixOf(sync.source)
  const to = prefixOf(sync.target)
  let copied = 0
  let bytes = 0
  for (const head of state.store.list(source, from, '', '', 100_000).objects) {
    const key = to + head.key.slice(from.length)
    if (state.store.head(target, key)?.etag === head.etag) continue
    state.store.copy(head, target, key, person.id)
    copied++
    bytes += head.size
  }
  const counters = sync.status.counters
  sync.status = { ...sync.status, last_synced_at: isoTime(state.now()), last_error: null, counters: { ...counters, versions_synced: counters.versions_synced + copied, bytes_synced: counters.bytes_synced + bytes, consecutive_failures: 0 } }
  if (sync.state === 'failed') sync.state = 'enabled'
  sync.failure_reason = null
  sync.pendingJobs = 0
  state.changed()
  return copied
}

function endpoint(text: string | undefined): string {
  const prefix = text ?? ''
  if (prefix && (prefix.startsWith('/') || prefix.split('/').includes('..'))) refuse(400, 'The prefix is not a confined relative path.')
  return prefix
}

async function createSync(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<CreateSyncRelationshipRequest>(context)
  if (!body.source?.bucket || !body.target?.bucket || body.source.bucket.includes('/') || body.target.bucket.includes('/')) refuse(400, 'A bucket name is empty or contains /.')
  const source = bucketRead(context, body.source.bucket).bucket
  const targetNode = context.state.world.nodes.find((node) => node.id === body.target.node_id) ?? refuse(404, 'The target node is unknown.')
  const target = context.state.world.buckets.find((bucket) => bucket.name === body.target.bucket && bucket.nodeSlug === targetNode.slug) ?? refuse(404, 'The target node does not know the target bucket.')
  if (!writersOf(context.state.group(target.groupId)).includes(person.id)) refuse(403, 'No WRITE on the target bucket.')
  const from = endpoint(body.source.prefix)
  const to = endpoint(body.target.prefix)
  if (source.name === target.name && from === to) refuse(400, 'The endpoints are identical.')
  const arn = (bucket: Bucket, prefix: string) => `arn:aruna:${context.state.world.realmId}:${context.state.node(bucket.nodeSlug).id}:s3/${bucket.name}${prefix ? `/${prefix}` : ''}`
  const area = dataArea(context.state)
  if (area.syncs.some((sync) => sync.source === arn(source, from) && sync.target === arn(target, to) && sync.mode === body.mode && sync.state === 'enabled')) refuse(409, 'An enabled relationship with the same source, target and mode already exists.')
  const sync: SimSync = {
    id: context.state.nextId('sync'),
    sourceBucket: source.name,
    targetBucket: target.name,
    pendingJobs: 0,
    source: arn(source, from),
    target: arn(target, to),
    mode: body.mode,
    reference_handling: body.mode === 'reference' ? 'preserve' : body.reference_handling,
    replicate_deletes: Boolean(body.replicate_deletes),
    created_by: person.id,
    created_at: isoTime(context.state.now()),
    state: 'enabled',
    failure_reason: null,
    status: { last_synced_at: null, last_error: null, counters: { versions_synced: 0, bytes_synced: 0, failures: 0, consecutive_failures: 0 }, awaiting_key: 0 },
    plaintext: Boolean(body.plaintext),
  }
  area.syncs.push(sync)
  copyFiles(context.state, sync, person)
  return json(view(sync), 201)
}

async function updateSync(context: Context): Promise<Response> {
  const sync = ownSync(context, true)
  const body = await readJson<UpdateSyncRelationshipRequest>(context)
  if (sync.mode === 'reference' && body.reference_handling && body.reference_handling !== 'preserve') refuse(400, 'A reference sync keeps preserve.')
  if (body.reference_handling) sync.reference_handling = body.reference_handling
  const resumed = body.state === 'enabled' && sync.state !== 'enabled'
  if (body.state) sync.state = body.state
  if (resumed) copyFiles(context.state, sync, signedIn(context))
  context.state.changed()
  return json(view(sync))
}

function deleteSync(context: Context): Response {
  const sync = ownSync(context, false)
  const { source, target } = ends(context.state, sync)
  const here = source?.nodeSlug === context.node.slug ? source : target
  if (!here || !writersOf(context.state.group(here.groupId)).includes(signedIn(context).id)) refuse(403, 'No WRITE on the bucket of this node.')
  const area = dataArea(context.state)
  area.syncs.splice(area.syncs.indexOf(sync), 1)
  context.state.changed()
  return noContent()
}

function recordOf(row: QuarantineRow): QuarantineRecord {
  const { nodeSlug: _node, event: _event, ...record } = row
  return record
}

const MAX_RECORDS = 10_000
const MAX_BYTES = 64 * 1024 * 1024

function rowsHere(context: Context): QuarantineRow[] {
  realmConfig(context)
  const query = context.url.searchParams
  for (const name of ['cursor', 'topic']) {
    const value = query.get(name)
    if (value !== null && !HEX.test(value)) refuse(400, `The ${name} is not valid hex`)
  }
  const topic = query.get('topic')
  return dataArea(context.state).quarantine
    .filter((row) => row.nodeSlug === context.node.slug && (!topic || row.topic === topic))
    .sort((left, right) => (left.id < right.id ? -1 : 1))
}

function usage(context: Context) {
  const rows = dataArea(context.state).quarantine.filter((row) => row.nodeSlug === context.node.slug)
  return { records: rows.length, bytes: rows.reduce((sum, row) => sum + row.event_bytes, 0), max_records: MAX_RECORDS, max_bytes: MAX_BYTES }
}

function listQuarantine(context: Context): Response {
  const cursor = context.url.searchParams.get('cursor') ?? ''
  const limit = Math.min(200, Math.max(1, Number(context.url.searchParams.get('limit')) || 50))
  const rest = rowsHere(context).filter((row) => row.id > cursor)
  const page = rest.slice(0, limit)
  return json({ records: page.map(recordOf), ...(rest.length > limit ? { next_cursor: page.at(-1)!.id } : {}), usage: usage(context) } satisfies QuarantinePage)
}

// A prune drops acknowledged evidence only; unacknowledged rows stay for an operator to read.
function pruneQuarantine(context: Context): Response {
  const rows = rowsHere(context)
  const pruned = rows.filter((row) => row.acknowledged)
  const area = dataArea(context.state)
  area.quarantine = area.quarantine.filter((row) => !pruned.includes(row))
  if (pruned.length) context.state.changed()
  return json({ pruned: pruned.length, scanned: rows.length, usage: usage(context) })
}

function ownRow(context: Context): QuarantineRow {
  realmConfig(context)
  if (!HEX.test(context.params.record_id!)) refuse(400, 'The row id is not valid hex')
  return dataArea(context.state).quarantine.find((row) => row.id === context.params.record_id && row.nodeSlug === context.node.slug) ?? refuse(404, 'Not found')
}
