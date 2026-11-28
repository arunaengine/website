// The data area's own state: bucket settings, group storage, syncs, policies and jobs.
// Made from the seed on first use, so each bucket shows the same settings on every page.
import type {
  BackendImport,
  BrokenFile,
  CheckProgress,
  GroupBackendResponse,
  MoveProgress,
  SourceConnectorSummary,
  StagingJob,
  StorageRoutingRule,
  SyncRelationship,
} from '../../src/lib/api'
import type { PolicyRefBody, PolicyResponse } from '../../src/lib/placementPolicies'
import { isoTime } from '../context'
import { hashParts, makeUlid } from '../random'
import type { SimState } from '../state'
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

export interface QuarantineRow {
  record_id: string
  topic: string
  reason: string
  peer_id: string
  received_at_ms: number
  acknowledged: boolean
  document: unknown
}

export interface SimStagingJob extends StagingJob {
  nodeSlug: string
  userId: string
}

export interface PurgeJob {
  job_id: string
  nodeSlug: string
  userId: string
  bucket: string
  prefix: string
  state: 'running' | 'paused' | 'finished' | 'cancelled'
  deleted: number
  total: number
  started_at_ms: number
}

export interface DataArea {
  profiles: Map<string, BucketProfile>
  policies: PolicyResponse[]
  backends: SimBackend[]
  imports: SimImport[]
  connectors: SimConnector[]
  syncs: SimSync[]
  quarantine: QuarantineRow[]
  staging: SimStagingJob[]
  purges: PurgeJob[]
  /** Group storage defaults per group and node, keyed `group@node`. */
  groupRouting: Map<string, { backendId: string | null; template: string | null; shared: string | null }>
}

const DAY_MS = 86_400_000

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
  const area: DataArea = { profiles: new Map(), policies: [], backends: [], imports: [], connectors: [], syncs: [], quarantine: [], staging: [], purges: [], groupRouting: new Map() }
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
    profile.check = { progress: { checked: 0, broken: 0, failed: 0, started_at_ms: at(-2), finished_at_ms: at(-2) + 40_000 }, broken: [] }
    profile.releases.push({ key: 'README.txt', versionId: '', label: 'v1.0', prefix: '' })
  })
  set(plantBuckets[1], (profile) => {
    profile.compression = { mode: 'zstd', level: 3 }
    profile.routing = [{ key_prefix: 'raw/', exact: false, target: { class: 'archive' } }]
  })
  set(plantBuckets[2], (profile) => {
    profile.metadata = { database: true, dataset: null }
  })
  set(soilBuckets[0], (profile) => {
    profile.encryption = { ...profile.encryption, mode: 'vault_locked', bucketId: makeUlid(at(-25), seed, 'bucket-id', 'soil-0'), storageGeneration: 1, keyGeneration: 1, maxUnlockMs: 3_600_000, locked: true, lockedAtMs: at(26), lockReason: 'restart' }
    profile.encryption.events.push(
      { id: makeUlid(at(-25), seed, 'enc-event', 'soil-0', 1), atMs: at(-25), action: 'mode_change', actor: soil!.admins[0]!, generation: 1 },
      { id: makeUlid(at(26), seed, 'enc-event', 'soil-0', 2), atMs: at(26), action: 'restart_lock', actor: null, generation: 1 },
    )
  })
  set(soilBuckets[1], (profile) => {
    profile.replica = soilBuckets[1]!.nodeSlug === 'n3' ? 'n2' : 'n3'
  })

  // The second group keeps one bucket on its own S3 storage, registered on that bucket's node.
  const stored = soilBuckets[2]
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
      last_run: { job_id: makeUlid(at(26), seed, 'import-run', soil.id), state: 'finished', started_at: isoTime(at(26)), imported: 18, skipped: 3, failed: 0, errors: [] },
    })
    area.connectors.push({ nodeSlug: stored.nodeSlug, connector_id: makeUlid(at(-12), seed, 'connector', soil.id), group_id: soil.id, name: 'Field station archive', kind: 'http', public_config: { endpoint: 'https://archive.field-station.example.org', root: 'data/' }, created_at: isoTime(at(-12)), updated_at: isoTime(at(-12)), created_by: soil.admins[0]!, has_secret_config: false })
    area.groupRouting.set(`${soil.id}@${stored.nodeSlug}`, { backendId: null, template: null, shared: null })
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
  area.quarantine.push({
    record_id: hashParts(seed, 'quarantine', 0).toString(16).padStart(8, '0') + hashParts(seed, 'quarantine', 1).toString(16).padStart(8, '0'),
    topic: 'metadata',
    reason: 'The document signature did not match its publisher.',
    peer_id: nodeAt('n2').id,
    received_at_ms: at(20),
    acknowledged: false,
    document: { '@id': './', name: 'Rejected copy of a dataset' },
  })

  // A staging job that brought files in from the field station into the climate group's first bucket.
  const target = climateBuckets[0]
  if (climate && target) {
    const connectorId = makeUlid(at(-10), seed, 'connector', climate.id)
    area.connectors.push({ nodeSlug: target.nodeSlug, connector_id: connectorId, group_id: climate.id, name: 'Weather service downloads', kind: 'http', public_config: { endpoint: 'https://opendata.weather.example.org' }, created_at: isoTime(at(-10)), updated_at: isoTime(at(-10)), created_by: climate.admins[0]!, has_secret_config: false })
    area.staging.push({
      job_id: makeUlid(at(22), seed, 'staging', climate.id),
      nodeSlug: target.nodeSlug,
      userId: climate.admins[0]!,
      strategy: 'snapshot',
      group_id: climate.id,
      connector_id: connectorId,
      bucket: target.name,
      state: 'done',
      phase: 'completed',
      submitted_at: isoTime(at(22)),
      finished_at: isoTime(at(22) + 95_000),
      error: null,
      paused_until: null,
      progress: { items_current: 12, items_total: 12, bytes_current: 48_234_496, bytes_total: 48_234_496, current_path: null },
      errors: [],
    })
  }
  return area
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
