// Start-up and realm reads: node info, the realm with its nodes, usage and the features in effect.
import type {
  EffectiveFeatures,
  FeatureKey,
  FeatureState,
  InfoResponse,
  PortalFeaturesResponse,
  RealmInfoResponse,
  RealmNodeInfo,
  UsageResponse,
} from '../../src/lib/api'
import { nodeAddress, signedIn, type Context, type Handler } from '../context'
import { runningOn } from '../compute/store'
import { documentCounts } from '../datasets/store'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import type { WorldNode } from '../world'

const API_VERSION = '3.0.0-alpha.214'
const FEATURE_KEYS: FeatureKey[] = ['runs', 'workflows', 'notebooks', 'applets', 'vault', 'assistant', 'plugins', 'connectors', 'shares', 'placement', 'profiles', 'repositories', 's3-keys', 'watches', 'federation']

export const realmRoutes: Record<string, Handler> = {
  'GET /system/info': (context) => json(nodeInfo(context)),
  'GET /system/realm': (context) => json(realmInfo(context)),
  'GET /system/usage': (context) => json(usage(context)),
  'GET /system/realm/descriptor': () => refuse(404, 'Not found'),
  'GET /system/realm/federation': () => refuse(404, 'Not found'),
  'GET /system/realm/features/effective': (context) => json(effective(context)),
  'GET /system/realm/portal-features': (): Response => json({ features: {} } satisfies PortalFeaturesResponse),
}

function nodeInfo(context: Context): InfoResponse {
  const { node, state, origin } = context
  const address = nodeAddress(origin, node.slug)
  const peers = state.world.nodes.filter((entry) => entry.slug !== node.slug)
  return {
    node: { status: 'running', realm_id: state.world.realmId, peer_id: node.id, capabilities: node.kind === 'management' ? 'management' : 'server' },
    api_version: API_VERSION,
    portal: { installed: true, version: 'simulated', source: 'simulated' },
    my_addresses: [address.api],
    connections: peers.map((peer) => ({ peer_id: peer.id, status: state.scenario.offlineNode === peer.slug ? 'unreachable' : 'connected' })),
    services: {
      interfaces: { rest: { status: 'running', url: address.api }, s3: { status: 'running', url: address.s3 } },
      database: { status: 'running' },
      network: { status: 'running' },
      blob: { status: 'running', backend: 'simulated', backends: [{ name: 'default', backend: 'simulated', allow_tenants: false, default: true, status: 'running' }] },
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
    nodes: world.nodes.map((node) => realmNode(state, node, origin)),
    interfaces: nodeInfo(context).services.interfaces,
  }
}

function realmNode(state: SimState, node: WorldNode, origin: string): RealmNodeInfo {
  const offline = state.scenario.offlineNode === node.slug
  const buckets = state.world.buckets.filter((bucket) => bucket.nodeSlug === node.slug)
  const now = state.now()
  return {
    node_id: node.id,
    kind: node.kind,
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
    realm: { buckets: state.world.buckets.length, objects: realm.objects, stored_bytes: realm.bytes, logical_bytes: realm.bytes, referenced_bytes: 0 },
    metadata_documents: documentCounts(state, null).documents,
  }
}

function effective(context: Context): EffectiveFeatures {
  const person = signedIn(context)
  const groupId = context.url.searchParams.get('group_id')
  if (groupId) context.state.requireMember(person, context.state.group(groupId))
  const features: Record<string, FeatureState> = {}
  for (const key of FEATURE_KEYS) {
    features[key] = key === 'federation' ? { state: 'off', reason: 'default' } : { state: 'on', reason: 'default' }
  }
  return { node_id: context.node.id, group_id: groupId, features }
}
