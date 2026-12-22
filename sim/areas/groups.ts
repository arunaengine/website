// Groups, their roles and Members, with the node's default admin, user and viewer roles.
import type {
  AddGroupMemberRequest,
  ApiGroup,
  ApiRole,
  CreateGroupRequest,
  DataPathsResponse,
  GroupDeletionBlockers,
  GroupDetailResponse,
  GroupMembersResponse,
  ListGroupsResponse,
  UpdateGroupRequest,
  UsageResponse,
} from '../../src/lib/api'
import { paging, readJson, signedIn, type Context, type Handler } from '../context'
import { customRoles, groupExtraRoutes, groupLocation } from '../access/groups'
import { documentCounts } from '../datasets/store'
import { groupQuota } from './realm'
import { hashParts } from '../random'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import type { Group, Person } from '../world'

export const groupRoutes: Record<string, Handler> = {
  'GET /access/groups': listGroups,
  'POST /access/groups': createGroup,
  'GET /access/groups/{id}': (context) => json(groupDetail(context.state, context.state.group(context.params.id!), signedIn(context))),
  'PATCH /access/groups/{id}': renameGroup,
  'DELETE /access/groups/{id}': deleteGroup,
  'GET /access/groups/{id}/members': listMembers,
  'POST /access/groups/{id}/members': addMember,
  'DELETE /access/groups/{id}/members/{user_id}': removeMember,
  'POST /access/groups/{id}/leave': leaveGroup,
  'GET /access/groups/{id}/usage': groupUsage,
  'GET /access/groups/{id}/deletion-blockers': deletionBlockers,
  'GET /access/groups/{id}/data/paths': dataPaths,
  ...groupExtraRoutes,
}

/** The default roles; assigned users show only to members, as the node hides them otherwise. */
export function groupRoles(state: SimState, group: Group, viewer: Person | null): ApiRole[] {
  const base = `/${state.world.realmId}/g/${group.id}`
  const member = viewer ? group.members.includes(viewer.id) : false
  const users = group.members.filter((id) => !group.admins.includes(id) && !group.viewers.includes(id))
  const role = (name: string, permissions: Record<string, string>, assigned: string[]): ApiRole => ({
    role_id: roleId(group, name),
    name,
    permissions,
    ...(member ? { assigned_users: assigned } : {}),
  })
  return [
    role('admin', { [`${base}/**`]: 'Write' }, group.admins),
    role('user', { [`${base}/meta/**`]: 'Write', [`${base}/data/**`]: 'Write', [`${base}/admin/**`]: 'Read' }, users),
    role('viewer', { [`${base}/meta/**`]: 'Read', [`${base}/data/**`]: 'Read' }, group.viewers),
    ...customRoles(state, group, member),
  ]
}

export function roleId(group: Group, name: string): string {
  return `${group.id.slice(0, 18)}${hashParts(group.id, name).toString(36).toUpperCase().padStart(8, '0')}`
}

export function groupDetail(state: SimState, group: Group, viewer: Person): GroupDetailResponse {
  return { group_id: group.id, display_name: group.name, realm_id: state.world.realmId, roles: groupRoles(state, group, viewer), dataset_location: group.members.includes(viewer.id) ? groupLocation(state, group) : null }
}

function memberGroup(context: Context): { person: Person; group: Group } {
  const person = signedIn(context)
  const group = context.state.group(context.params.id!)
  context.state.requireMember(person, group)
  return { person, group }
}

function listGroups(context: Context): Response {
  const person = signedIn(context)
  const { limit, offset } = paging(context.url)
  const withRoles = (context.url.searchParams.get('include') ?? '').split(',').includes('roles')
  const page = context.state.world.groups.slice(offset, offset + limit).map((group): ApiGroup => ({
    group_id: group.id,
    display_name: group.name,
    realm_id: context.state.world.realmId,
    ...(withRoles ? { roles: groupRoles(context.state, group, person) } : {}),
  }))
  return json({ groups: page } satisfies ListGroupsResponse)
}

async function createGroup(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<CreateGroupRequest>(context)
  const name = body.name?.trim()
  if (!name) refuse(400, 'Bad request')
  const createdAtMs = context.state.now()
  const group: Group = { id: context.state.nextId('group'), name, admins: [person.id], members: [person.id], viewers: [], createdAtMs }
  context.state.world.groups.push(group)
  context.state.changed()
  return json(groupDetail(context.state, group, person), 201)
}

async function renameGroup(context: Context): Promise<Response> {
  const { person, group } = memberGroup(context)
  context.state.requireGroupAdmin(person, group)
  const body = await readJson<UpdateGroupRequest>(context)
  if (!body.display_name?.trim()) refuse(400, 'Bad request')
  group.name = body.display_name.trim()
  context.state.changed()
  return json(groupDetail(context.state, group, person))
}

function deleteGroup(context: Context): Response {
  const { person, group } = memberGroup(context)
  context.state.requireGroupAdmin(person, group)
  if (context.state.world.buckets.some((bucket) => bucket.groupId === group.id)) refuse(409, 'The group still holds buckets.', 'Conflict')
  context.state.world.groups = context.state.world.groups.filter((entry) => entry.id !== group.id)
  context.state.changed()
  return new Response(null, { status: 204 })
}

function listMembers(context: Context): Response {
  const { group } = memberGroup(context)
  const members = group.members.map((userId) => {
    const admin = group.admins.includes(userId)
    const name = admin ? 'admin' : group.viewers.includes(userId) ? 'viewer' : 'user'
    return { user_id: userId, name: context.state.world.people.find((entry) => entry.id === userId)?.name, roles: [{ role_id: roleId(group, name), name }], admin }
  })
  return json({ members } satisfies GroupMembersResponse)
}

async function addMember(context: Context): Promise<Response> {
  const { person, group } = memberGroup(context)
  context.state.requireGroupAdmin(person, group)
  const body = await readJson<AddGroupMemberRequest>(context)
  const added = context.state.world.people.find((entry) => entry.id === body.user_id) ?? refuse(404, 'Not found')
  if (!group.members.includes(added.id)) group.members.push(added.id)
  if (body.role_ids?.includes(roleId(group, 'admin')) && !group.admins.includes(added.id)) group.admins.push(added.id)
  setViewer(group, added.id, Boolean(body.role_ids?.length) && body.role_ids!.every((id) => id === roleId(group, 'viewer')))
  context.state.notify({ userId: added.id, kind: 'added_to_group', category: 'groups', groupId: group.id, actorUserId: person.id })
  return json({ roles: groupRoles(context.state, group, person) })
}

function removeMember(context: Context): Response {
  const { person, group } = memberGroup(context)
  context.state.requireGroupAdmin(person, group)
  const userId = context.params.user_id!
  if (group.admins.length === 1 && group.admins[0] === userId) refuse(409, 'A group keeps at least one admin.', 'Conflict')
  group.members = group.members.filter((id) => id !== userId)
  group.admins = group.admins.filter((id) => id !== userId)
  setViewer(group, userId, false)
  context.state.changed()
  return new Response(null, { status: 204 })
}

function leaveGroup(context: Context): Response {
  const { person, group } = memberGroup(context)
  if (group.admins.length === 1 && group.admins[0] === person.id) refuse(409, 'A group keeps at least one admin.', 'Conflict')
  group.members = group.members.filter((id) => id !== person.id)
  group.admins = group.admins.filter((id) => id !== person.id)
  setViewer(group, person.id, false)
  context.state.changed()
  return new Response(null, { status: 204 })
}

/** A member granted only the viewer role reads; any other role lets them write. */
export function setViewer(group: Group, userId: string, viewer: boolean) {
  group.viewers = group.viewers.filter((id) => id !== userId)
  if (viewer) group.viewers.push(userId)
}

// The answering node's share of the group, with the realm-wide totals the nodes publish.
function groupUsage(context: Context): Response {
  const { group } = memberGroup(context)
  const all = context.state.world.buckets.filter((bucket) => bucket.groupId === group.id)
  const total = (held: typeof all) => {
    const counts = held.map((bucket) => context.state.store.liveCount(bucket))
    const bytes = counts.reduce((sum, entry) => sum + entry.bytes, 0)
    return { buckets: held.length, objects: counts.reduce((sum, entry) => sum + entry.objects, 0), logical_bytes: bytes, referenced_bytes: 0 }
  }
  const purposes = documentCounts(context.state, group.id)
  const usage: UsageResponse = { ...total(all.filter((bucket) => bucket.nodeSlug === context.node.slug)), realm: { ...total(all), distinct_buckets: all.length }, dataset_count: purposes.datasets, profile_count: purposes.profiles, process_run_count: purposes.runs, quota: groupQuota(context.state, group.id, groupBytes(context.state, group)) }
  return json(usage)
}

function groupBytes(state: SimState, group: Group): number {
  return state.world.buckets.filter((bucket) => bucket.groupId === group.id).reduce((sum, bucket) => sum + state.store.liveCount(bucket).bytes, 0)
}

function deletionBlockers(context: Context): Response {
  const { group } = memberGroup(context)
  const nodes = context.state.world.nodes.map((node) => {
    if (context.state.scenario.offlineNode === node.slug) return { node_id: node.id, kinds: [], buckets: [], more: false, error: 'The node did not answer.' }
    const held = context.state.world.buckets.filter((bucket) => bucket.groupId === group.id && bucket.nodeSlug === node.slug)
    return { node_id: node.id, kinds: held.length ? ['buckets'] : [], buckets: held.slice(0, 5).map((bucket) => bucket.name), more: held.length > 5, hidden: 0 }
  })
  return json({ nodes } satisfies GroupDeletionBlockers)
}

function dataPaths(context: Context): Response {
  const { group } = memberGroup(context)
  const root = `/${context.state.world.realmId}/g/${group.id}/data/`
  const prefix = context.url.searchParams.get('prefix') ?? ''
  if (prefix && !prefix.startsWith(root)) refuse(400, 'Bad request')
  const own = context.state.world.buckets.filter((bucket) => bucket.groupId === group.id && bucket.nodeSlug === context.node.slug)
  if (!prefix || prefix === root) {
    const entries = own.map((bucket) => ({ permission_path: `${root}${context.node.id}/${bucket.name}/`, kind: 'folder' as const }))
    return json({ entries } satisfies DataPathsResponse)
  }
  const [nodeId, bucketName, ...rest] = prefix.slice(root.length).split('/')
  const bucket = own.find((entry) => entry.name === bucketName && nodeId === context.node.id)
  if (!bucket) return json({ entries: [] } satisfies DataPathsResponse)
  const page = context.state.store.list(bucket, rest.join('/'), '/', '', 1000)
  const entries = [
    ...page.prefixes.map((entry) => ({ permission_path: `${root}${nodeId}/${bucket.name}/${entry}`, kind: 'folder' as const })),
    ...page.objects.map((entry) => ({ permission_path: `${root}${nodeId}/${bucket.name}/${entry.key}`, kind: 'object' as const })),
  ]
  return json({ entries } satisfies DataPathsResponse)
}
