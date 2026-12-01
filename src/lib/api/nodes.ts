import { apiRequest, type ApiClientOptions } from './client'
import type { AcceptedRealmsSetting } from './federation'

export interface InfoResponse {
  node: {
    status: string
    realm_id: string
    peer_id: string
    capabilities: 'management' | 'server'
    // Only with a token of this realm, and absent on older nodes.
    started_at?: string
    uptime_secs?: number
  }
  api_version?: string
  portal?: PortalStatus | null
  my_addresses: string[]
  connections?: PeerConnectionInfo[]
  services: {
    interfaces: InterfaceServicesStatus
    database?: { status: string }
    network?: { status: string }
    blob?: BlobServiceStatus
  }
  warnings: string[]
}

// The answering node's own peer connections (info.rs PeerConnectionInfo).
export interface PeerConnectionInfo {
  peer_id: string
  status: 'connected' | 'known' | 'unreachable'
}

export interface PortalStatus {
  installed: boolean
  version?: string | null
  source?: string | null
}

export interface InterfaceServicesStatus {
  rest: InterfaceStatus
  s3: InterfaceStatus
  // Streamable HTTP MCP endpoint. Absent means this node serves no MCP server.
  mcp?: InterfaceStatus
}

export interface InterfaceStatus {
  status: string
  bind?: string | null
  url?: string | null
}

// /info services.blob: verified against aruna api/src/routes/info.rs
// (BlobServiceStatus / BackendStatus). `backends` lists every registered
// backend; the headline `status` is the default backend's. Nodes that predate
// configurable storage omit `backends` entirely.
export interface BlobServiceStatus {
  status: string
  backend?: string | null
  max_bucket_size?: number | null
  multipart_bucket?: string | null
  backends?: BackendStatus[]
}

export interface BackendStatus {
  name: string
  /** Driver type (s3, filesystem, …), not the tenant-facing kind. */
  backend: string
  /** Storage class label tenant routing rules may prefer; null when unlabelled. */
  class?: string | null
  allow_tenants: boolean
  /** Operator limit for user data; null/absent means no limit. */
  quota_bytes?: number | null
  default: boolean
  status: string
  /**
   * Bytes stored on this backend. Served only once per-backend quota
   * enforcement ships (consolidation plan B9); while it is absent nothing is
   * rejected for going over `quota_bytes`.
   */
  used_bytes?: number
}

export interface RealmInfoResponse {
  realm_id: string
  description?: string | null
  metadata_replication: { default_replication_factor: number | null }
  public_overview?: {
    live_datasets: number | null
    groups: number | null
    nodes_configured: number | null
    /** Realm-wide stored plus referenced bytes; absent on older backends. */
    data_bytes?: number | null
    /** Realm-wide object count; absent on older backends. */
    objects?: number | null
  }
  // Public on newer backends: whether this node is a management node, and the
  // api base urls of the realm's management nodes, this node's own first.
  is_management_node?: boolean
  management_urls?: string[]
  // Public: each server and management node's id and api base url, so a share link reaches it.
  public_nodes?: Array<{ node_id: string; api_url: string }>
  // Public: which other realms' users may log in here; absent on older backends.
  accepted_realms?: AcceptedRealmsSetting
  oidc_providers: Array<{
    id: string
    issuer: string
    audience: string
    discovery_url: string
  }>
  discovery: unknown
  nodes: RealmNodeInfo[]
  // Present on newer backends; older deployments omit the quota policy.
  quota?: RealmQuotaConfig
  interfaces: InterfaceServicesStatus
}

export interface RealmQuotaConfig {
  default_group_quota_bytes: number | null
  grace_factor_percent: number
  warn_threshold_percent: number
  group_overrides: RealmGroupQuotaOverride[]
  max_groups_per_user: number | null
  user_group_cap_overrides: RealmUserGroupCapOverride[]
  max_devices_per_user: number | null
  // Whether copies of a distributed bucket count toward group quotas.
  count_replicas?: boolean
  // Per user device and realm node: requests a minute and requests in flight. null = uncapped.
  device_requests_per_minute?: number | null
  device_concurrent_pulls?: number | null
}

export interface RealmGroupQuotaOverride {
  group_id: string
  quota_bytes: number | null
  grace_factor_percent: number | null
  // Overrides the realm's count_replicas for this group; null keeps it.
  count_replicas?: boolean | null
}

export interface RealmUserGroupCapOverride {
  user_id: string
  max_groups: number | null
}

export interface RealmNodePlacement {
  location: string
  weight: number
  full: boolean
  draining: boolean
}

// One compute backend a node advertises (info.rs ExecutorCapabilityResponse).
// `file_staging` means the executor can materialize inputs on local disk,
// `direct_s3` that it reads them straight from S3.
export interface ExecutorCapability {
  kind: string
  file_staging: boolean
  direct_s3: boolean
}

export interface RealmNodePublishedInfo {
  // Empty on a node with no compute backend configured.
  executors: ExecutorCapability[]
  labels: Record<string, string>
  urls: { api?: string | null; s3?: string | null }
  utilization: {
    storage_bytes_used: number
    // Omitted from the wire until a node publishes them
    // (skip_serializing_if on the backend response struct).
    documents_held?: number
    load_permille?: number
    heartbeat_at_ms: number
    // Background jobs from the node's heartbeat, and the staging imports among them; absent
    // while the answering node holds no heartbeat from it.
    jobs_running?: number
    imports_running?: number
  }
  // Whether the answering node holds a recent heartbeat of this node; absent on older backends.
  telemetry?: 'fresh' | 'stale' | 'absent'
  telemetry_age_ms?: number | null
  updated_at_ms: number
}

export interface RealmNodeInfo {
  node_id: string
  kind: 'management' | 'server' | 'user'
  // Owner of a 'user' node; null for infrastructure nodes. Absent on backends
  // that predate device enrollment.
  owner?: string | null
  configured: boolean
  present: boolean
  // Infrastructure nodes report 'connected'/'configured' from realm presence.
  // A device publishes none, so it reports 'seen' when it reached the
  // answering node in the last three minutes and 'unknown' otherwise.
  connection_status: 'connected' | 'configured' | 'seen' | 'unknown'
  // Unix ms of a device's last authenticated contact with the answering node.
  // Devices only, and absent until that node has seen one.
  last_seen_ms?: number
  // Realm-administered name for people; absent when unset. Never an identifier.
  display_name?: string | null
  // Where the node stands, once the realm carries it: a place name and map coordinates.
  place?: string | null
  coordinates?: { lat: number; lon: number } | null
  placement?: RealmNodePlacement | null
  // Latest self-published node document; null until the node publishes one.
  info?: RealmNodePublishedInfo | null
  /** Not served by current backends; the portal fills it from `public_nodes` for visitors. */
  rest_url?: string | null
}

// GET /system/jobs on the node that runs the jobs. A visitor gets only `kind`, `session` and
// `state` per job (running_jobs.rs).
export interface NodeJobsResponse {
  jobs: NodeJob[]
  /** Jobs the caller may not see in detail. */
  hidden: number
}

export interface NodeJob {
  /** Present only where the caller sees the job in detail. */
  job_id?: string
  kind: string
  /** A notebook session, whose `kind` is `execution`; an older node leaves it out. */
  session?: boolean
  /** `running`, or `cancelling` once a cancel was asked for; an older node leaves it out. */
  state?: string
  target?: { bucket: string; path?: string } | { dataset_id: string }
  /** Absent while the job counts nothing; `total` is absent when only a count exists. */
  progress?: { current: number; total?: number; unit: string }
  started_at?: string
}

/** `kinds` keeps only those job kinds; `session` names notebook sessions, an unknown kind is a 400.
 * Every page is read, also one of hidden jobs only; a repeated cursor fails the read. */
export async function getNodeJobs(client: ApiClientOptions, signal?: AbortSignal, kinds?: readonly string[]): Promise<NodeJobsResponse> {
  const kind = kinds?.length ? kinds.join(',') : undefined
  const answer: NodeJobsResponse = { jobs: [], hidden: 0 }
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await apiRequest<NodeJobsResponse & { next_cursor?: string | null }>('/system/jobs', { signal, query: { kind, cursor } }, client)
    answer.jobs.push(...page.jobs)
    answer.hidden += page.hidden
    cursor = page.next_cursor ?? undefined
    if (cursor && seen.has(cursor)) throw new Error('The node repeated a page of its running jobs.')
    if (cursor) seen.add(cursor)
  } while (cursor)
  return answer
}

// POST /system/realm/nodes/{node_id}/promote (routes/promotion.rs). `ready` false means the realm
// lists the node as a management node but the change has not reached the node yet.
export interface PromoteNodeResponse {
  ready: boolean
}

/** Promotes a server node to a management node. A POST is never sent again by the client itself. */
export function promoteNode(client: ApiClientOptions, nodeId: string): Promise<PromoteNodeResponse> {
  return apiRequest<PromoteNodeResponse>(`/system/realm/nodes/${encodeURIComponent(nodeId)}/promote`, { method: 'POST' }, client)
}
