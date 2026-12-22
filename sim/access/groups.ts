// Group administration beyond members: join requests, custom roles, service accounts, statistics,
// where new datasets store their files, and the tokens confined to the group.
import type { CreateGroupRoleRequest, DecideJoinRequestRequest, GroupStatistics, GroupToken, JoinRequest } from '../../src/lib/api'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { runningOn } from '../compute/store'
import { noContent } from '../data/access'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import type { Group, Person } from '../world'
import { groupDetail, roleId } from '../areas/groups'
import { accessArea } from './store'

export const groupExtraRoutes: Record<string, Handler> = {
  'GET /access/groups/{id}/join-requests': listJoinRequests,
  'POST /access/groups/{id}/join-requests': requestJoin,
  'DELETE /access/groups/{id}/join-requests/{request_id}': withdrawJoin,
  'POST /access/groups/{id}/join-requests/{request_id}/decide': decideJoin,
  'POST /access/groups/{id}/roles': createRole,
  'DELETE /access/groups/{id}/roles/{role_id}': deleteRole,
  'GET /access/groups/{id}/service-accounts': (context) => {
    const { group } = adminOf(context)
    return json({ accounts: accessArea(context.state).serviceAccounts.filter((entry) => entry.groupId === group.id).map(({ groupId: _group, ...entry }) => entry) })
  },
  'POST /access/groups/{id}/service-accounts': createServiceAccount,
  'GET /access/groups/{id}/statistics': (context) => json(statistics(context, adminOf(context, true).group)),
  'PUT /access/groups/{id}/storage-location': setLocation,
  'GET /access/groups/{id}/tokens': (context) => json({ tokens: groupTokens(context, adminOf(context, true).group) }),
  'DELETE /access/groups/{id}/members/{user_id}/tokens': revokeMemberTokens,
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/

/** WRITE on the group's admin path; `realm` also lets the realm's group administrators in. */
function adminOf(context: Context, realm = false): { person: Person; group: Group } {
  const person = signedIn(context)
  if (!ULID.test(context.params.id!)) refuse(400, 'The group id is not a ULID')
  const group = context.state.group(context.params.id!)
  if (!group.admins.includes(person.id) && !(realm && person.realmAdmin)) refuse(403, 'Forbidden')
  return { person, group }
}

function listJoinRequests(context: Context): Response {
  const { group } = adminOf(context)
  const status = context.url.searchParams.get('status')
  const limit = Math.min(100, Math.max(1, Number(context.url.searchParams.get('limit')) || 50))
  const after = context.url.searchParams.get('start_after') ?? ''
  const all = accessArea(context.state).joinRequests
    .filter((entry) => entry.group_id === group.id && entry.status !== 'withdrawn' && (!status || entry.status === status) && entry.request_id > after)
    .sort((left, right) => (left.request_id < right.request_id ? -1 : 1))
  const page = all.slice(0, limit)
  return json({ requests: page, next_start_after: all.length > limit ? page.at(-1)!.request_id : null })
}

async function requestJoin(context: Context): Promise<Response> {
  const person = signedIn(context)
  const group = context.state.group(context.params.id!)
  if (group.members.includes(person.id)) refuse(409, 'Already a member')
  const { message } = await readJson<{ message?: string }>(context).catch(() => ({ message: undefined }))
  if (message && new TextEncoder().encode(message).length > 2000) refuse(400, 'Invalid message')
  const area = accessArea(context.state)
  const open = area.joinRequests.find((entry) => entry.group_id === group.id && entry.user_id === person.id && entry.status === 'pending')
  if (open) return json(open, 201)
  const request: JoinRequest = { request_id: context.state.nextId('join'), group_id: group.id, group_display_name: group.name, user_id: person.id, user_name: person.name, message: message ?? null, status: 'pending', decided_by: null, decision_reason: null, created_at: isoTime(context.state.now()), decided_at: null }
  area.joinRequests.push(request)
  for (const admin of group.admins) context.state.notify({ userId: admin, kind: 'join_request', category: 'groups', groupId: group.id, actorUserId: person.id })
  return json(request, 201)
}

function ownRequest(context: Context): JoinRequest {
  return accessArea(context.state).joinRequests.find((entry) => entry.request_id === context.params.request_id && entry.group_id === context.params.id) ?? refuse(404, 'Not found')
}

function withdrawJoin(context: Context): Response {
  const person = signedIn(context)
  const request = ownRequest(context)
  if (request.user_id !== person.id) refuse(403, 'Only the requester withdraws a request.')
  if (request.status === 'pending') {
    request.status = 'withdrawn'
    context.state.changed()
  }
  return noContent()
}

async function decideJoin(context: Context): Promise<Response> {
  const { person, group } = adminOf(context)
  const request = ownRequest(context)
  const body = await readJson<DecideJoinRequestRequest>(context)
  if (request.status !== 'pending') refuse(409, 'The request was already decided.')
  request.status = body.approve ? 'approved' : 'denied'
  request.decided_by = person.id
  request.decision_reason = body.reason ?? null
  request.decided_at = isoTime(context.state.now())
  if (body.approve && !group.members.includes(request.user_id)) {
    group.members.push(request.user_id)
    if (body.role_ids?.includes(roleId(group, 'admin'))) group.admins.push(request.user_id)
    else if (body.role_ids?.length && body.role_ids.every((id) => id === roleId(group, 'viewer'))) group.viewers.push(request.user_id)
  }
  context.state.notify({ userId: request.user_id, kind: body.approve ? 'added_to_group' : 'join_denied', category: 'groups', groupId: group.id, actorUserId: person.id })
  return json({ request })
}

const LEVELS: Record<string, string> = { read: 'Read', write: 'Write', deny: 'Deny' }

async function createRole(context: Context): Promise<Response> {
  const { group } = adminOf(context)
  const body = await readJson<CreateGroupRoleRequest>(context)
  const name = body.name?.trim()
  if (!name || ['admin', 'user', 'viewer'].includes(name)) refuse(400, 'Reserved or empty name')
  const base = `/${context.state.world.realmId}/g/${group.id}/`
  const permissions: Record<string, string> = {}
  for (const [path, level] of Object.entries(body.permissions ?? {})) {
    if (!path.startsWith(base) || !LEVELS[level]) refuse(400, 'A permission path outside the group or an unknown grant value')
    if (body.public && level !== 'read') refuse(400, 'A public role grants READ at most.')
    permissions[path] = LEVELS[level]!
  }
  const assigned = body.assigned_users ?? []
  if (assigned.some((id) => !group.members.includes(id))) refuse(400, 'A malformed assigned user')
  const role = { role_id: context.state.nextId('role'), name, permissions, assigned, public: Boolean(body.public) }
  const area = accessArea(context.state)
  area.roles.set(group.id, [...(area.roles.get(group.id) ?? []), role])
  context.state.changed()
  return json({ role_id: role.role_id, name, permissions, assigned_users: assigned }, 201)
}

function deleteRole(context: Context): Response {
  const { group } = adminOf(context)
  const area = accessArea(context.state)
  const roles = area.roles.get(group.id) ?? []
  if (!roles.some((role) => role.role_id === context.params.role_id)) refuse(404, 'No such role in this group')
  area.roles.set(group.id, roles.filter((role) => role.role_id !== context.params.role_id))
  context.state.changed()
  return noContent()
}

/** The custom roles of a group in the node's role shape; assigned users show only to members. */
export function customRoles(state: SimState, group: Group, member: boolean) {
  return (accessArea(state).roles.get(group.id) ?? []).map((role) => ({ role_id: role.role_id, name: role.name, permissions: role.permissions, ...(member ? { assigned_users: role.assigned } : {}) }))
}

async function createServiceAccount(context: Context): Promise<Response> {
  const { group } = adminOf(context)
  const { name } = await readJson<{ name?: string }>(context)
  if (!name?.trim() || name.length > 256) refuse(400, 'The name is invalid')
  const account = { id: `${context.state.nextId('service')}@${context.state.world.realmId}`, name: name.trim(), active: true, groupId: group.id }
  accessArea(context.state).serviceAccounts.push(account)
  context.state.changed()
  const { groupId: _group, ...view } = account
  return json(view, 201)
}

// The answering node's view: its buckets, its jobs and the tokens it issued for the group.
function statistics(context: Context, group: Group): GroupStatistics {
  const { state, node } = context
  const buckets = state.world.buckets.filter((bucket) => bucket.groupId === group.id && bucket.nodeSlug === node.slug)
  const counts = buckets.map((bucket) => state.store.liveCount(bucket))
  const bytes = counts.reduce((sum, entry) => sum + entry.bytes, 0)
  const running = runningOn(state, node.slug).filter((job) => job.groupId === group.id).length
  const now = state.now()
  const keys = accessArea(state).credentials.filter((entry) => entry.group_id === group.id && entry.nodeSlug === node.slug && !entry.revoked_at).length
  const sessions = [...state.s3.values()].filter((grant) => grant.groupId === group.id && grant.nodeSlug === node.slug && grant.expiresAtMs > now).length
  return { group_id: group.id, display_name: group.name, members: group.members.length, admins: group.admins.length, buckets: buckets.length, distinct_buckets: buckets.length, objects: counts.reduce((sum, entry) => sum + entry.objects, 0), logical_bytes: bytes, referenced_bytes: 0, running_jobs: running, active_tokens: keys + sessions }
}

async function setLocation(context: Context): Promise<Response> {
  const { person, group } = adminOf(context, true)
  const { location } = await readJson<{ location?: { bucket: string; prefix: string } | null }>(context)
  if (location) {
    const bucket = context.state.world.buckets.find((entry) => entry.name === location.bucket && entry.nodeSlug === context.node.slug)
    if (!bucket || bucket.groupId !== group.id) refuse(400, 'The bucket is missing on this node or belongs to another group.')
    if (location.prefix && (!location.prefix.endsWith('/') || location.prefix.startsWith('/'))) refuse(400, 'The prefix is a relative folder ending with /.')
    if (!group.members.includes(person.id)) refuse(403, 'WRITE is denied on the bucket.')
  }
  accessArea(context.state).locations.set(group.id, location ? { bucket: location.bucket, prefix: location.prefix ?? '' } : null)
  context.state.changed()
  return json(groupDetail(context.state, group, person))
}

/** The dataset location a member sees; null when the group has none. */
export function groupLocation(state: SimState, group: Group) {
  return accessArea(state).locations.get(group.id) ?? null
}

function groupTokens(context: Context, group: Group): GroupToken[] {
  const now = context.state.now()
  const keys = accessArea(context.state).credentials
    .filter((entry) => entry.group_id === group.id && entry.nodeSlug === context.node.slug)
    .map((entry): GroupToken => ({ kind: 's3_credential', id: entry.access_key_id, owner: entry.userId, created_at: isoTime(entry.createdMs), expires_at: entry.expires_at, last_used_at: null, status: entry.revoked_at ? 'revoked' : entry.expires_at && Date.parse(entry.expires_at) < now ? 'expired' : 'active' }))
  const sessions = [...context.state.s3.values()]
    .filter((grant) => grant.groupId === group.id && grant.nodeSlug === context.node.slug)
    .map((grant): GroupToken => ({ kind: 's3_session', id: grant.accessKeyId, owner: grant.userId, created_at: isoTime(grant.createdAtMs), expires_at: isoTime(grant.expiresAtMs), last_used_at: null, status: grant.expiresAtMs > now ? 'active' : 'expired' }))
  return [...keys, ...sessions]
}

function revokeMemberTokens(context: Context): Response {
  const { group } = adminOf(context, true)
  const userId = context.params.user_id!
  let revoked = 0
  const now = isoTime(context.state.now())
  for (const entry of accessArea(context.state).credentials) {
    if (entry.group_id === group.id && entry.userId === userId && entry.nodeSlug === context.node.slug && !entry.revoked_at) {
      entry.revoked_at = now
      revoked++
    }
  }
  for (const grant of [...context.state.s3.values()]) {
    if (grant.groupId === group.id && grant.userId === userId && grant.nodeSlug === context.node.slug) {
      context.state.s3.delete(grant.accessKeyId)
      revoked++
    }
  }
  if (revoked) context.state.changed()
  return json({ revoked, all_tokens: false })
}
