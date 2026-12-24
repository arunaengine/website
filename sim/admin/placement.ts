// Record placement strategies with their bindings and overrides, and the statistics of every group.
import type { RealmPlacementBinding, RealmPlacementBindingScope, RealmPlacementConfigResponse, RealmPlacementOverride, RealmPlacementStrategy } from '../../src/lib/api'
import { computeArea, runningOn } from '../compute/store'
import { paging, readJson, signedIn, type Context, type Handler } from '../context'
import { makeUlid } from '../random'
import { json, refuse } from '../router'
import type { SimState } from '../state'

export const placementRoutes: Record<string, Handler> = {
  'GET /system/realm/placement': (context) => (realmAdmin(context), json(placement(context.state))),
  'PATCH /system/realm/placement': changePlacement,
  'GET /system/groups/statistics': groupStatistics,
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/
const DERIVED_LABEL = /^aruna-engine\.org\/(kind|location|node|storage-class\/.*)$/
const RECENT_MS = 86_400_000

interface PlacementStore extends Omit<RealmPlacementConfigResponse, 'transitions'> {
  nodeAttributes: Map<string, { location?: string; labels?: Array<{ key: string; value: string }> }>
}

function realmAdmin(context: Context) {
  context.state.requireRealmAdmin(signedIn(context))
}

// Metadata spreads over three sites; the imaging group keeps its records in Giessen.
function seeded(state: SimState): PlacementStore {
  const id = (name: string) => makeUlid(state.world.epochMs - 90 * 86_400_000, state.seed, 'strategy', name)
  const spread = id('three-sites')
  const jobs = id('job-families')
  const local = id('giessen-only')
  const strategies: RealmPlacementStrategy[] = [
    { strategy_id: spread, name: 'three-replicas-across-sites', replica_count: 3, distinct_locations: true, affinity: [], shard_count: 16 },
    { strategy_id: jobs, name: 'job-families', replica_count: 2, distinct_locations: true, affinity: [], shard_count: 8 },
    { strategy_id: local, name: 'giessen-only', replica_count: 1, distinct_locations: false, affinity: [{ key: 'aruna-engine.org/location', value: 'Giessen', effect: { kind: 'filter' } }], shard_count: 4 },
  ]
  const imaging = state.world.groups.find((group) => group.name === 'Imaging core')
  const bindings: RealmPlacementBinding[] = [{ scope: { kind: 'class', document_class: 'metadata' }, strategy_id: spread }]
  if (imaging) bindings.push({ scope: { kind: 'group', group_id: imaging.id }, strategy_id: local })
  return { strategies, default_strategy_id: spread, job_family_strategy_id: jobs, bindings, overrides: [], nodeAttributes: new Map() }
}

function store(state: SimState): PlacementStore {
  return state.area('placement', () => seeded(state))
}

function placement(state: SimState): RealmPlacementConfigResponse {
  const { strategies, default_strategy_id, job_family_strategy_id, bindings, overrides } = store(state)
  // No bucket moves between placements here, so no transition is ever open.
  return { strategies, default_strategy_id, job_family_strategy_id, bindings, overrides, transitions: { active: 0, incomplete_buckets: 0, stalled_buckets: 0, overdue: 0 } }
}

function sameScope(left: RealmPlacementBindingScope, right: RealmPlacementBindingScope): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function referenced(current: PlacementStore, strategyId: string): boolean {
  return current.default_strategy_id === strategyId || current.bindings.some((binding) => binding.strategy_id === strategyId) || current.overrides.some((entry) => entry.strategy_id === strategyId)
}

function knownStrategy(current: PlacementStore, strategyId: string) {
  if (!ULID.test(strategyId)) refuse(400, `invalid strategy_id: ${strategyId}`, 'Bad request')
  if (!current.strategies.some((entry) => entry.strategy_id === strategyId)) refuse(400, `unknown placement strategy ${strategyId}`, 'Bad request')
}

type Mutation =
  | { mutation: 'upsert_strategy'; strategy: RealmPlacementStrategy }
  | { mutation: 'remove_strategy'; strategy_id: string }
  | { mutation: 'set_default_strategy'; strategy_id: string }
  | { mutation: 'set_binding'; binding: RealmPlacementBinding }
  | { mutation: 'remove_binding'; scope: RealmPlacementBindingScope }
  | { mutation: 'set_override'; placement_override: RealmPlacementOverride }
  | { mutation: 'remove_override'; subject: string }
  | { mutation: 'set_node_attributes'; node_id: string; location?: string; labels?: Array<{ key: string; value: string }> }

async function changePlacement(context: Context): Promise<Response> {
  realmAdmin(context)
  const change = await readJson<Mutation>(context)
  const current = store(context.state)
  const immutable = (strategyId: string) => refuse(409, `placement strategy ${strategyId} is the immutable job-family strategy`, 'Conflict')
  switch (change.mutation) {
    case 'upsert_strategy': {
      const strategy = change.strategy
      if (!strategy || !ULID.test(strategy.strategy_id)) refuse(400, `invalid strategy_id: ${strategy?.strategy_id}`, 'Bad request')
      if (!strategy.name?.trim() || !(strategy.shard_count >= 1) || (strategy.replica_count !== null && !(strategy.replica_count >= 1))) refuse(400, 'Bad request')
      const at = current.strategies.findIndex((entry) => entry.strategy_id === strategy.strategy_id)
      if (at >= 0 && strategy.strategy_id === current.job_family_strategy_id && current.strategies[at]!.shard_count !== strategy.shard_count) immutable(strategy.strategy_id)
      const entry = { strategy_id: strategy.strategy_id, name: strategy.name, replica_count: strategy.replica_count, distinct_locations: Boolean(strategy.distinct_locations), affinity: strategy.affinity ?? [], shard_count: strategy.shard_count }
      if (at >= 0) current.strategies[at] = entry
      else current.strategies.push(entry)
      break
    }
    case 'remove_strategy':
      knownStrategy(current, change.strategy_id)
      if (change.strategy_id === current.job_family_strategy_id) immutable(change.strategy_id)
      if (referenced(current, change.strategy_id)) refuse(409, `placement strategy ${change.strategy_id} is currently referenced`, 'Conflict')
      current.strategies = current.strategies.filter((entry) => entry.strategy_id !== change.strategy_id)
      break
    case 'set_default_strategy':
      knownStrategy(current, change.strategy_id)
      current.default_strategy_id = change.strategy_id
      break
    case 'set_binding':
      if (!change.binding?.scope) refuse(400, 'Bad request')
      knownStrategy(current, change.binding.strategy_id)
      current.bindings = [...current.bindings.filter((entry) => !sameScope(entry.scope, change.binding.scope)), change.binding]
      break
    case 'remove_binding':
      current.bindings = current.bindings.filter((entry) => !sameScope(entry.scope, change.scope))
      break
    case 'set_override': {
      const entry = change.placement_override
      if (!entry || !/^([0-9a-f]{2})+$/i.test(entry.subject)) refuse(400, 'subject must be valid hex', 'Bad request')
      if (entry.strategy_id) knownStrategy(current, entry.strategy_id)
      for (const node of [...(entry.pinned ?? []), ...(entry.excluded ?? [])]) {
        if (!context.state.world.nodes.some((known) => known.id === node)) refuse(400, `invalid node id in pinned: ${node}`, 'Bad request')
      }
      current.overrides = [...current.overrides.filter((item) => item.subject !== entry.subject), { subject: entry.subject.toLowerCase(), pinned: entry.pinned ?? [], excluded: entry.excluded ?? [], strategy_id: entry.strategy_id ?? null }]
      break
    }
    case 'remove_override':
      current.overrides = current.overrides.filter((item) => item.subject !== change.subject.toLowerCase())
      break
    case 'set_node_attributes': {
      const node = context.state.world.nodes.find((entry) => entry.id === change.node_id) ?? refuse(400, `invalid node_id: ${change.node_id}`, 'Bad request')
      if (change.location !== undefined && new TextEncoder().encode(change.location).length > 64) refuse(400, 'location may hold at most 64 bytes', 'Bad request')
      const derived = change.labels?.find((label) => DERIVED_LABEL.test(label.key))
      if (derived) refuse(400, `label \`${derived.key}\` is reserved and derived by the owning node`, 'reserved_label')
      const previous = current.nodeAttributes.get(node.id) ?? {}
      current.nodeAttributes.set(node.id, { ...previous, ...(change.location !== undefined ? { location: change.location } : {}), ...(change.labels ? { labels: change.labels } : {}) })
      break
    }
    default:
      refuse(400, 'unknown placement mutation', 'Bad request')
  }
  context.state.changed()
  return json(placement(context.state))
}

function groupStatistics(context: Context): Response {
  realmAdmin(context)
  const { limit, offset } = paging(context.url, 100, 1000)
  const { state } = context
  const groups = [...state.world.groups].sort((left, right) => (left.id < right.id ? -1 : 1)).slice(offset, offset + limit)
  const running = runningOn(state, context.node.slug)
  const since = state.now() - RECENT_MS
  const jobs = computeArea(state).jobs
  return json({
    groups: groups.map((group) => {
      const buckets = state.world.buckets.filter((bucket) => bucket.groupId === group.id)
      const counts = buckets.map((bucket) => state.store.liveCount(bucket))
      const bytes = counts.reduce((sum, entry) => sum + entry.bytes, 0)
      return {
        group_id: group.id,
        display_name: group.name,
        members: group.members.length,
        admins: group.admins.length,
        buckets: buckets.length,
        distinct_buckets: buckets.length,
        objects: counts.reduce((sum, entry) => sum + entry.objects, 0),
        logical_bytes: bytes,
        referenced_bytes: 0,
        quota: { used_bytes: 0, quota_bytes: null, ceiling_bytes: null, warn_threshold_percent: 80, warning: false },
        running_jobs: running.filter((job) => job.groupId === group.id).length,
        recent_jobs: jobs.filter((job) => job.groupId === group.id && job.submittedMs >= since).length,
      }
    }),
  })
}
