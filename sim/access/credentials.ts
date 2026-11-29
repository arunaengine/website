// Long-lived S3 keys, extra sessions and the caller's devices, each held by the node that issued it.
import type {
  CreateS3CredentialsRequest,
  CreateS3CredentialsResponse,
  CreateSessionRequest,
  CreateSessionResponse,
  ListS3CredentialsResponse,
  ListSessionsResponse,
  UserSession,
} from '../../src/lib/api'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { noContent } from '../data/access'
import { json, refuse } from '../router'
import type { Person } from '../world'
import { accessArea, type SimCredential } from './store'

export const credentialRoutes: Record<string, Handler> = {
  'GET /access/credentials': listCredentials,
  'POST /access/credentials': createCredential,
  'DELETE /access/credentials/{access_key_id}': revokeCredential,
  'GET /access/sessions': listSessions,
  'POST /access/sessions': createSession,
  'GET /access/users/me/devices': (context) => json({ devices: accessArea(context.state).devices.get(signedIn(context).id) ?? [] }),
  'DELETE /access/users/me/devices/{id}': (context) => {
    const person = signedIn(context)
    const area = accessArea(context.state)
    const devices = area.devices.get(person.id) ?? []
    if (!devices.some((device) => device.id === context.params.id || device.node_id === context.params.id)) refuse(404, 'No device of the calling user carries this id')
    area.devices.set(person.id, devices.filter((device) => device.id !== context.params.id && device.node_id !== context.params.id))
    context.state.changed()
    return noContent()
  },
  'PATCH /access/users/me/devices/{id}': renameDevice,
}

const MAX_ACTIVE = 16

function statusOf(credential: SimCredential, now: number): SimCredential['status'] {
  if (credential.revoked_at) return 'revoked'
  if (credential.expires_at && Date.parse(credential.expires_at) < now) return 'expired'
  return 'active'
}

function summary(credential: SimCredential, now: number) {
  const { userId: _user, nodeSlug: _node, createdMs: _created, ...rest } = credential
  return { ...rest, status: statusOf(credential, now) }
}

function ownCredentials(context: Context, person: Person): SimCredential[] {
  return accessArea(context.state).credentials.filter((entry) => entry.userId === person.id && entry.nodeSlug === context.node.slug)
}

function listCredentials(context: Context): Response {
  const person = signedIn(context)
  const now = context.state.now()
  const credentials = ownCredentials(context, person).sort((left, right) => (left.access_key_id < right.access_key_id ? -1 : 1)).map((entry) => summary(entry, now))
  return json({ credentials } satisfies ListS3CredentialsResponse)
}

async function createCredential(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<CreateS3CredentialsRequest>(context)
  const group = context.state.group(body.group_id)
  context.state.requireMember(person, group)
  if (body.expires_in_seconds !== undefined && body.expires_in_seconds < 60) refuse(400, 'The lifetime is at least 60 seconds.')
  if (body.encrypted_buckets?.length) {
    if (!body.token_public_key) refuse(400, 'Encrypted buckets need a token public key.')
    for (const name of body.encrypted_buckets) if (!context.state.world.buckets.some((bucket) => bucket.name === name && bucket.nodeSlug === context.node.slug)) refuse(404, 'A named encrypted bucket does not exist on this node')
  }
  const now = context.state.now()
  if (ownCredentials(context, person).filter((entry) => statusOf(entry, now) === 'active').length >= MAX_ACTIVE) refuse(409, 'The caller already holds 16 active credentials')
  const base = `/${context.state.world.realmId}/g/${group.id}`
  const credential: SimCredential = {
    access_key_id: `AKSIM${context.state.secret(15, 'cli-access').toUpperCase().replace(/[^A-Z0-9]/g, 'Z')}`,
    group_id: group.id,
    expires_at: body.expires_in_seconds ? isoTime(now + body.expires_in_seconds * 1000) : (null as unknown as string),
    revoked_at: null,
    issued_by: context.node.id,
    path_restrictions: body.path_restrictions?.length ? body.path_restrictions : [{ pattern: `${base}/data/**`, permission: 'Write' }],
    status: 'active',
    userId: person.id,
    nodeSlug: context.node.slug,
    createdMs: now,
  }
  accessArea(context.state).credentials.push(credential)
  context.state.changed()
  return json({ access_key_id: credential.access_key_id, access_secret: context.state.secret(40, 'cli-secret') } satisfies CreateS3CredentialsResponse, 201)
}

// Another user's key needs WRITE on that user's administration path, which realm admins hold.
function revokeCredential(context: Context): Response {
  const person = signedIn(context)
  const area = accessArea(context.state)
  const credential = area.credentials.find((entry) => entry.access_key_id === context.params.access_key_id && entry.nodeSlug === context.node.slug) ?? refuse(404, 'This node holds no credential with that access key id')
  if (credential.userId !== person.id) context.state.requireRealmAdmin(person)
  area.credentials.splice(area.credentials.indexOf(credential), 1)
  context.state.changed()
  return noContent()
}

/** The node a session lives on: the one that made it; the portal sign-in lives on the management node. */
export function sessionNode(context: Context, sessionId: string): string {
  return accessArea(context.state).sessions.find((session) => session.session_id === sessionId)?.nodeSlug ?? 'n1'
}

// Each node lists only the sessions it issued, as the node's list_sessions does.
function listSessions(context: Context): Response {
  const person = signedIn(context)
  const token = (context.request.headers.get('Authorization') ?? '').slice(7)
  const claims = context.state.verify(token)!
  const sid = claims.sid ?? claims.jti
  const now = context.state.now()
  const signIn: UserSession = { session_id: sid, kind: 'portal', label: 'Portal sign-in', created_at: isoTime(claims.iat * 1000), expires_at: isoTime(claims.exp * 1000), revoked: false, current: true }
  const own = accessArea(context.state).sessions.some((session) => session.session_id === sid)
  const extra = accessArea(context.state).sessions
    .filter((session) => session.userId === person.id && session.nodeSlug === context.node.slug)
    .map(({ userId: _user, nodeSlug: _node, ...session }) => ({ ...session, current: session.session_id === sid, revoked: session.revoked || context.state.revoked.has(session.session_id) || Date.parse(session.expires_at) < now }))
  const listed = !own && context.node.slug === 'n1' ? [signIn, ...extra] : extra
  return json({ sessions: listed } satisfies ListSessionsResponse)
}

const MAX_SESSION_SECONDS = 24 * 3600

async function createSession(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<CreateSessionRequest>(context)
  if (!['portal', 'assistant', 'api'].includes(body.kind)) refuse(400, 'Unknown session kind')
  const claims = context.state.verify((context.request.headers.get('Authorization') ?? '').slice(7))!
  const now = context.state.now()
  const remaining = Math.floor((claims.exp * 1000 - now) / 1000)
  const seconds = Math.min(body.expires_in_seconds ?? MAX_SESSION_SECONDS, MAX_SESSION_SECONDS, remaining)
  if (seconds < 60) refuse(400, 'A lifetime outside the allowed range')
  const sessionId = context.state.nextId('session')
  const iat = Math.floor(now / 1000)
  const token = context.state.sign({ sub: person.id, iss: claims.iss, iat, exp: iat + seconds, jti: context.state.nextId('jti'), sid: sessionId, session_kind: 'interactive', name: person.name })
  const label = body.label?.trim() || (body.kind === 'api' ? 'API token' : body.kind === 'assistant' ? 'Assistant' : 'Portal sign-in')
  const session = { session_id: sessionId, kind: body.kind, label, created_at: isoTime(now), expires_at: isoTime((iat + seconds) * 1000), revoked: false, current: false, userId: person.id, nodeSlug: context.node.slug }
  accessArea(context.state).sessions.push(session)
  context.state.changed()
  return json({ session_id: sessionId, kind: body.kind, label, token, expires_at: session.expires_at } satisfies CreateSessionResponse, 201)
}

async function renameDevice(context: Context): Promise<Response> {
  const person = signedIn(context)
  const device = (accessArea(context.state).devices.get(person.id) ?? []).find((entry) => entry.node_id === context.params.id) ?? refuse(404, 'No enrolled device of the calling user carries this id')
  const body = await readJson<{ display_name?: string | null; place?: string | null; coordinates?: { lat: number; lon: number } | null }>(context)
  if (!('display_name' in body) && !('place' in body) && !('coordinates' in body)) refuse(400, 'A body that names no field is refused.')
  const name = typeof body.display_name === 'string' ? body.display_name.trim() : null
  if (name !== null && (!name || name.length > 64 || /\p{Cc}/u.test(name))) refuse(400, 'The name is empty, longer than 64 characters or holds control characters.')
  const names = context.state.area('access-device-names', () => new Map<string, string | null>())
  if ('display_name' in body) names.set(device.node_id!, name)
  context.state.changed()
  return json({ node_id: device.node_id, display_name: names.get(device.node_id!) ?? null, place: null, coordinates: null })
}
