// The account: sign-in exchange, the current user, sessions, temporary S3 sessions and user lookup.
import type {
  ApiRole,
  ApiUser,
  CreateS3SessionRequest,
  ListS3CredentialsResponse,
  ListS3SessionsResponse,
  ListSessionsResponse,
  ResolveUserResult,
  S3SessionResponse,
  UserInfoResponse,
  UserSearchResponse,
} from '../../src/lib/api'
import { isoTime, nodeAddress, paging, readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { S3Grant, SimState } from '../state'
import type { Person } from '../world'
import { groupRoles } from './groups'

const S3_SESSION_MS = 3600_000

export const accountRoutes: Record<string, Handler> = {
  'POST /access/users/register': (context) => {
    const person = context.state.oidcPerson(context.request)
    return json({ id: person.id, name: person.name })
  },
  'GET /access/token': issueToken,
  'GET /access/users/me': (context) => json(userInfo(context.state, signedIn(context))),
  'PATCH /access/users/me': async (context) => {
    const person = signedIn(context)
    const body = await readJson<{ name?: string }>(context)
    if (body.name?.trim()) person.name = body.name.trim()
    return json(userInfo(context.state, person))
  },
  // The example realm starts without join requests; the list is truly empty.
  'GET /access/users/join-requests': (context) => (signedIn(context), json({ requests: [], next_start_after: null })),
  'GET /access/credentials': (context) => (signedIn(context), json({ credentials: [] } satisfies ListS3CredentialsResponse)),
  'GET /access/sessions': listSessions,
  'DELETE /access/sessions/{session_id}': (context) => {
    signedIn(context)
    context.state.revoked.add(context.params.session_id!)
    return new Response(null, { status: 204 })
  },
  'POST /access/s3/sessions': createS3Session,
  'GET /access/s3/sessions': listS3Sessions,
  'DELETE /access/s3/sessions/{access_key_id}': (context) => {
    const grant = ownGrant(context)
    context.state.s3.delete(grant.accessKeyId)
    return new Response(null, { status: 204 })
  },
  'POST /access/s3/sessions/{access_key_id}/refresh': (context) => {
    const grant = ownGrant(context)
    grant.expiresAtMs = context.state.now() + S3_SESSION_MS
    return json(s3Session(context, grant))
  },
  'GET /access/users/search': searchUsers,
  'POST /access/users/resolve': resolveUsers,
  'GET /access/users/{id}': (context) => {
    signedIn(context)
    const person = context.state.world.people.find((entry) => entry.id === context.params.id) ?? refuse(404, 'Not found')
    return json(apiUser(person))
  },
  'GET /access/users': (context) => {
    const person = signedIn(context)
    context.state.requireRealmAdmin(person)
    const { limit } = paging(context.url)
    const after = context.url.searchParams.get('start_after') ?? ''
    const sorted = [...context.state.world.people].sort((left, right) => (left.id < right.id ? -1 : 1)).filter((entry) => entry.id > after)
    const page = sorted.slice(0, limit)
    return json({ users: page.map(apiUser), next_start_after: sorted.length > limit ? page.at(-1)!.id : null })
  },
}

// An identity provider token or a realm token gets a fresh realm token of its account.
function issueToken(context: Context): Response {
  const person = context.state.oidcPerson(context.request)
  const seconds = Number(context.url.searchParams.get('expires_in_seconds')) || undefined
  return json({ token: context.state.issueToken(person, seconds) })
}

export function apiUser(person: Person): ApiUser {
  return { user_id: person.id, name: person.name, subject_ids: [person.subject], attributes: { email: person.email, affiliation: person.affiliation } }
}

function userInfo(state: SimState, person: Person): UserInfoResponse {
  const realmRoles: ApiRole[] = person.realmAdmin
    ? [{ role_id: 'realm-admin', name: 'realm_admin', permissions: { [`/${state.world.realmId}/admin/**`]: 'Write' } }]
    : []
  const groups = state.world.groups
    .filter((group) => group.members.includes(person.id))
    .map((group) => ({
      group_id: group.id,
      display_name: group.name,
      roles: groupRoles(state, group, person).filter((role) => role.assigned_users?.includes(person.id)),
    }))
  return {
    user: apiUser(person),
    realm: { realm_id: state.world.realmId, roles: realmRoles },
    groups,
    preferences: { favourite_metadata_ids: [], preferred_profile_path: null, theme: null },
  }
}

function listSessions(context: Context): Response {
  signedIn(context)
  const token = (context.request.headers.get('Authorization') ?? '').slice(7)
  const claims = context.state.verify(token)!
  const sessions: ListSessionsResponse['sessions'] = [{
    session_id: claims.sid ?? claims.jti,
    kind: 'portal',
    label: 'Portal sign-in',
    created_at: isoTime(claims.iat * 1000),
    expires_at: isoTime(claims.exp * 1000),
    revoked: false,
    current: true,
  }]
  return json({ sessions } satisfies ListSessionsResponse)
}

async function createS3Session(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<CreateS3SessionRequest>(context)
  const group = context.state.group(body.group_id)
  context.state.requireMember(person, group)
  const now = context.state.now()
  const grant: S3Grant = {
    accessKeyId: `SIM${context.state.secret(17, 'access').toUpperCase().replace(/[^A-Z0-9]/g, 'X')}`,
    secretAccessKey: context.state.secret(40, 'secret'),
    sessionToken: context.state.secret(64, 'session'),
    userId: person.id,
    groupId: group.id,
    nodeSlug: context.node.slug,
    createdAtMs: now,
    expiresAtMs: now + S3_SESSION_MS,
  }
  context.state.s3.set(grant.accessKeyId, grant)
  return json(s3Session(context, grant), 201)
}

function s3Session(context: Context, grant: S3Grant): S3SessionResponse {
  const base = `/${context.state.world.realmId}/g/${grant.groupId}`
  return {
    access_key_id: grant.accessKeyId,
    secret_access_key: grant.secretAccessKey,
    session_token: grant.sessionToken,
    expires_at: isoTime(grant.expiresAtMs),
    group: { id: grant.groupId },
    restrictions: [{ pattern: `${base}/**`, permission: 'Write' }],
    issuer_node: { node_id: context.state.node(grant.nodeSlug).id, s3_endpoint: nodeAddress(context.origin, grant.nodeSlug).s3 },
  }
}

function ownGrant(context: Context): S3Grant {
  const person = signedIn(context)
  const grant = context.state.s3.get(context.params.access_key_id!)
  if (!grant || grant.userId !== person.id || grant.nodeSlug !== context.node.slug) refuse(404, 'Not found')
  return grant
}

function listS3Sessions(context: Context): Response {
  const person = signedIn(context)
  const now = context.state.now()
  const sessions = [...context.state.s3.values()]
    .filter((grant) => grant.userId === person.id && grant.nodeSlug === context.node.slug && grant.expiresAtMs > now)
    .map((grant) => ({
      access_key_id: grant.accessKeyId,
      group: { id: grant.groupId, name: context.state.world.groups.find((group) => group.id === grant.groupId)?.name },
      node_id: context.node.id,
      created_at: isoTime(grant.createdAtMs),
      expires_at: isoTime(grant.expiresAtMs),
    }))
  return json({ sessions } satisfies ListS3SessionsResponse)
}

function searchUsers(context: Context): Response {
  signedIn(context)
  const term = (context.url.searchParams.get('q') ?? '').trim().toLowerCase()
  const { limit } = paging(context.url, 20, 100)
  const users = context.state.world.people
    .filter((person) => !term || person.name.toLowerCase().includes(term) || person.email.includes(term))
    .slice(0, limit)
    .map((person) => ({ user_id: person.id, name: person.name }))
  return json({ users, next_start_after: null } satisfies UserSearchResponse)
}

async function resolveUsers(context: Context): Promise<Response> {
  signedIn(context)
  const body = await readJson<{ user_ids?: string[] }>(context)
  const ids = body.user_ids ?? []
  if (ids.length > 100) refuse(400, 'Bad request')
  const found = ids.flatMap((id): ResolveUserResult[] => {
    const person = context.state.world.people.find((entry) => entry.id === id)
    return person ? [{ user_id: person.id, name: person.name, attributes: {} }] : []
  })
  return json(found)
}
