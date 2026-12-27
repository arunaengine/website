import { apiRequest, type ApiClientOptions } from './client'

// ── Group storage backends ──────────────────────────────────────────────────
// GET/POST /data/groups/{gid}/storage/backends, GET/PUT/DELETE .../{bid}: verified
// against aruna frontends/api/src/routes/storage/group_backends.rs, with the
// per-kind allowlists in domain/ops-identity/src/groups/backends/validation.rs.
// Every route takes group ADMIN. Secrets live in their own keyspace and are never returned.
//
// Three fields/routes are gated on presence: `disabled` (absent on older
// nodes), the enable route and the credentials route (both 404 there). DELETE
// disables the backend once that lands; before it, DELETE is a hard delete and
// can answer 409 while the backend still holds data.
export type GroupBackendKind = 's3' | 'gcs' | 'azblob' | 'azdls' | 'b2' | 'fs'

export interface GroupBackendResponse {
  backend_id: string
  group_id: string
  /** Open string: a node may report a kind this portal does not know. */
  kind: string
  name: string
  public_config: Record<string, string>
  /** Disabled backends refuse new writes; stored objects stay readable. */
  disabled?: boolean
  /** When unreferenced copies are deleted from the storage; absent on older nodes. */
  cleanup?: CleanupPolicy
  /** Why files stay at the provider or the storage was switched off: one short line, then details that may name nodes by id. */
  notice?: string
}

export interface CleanupPolicy {
  mode: 'retain' | 'reclaim' | string
  after_secs?: number
}

export interface ListGroupBackendsResponse {
  backends: GroupBackendResponse[]
  /** Continues the list; an empty filtered page may carry one too. Absent on the last page. */
  next_cursor?: string | null
}

/** Every page of a cursor listing, read to its end. A repeated cursor fails the read. */
export async function storagePages<P extends { next_cursor?: string | null }, T>(
  read: (cursor?: string) => Promise<P>,
  items: (page: P) => T[],
): Promise<T[]> {
  const found: T[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await read(cursor)
    found.push(...items(page))
    cursor = page.next_cursor ?? undefined
    if (cursor && seen.has(cursor)) throw new Error('The node repeated a page of the storage list.')
    if (cursor) seen.add(cursor)
  } while (cursor)
  return found
}

// Shared body of POST (add) and PUT (replace). PUT changes name and
// credentials only: the keys naming the physical store are fixed after create,
// and a disabled backend refuses it.
export interface GroupBackendRequest {
  name: string
  kind: GroupBackendKind
  public_config: Record<string, string>
  secret_config: Record<string, string>
  /** An omitted policy resets it to `retain`, so an edit sends the stored one back. */
  cleanup?: CleanupPolicy
}

/** The group's storages as one node answers them; useAruna's list asks the connected node. */
export async function getGroupBackends(groupId: string, client: ApiClientOptions): Promise<ListGroupBackendsResponse> {
  const path = `/data/groups/${encodeURIComponent(groupId)}/storage/backends`
  const read = (cursor?: string) => apiRequest<ListGroupBackendsResponse>(path, { query: { cursor } }, client)
  return { backends: await storagePages(read, (page) => page.backends) }
}

// GET /data/groups/{gid}/storage/import-roots: the folders the node operator approved for the
// group, by name and never by path. Same authorization as the backend list. A `fs` backend names
// one root; a read-only root cannot receive writes.
export interface ImportRoot {
  name: string
  writable: boolean
}

export async function getImportRoots(groupId: string, client: ApiClientOptions): Promise<{ roots: ImportRoot[] }> {
  const path = `/data/groups/${encodeURIComponent(groupId)}/storage/import-roots`
  const read = (cursor?: string) => apiRequest<{ roots: ImportRoot[]; next_cursor?: string | null }>(path, { query: { cursor } }, client)
  return { roots: await storagePages(read, (page) => page.roots) }
}

// GET /data/groups/{gid}/storage/buckets: one page of the group's buckets on this node, in name
// order, each with the storage that keeps its files. Group ADMIN; older nodes answer 404.
/** A step running or paused on a bucket. */
export interface BucketJob {
  kind: 'rename' | 'move' | 'compression' | 'encryption' | 'duplicates' | 'key_move' | 'check' | 'purge' | 'import'
  state: 'running' | 'paused'
  done: number
  failed: number
  /** The files the step handles, when the node counts them. */
  total?: number
}

export interface StorageBucket {
  bucket: string
  /** Null for Aruna storage on this node. */
  backend_id: string | null
  provider_bucket: string | null
  folder: string | null
  /** New uploads go to the storage's shared bucket, named by Aruna. */
  shared: boolean
  /** The rule that links the whole bucket, if any. */
  import_id: string | null
  write_pattern: string | null
  /** The step running on the bucket; absent when none runs and on older nodes. */
  job?: BucketJob
}

export function listStorageBuckets(
  groupId: string,
  page: { limit?: number; after?: string | null },
  client: ApiClientOptions,
): Promise<{ buckets: StorageBucket[]; next?: string | null }> {
  const query = new URLSearchParams()
  if (page.limit) query.set('limit', String(page.limit))
  if (page.after) query.set('after', page.after)
  const text = query.toString()
  return apiRequest(`/data/groups/${encodeURIComponent(groupId)}/storage/buckets${text ? `?${text}` : ''}`, {}, client)
}
