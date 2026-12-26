import { apiRequest, type ApiClientOptions } from './client'
import type { ApiRole } from './users'
import type { StorageLocation } from './versions'

export interface ApiGroup {
  group_id: string
  display_name: string
  realm_id: string
  roles?: ApiRole[]
}

export interface ListGroupsResponse {
  groups: ApiGroup[]
}

export interface CreateGroupRequest {
  name: string
}

// PATCH /access/groups/{id}: the display name is a label, never an identifier,
// so a rename leaves permissions, buckets and datasets untouched.
export interface UpdateGroupRequest {
  display_name: string
}

export const GROUP_NAME_MAX_LENGTH = 256

export interface GroupDetailResponse {
  display_name: string
  group_id: string
  realm_id: string
  roles: ApiRole[]
  /** Where new datasets store their files; null for non-members, absent on older nodes. */
  dataset_location?: StorageLocation | null
}

// PUT /access/groups/{id}/storage-location: null restores the generated group
// bucket. Existing datasets keep their location; a 400 carries the reason.
export function setGroupLocation(
  groupId: string,
  location: StorageLocation | null,
  client: ApiClientOptions = {},
): Promise<GroupDetailResponse> {
  return apiRequest<GroupDetailResponse>(
    `/access/groups/${encodeURIComponent(groupId)}/storage-location`,
    { method: 'PUT', body: JSON.stringify({ location }) },
    client,
  )
}

// GET /access/groups/{id}/deletion-blockers: what each realm node still holds
// for the group. `error` means the node did not answer; `buckets` lists at most
// five readable names and `more` says further blocking buckets exist.
// `hidden` counts blocking buckets the caller cannot read; older nodes omit it.
export interface NodeDeletionBlockers {
  node_id: string
  kinds: string[]
  buckets: string[]
  more: boolean
  hidden?: number
  error?: string
}

export interface GroupDeletionBlockers {
  nodes: NodeDeletionBlockers[]
}

export interface DeletionCheck {
  blocking: NodeDeletionBlockers[]
  unanswered: NodeDeletionBlockers[]
  empty: string[]
  clear: boolean
}

export function getGroupDeletionBlockers(
  groupId: string,
  client: ApiClientOptions = {},
): Promise<GroupDeletionBlockers> {
  return apiRequest<GroupDeletionBlockers>(
    `/access/groups/${encodeURIComponent(groupId)}/deletion-blockers`,
    {},
    client,
  )
}

// Deletion is only safe when every node answered and none holds anything.
export function sortDeletionCheck(response: GroupDeletionBlockers): DeletionCheck {
  const answered = response.nodes.filter((node) => !node.error)
  const blocks = (node: NodeDeletionBlockers) => node.kinds.length > 0 || (node.hidden ?? 0) > 0
  const blocking = answered.filter(blocks)
  const unanswered = response.nodes.filter((node) => node.error)
  const empty = answered.filter((node) => !blocks(node)).map((node) => node.node_id)
  return { blocking, unanswered, empty, clear: blocking.length === 0 && unanswered.length === 0 }
}

export interface GroupMemberRole {
  role_id: string
  name: string
}

export interface GroupMember {
  user_id: string
  name?: string
  roles: GroupMemberRole[]
  /** The member's roles grant WRITE on the group's admin path; absent on older nodes. */
  admin?: boolean
}

export interface GroupMembersResponse {
  members: GroupMember[]
}

export interface AddGroupMemberRequest {
  user_id: string
  role_ids?: string[]
}

/** What a grant opened of the key requests for encrypted buckets of its node; absent on older nodes. */
export interface KeyRequestOutcome {
  key_requests?: string[]
  /** False when a request could not be opened; the grant holds, and granting again retries it. */
  key_requests_complete?: boolean
  key_requests_failed?: { bucket: string; user_id: string }[]
}

export interface GroupRolesResponse extends KeyRequestOutcome {
  roles: ApiRole[]
}

export type GroupPermissionLevel = 'read' | 'write' | 'deny'

export interface CreateGroupRoleRequest {
  name: string
  permissions: Record<string, GroupPermissionLevel>
  assigned_users?: string[]
  // Public roles apply to every principal, including anonymous requests.
  public?: boolean
}

// GET /access/groups/{id}/data/paths: browsable data permission paths that feed the
// role picker's data/ tree. Verified against aruna api/src/routes/groups.rs on
// branch feat/pb-datapaths (in flight, 2026-07-17): member-gated (403 for
// non-members, 401 unauthenticated), local node only in v1, and permission
// paths are shaped /{realm}/g/{group}/data/{node}/{bucket}/{key} exactly as
// consumed by role permissions (core blob_*_permission_path). An empty/absent
// `prefix` lists the group's buckets; pass a folder's `permission_path`
// (normalized with a trailing slash) as `prefix` to list its contents with
// `delimiter=/`. `kind` is serialized lowercase. A prefix outside the group's
// data root answers 400; a bucket owned by another group yields empty entries.
export type DataPathKind = 'folder' | 'object'

export interface DataPathEntry {
  permission_path: string
  kind: DataPathKind
}

export interface DataPathsResponse {
  entries: DataPathEntry[]
  // Opaque page token; omitted on the last page. Pass back verbatim.
  continuation_token?: string
}

export interface DataPathsQuery {
  prefix?: string
  delimiter?: string
  continuationToken?: string
  limit?: number
}

export async function listGroupDataPaths(
  groupId: string,
  params: DataPathsQuery = {},
  client: ApiClientOptions = {},
): Promise<DataPathsResponse> {
  return apiRequest<DataPathsResponse>(
    `/access/groups/${encodeURIComponent(groupId)}/data/paths`,
    {
      query: {
        prefix: params.prefix,
        delimiter: params.delimiter,
        continuation_token: params.continuationToken,
        limit: params.limit,
      },
    },
    client,
  )
}

// Buckets of the group on this node, from the permission paths ".../{bucket}/".
export async function listGroupBuckets(groupId: string, client: ApiClientOptions = {}): Promise<string[]> {
  const names = new Set<string>()
  let continuationToken: string | undefined
  do {
    const page = await listGroupDataPaths(groupId, { limit: 100, continuationToken }, client)
    for (const entry of page.entries) {
      const name = entry.permission_path.split('/').filter(Boolean).pop()
      if (name) names.add(name)
    }
    continuationToken = page.continuation_token
  } while (continuationToken)
  return [...names]
}
