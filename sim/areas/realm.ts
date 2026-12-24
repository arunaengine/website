// Start-up and realm reads: node info, the realm with its nodes, usage and the features in effect.
import type {
  EffectiveFeatures,
  FeatureKey,
  FeatureState,
  InfoResponse,
  PortalFeaturesResponse,
  RealmInfoResponse,
  RealmFederationSettings,
  RealmQuotaConfig,
  RealmNodeInfo,
  UsageResponse,
} from '../../src/lib/api'
import { nodeAddress, readJson, signedIn, type Context, type Handler } from '../context'
import { runningOn } from '../compute/store'
import { documentCounts } from '../datasets/store'
import { nodeReady } from '../desktop/computer'
import { listedKind, promoteNode } from './promotion'
import { json, Refusal, refuse } from '../router'
import type { SimState } from '../state'
import { everyNode, type Device, type WorldNode } from '../world'

export const API_VERSION = '3.0.0-alpha.214'
const FEATURE_KEYS: FeatureKey[] = ['runs', 'workflows', 'notebooks', 'applets', 'vault', 'assistant', 'plugins', 'connectors', 'shares', 'placement', 'profiles', 'repositories', 's3-keys', 'watches', 'federation', 'automations']

export const realmRoutes: Record<string, Handler> = {
  'GET /system/info': (context) => json(nodeInfo(context)),
  'GET /system/realm': (context) => json(realmInfo(context)),
  'GET /system/usage': (context) => json(usage(context)),
  'GET /system/realm/descriptor': () => refuse(404, 'Not found'),
  'GET /system/realm/federation': getFederation,
  'PUT /system/realm/federation': putFederation,
  'GET /system/realm/features/effective': (context) => json(effective(context)),
  'GET /system/realm/features': (context) => (realmAdmin(context), json({ features: settings(context.state).features })),
  'PUT /system/realm/features': putFeatures,
  'GET /system/realm/portal-features': (context) => (signedIn(context), json({ features: portalView(context.state) } satisfies PortalFeaturesResponse)),
  'PUT /system/realm/portal-features': putPortalFeatures,
  'PUT /system/realm/quota': putQuota,
  'PUT /system/realm/merge-coordinator': putCoordinator,
  'POST /system/realm/nodes/{node_id}/promote': promoteNode,
}

type FeatureSetting = { mode: 'scoped'; default: boolean; groups: Record<string, boolean> } | { mode: 'forced_off' }

interface RealmSettings {
  features: Record<string, FeatureSetting>
  portal: Record<string, boolean>
  quota: RealmQuotaConfig
  federation: { settings: RealmFederationSettings; revision: number } | null
  coordinator: string
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/

/** The realm configuration a realm admin changes; the first node coordinates merges. */
function settings(state: SimState): RealmSettings {
  return state.area('realm-settings', () => ({
    // The real node has these two off until a realm admin turns them on; this realm starts with them on.
    features: { applets: { mode: 'scoped', default: true, groups: {} }, automations: { mode: 'scoped', default: true, groups: {} } },
    portal: {},
    quota: { default_group_quota_bytes: null, grace_factor_percent: 110, warn_threshold_percent: 80, group_overrides: [], max_groups_per_user: null, user_group_cap_overrides: [], max_devices_per_user: null, count_replicas: false },
    federation: null,
    coordinator: state.world.nodes[0]!.id,
  }))
}

// A token this realm cannot use reads the public part only, so it is not refused here.
function viewerOf(context: Context) {
  try {
    return context.state.actor(context.request)
  } catch {
    return null
  }
}

function realmAdmin(context: Context) {
  const person = signedIn(context)
  context.state.requireRealmAdmin(person)
  return person
}

async function putFeatures(context: Context): Promise<Response> {
  realmAdmin(context)
  const body = await readJson<{ features?: Record<string, FeatureSetting> }>(context)
  const features = body.features ?? refuse(400, 'Bad request')
  for (const [key, setting] of Object.entries(features)) {
    if (!FEATURE_KEYS.includes(key as FeatureKey)) refuse(400, `An unknown feature key ${key}`)
    if (setting.mode === 'scoped' && Object.keys(setting.groups ?? {}).some((id) => !ULID.test(id))) refuse(400, 'A malformed group id')
  }
  settings(context.state).features = features
  context.state.changed()
  return json({ features })
}

async function putPortalFeatures(context: Context): Promise<Response> {
  realmAdmin(context)
  const body = await readJson<{ features?: Record<string, boolean> }>(context)
  const features = body.features ?? refuse(400, 'Bad request')
  if (Object.keys(features).length > 256 || Object.keys(features).some((name) => !/^[a-z][a-z0-9-]{0,63}$/.test(name))) refuse(400, 'Too many features or a malformed feature name')
  settings(context.state).portal = features
  context.state.changed()
  return json({ features } satisfies PortalFeaturesResponse)
}

async function putQuota(context: Context): Promise<Response> {
  realmAdmin(context)
  const body = await readJson<RealmQuotaConfig>(context)
  const percent = (value: number, low: number, high: number) => Number.isInteger(value) && value >= low && value <= high
  if (!percent(body.grace_factor_percent, 100, 1000) || !percent(body.warn_threshold_percent, 1, 100)) refuse(400, 'A percentage outside its allowed range')
  const groups = new Set<string>()
  for (const entry of body.group_overrides ?? []) {
    if (!ULID.test(entry.group_id) || groups.has(entry.group_id)) refuse(400, 'A duplicate or malformed override')
    groups.add(entry.group_id)
  }
  if (body.max_devices_per_user === 0 || body.max_groups_per_user === 0) refuse(400, 'A zero device cap or device limit')
  settings(context.state).quota = { ...body, group_overrides: body.group_overrides ?? [], user_group_cap_overrides: body.user_group_cap_overrides ?? [] }
  context.state.changed()
  return json(settings(context.state).quota)
}

/** The group's quota status from the realm policy; null bytes mean unlimited. */
export function groupQuota(state: SimState, groupId: string, usedBytes: number) {
  const quota = settings(state).quota
  const override = quota.group_overrides.find((entry) => entry.group_id === groupId)
  const bytes = override ? override.quota_bytes : quota.default_group_quota_bytes
  const grace = override?.grace_factor_percent ?? quota.grace_factor_percent
  const ceiling = bytes === null ? null : Math.floor((bytes * grace) / 100)
  return { used_bytes: usedBytes, quota_bytes: bytes, ceiling_bytes: ceiling, warn_threshold_percent: quota.warn_threshold_percent, warning: bytes !== null && usedBytes * 100 >= bytes * quota.warn_threshold_percent }
}

function etagOf(revision: number): string {
  return `"federation-${revision}"`
}

function getFederation(context: Context): Response {
  realmAdmin(context)
  const stored = settings(context.state).federation
  if (!stored) throw new Refusal(404, 'The realm has no federation settings.', 'federation_unset')
  return json(stored.settings, 200, { ETag: etagOf(stored.revision) })
}

// Only the settings are stored; a registry is never contacted from the simulated realm.
async function putFederation(context: Context): Promise<Response> {
  realmAdmin(context)
  const body = await readJson<RealmFederationSettings>(context)
  const realm = settings(context.state)
  const match = context.request.headers.get('If-Match')
  const none = context.request.headers.get('If-None-Match')
  if (realm.federation ? match !== etagOf(realm.federation.revision) : none !== '*') throw new Refusal(412, 'The settings changed meanwhile.', 'settings_changed')
  const https = (url: string | null | undefined) => !url || /^https:\/\//.test(url) || /^http:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url)
  if (!body.name?.trim() || body.name.length > 128 || !https(body.api_url) || !https(body.portal_url) || !https(body.registry_url)) refuse(400, 'Bad request')
  const { descriptor: _descriptor, ...stored } = body
  realm.federation = { settings: { ...stored, accepted_realms: body.accepted_realms ?? { mode: 'none' } }, revision: (realm.federation?.revision ?? 0) + 1 }
  context.state.changed()
  return json(realm.federation.settings, 200, { ETag: etagOf(realm.federation.revision) })
}

async function putCoordinator(context: Context): Promise<Response> {
  realmAdmin(context)
  const { node_id: nodeId } = await readJson<{ node_id?: string }>(context)
  const node = context.state.world.nodes.find((entry) => entry.id === nodeId && entry.kind === 'management') ?? refuse(400, 'The node id names no management node of this realm')
  settings(context.state).coordinator = node.id
  context.state.changed()
  return new Response(null, { status: 204 })
}

function nodeInfo(context: Context): InfoResponse {
  const { node, state, origin } = context
  const address = nodeAddress(origin, node.slug)
  const peers = everyNode(state.world).filter((entry) => entry.slug !== node.slug)
  return {
    node: { status: 'available', realm_id: state.world.realmId, peer_id: node.id, capabilities: node.kind === 'management' ? 'management' : 'server' },
    api_version: API_VERSION,
    portal: { installed: true, version: 'simulated', source: 'simulated' },
    my_addresses: [address.api],
    connections: peers.map((peer) => ({ peer_id: peer.id, status: state.scenario.offlineNode === peer.slug ? 'unreachable' : 'connected' })),
    services: {
      interfaces: { rest: { status: 'available', url: address.api }, s3: { status: 'available', url: address.s3 }, mcp: { status: 'available', url: address.mcp } },
      database: { status: 'available' },
      network: { status: 'available' },
      // Every node offers a second, labelled store that routing rules may prefer for archives.
      blob: { status: 'available', backend: 'simulated', backends: [{ name: 'default', backend: 'simulated', allow_tenants: false, default: true, status: 'available' }, { name: 'archive', backend: 'simulated', class: 'archive', allow_tenants: true, default: false, status: 'available' }] },
    },
    warnings: [],
  }
}

function realmInfo(context: Context): RealmInfoResponse {
  const { state, origin } = context
  const world = state.world
  const management = world.nodes.filter((node) => node.kind === 'management')
  return {
    realm_id: world.realmId,
    description: world.realmName,
    metadata_replication: { default_replication_factor: 2 },
    public_overview: {
      live_datasets: documentCounts(state, null).documents,
      groups: world.groups.length,
      nodes_configured: world.nodes.length,
      data_bytes: world.buckets.reduce((sum, bucket) => sum + state.store.liveCount(bucket).bytes, 0),
      objects: world.buckets.reduce((sum, bucket) => sum + state.store.liveCount(bucket).objects, 0),
    },
    is_management_node: context.node.kind === 'management',
    management_urls: management.map((node) => nodeAddress(origin, node.slug).api),
    public_nodes: world.nodes.map((node) => ({ node_id: node.id, api_url: nodeAddress(origin, node.slug).api })),
    accepted_realms: { mode: 'none' },
    oidc_providers: [{ id: 'example', issuer: `${origin}/__sim/idp`, audience: 'aruna-portal', discovery_url: `${origin}/__sim/idp/.well-known/openid-configuration` }],
    discovery: null,
    nodes: [...world.nodes.map((node) => realmNode(state, node, origin)), ...(world.device ? [deviceNode(state, world.device, origin)] : [])],
    interfaces: nodeInfo(context).services.interfaces,
    ...(viewerOf(context) ? { quota: settings(state).quota } : {}),
  }
}

// A device has no presence, place or placement; the realm only knows when it last saw it.
function deviceNode(state: SimState, node: Device, origin: string): RealmNodeInfo {
  const now = state.now()
  const seen = nodeReady(state)
  return {
    node_id: node.id, kind: 'user', owner: node.owner, configured: true, present: false,
    connection_status: seen ? 'seen' : 'unknown',
    last_seen_ms: seen ? now - 20_000 : now - 3 * 3_600_000,
    display_name: node.name,
    placement: null,
    info: {
      executors: node.compute ? [{ kind: 'docker', file_staging: true, direct_s3: true }] : [],
      labels: {}, urls: nodeAddress(origin, node.slug), utilization: { storage_bytes_used: 0, heartbeat_at_ms: now - 20_000, jobs_running: runningOn(state, node.slug).length }, updated_at_ms: now - 20_000,
    },
  }
}

function realmNode(state: SimState, node: WorldNode, origin: string): RealmNodeInfo {
  const offline = state.scenario.offlineNode === node.slug
  const buckets = state.world.buckets.filter((bucket) => bucket.nodeSlug === node.slug)
  const now = state.now()
  return {
    node_id: node.id,
    kind: listedKind(state, node),
    owner: null,
    configured: true,
    present: !offline,
    connection_status: offline ? 'configured' : 'connected',
    display_name: node.name,
    place: node.place,
    coordinates: node.coordinates,
    placement: { location: node.place, weight: 1, full: false, draining: false },
    info: {
      executors: node.compute ? [{ kind: 'docker', file_staging: true, direct_s3: true }] : [],
      labels: {},
      urls: nodeAddress(origin, node.slug),
      utilization: {
        storage_bytes_used: buckets.reduce((sum, bucket) => sum + state.store.liveCount(bucket).bytes, 0),
        heartbeat_at_ms: offline ? now - 3_600_000 : now - 5_000,
        jobs_running: runningOn(state, node.slug).length,
      },
      updated_at_ms: offline ? now - 3_600_000 : now - 5_000,
    },
  }
}

// The answering node's own counters; a signed-in caller also gets the realm totals.
function usage(context: Context): UsageResponse {
  signedIn(context)
  const { state, node } = context
  const own = state.world.buckets.filter((bucket) => bucket.nodeSlug === node.slug)
  const sum = (buckets: typeof own) => {
    const counts = buckets.map((bucket) => state.store.liveCount(bucket))
    return { objects: counts.reduce((total, entry) => total + entry.objects, 0), bytes: counts.reduce((total, entry) => total + entry.bytes, 0) }
  }
  const local = sum(own)
  const realm = sum(state.world.buckets)
  return {
    buckets: own.length,
    objects: local.objects,
    stored_bytes: local.bytes,
    logical_bytes: local.bytes,
    referenced_bytes: 0,
    realm: { buckets: state.world.buckets.length, distinct_buckets: state.world.buckets.length, objects: realm.objects, stored_bytes: realm.bytes, logical_bytes: realm.bytes, referenced_bytes: 0 },
    metadata_documents: documentCounts(state, null).documents,
  }
}

function effective(context: Context): EffectiveFeatures {
  const person = signedIn(context)
  const groupId = context.url.searchParams.get('group_id')
  // The node lets a member of the group or a realm admin read a group's features.
  if (groupId && !person.realmAdmin) context.state.requireMember(person, context.state.group(groupId))
  const features: Record<string, FeatureState> = {}
  for (const key of FEATURE_KEYS) features[key] = featureState(context.state, key, groupId, context.node.slug)
  return { node_id: context.node.id, group_id: groupId, features }
}

// Feature::parent of features.rs; a child is off while the feature it needs is off.
const PARENT: Partial<Record<FeatureKey, FeatureKey>> = { workflows: 'runs', notebooks: 'runs', automations: 'workflows' }

// What a node's own configuration turns off (disabled_features): Marburg storage runs no workflows.
const NODE_OFF: Record<string, FeatureKey[]> = { n2: ['workflows'] }

/** A feature in effect for a group or the realm, as resolve in features.rs; `node` is a node slug. */
export function featureState(state: SimState, key: FeatureKey, groupId: string | null, node?: string): FeatureState {
  if (node && NODE_OFF[node]?.includes(key)) return { state: 'off', reason: 'node' }
  const own = ownState(state, key, groupId)
  const parent = PARENT[key]
  if (parent && own.state === 'on' && featureState(state, parent, groupId, node).state === 'off') return { state: 'off', reason: 'dependency', dependency: parent }
  return own
}

function ownState(state: SimState, key: FeatureKey, groupId: string | null): FeatureState {
  const setting = settings(state).features[key]
  if (setting?.mode === 'forced_off') return { state: 'off', reason: 'realm' }
  if (setting && groupId && groupId in setting.groups) return { state: setting.groups[groupId] ? 'on' : 'off', reason: 'group' }
  if (setting) return { state: setting.default ? 'on' : 'off', reason: 'realm' }
  // A realm without a `runs` entry follows the older portal default `compute`.
  const compute = settings(state).portal.compute
  if (key === 'runs' && typeof compute === 'boolean') return { state: compute ? 'on' : 'off', reason: 'realm' }
  return key === 'applets' || key === 'automations' ? { state: 'off', reason: 'default' } : { state: 'on', reason: 'default' }
}

/** The older flat map with `compute` read from the realm setting of `runs`, as portal.rs answers. */
function portalView(state: SimState): Record<string, boolean> {
  const { features, portal } = settings(state)
  const runs = features.runs
  return runs ? { ...portal, compute: runs.mode === 'scoped' && runs.default } : portal
}
