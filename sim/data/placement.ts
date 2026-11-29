// Placement rules: the realm's policies, a bucket's default rules, the rules a file carries,
// bulk runs that apply the default, coverage and this node's diagnostics.
import type {
  BucketPlacementRequest,
  BucketPlacementResponse,
  BulkRunRequest,
  BulkRunResponse,
  CoverageResponse,
  CreatePolicyRequest,
  DiagnosticsResponse,
  ListPoliciesResponse,
  ObjectPlacementRequest,
  ObjectPlacementResponse,
  ObjectPlacementView,
  PolicyRefBody,
  PolicyResponse,
  QuarantineResolveResponse,
} from '../../src/lib/placementPolicies'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { json, Refusal, refuse } from '../router'
import type { SimState } from '../state'
import { writersOf, type Bucket, type Group, type Person } from '../world'
import { bucketRead, realmConfig, type BucketAccess } from './access'
import { dataArea, policyDigest, profileOf, refOf, type BucketProfile } from './model'

export const placementRoutes: Record<string, Handler> = {
  'GET /data/placement/policies': listPolicies,
  'POST /data/placement/policies': createPolicy,
  'GET /data/placement/policies/{policy_id}': getPolicy,
  'GET /data/buckets/{bucket}/placement': (context) => json(bucketPlacement(placementReader(context))),
  'PUT /data/buckets/{bucket}/placement': putPlacement,
  'GET /data/buckets/{bucket}/placement/objects': objectPlacement,
  'POST /data/buckets/{bucket}/placement/objects': mintPlacement,
  'POST /data/buckets/{bucket}/placement/runs': bulkRun,
  'GET /data/buckets/{bucket}/placement/coverage': coverage,
  'GET /data/buckets/{bucket}/placement/coverage/count': (context) => json(coverageCount(context, false)),
  'POST /data/buckets/{bucket}/placement/coverage/count': (context) => json(coverageCount(context, true), 202),
  'GET /data/placement/diagnostics': diagnostics,
  'POST /data/placement/quarantine': resolveQuarantine,
}

interface PlacementAccess {
  person: Person
  bucket: Bucket
  group: Group
  profile: BucketProfile
}

/** The rules the head of each key carries, by version id; a successor carries what was minted. */
function carried(state: SimState): Map<string, PolicyRefBody[]> {
  return state.area('data-placement', () => new Map<string, PolicyRefBody[]>())
}

/** READ on the realm configuration, or on the admin path of the bucket's group, on its node. */
function placementReader(context: Context, write = false): PlacementAccess {
  const person = signedIn(context)
  const { state } = context
  const bucket = state.bucket(context.params.bucket!)
  // Each member node of a distributed bucket keeps its own record and placement default.
  if (profileOf(state, bucket).replica !== context.node.slug) state.requireOwner(bucket, context.node, context.url.pathname)
  const group = state.group(bucket.groupId)
  const allowed = person.realmAdmin || (write ? group.admins : writersOf(group)).includes(person.id)
  if (!allowed) refuse(403, 'Forbidden')
  return { person, bucket, group, profile: profileOf(state, bucket) }
}

function bucketPlacement(access: PlacementAccess): BucketPlacementResponse {
  return { bucket: access.bucket.name, policies: access.profile.placement.policies, generation: access.profile.placement.generation }
}

function sameRefs(left: PolicyRefBody[], right: PolicyRefBody[]): boolean {
  const key = (refs: PolicyRefBody[]) => refs.map((ref) => `${ref.policy_id}:${ref.digest}`).sort().join(',')
  return key(left) === key(right)
}

/** Every reference must name a known rule that is realm wide or owned by the bucket's group. */
function resolveRefs(state: SimState, group: Group, refs: PolicyRefBody[] | undefined): PolicyRefBody[] {
  if (!Array.isArray(refs)) refuse(400, 'Bad request')
  return refs.map((ref) => {
    const policy = dataArea(state).policies.find((entry) => entry.policy_id === ref.policy_id && entry.digest === ref.digest)
    if (!policy) throw new Refusal(503, 'A referenced policy could not be authenticated; nothing was changed.', 'Service unavailable')
    if (policy.owner_group_id && policy.owner_group_id !== group.id) refuse(400, 'The rule is owned by another group.')
    return refOf(policy)
  })
}

async function putPlacement(context: Context): Promise<Response> {
  const access = placementReader(context, true)
  const body = await readJson<BucketPlacementRequest>(context)
  const stored = access.profile.placement
  if (body.expected_generation !== undefined && body.expected_generation !== stored.generation) refuse(409, 'The stored generation is not the expected one.')
  const policies = resolveRefs(context.state, access.group, body.policies)
  if (!sameRefs(policies, stored.policies)) {
    access.profile.placement = { policies, generation: stored.generation + 1 }
    context.state.changed()
  }
  return json(bucketPlacement(access))
}

function headOf(context: Context, access: BucketAccess, key: string) {
  const head = context.state.store.head(access.bucket, key)
  if (!head || head.deleteMarker) refuse(404, 'Not found')
  return head
}

function objectPlacement(context: Context): Response {
  const access = bucketRead(context)
  const key = context.url.searchParams.get('key') ?? refuse(400, 'Bad request')
  const head = headOf(context, access, key)
  const policies = carried(context.state).get(head.versionId) ?? []
  return json({ bucket: access.bucket.name, key, version_id: head.versionId, generation: access.profile.placement.generation, policies } satisfies ObjectPlacementView)
}

// A successor version is minted with the new rules; the node keeps the bytes and the old version.
async function mintPlacement(context: Context): Promise<Response> {
  const access = placementReader(context, true)
  const body = await readJson<ObjectPlacementRequest>(context)
  const head = context.state.store.head(access.bucket, body.key)
  if (!head || head.deleteMarker) refuse(404, 'Not found')
  if (head.versionId !== body.expected_version_id) refuse(409, 'The head moved.')
  const policies = resolveRefs(context.state, access.group, body.policies)
  const minted = context.state.store.copy(head, access.bucket, body.key, access.person.id)
  carried(context.state).set(minted.versionId, policies)
  context.state.changed()
  return json({ outcome: 'minted', version_id: minted.versionId, materialized: true, policies } satisfies ObjectPlacementResponse)
}

function heads(state: SimState, bucket: Bucket) {
  return state.store.list(bucket, '', '', '', 100_000).objects
}

async function bulkRun(context: Context): Promise<Response> {
  const access = placementReader(context, true)
  const body = await readJson<BulkRunRequest>(context)
  if (!body.operation_id) refuse(400, 'Bad request')
  const target = access.profile.placement.policies
  const map = carried(context.state)
  let covered = 0
  let minted = 0
  for (const head of heads(context.state, access.bucket)) {
    if (sameRefs(map.get(head.versionId) ?? [], target)) covered++
    else {
      map.set(head.versionId, target)
      minted++
    }
  }
  if (minted) context.state.changed()
  const response: BulkRunResponse = { operation_id: body.operation_id, status: 'completed', generation: access.profile.placement.generation, target_policies: target, observed: covered + minted, covered, minted, replanned: 0, blocked: [], complete: true }
  return json(response)
}

function coverageOf(context: Context, bucket: Bucket, profile: BucketProfile) {
  const map = carried(context.state)
  const target = profile.placement.policies
  const all = heads(context.state, bucket)
  const gaps = target.length ? all.filter((head) => !sameRefs(map.get(head.versionId) ?? [], target)) : []
  return { all, gaps }
}

// Realm configuration READ; the page counts current versions against the bucket's default.
function coverage(context: Context): Response {
  realmConfig(context)
  const bucket = context.state.bucket(context.params.bucket!)
  context.state.requireOwner(bucket, context.node, context.url.pathname)
  const profile = profileOf(context.state, bucket)
  const { all, gaps } = coverageOf(context, bucket, profile)
  const limit = Math.min(1000, Math.max(1, Number(context.url.searchParams.get('limit')) || 100))
  const cursor = context.url.searchParams.get('cursor') ?? ''
  const rest = gaps.filter((head) => head.key > cursor)
  const page = rest.slice(0, limit)
  const response: CoverageResponse = {
    bucket: bucket.name,
    scope: context.url.searchParams.get('scope') ?? 'current',
    generation: profile.placement.generation,
    target_policies: profile.placement.policies,
    observed: all.length,
    deleted: 0,
    gaps: page.map((head) => ({ key: head.key, version_id: head.versionId, attachment: 'missing', copy: 'registered' })),
    registered: all.length,
    quarantined: 0,
    absent: 0,
    reference_only: 0,
    ...(rest.length > limit ? { cursor: page.at(-1)!.key } : {}),
    complete: rest.length <= limit,
    limits: [],
  }
  return json(response)
}

function coverageCount(context: Context, start: boolean) {
  realmConfig(context)
  const bucket = context.state.bucket(context.params.bucket!)
  context.state.requireOwner(bucket, context.node, context.url.pathname)
  const profile = profileOf(context.state, bucket)
  const counts = context.state.area('data-counts', () => new Map<string, { startedAtMs: number; observed: number; gaps: number }>())
  if (start) {
    const { all, gaps } = coverageOf(context, bucket, profile)
    counts.set(bucket.name, { startedAtMs: context.state.now(), observed: all.length, gaps: gaps.length })
  }
  const saved = counts.get(bucket.name)
  return {
    bucket: bucket.name,
    status: saved ? 'finished' : 'missing',
    observed: saved?.observed ?? 0,
    deleted: 0,
    gaps: saved?.gaps ?? 0,
    registered: saved ? saved.observed : 0,
    quarantined: 0,
    absent: 0,
    reference_only: 0,
    ...(saved ? { started_at_ms: saved.startedAtMs, finished_at_ms: saved.startedAtMs } : {}),
    rules_changed: false,
    unreached: [],
  }
}

function listPolicies(context: Context): Response {
  const person = signedIn(context)
  const groupId = context.url.searchParams.get('group_id')
  // READ on the group's admin path: its admin and user roles, never the viewer role.
  if (groupId) context.state.requireWriter(person, context.state.group(groupId))
  else context.state.requireRealmAdmin(person)
  const limit = Math.min(200, Math.max(1, Number(context.url.searchParams.get('limit')) || 50))
  const cursor = context.url.searchParams.get('cursor') ?? ''
  const shown = dataArea(context.state).policies
    .filter((policy) => !groupId || !policy.owner_group_id || policy.owner_group_id === groupId)
    .sort((left, right) => (left.policy_id < right.policy_id ? -1 : 1))
    .filter((policy) => policy.policy_id > cursor)
  const page = shown.slice(0, limit)
  const more = shown.length > limit
  return json({ policies: page, next_cursor: more ? page.at(-1)!.policy_id : null, complete: !more } satisfies ListPoliciesResponse)
}

async function createPolicy(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<CreatePolicyRequest>(context)
  const owner = body.owner_group_id ?? null
  if (owner) context.state.requireGroupAdmin(person, context.state.group(owner))
  else context.state.requireRealmAdmin(person)
  const name = body.name?.trim()
  if (!name || !Array.isArray(body.allowed) || !body.allowed.length) refuse(400, 'The definition is invalid.')
  const area = dataArea(context.state)
  const policyId = body.policy_id ?? context.state.nextId('policy')
  const existing = area.policies.find((policy) => policy.policy_id === policyId)
  const policy: PolicyResponse = { policy_id: policyId, digest: policyDigest(policyId, name), name, allowed: body.allowed, publisher: context.node.id, created_by: person.id, created_at_ms: context.state.now(), owner_group_id: owner }
  if (existing) {
    if (existing.digest !== policy.digest) refuse(409, 'The policy id already carries a different definition.')
    return json(existing)
  }
  area.policies.push(policy)
  context.state.changed()
  return json(policy)
}

function getPolicy(context: Context): Response {
  signedIn(context)
  const digest = context.url.searchParams.get('digest') ?? refuse(400, 'Bad request')
  const policy = dataArea(context.state).policies.find((entry) => entry.policy_id === context.params.policy_id && entry.digest === digest)
  return policy ? json(policy) : refuse(404, 'Not found')
}

// This node's own copies: every simulated version is registered and none breaks a rule.
function diagnostics(context: Context): Response {
  realmConfig(context)
  const own = context.state.world.buckets.filter((bucket) => bucket.nodeSlug === context.node.slug)
  const observed = own.reduce((sum, bucket) => sum + context.state.store.liveCount(bucket).objects, 0)
  const response: DiagnosticsResponse = {
    subject_generation: 1,
    subject_location: context.node.place,
    policy_draining: false,
    serving_blocked: false,
    observed,
    registered: observed,
    quarantined: 0,
    unresolved_departed: 0,
    violations: [],
    cache_entries: 0,
    cache_verified: 0,
    cache_unavailable: 0,
    cache_bytes: 0,
    cache_truncated: false,
    complete: true,
  }
  return json(response)
}

async function resolveQuarantine(context: Context): Promise<Response> {
  realmConfig(context)
  const body = await readJson<{ action?: string; version_id?: string }>(context)
  if (body.action !== 'revalidate' && body.action !== 'release') refuse(400, 'Unknown action')
  if (body.action === 'release' && !body.version_id) refuse(400, 'A release names an exact version.')
  return json({ released: body.action === 'release', scanned: 0, restored: 0, quarantined: 0, cleared: true } satisfies QuarantineResolveResponse)
}
