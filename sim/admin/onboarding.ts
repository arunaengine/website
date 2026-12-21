// Node and device onboarding secrets, shown once at creation, and the management node's audit rows.
import { readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { Person } from '../world'
import { adminStore, onboardingText, type Enrollment } from './store'

export const onboardingRoutes: Record<string, Handler> = {
  'GET /access/onboarding/secrets': listSecrets,
  'POST /access/onboarding/secrets': createSecret,
  'DELETE /access/onboarding/secrets/{id}': revokeSecret,
  'GET /access/onboarding/secrets/{id}/status': secretStatus,
  'GET /access/audit': listAudit,
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/i
const MODES = ['Management', 'Server', 'User'] as const

/** Onboarding admin routes answer on a management node, for realm admins. */
function onboardingAdmin(context: Context): Person {
  const person = signedIn(context)
  if (context.node.kind !== 'management' || !person.realmAdmin) refuse(403, 'Forbidden')
  return person
}

function nowSeconds(context: Context): number {
  return Math.floor(context.state.now() / 1000)
}

function summary(entry: Enrollment) {
  return { enrollment_id: entry.id, mode: entry.mode, owner: entry.owner, expires_at: entry.expiresAt, claimed_node_id: entry.claimedBy }
}

function listSecrets(context: Context): Response {
  onboardingAdmin(context)
  const cursor = context.url.searchParams.get('cursor')
  if (cursor !== null && !ULID.test(cursor)) refuse(400, 'Bad request')
  const limit = Math.min(1000, Math.max(1, Number(context.url.searchParams.get('limit')) || 100))
  const now = nowSeconds(context)
  const live = adminStore(context.state).enrollments
    .filter((entry) => entry.expiresAt >= now)
    .sort((left, right) => left.expiresAt - right.expiresAt || (left.id < right.id ? -1 : 1))
  const start = cursor === null ? 0 : live.findIndex((entry) => entry.id === cursor.toUpperCase()) + 1
  const page = live.slice(start, start + limit)
  const more = start + limit < live.length
  return json({ secrets: page.map(summary), next_cursor: more ? page.at(-1)!.id : null })
}

async function createSecret(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<{ seed_url?: string; mode?: string; expires_in_seconds?: number | null }>(context)
  const mode = MODES.find((entry) => entry === body.mode) ?? refuse(422, 'Unprocessable entity', 'Bad request')
  if (context.node.kind !== 'management') refuse(403, 'Forbidden')
  // A device secret is self-service; node secrets need the onboarding admin grant.
  if (mode !== 'User') onboardingAdmin(context)
  const ttl = Math.min(86_400, Math.max(60, body.expires_in_seconds ?? 3600))
  const entry: Enrollment = { id: context.state.nextId('enrollment'), mode, owner: mode === 'User' ? person.id : null, expiresAt: nowSeconds(context) + ttl, claimedBy: null }
  const seed = body.seed_url?.trim() ? body.seed_url : context.origin
  const secret = onboardingText(context.state, entry.id)
  entry.secret = secret
  adminStore(context.state).enrollments.push(entry)
  context.state.changed()
  const enroll = mode === 'User' ? `aruna://enroll?${new URLSearchParams({ secret, seed: seed!, realm: context.state.world.realmId })}` : null
  return json({ onboarding_secret: secret, enrollment_id: entry.id, mode, expires_at: entry.expiresAt, enroll_url: enroll }, 201)
}

function revokeSecret(context: Context): Response {
  onboardingAdmin(context)
  const id = context.params.id!
  if (!ULID.test(id)) refuse(400, 'Bad request')
  const store = adminStore(context.state)
  if (!store.enrollments.some((entry) => entry.id === id.toUpperCase())) refuse(404, 'Not found')
  store.enrollments = store.enrollments.filter((entry) => entry.id !== id.toUpperCase())
  context.state.changed()
  return new Response(null, { status: 204 })
}

function secretStatus(context: Context): Response {
  const id = context.params.id!
  if (!ULID.test(id)) refuse(400, 'Bad request')
  const person = signedIn(context)
  const entry = adminStore(context.state).enrollments.find((item) => item.id === id.toUpperCase()) ?? refuse(404, 'Not found')
  // Anyone but the owner or an onboarding admin learns nothing, not even that it exists.
  if (entry.owner !== person.id && (context.node.kind !== 'management' || !person.realmAdmin)) refuse(404, 'Not found')
  const status = entry.claimedBy ? 'claimed' : entry.expiresAt < nowSeconds(context) ? 'expired' : 'pending'
  return json({ enrollment_id: entry.id, mode: entry.mode, owner: entry.owner, status, claimed_node_id: entry.claimedBy, expires_at: entry.expiresAt })
}

function listAudit(context: Context): Response {
  const person = signedIn(context)
  const groupId = context.url.searchParams.get('group_id')
  const own = context.url.searchParams.get('me') === 'true'
  if (groupId !== null && !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(groupId)) refuse(400, 'Bad request')
  if (own && groupId) refuse(400, 'me and group_id cannot be combined', 'Bad request')
  const cursor = context.url.searchParams.get('cursor')
  if (cursor !== null && !ULID.test(cursor)) refuse(400, 'cursor is not a ULID', 'Bad request')
  if (!own) {
    const group = groupId ? context.state.world.groups.find((entry) => entry.id === groupId) : null
    const allowed = person.realmAdmin || Boolean(group?.admins.includes(person.id))
    if (!allowed) refuse(403, 'Forbidden')
  }
  const limit = Math.min(200, Math.max(1, Number(context.url.searchParams.get('limit')) || 50))
  const rows = context.node.kind === 'management' ? adminStore(context.state).audit : []
  const scoped = rows.filter((row) => {
    if (own) return row.secret?.scope === 'user' && row.secret.owner === person.id
    return groupId ? row.group_id === groupId : !row.group_id || row.secret?.scope === 'realm'
  })
  const after = cursor ? scoped.filter((row) => row.audit_id > cursor.toUpperCase()) : scoped
  const page = after.slice(0, limit)
  return json({ records: page, ...(after.length > limit ? { next_cursor: page.at(-1)!.audit_id } : {}), partial: true })
}
