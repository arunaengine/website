// --- The node's NFS file server (frontends/api/src/routes/storage/nfs.rs) ---
// Enrolled computers and mounts belong to the caller and to the node that keeps them; retained
// writes belong to a bucket of that node. Every call goes to the node passed in `client`.
import { ApiError, apiRequest, type ApiClientOptions } from './client'

export interface NfsHost {
  host_id: string
  /** Hex SHA-256 digests of the accepted client certificate keys. */
  fingerprints: string[]
  allowed_networks: string[]
  worker_pool: boolean
  created_at_ms: number
  revoked_at_ms: number | null
}

export interface NfsMount {
  mount_id: string
  host_id: string
  access_key: string
  group_id: string
  kind: 'bucket' | 'folder' | 'job_inputs'
  bucket: string | null
  prefix: string | null
  job_id: string | null
  read_only: boolean
  allowed_networks: string[]
  display_uid: number
  display_gid: number
  mode: number
  created_at_ms: number
}

export interface RetainedWrite {
  stage_id: string
  key: string
  /** The fence that publish and discard name. */
  generation: number
  logical_size: number
  owner: string
  reason: 'unlinked' | 'displaced' | 'lost_life' | null
  foreign_life: string | null
  updated_at_ms: number
}

export interface NodePage<T> {
  items: T[]
  next_cursor: string | null
}

/** A certificate or public key, the signed enrollment text and the key fingerprints. */
export interface HostProof {
  fingerprints: string[]
  certificate_pem?: string
  public_key_pem?: string
  proof: string
}

export interface HostEnroll extends HostProof {
  allowed_networks: string[]
  worker_pool: boolean
}

export interface MountCreate {
  host_id: string
  access_key: string
  group_id: string
  bucket: string
  prefix?: string
  read_only: boolean
  allowed_networks: string[]
  display_uid: number
  display_gid: number
  mode: number
}

export interface PublishRequest {
  access_key: string
  generation: number
  /** The head version seen at the destination; absent expects no file there. */
  expected_head?: string
  destination_key?: string
}

export interface PublishResult {
  version_id: string
  key: string
}

function query(params: Record<string, string | number | undefined>): string {
  const entries = Object.entries(params).filter((entry): entry is [string, string | number] => entry[1] !== undefined)
  return entries.length ? `?${new URLSearchParams(entries.map(([key, value]) => [key, String(value)]))}` : ''
}

function stagesPath(bucket: string, stageId?: string): string {
  return `/data/buckets/${encodeURIComponent(bucket)}/nfs/stages${stageId ? `/${encodeURIComponent(stageId)}` : ''}`
}

/** Reads every page of a cursor listing; a failed page fails the whole read. */
export async function readAll<T>(read: (cursor?: string) => Promise<NodePage<T>>): Promise<T[]> {
  const items: T[] = []
  let cursor: string | undefined
  do {
    const page = await read(cursor)
    items.push(...page.items)
    cursor = page.next_cursor ?? undefined
  } while (cursor)
  return items
}

export function listHosts(client: ApiClientOptions, cursor?: string, signal?: AbortSignal): Promise<NodePage<NfsHost>> {
  return apiRequest<NodePage<NfsHost>>(`/data/nfs/hosts${query({ cursor })}`, { signal }, client)
}

export function enrollHost(request: HostEnroll, client: ApiClientOptions): Promise<NfsHost> {
  return apiRequest<NfsHost>('/data/nfs/hosts', { method: 'POST', body: JSON.stringify(request) }, client)
}

/** Replaces the keys of a live computer; its open connections close. */
export function rotateHost(hostId: string, request: HostProof, client: ApiClientOptions): Promise<NfsHost> {
  return apiRequest<NfsHost>(`/data/nfs/hosts/${encodeURIComponent(hostId)}`, { method: 'PUT', body: JSON.stringify(request) }, client)
}

export function revokeHost(hostId: string, client: ApiClientOptions): Promise<void> {
  return apiRequest<void>(`/data/nfs/hosts/${encodeURIComponent(hostId)}`, { method: 'DELETE' }, client)
}

export function listMounts(client: ApiClientOptions, cursor?: string, signal?: AbortSignal): Promise<NodePage<NfsMount>> {
  return apiRequest<NodePage<NfsMount>>(`/data/nfs/mounts${query({ cursor })}`, { signal }, client)
}

export function createMount(request: MountCreate, client: ApiClientOptions): Promise<NfsMount> {
  return apiRequest<NfsMount>('/data/nfs/mounts', { method: 'POST', body: JSON.stringify(request) }, client)
}

export function deleteMount(mountId: string, client: ApiClientOptions): Promise<void> {
  return apiRequest<void>(`/data/nfs/mounts/${encodeURIComponent(mountId)}`, { method: 'DELETE' }, client)
}

/** Whether the node takes SMB over its HTTPS tunnel (vfs_tunnel.rs); 503 means off, 404 an older node. */
export async function smbTunnelEnabled(client: ApiClientOptions, signal?: AbortSignal): Promise<boolean> {
  try {
    await apiRequest<void>('/data/vfs/smb/tunnel', { method: 'HEAD', signal, repeatBusy: false }, client)
    return true
  } catch (cause) {
    if (cause instanceof ApiError && (cause.status === 503 || cause.status === 404)) return false
    throw cause
  }
}

/** Needs one of the caller's own keys of this node that may copy in the bucket. */
export function listRetained(
  bucket: string,
  accessKey: string,
  client: ApiClientOptions,
  cursor?: string,
  signal?: AbortSignal,
): Promise<NodePage<RetainedWrite>> {
  return apiRequest<NodePage<RetainedWrite>>(`${stagesPath(bucket)}${query({ access_key: accessKey, cursor })}`, { signal }, client)
}

export function publishRetained(bucket: string, stageId: string, request: PublishRequest, client: ApiClientOptions): Promise<PublishResult> {
  return apiRequest<PublishResult>(`${stagesPath(bucket, stageId)}/publish`, { method: 'POST', body: JSON.stringify(request) }, client)
}

export function discardRetained(bucket: string, stage: Pick<RetainedWrite, 'stage_id' | 'generation'>, accessKey: string, client: ApiClientOptions): Promise<void> {
  return apiRequest<void>(
    `${stagesPath(bucket, stage.stage_id)}${query({ access_key: accessKey, generation: stage.generation })}`,
    { method: 'DELETE' },
    client,
  )
}
