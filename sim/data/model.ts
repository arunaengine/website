// The data area's own state: bucket settings, group storage, syncs, policies and jobs.
// Made from the seed on first use, so each bucket shows the same settings on every page.
import type {
  BackendImport,
  BrokenFile,
  BucketLimits,
  CheckProgress,
  GroupBackendResponse,
  MoveProgress,
  SourceConnectorSummary,
  StorageRoutingRule,
  SyncRelationship,
} from '../../src/lib/api'
import type { PolicyRefBody, PolicyResponse } from '../../src/lib/placementPolicies'
import { isoTime } from '../context'
import { hashParts, makeUlid } from '../random'
import type { SimState } from '../state'
import type { ObjectVersion } from '../storage'
import { findGroup, type Bucket, type Group, type World } from '../world'

export interface EncryptionSetting {
  mode: 'off' | 'node_managed' | 'vault_locked'
  bucketId: string | null
  storageGeneration: number
  keyGeneration: number
  cipher: 'chacha20_poly1305' | 'aes256_gcm'
  blockKeys: 'content_derived' | 'unique'
  maxUnlockMs: number | null
  locked: boolean
  lockedAtMs: number | null
  lockReason: 'manual' | 'timed' | 'restart' | null
  /** Holders granted by an admin; the creator and the group admins hold a key anyway. */
  granted: Array<{ userId: string; by: string; atMs: number }>
  events: Array<{ id: string; atMs: number; action: string; actor: string | null; generation: number | null }>
}

export interface BucketProfile {
  encryption: EncryptionSetting
  compression: { mode: 'off' | 'zstd'; level?: number }
  routing: StorageRoutingRule[]
  placement: { policies: PolicyRefBody[]; generation: number }
  check: { progress: CheckProgress | null; broken: BrokenFile[] }
  move: MoveProgress | null
  /** What the bucket keeps itself; a database bucket names its dataset, found on first read. */
  metadata: { database: boolean; dataset: string | null } | null
  /** The node the bucket's bytes are kept on besides its own, for a distributed bucket. */
  replica: string | null
  /** The group storage the bucket's bytes go to; null for Aruna storage. */
  backendId: string | null
  releases: Array<{ key: string; versionId: string; label: string; prefix: string }>
}

export interface SimBackend extends GroupBackendResponse {
  nodeSlug: string
}

export interface SimImport extends BackendImport {
  groupId: string
  nodeSlug: string
}

export interface SimConnector extends SourceConnectorSummary {
  nodeSlug: string
}

export interface SimSync extends SyncRelationship {
  sourceBucket: string
  targetBucket: string
  pendingJobs: number
}

/** A rejected sync event this node keeps as evidence, in the node's record shape. */
export interface QuarantineRow {
  id: string
  topic: string
  actor: string
  actor_seq: number
  event_id?: string
  family?: string
  target?: string
  origin_node_id?: string
  reason: string
  quarantined_at_ms: number
  acknowledged: boolean
  event_bytes: number
  /** The node that keeps the evidence. */
  nodeSlug: string
  event: string
}

export interface DataArea {
  profiles: Map<string, BucketProfile>
  policies: PolicyResponse[]
  backends: SimBackend[]
  imports: SimImport[]
  connectors: SimConnector[]
  syncs: SimSync[]
  quarantine: QuarantineRow[]
  /** Connector, bucket and strategy of staging jobs, by the compute job id. */
  staging: Map<string, { connectorId: string; bucket: string; strategy: 'reference' | 'snapshot' }>
  /** Paused purges and the result each purge job reports, by job id. */
  purges: Map<string, { paused: boolean; deleteFiles: boolean; idempotencyKey: string }>
  /** Group storage defaults per group and node, keyed `group@node`. */
  groupRouting: Map<string, { backendId: string | null; template: string | null; shared: string | null; limits: BucketLimits | null }>
  /** How a bucket goes on in further S3 buckets, by bucket name. */
  spreads: Map<string, BucketSpread>
}

export interface StoredFiles {
  objects: number
  bytes: number
}

export interface BucketSpread {
  limits: BucketLimits | null
  failure: { reason: string; at_ms: number } | null
  /** The link whose S3 bucket takes new files. */
  open: string
  /** What the other S3 buckets hold, by link; the open one holds the rest. */
  held: Map<string, StoredFiles>
}

const DAY_MS = 86_400_000
const GIB = 1024 ** 3

export function dataArea(state: SimState): DataArea {
  return state.area('data', () => seedArea(state))
}

/** The bucket's settings; a bucket made after the start gets the plain ones. */
export function profileOf(state: SimState, bucket: Bucket): BucketProfile {
  const area = dataArea(state)
  let profile = area.profiles.get(bucket.name)
  if (!profile) {
    profile = plainProfile()
    area.profiles.set(bucket.name, profile)
  }
  return profile
}

export function plainProfile(): BucketProfile {
  return {
    encryption: { mode: 'off', bucketId: null, storageGeneration: 0, keyGeneration: 0, cipher: 'chacha20_poly1305', blockKeys: 'content_derived', maxUnlockMs: null, locked: false, lockedAtMs: null, lockReason: null, granted: [], events: [] },
    compression: { mode: 'off' },
    routing: [],
    placement: { policies: [], generation: 0 },
    check: { progress: null, broken: [] },
    move: null,
    metadata: null,
    replica: null,
    backendId: null,
    releases: [],
  }
}

/** The buckets of a core group in world order; the example settings go by this position. */
function groupBuckets(world: World, group: Group | undefined): Bucket[] {
  return group ? world.buckets.filter((bucket) => bucket.groupId === group.id) : []
}

export function policyDigest(policyId: string, name: string): string {
  return [0, 1, 2, 3, 4, 5, 6, 7].map((turn) => hashParts('digest', turn, policyId, name).toString(16).padStart(8, '0')).join('')
}

function seedArea(state: SimState): DataArea {
  const { world, seed } = state
  const area: DataArea = { profiles: new Map(), policies: [], backends: [], imports: [], connectors: [], syncs: [], quarantine: [], staging: new Map(), purges: new Map(), groupRouting: new Map(), spreads: new Map() }
  const [plant, soil, , climate] = world.groups
  const plantBuckets = groupBuckets(world, plant)
  const soilBuckets = groupBuckets(world, soil)
  const climateBuckets = groupBuckets(world, climate)
  const at = (days: number) => world.epochMs + days * DAY_MS
  const set = (bucket: Bucket | undefined, change: (profile: BucketProfile) => void) => {
    if (!bucket) return
    const profile = plainProfile()
    change(profile)
    area.profiles.set(bucket.name, profile)
  }
  const admin = world.people[0]!

  // A realm-wide placement rule, and one the first group owns and applies by default.
  const nodeAt = (slug: string) => world.nodes.find((node) => node.slug === slug)!
  const realmPolicy = makePolicy(seed, 'Keep in Hesse', null, [nodeAt('n1').place, nodeAt('n2').place], admin.id, nodeAt('n1').id, at(-40))
  area.policies.push(realmPolicy)
  if (plant) {
    const own = makePolicy(seed, 'Plant genomics on two sites', plant.id, [nodeAt('n1').place, nodeAt('n3').place], plant.admins[0]!, nodeAt('n1').id, at(-20))
    area.policies.push(own)
  }
  const plantPolicy = area.policies[1]

  set(plantBuckets[0], (profile) => {
    profile.encryption = { ...profile.encryption, mode: 'node_managed', bucketId: makeUlid(at(-30), seed, 'bucket-id', 'plant-0'), storageGeneration: 2, keyGeneration: 1 }
    profile.encryption.events.push({ id: makeUlid(at(-30), seed, 'enc-event', 'plant-0'), atMs: at(-30), action: 'mode_change', actor: plant!.admins[0]!, generation: 1 })
    if (plantPolicy) profile.placement = { policies: [refOf(plantPolicy)], generation: 1 }
    profile.check = { progress: { checked: plantBuckets[0]!.fileCount, broken: 0, failed: 0, started_at_ms: at(-2), finished_at_ms: at(-2) + 40_000 }, broken: [] }
  })
  set(plantBuckets[1], (profile) => {
    profile.compression = { mode: 'zstd', level: 3 }
    profile.routing = [{ key_prefix: 'raw/', exact: false, target: { class: 'archive' } }]
  })
  set(plantBuckets[2], (profile) => {
    profile.metadata = { database: true, dataset: null }
    profile.releases.push({ key: 'releases/v1.0.json', versionId: '', label: 'v1.0', prefix: 'metadata/' })
  })
  set(soilBuckets[2], (profile) => {
    profile.encryption = { ...profile.encryption, mode: 'vault_locked', bucketId: makeUlid(at(-25), seed, 'bucket-id', 'soil-2'), storageGeneration: 1, keyGeneration: 1, maxUnlockMs: 3_600_000, locked: true, lockedAtMs: at(26), lockReason: 'restart' }
    profile.encryption.events.push(
      { id: makeUlid(at(-25), seed, 'enc-event', 'soil-2', 1), atMs: at(-25), action: 'mode_change', actor: soil!.admins[0]!, generation: 1 },
      { id: makeUlid(at(26), seed, 'enc-event', 'soil-2', 2), atMs: at(26), action: 'restart_lock', actor: null, generation: 1 },
    )
  })
  set(soilBuckets[1], (profile) => {
    profile.replica = soilBuckets[1]!.nodeSlug === 'n3' ? 'n2' : 'n3'
  })

  // The second group keeps its first bucket on its own S3 storage, registered on that bucket's node.
  const stored = soilBuckets[0]
  if (soil && stored) {
    const backendId = makeUlid(at(-15), seed, 'backend', soil.id)
    area.backends.push({ nodeSlug: stored.nodeSlug, backend_id: backendId, group_id: soil.id, kind: 's3', name: 'Soil lab storage', public_config: { endpoint: 'https://s3.soil-lab.example.org', region: 'eu-central-1', bucket: 'soil-lab-data' }, disabled: false, cleanup: { mode: 'retain' } })
    set(stored, (profile) => {
      profile.backendId = backendId
    })
    area.imports.push({
      import_id: makeUlid(at(-14), seed, 'import', soil.id),
      groupId: soil.id,
      nodeSlug: stored.nodeSlug,
      backend_id: backendId,
      backend_prefix: 'sequencer/',
      bucket: stored.name,
      key_prefix: 'raw/',
      write_backend_id: backendId,
      write_prefix: 'sequencer/',
      write_pattern: null,
      schedule: '0 3 * * *',
      created_at: isoTime(at(-14)),
      last_run: { job_id: makeUlid(at(26), seed, 'import-run', soil.id), state: 'succeeded', started_at: isoTime(at(26)), imported: 18, skipped: 3, failed: 0, errors: [] },
    })
    area.connectors.push({ nodeSlug: stored.nodeSlug, connector_id: makeUlid(at(-12), seed, 'connector', soil.id), group_id: soil.id, name: 'Field station archive', kind: 'http', public_config: { endpoint: 'https://archive.field-station.example.org', root: 'data/' }, created_at: isoTime(at(-12)), updated_at: isoTime(at(-12)), created_by: soil.admins[0]!, has_secret_config: false })
    area.groupRouting.set(`${soil.id}@${stored.nodeSlug}`, { backendId: null, template: null, shared: null, limits: null })
  }

  // Two syncs inside the first group: one that ran through and one whose target refused writes.
  if (plant && plantBuckets.length >= 5) {
    const creator = plant.admins[0]!
    const arn = (bucket: Bucket) => `arn:aruna:${world.realmId}:${nodeAt(bucket.nodeSlug).id}:s3/${bucket.name}`
    const sync = (index: number, from: Bucket, to: Bucket, failed: boolean): SimSync => ({
      id: makeUlid(at(5 + index), seed, 'sync', plant.id, index),
      sourceBucket: from.name,
      targetBucket: to.name,
      pendingJobs: failed ? 4 : 0,
      source: arn(from),
      target: arn(to),
      mode: failed ? 'continuous' : 'once',
      reference_handling: 'materialize',
      replicate_deletes: false,
      created_by: creator,
      created_at: isoTime(at(5 + index)),
      state: failed ? 'failed' : 'enabled',
      failure_reason: failed ? 'The target node refused the write: the group quota is used up.' : null,
      status: {
        last_synced_at: isoTime(at(failed ? 9 : 6)),
        last_error: failed ? 'Quota exceeded on the target node.' : null,
        counters: failed ? { versions_synced: 7, bytes_synced: 3_145_728, failures: 5, consecutive_failures: 5 } : { versions_synced: 24, bytes_synced: 18_874_368, failures: 0, consecutive_failures: 0 },
        awaiting_key: 0,
      },
    })
    area.syncs.push(sync(0, plantBuckets[0]!, plantBuckets[3]!, false), sync(1, plantBuckets[1]!, plantBuckets[4]!, true))
  }
  // The second node rejected one object write of the failed sync: its signature did not verify.
  const failed = area.syncs[1]
  if (failed) {
    const topic = hashParts(seed, 'topic', failed.id).toString(16).padStart(8, '0').repeat(4)
    const actor = nodeAt(plantBuckets[1]!.nodeSlug).id
    area.quarantine.push({
      id: `${topic}${hashParts(seed, 'actor', actor).toString(16).padStart(8, '0')}0000000000000007`,
      topic,
      actor,
      actor_seq: 7,
      event_id: makeUlid(at(9), seed, 'quarantine-event', failed.id),
      family: 'object',
      target: `${failed.targetBucket}/raw/sample-07.fastq.gz`,
      origin_node_id: actor,
      reason: 'The event signature did not verify against the publishing node.',
      quarantined_at_ms: at(9),
      acknowledged: false,
      event_bytes: 1_184,
      nodeSlug: plantBuckets[4]!.nodeSlug,
      event: `put ${failed.targetBucket}/raw/sample-07.fastq.gz (3 MiB) from sync ${failed.id}`,
    })
  }

  // Staging jobs of the compute area read through these connectors of the bucket's node.
  for (const [group, bucket, name, endpoint] of [[plant, plantBuckets[0], 'Sequencing core outbox', 'https://outbox.sequencing.example.org'], [climate, climateBuckets[0], 'Weather service downloads', 'https://opendata.weather.example.org']] as const) {
    if (!group || !bucket) continue
    area.connectors.push({ nodeSlug: bucket.nodeSlug, connector_id: makeUlid(at(-10), seed, 'connector', group.id), group_id: group.id, name, kind: 'http', public_config: { endpoint }, created_at: isoTime(at(-10)), updated_at: isoTime(at(-10)), created_by: group.admins[0]!, has_secret_config: false })
  }
  const spread = climateBuckets[0]
  if (climate && spread) seedSpread(state, area, climate, spread, at(-9))
  return area
}

/** The files of a bucket at the provider: each version is one, a delete marker is none. */
export function storedVersions(state: SimState, bucket: Bucket): ObjectVersion[] {
  return state.store.listVersions(bucket, '').filter((entry) => !entry.deleteMarker)
}

export function tallyFiles(files: ObjectVersion[]): StoredFiles {
  return { objects: files.length, bytes: files.reduce((sum, entry) => sum + entry.size, 0) }
}

/** A whole-bucket link to an S3 bucket of a storage without a fixed bucket. */
export function wholeLink(bucket: Bucket, backendId: string, name: string, importId: string, atMs: number): SimImport {
  return {
    import_id: importId,
    groupId: bucket.groupId,
    nodeSlug: bucket.nodeSlug,
    backend_id: backendId,
    backend_prefix: `${name}/`,
    bucket: bucket.name,
    key_prefix: '',
    write_backend_id: backendId,
    write_prefix: `${name}/`,
    write_pattern: '{dir}{name}',
    created_at: isoTime(atMs),
    last_run: null,
  }
}

// A bucket on an S3 storage where each bucket gets its own S3 bucket: two are full, the third is open.
function seedSpread(state: SimState, area: DataArea, group: Group, bucket: Bucket, atMs: number) {
  const backendId = makeUlid(atMs, state.seed, 'backend', group.id)
  const limits: BucketLimits = { max_objects: 100, max_bytes: 50 * GIB }
  area.backends.push({ nodeSlug: bucket.nodeSlug, backend_id: backendId, group_id: group.id, kind: 's3', name: 'Climate archive', public_config: { endpoint: 'https://s3.climate-archive.example.org', region: 'eu-central-1' }, disabled: false, cleanup: { mode: 'retain' } })
  area.groupRouting.set(`${group.id}@${bucket.nodeSlug}`, { backendId, template: 'aruna-{bucket}', shared: null, limits })
  const profile = plainProfile()
  profile.backendId = backendId
  area.profiles.set(bucket.name, profile)
  const names = ['', '-2', '-3'].map((end) => `aruna-${bucket.name}${end}`)
  const links = names.map((name, index) => {
    const link = wholeLink(bucket, backendId, name, makeUlid(atMs + index * DAY_MS, state.seed, 'import', group.id, index), atMs + index * DAY_MS)
    const jobId = makeUlid(atMs + 34 * DAY_MS, state.seed, 'import-run', group.id, index)
    return { ...link, schedule: '0 3 * * *', last_run: { job_id: jobId, state: 'succeeded' as const, started_at: isoTime(atMs + 34 * DAY_MS), imported: 0, skipped: index < 2 ? 100 : 60, failed: 0, errors: [] } }
  })
  area.imports.push(...links)
  const files = storedVersions(state, bucket).sort((left, right) => left.lastModifiedMs - right.lastModifiedMs)
  const held = new Map(links.slice(0, 2).map((link, index) => [link.import_id, tallyFiles(files.slice(index * 100, (index + 1) * 100))]))
  area.spreads.set(bucket.name, { limits, failure: null, open: links[2]!.import_id, held })
}

function makePolicy(seed: number, name: string, owner: string | null, places: string[], by: string, publisher: string, atMs: number): PolicyResponse {
  const policyId = makeUlid(atMs, seed, 'policy', name)
  return {
    policy_id: policyId,
    digest: policyDigest(policyId, name),
    name,
    allowed: places.map((location) => ({ location, labels: [] })),
    publisher,
    created_by: by,
    created_at_ms: atMs,
    owner_group_id: owner,
  }
}

export function refOf(policy: PolicyResponse): PolicyRefBody {
  return { policy_id: policy.policy_id, digest: policy.digest, name: policy.name, owner_group_id: policy.owner_group_id ?? null }
}

/** The group that owns a bucket; a bucket always names a known group. */
export function ownerGroup(state: SimState, bucket: Bucket): Group {
  return findGroup(state.world, bucket.groupId)!
}
