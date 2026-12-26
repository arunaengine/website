// What the portal shows of a bucket stored on more nodes. The node answers with
// ids and states only, so a figure the node does not report stays absent here.
import type { BehaviourName, BucketSearchHit, CreateDistributedRequest, DistributedResponse, MemberStateName, SettingsBody, StrategyName } from '@/lib/api'
import type { StateTone } from '@/lib/stateBadge'

export type MemberState = 'created' | 'catching up' | 'ready' | 'leaving' | 'failed'
export type DataStrategy = 'copy' | 'copy on use' | 'cache on use' | 'stream'
export type Coverage = 'all' | 'assigned'
export type RangeMode = 'passthrough' | 'fill first' | 'serve and fill'
export type PresetId =
  | 'two-node'
  | 'mirror'
  | 'sharding'
  | 'sharding-replicas'
  | 'copy-edge'
  | 'cache-edge'
  | 'stream-edge'

export interface Choice<T extends string> {
  value: T
  label: string
  hint: string
}

export const STRATEGIES: readonly Choice<DataStrategy>[] = [
  { value: 'copy', label: 'Copy', hint: 'Keeps a full copy of the bytes it is responsible for.' },
  { value: 'copy on use', label: 'Copy on use', hint: 'Fetches a file on the first read and keeps it.' },
  { value: 'cache on use', label: 'Cache on use', hint: 'Fetches on the first read and may drop it later.' },
  { value: 'stream', label: 'Stream', hint: 'Keeps no bytes and reads from a holder every time.' },
]

export const COVERAGES: readonly Choice<Coverage>[] = [
  { value: 'all', label: 'All', hint: 'Knows every file record of the bucket.' },
  { value: 'assigned', label: 'Assigned', hint: 'Knows only the records of its own ranges.' },
]

export const RANGE_MODES: readonly Choice<RangeMode>[] = [
  { value: 'passthrough', label: 'Passthrough', hint: 'Reads only the asked bytes from a holder and keeps nothing.' },
  { value: 'fill first', label: 'Fill first', hint: 'Fetches the whole file, then serves the range.' },
  { value: 'serve and fill', label: 'Serve and fill', hint: 'Serves the range at once and fills the file in the background.' },
]

export interface MemberDraft {
  nodeId: string
  strategy: DataStrategy
  coverage: Coverage
}

export interface Preset {
  id: PresetId
  label: string
  description: string
  members: Pick<MemberDraft, 'strategy' | 'coverage'>[]
  mode: RangeMode
}

const COPY_ALL = { strategy: 'copy', coverage: 'all' } as const
const COPY_PART = { strategy: 'copy', coverage: 'assigned' } as const

export const PRESETS: readonly Preset[] = [
  {
    id: 'two-node',
    label: 'Copy on two nodes',
    description: 'One node writes, the other keeps a full copy. Reads work on both.',
    members: [COPY_ALL, COPY_ALL],
    mode: 'passthrough',
  },
  {
    id: 'mirror',
    label: 'Copy on every chosen node',
    description: 'Full copies on several nodes. Downloads spread over the copies.',
    members: [COPY_ALL, COPY_ALL, COPY_ALL],
    mode: 'passthrough',
  },
  {
    id: 'sharding',
    label: 'Split across nodes',
    description: 'The files are divided into ranges. Each range has one node that writes.',
    members: [COPY_PART, COPY_PART, COPY_PART, COPY_PART],
    mode: 'passthrough',
  },
  {
    id: 'sharding-replicas',
    label: 'Split with copies',
    description: 'Like splitting, and every range also has a copy on the next node.',
    members: [COPY_PART, COPY_PART, COPY_PART, COPY_PART],
    mode: 'passthrough',
  },
  {
    id: 'copy-edge',
    label: 'Edge node, copy on use',
    description: 'An edge node fetches a file when it is first read and then keeps it.',
    members: [COPY_ALL, { strategy: 'copy on use', coverage: 'all' }],
    mode: 'serve and fill',
  },
  {
    id: 'cache-edge',
    label: 'Edge node, cache on use',
    description: 'An edge node caches files that are read. The cache has a size limit.',
    members: [COPY_ALL, { strategy: 'cache on use', coverage: 'all' }],
    mode: 'serve and fill',
  },
  {
    id: 'stream-edge',
    label: 'Edge node, stream',
    description: 'An edge node knows the files but keeps no bytes. Every read goes to a holder.',
    members: [COPY_ALL, { strategy: 'stream', coverage: 'all' }],
    mode: 'passthrough',
  },
]

export function presetById(id: PresetId): Preset {
  return PRESETS.find((preset) => preset.id === id) ?? PRESETS[0]
}

// The preset's roles on the given nodes, in order. Fewer nodes than roles leave the last roles out.
export function membersFor(id: PresetId, nodeIds: readonly string[]): MemberDraft[] {
  return presetById(id)
    .members.slice(0, nodeIds.length)
    .map((member, index) => ({ nodeId: nodeIds[index], ...member }))
}

export interface PlannedRange {
  id: string
  coordinator: string
  replica: string | null
}

// Coordinators go round the members. A replica sits on the next member, as the node plans it.
export function planRanges(count: number, nodeIds: readonly string[], replicas: boolean): PlannedRange[] {
  if (nodeIds.length < 2 && replicas) return []
  return Array.from({ length: nodeIds.length ? count : 0 }, (_, index) => ({
    id: `r-${String(index).padStart(3, '0')}`,
    coordinator: nodeIds[index % nodeIds.length],
    replica: replicas ? nodeIds[(index + 1) % nodeIds.length] : null,
  }))
}

export function roleLabel(preset: PresetId, index: number, member: MemberDraft): string {
  if (preset === 'sharding' || preset === 'sharding-replicas') return 'Coordinates ranges'
  if (index === 0) return 'Coordinator'
  return member.strategy === 'copy' ? 'Replica' : 'Edge'
}

export const MEMBER_TONE: Record<MemberState, StateTone> = {
  created: 'idle',
  'catching up': 'progress',
  ready: 'info',
  leaving: 'attention',
  failed: 'failed',
}

export function stamp(iso: string): string {
  return `${iso.slice(0, 16).replace('T', ' ')} UTC`
}

export const GLOB_NODE = '*'

// Member nodes that a grant naming these node segments does not reach.
export function grantGap(segments: readonly string[], memberIds: readonly string[]): string[] {
  return segments.includes(GLOB_NODE) ? [] : memberIds.filter((id) => !segments.includes(id))
}

export interface CreateSettings {
  /** Whole numbers as typed; empty means a range never splits on that limit. */
  splitObjects: string
  splitBytes: string
  keys: string
  refresh: string
  mode: RangeMode
  index: boolean
}

export const REFRESH_OPTIONS = [
  { value: 'off', label: 'Off' },
  { value: '15m', label: 'Every 15 minutes' },
  { value: '1h', label: 'Every hour' },
  { value: '6h', label: 'Every 6 hours' },
  { value: '24h', label: 'Every 24 hours' },
  { value: '7d', label: 'Every 7 days' },
]

export const MAX_RANGES = 4096

export function defaultSettings(preset: PresetId): CreateSettings {
  return { splitObjects: '', splitBytes: '', keys: '', refresh: 'off', mode: presetById(preset).mode, index: true }
}

// The lower bounds of the second and later ranges, one per line.
export function splitKeys(settings: CreateSettings): string[] {
  return settings.keys.split('\n').map((key) => key.trim()).filter(Boolean)
}

export function rangeTotal(settings: CreateSettings): number {
  return splitKeys(settings).length + 1
}

export const MIN_MEMBERS = 2

// A quiet line for lists: where the bucket is stored.
export function storedLabel(preset: PresetId, nodes: number): string {
  if (nodes < 2) return 'This node'
  if (preset === 'sharding' || preset === 'sharding-replicas') return `Split across ${nodes} nodes`
  if (preset === 'two-node' || preset === 'mirror') return `Copies on ${nodes} nodes`
  return `On ${nodes} nodes`
}

export interface Placement {
  several: boolean
  preset: PresetId
  members: MemberDraft[]
  settings: CreateSettings
}

// Unchanged behaviour: the bucket is stored on this node only.
export function defaultPlacement(): Placement {
  return { several: false, preset: 'two-node', members: [], settings: defaultSettings('two-node') }
}

// The questions of the storage feature guide, by the section title that answers each.
export const STORAGE_QUESTIONS = {
  describe: 'I want to describe or publish data that belongs together',
  elsewhere: 'The data is already somewhere else',
  nodes: 'The same bucket should be on several nodes, or it is too large for one node',
  sync: 'I need a separate second bucket that follows the first',
  rules: 'Same node, fast or archive storage',
  sites: 'Data must not leave a site',
} as const

export type StorageQuestion = keyof typeof STORAGE_QUESTIONS

export interface DistributedMember {
  /** The id of the membership; a node that left and joined again has two. Absent in example data. */
  memberId?: string
  nodeId: string
  state: MemberState
  strategy: DataStrategy
  coverage: Coverage
  /** Absent when the node does not report how far the member is behind. */
  lag?: string
  unreachableSince?: string
  /** The member coordinates a range that cannot be reached. */
  unreachable?: boolean
  /** False until the member node signed its admission. */
  admitted?: boolean
}

export interface DistributedRange {
  id: string
  lower: string
  upper: string
  /** The node that writes the range. */
  coordinator: string
  epoch: number
  /** Nodes that keep a copy of the range. */
  replicas: string[]
  /** The member ids behind `coordinator` and `replicas`, for the changes that name members. */
  coordinatorId?: string
  replicaIds?: string[]
  /** The range this one was split from. */
  lineage?: string
  objects?: number
  bytes?: number
  refreshed?: string
  /** The coordinator is unreachable, so writes to the range are refused. */
  degraded?: boolean
  degradedSince?: string
  /** Members whose new copy still fills; one that is not admitted waits for its node. */
  filling?: { memberId: string; admitted: boolean }[]
}

export interface DistributedBucket {
  name: string
  preset: PresetId
  members: DistributedMember[]
  ranges: DistributedRange[]
  refresh?: string
  mode?: RangeMode
  searchIndex?: boolean
  created?: string
  /** Set for a bucket read from a node. */
  live?: LiveState
}

export interface LiveState {
  setId: string
  groupId: string
  pending: boolean
  serving: boolean
  conflicted: boolean
  changesUnavailable: boolean
  recommendedGrant: string
  /** Open transfers of ranges, with nodes instead of member ids. */
  transfers: LiveTransfer[]
  /** Set once a deletion is prepared: writes have stopped. */
  deletion: LiveDeletion | null
  /** This node applies no more changes of the set: it leaves or the set is deleted. */
  publicationsClosed: boolean
  /** The bucket-wide settings in full; absent when the node does not report them. */
  settings?: SettingsBody
}

export interface LiveTransfer {
  id: string
  rangeId: string
  from: string
  to: string
  epoch: number
  /** What the former coordinator does afterwards. */
  role: 'replica' | 'leave'
  /** Writes to the range fail until the new coordinator takes over. */
  fenced: boolean
  completed: boolean
}

export interface LiveDeletion {
  /** Every coordinator fenced its ranges, so the member buckets are being deleted. */
  committed: boolean
  /** The nodes of the coordinators that still have to fence their ranges. */
  waiting: string[]
}

/** A listed bucket with the nodes that answered for it: one for an ordinary bucket. */
export type ListedBucket = BucketSearchHit & { nodes: string[] }

/** One row per distributed bucket, answered by this node when it is a member; order is kept. */
export function mergeSets(hits: readonly BucketSearchHit[], isLocal: (nodeId: string) => boolean): ListedBucket[] {
  const rows: ListedBucket[] = []
  const bySet = new Map<string, number>()
  for (const hit of hits) {
    const nodes = 'nodes' in hit ? (hit as ListedBucket).nodes : [hit.node_id]
    const index = hit.set_id ? bySet.get(hit.set_id) : undefined
    if (index === undefined) {
      if (hit.set_id) bySet.set(hit.set_id, rows.length)
      rows.push({ ...hit, nodes: [...nodes] })
      continue
    }
    const row = rows[index]
    const merged = [...row.nodes, ...nodes.filter((node) => !row.nodes.includes(node))]
    rows[index] = { ...(isLocal(hit.node_id) ? hit : row), nodes: merged }
  }
  return rows
}

/** The search lists a distributed bucket once; this adds a hit for each of its other member nodes. */
export function withMembers(hits: readonly BucketSearchHit[], members: ReadonlyMap<string, readonly string[]>): BucketSearchHit[] {
  const seen = new Set(hits.flatMap((hit) => (hit.set_id ? [`${hit.set_id}|${hit.node_id}`] : [])))
  return hits.flatMap((hit) => {
    const added = (hit.set_id ? members.get(hit.set_id) ?? [] : []).flatMap((node) => {
      const key = `${hit.set_id}|${node}`
      if (seen.has(key)) return []
      seen.add(key)
      return [{ ...hit, node_id: node, arn: hit.arn.replace(`:${hit.node_id}:`, `:${node}:`) }]
    })
    return [hit, ...added]
  })
}

/**
 * A bucket count with each distributed bucket once. `total` counts a member bucket on every node
 * that holds one; `copies` and `buckets` are the listed hits and rows. Exact only when all were listed.
 */
export function distinctCount(total: number, copies: number, buckets: number, listedAll: boolean): { count: number; exact: boolean } {
  if (listedAll && copies >= total) return { count: buckets, exact: true }
  return { count: Math.max(buckets, total - (copies - buckets)), exact: false }
}

// An ordinary bucket lives on one node. Only a bucket on more nodes has the Nodes tab.
export function isMulti(bucket: DistributedBucket): boolean {
  return bucket.members.length > 1
}

export function isDegraded(range: DistributedRange): boolean {
  return range.degraded ?? Boolean(range.degradedSince)
}

export function degradedRanges(bucket: DistributedBucket): DistributedRange[] {
  return bucket.ranges.filter(isDegraded)
}

const encoder = new TextEncoder()

/** Orders keys by their UTF-8 bytes as Aruna does; JS compares UTF-16 units, which differ above U+FFFF. */
function compareKeys(left: string, right: string): number {
  const a = encoder.encode(left)
  const b = encoder.encode(right)
  for (let index = 0; index < Math.min(a.length, b.length); index++) if (a[index] !== b[index]) return a[index] - b[index]
  return a.length - b.length
}

/** The node that coordinates the range of a key: it holds the key, so a run reads it there. */
export function keyHolder(bucket: Pick<DistributedBucket, 'ranges'>, key: string): string | undefined {
  return bucket.ranges.find((range) => compareKeys(range.lower, key) <= 0 && (!range.upper || compareKeys(key, range.upper) < 0))?.coordinator
}

/** Role paths like data/node-1/bakrep/** by bucket: the nodes each one names. */
export function grantTargets(suffixes: readonly string[]): Map<string, string[]> {
  const named = new Map<string, string[]>()
  for (const suffix of suffixes) {
    const [area, node, bucket] = suffix.split('/')
    if (area !== 'data' || !node || !bucket) continue
    named.set(bucket, [...(named.get(bucket) ?? []), node])
  }
  return named
}

/** The bucket is being deleted: writes have stopped. */
export function isDeleting(bucket: DistributedBucket): boolean {
  return Boolean(bucket.live?.deletion)
}

/** Transfers that are not finished yet. */
export function openTransfers(bucket: DistributedBucket): LiveTransfer[] {
  return (bucket.live?.transfers ?? []).filter((transfer) => !transfer.completed)
}

export interface TransferChoice {
  /** Ready copies of the range: only these can take it over. */
  offered: DistributedMember[]
  /** The other members and why they cannot. */
  refused: { member: DistributedMember; reason: string }[]
}

/** Who can take over a range. The new coordinator must already hold a ready copy of it. */
export function transferChoice(bucket: DistributedBucket, range: DistributedRange): TransferChoice {
  const copies = new Set(range.replicaIds ?? [])
  const offered: DistributedMember[] = []
  const refused: TransferChoice['refused'] = []
  for (const member of bucket.members) {
    if (member.memberId === range.coordinatorId) continue
    const copy = member.memberId ? copies.has(member.memberId) : range.replicas.includes(member.nodeId)
    if (!copy) refused.push({ member, reason: 'Keeps no copy of this range' })
    else if (member.state !== 'ready') refused.push({ member, reason: `Is ${member.state}, not ready` })
    else if (member.strategy !== 'copy') refused.push({ member, reason: 'Keeps no full copy' })
    else if (range.filling?.some((fill) => fill.memberId === member.memberId)) refused.push({ member, reason: 'Its copy is still filling' })
    // Aruna moves no range while any new copy of it fills.
    else if (range.filling?.length) refused.push({ member, reason: 'Waits until the new copy of this range is filled' })
    else offered.push(member)
  }
  return { offered, refused }
}

/** Why no range can move now, or null. A move needs another member with a ready copy of the range. */
export function transferBlock(bucket: DistributedBucket): string | null {
  if (bucket.ranges.some((range) => transferChoice(bucket, range).offered.length)) return null
  if (bucket.ranges.some((range) => range.filling?.length)) return 'A new copy of a range is still filling, so no range can move yet.'
  return 'No other member holds a copy of a range yet, so no range can move.'
}

/** Why a member cannot be removed now, or null. */
export function leaveBlock(bucket: DistributedBucket, member: DistributedMember): string | null {
  if (member.state === 'leaving') return 'Is leaving already'
  const writes = bucket.ranges.filter((range) => (range.coordinatorId ? range.coordinatorId === member.memberId : range.coordinator === member.nodeId)).length
  return writes ? `Writes ${writes} ${writes === 1 ? 'range' : 'ranges'}. Move them first.` : null
}

const STATES: Record<MemberStateName, MemberState> = {
  created: 'created',
  catching_up: 'catching up',
  ready: 'ready',
  leaving: 'leaving',
  failed: 'failed',
}

const STRATEGIES_BY_NAME: Record<StrategyName, DataStrategy> = {
  copy: 'copy',
  copy_on_use: 'copy on use',
  cache_on_use: 'cache on use',
  stream: 'stream',
}

const EDGE_PRESETS: Record<string, PresetId> = {
  'copy on use': 'copy-edge',
  'cache on use': 'cache-edge',
  stream: 'stream-edge',
}

function presetOf(members: DistributedMember[], ranges: DistributedRange[]): PresetId {
  const edge = members.find((member) => member.strategy !== 'copy')
  if (edge) return EDGE_PRESETS[edge.strategy]
  if (ranges.length > 1 || members.some((member) => member.coverage === 'assigned')) {
    return ranges.some((range) => range.replicas.length) ? 'sharding-replicas' : 'sharding'
  }
  return members.length > 2 ? 'mirror' : 'two-node'
}

function isoTime(ms: number | null | undefined): string | undefined {
  return typeof ms === 'number' ? new Date(ms).toISOString() : undefined
}

/** The view of one status answer. Ranges name nodes, not member ids. */
export function fromStatus(status: DistributedResponse): DistributedBucket {
  const nodeOf = new Map(status.members.map((member) => [member.member_id, member.node_id]))
  const ranges = status.ranges.map((range): DistributedRange => ({
    id: range.range_id,
    lower: range.lower,
    upper: range.upper ?? '',
    coordinator: range.coordinator_node ?? nodeOf.get(range.coordinator) ?? range.coordinator,
    epoch: range.epoch,
    replicas: range.replicas.map((id) => nodeOf.get(id) ?? id),
    coordinatorId: range.coordinator,
    replicaIds: range.replicas,
    ...(range.lineage ? { lineage: range.lineage } : {}),
    degraded: range.degraded,
    degradedSince: isoTime(range.unreachable_since_ms),
    ...(range.filling?.length ? { filling: range.filling.map((fill) => ({ memberId: fill.member_id, admitted: fill.admitted })) } : {}),
  }))
  const members = status.members.map((member): DistributedMember => {
    const since = ranges
      .filter((range) => range.degraded && range.coordinator === member.node_id)
      .map((range) => range.degradedSince)
      .filter((time): time is string => Boolean(time))
      .sort()[0]
    return {
      memberId: member.member_id,
      nodeId: member.node_id,
      state: STATES[member.state] ?? 'created',
      strategy: STRATEGIES_BY_NAME[member.strategy] ?? 'copy',
      coverage: member.coverage,
      unreachableSince: since,
      admitted: member.admitted,
      unreachable: ranges.some((range) => range.degraded && range.coordinator === member.node_id),
    }
  })
  return {
    name: status.bucket,
    preset: presetOf(members, ranges),
    members,
    ranges,
    live: {
      setId: status.set_id,
      groupId: status.group_id,
      pending: status.phase === 'pending',
      serving: status.serving,
      conflicted: status.conflicted,
      changesUnavailable: status.configuration_changes_unavailable,
      recommendedGrant: status.recommended_grant,
      transfers: (status.transfers ?? []).map((transfer): LiveTransfer => ({
        id: transfer.transfer_id,
        rangeId: transfer.range_id,
        from: nodeOf.get(transfer.from) ?? transfer.from,
        to: nodeOf.get(transfer.to) ?? transfer.to,
        epoch: transfer.epoch,
        role: transfer.role === 'leave' ? 'leave' : 'replica',
        fenced: transfer.fenced,
        completed: transfer.completed,
      })),
      deletion: status.deletion
        ? { committed: status.deletion.committed, waiting: status.deletion.waiting.map((id) => nodeOf.get(id) ?? id) }
        : null,
      publicationsClosed: status.publications_closed ?? false,
      ...(status.settings ? { settings: status.settings } : {}),
    },
  }
}

const STRATEGY_NAMES: Record<DataStrategy, StrategyName> = {
  copy: 'copy',
  'copy on use': 'copy_on_use',
  'cache on use': 'cache_on_use',
  stream: 'stream',
}

export const BEHAVIOURS: Record<RangeMode, BehaviourName> = {
  passthrough: 'passthrough',
  'fill first': 'fill_first',
  'serve and fill': 'serve_and_fill',
}

export const REFRESH_SECONDS: Record<string, number> = {
  '15m': 900,
  '1h': 3_600,
  '6h': 21_600,
  '24h': 86_400,
  '7d': 604_800,
}

const isSharded = (placement: Placement) => placement.preset.startsWith('sharding')

/** The reason a placement cannot be created yet, or null. */
export function placementProblem(placement: Placement): string | null {
  const copies = placement.members.filter((member) => member.strategy === 'copy')
  const limits = draftProblem({ ...defaultDraft(), splitObjects: placement.settings.splitObjects, splitBytes: placement.settings.splitBytes })
  if (limits) return limits
  if (placement.members.length < MIN_MEMBERS) return 'Choose at least two nodes.'
  if (!copies.length) return 'Choose at least one node that keeps copies.'
  if (!isSharded(placement)) return null
  if (placement.preset === 'sharding-replicas' && copies.length < 2) return 'A copy of each range needs two nodes that keep copies.'
  const keys = splitKeys(placement.settings)
  if (keys.length + 1 > MAX_RANGES) return `At most ${MAX_RANGES} ranges.`
  if (keys.some((key, index) => index > 0 && compareKeys(key, keys[index - 1]) <= 0)) return 'Split keys must be in order, one per line.'
  return null
}

/** The create request for a bucket on several nodes. Nodes that keep no copy are edges. */
export function createRequest(name: string, placement: Placement): CreateDistributedRequest {
  const { settings } = placement
  const sharded = isSharded(placement)
  return {
    bucket: name,
    layout: sharded ? 'sharding' : 'replica',
    nodes: placement.members.filter((member) => member.strategy === 'copy').map((member) => member.nodeId),
    ...(sharded ? { boundaries: splitKeys(settings), replicas: placement.preset === 'sharding-replicas' ? 1 : 0 } : {}),
    edges: placement.members
      .filter((member) => member.strategy !== 'copy')
      .map((member) => ({ node_id: member.nodeId, strategy: STRATEGY_NAMES[member.strategy] as Exclude<StrategyName, 'copy'> })),
    settings: {
      refresh_secs: REFRESH_SECONDS[settings.refresh],
      range_behaviour: BEHAVIOURS[settings.mode],
      search_index: settings.index,
      split_objects: wholeNumber(settings.splitObjects),
      split_bytes: wholeNumber(settings.splitBytes),
    },
  }
}

export interface SettingsDraft {
  refresh: string
  /** `member` leaves the behaviour to each node's data strategy. */
  mode: RangeMode | 'member'
  index: boolean
  public: boolean
  /** Whole numbers as typed; empty means never. */
  splitObjects: string
  splitBytes: string
}

/** What a missing field means to the node, which replaces the whole object. */
export function defaultDraft(): SettingsDraft {
  return { refresh: 'off', mode: 'member', index: false, public: false, splitObjects: '', splitBytes: '' }
}

/** The draft of the settings a node reports; an interval no choice names keeps its seconds. */
export function settingsDraft(settings: SettingsBody): SettingsDraft {
  const seconds = settings.refresh_secs ?? 0
  const refresh = seconds ? (Object.keys(REFRESH_SECONDS).find((key) => REFRESH_SECONDS[key] === seconds) ?? String(seconds)) : 'off'
  const mode = (Object.keys(BEHAVIOURS) as RangeMode[]).find((key) => BEHAVIOURS[key] === settings.range_behaviour) ?? 'member'
  const limit = (value: number | null | undefined) => (value ? String(value) : '')
  return { refresh, mode, index: settings.search_index ?? false, public: settings.public ?? false, splitObjects: limit(settings.split_objects), splitBytes: limit(settings.split_bytes) }
}

const UNITS: Array<[string, number]> = [['day', 86_400], ['hour', 3_600], ['minute', 60], ['second', 1]]

/** The label of a refresh interval no choice names, given in seconds. */
export function refreshLabel(seconds: number): string {
  const [name, size] = UNITS.find(([, length]) => seconds % length === 0) ?? ['second', 1]
  const count = seconds / size
  return `Every ${count}\u00a0${name}${count === 1 ? '' : 's'}`
}

function wholeNumber(value: string): number | null {
  const text = value.trim()
  return /^\d+$/.test(text) && Number(text) > 0 ? Number(text) : null
}

/** The reason the typed limits cannot be sent, or null. */
export function draftProblem(draft: SettingsDraft): string | null {
  for (const [value, name] of [[draft.splitObjects, 'objects'], [draft.splitBytes, 'bytes']] as const) {
    if (value.trim() && wholeNumber(value) === null) return `The split limit for ${name} must be a whole number above zero.`
  }
  return null
}

export function settingsBody(draft: SettingsDraft): NonNullable<CreateDistributedRequest['settings']> {
  return {
    refresh_secs: REFRESH_SECONDS[draft.refresh] ?? (/^\d+$/.test(draft.refresh) ? Number(draft.refresh) : null),
    range_behaviour: draft.mode === 'member' ? null : BEHAVIOURS[draft.mode],
    search_index: draft.index,
    public: draft.public,
    split_objects: wholeNumber(draft.splitObjects),
    split_bytes: wholeNumber(draft.splitBytes),
  }
}
