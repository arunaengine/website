// A person's sealed vault as revisions with heads, and the public keys they publish beside it.
// The portal seals the payload; the simulation keeps it as opaque text, as the vault holders do.
import type { UserKeyRecord, UserVaultHead } from '../../src/lib/api'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import { findPerson } from '../world'

export const vaultRoutes: Record<string, Handler> = {
  'GET /access/users/me/vault': (context) => json({ heads: heads(records(context.state, signedIn(context).id)) }),
  'PUT /access/users/me/vault': saveVault,
  'DELETE /access/users/me/vault': deleteVault,
  'POST /access/users/me/keys': publishKey,
  'GET /access/users/{id}/keys': listKeys,
}

const MAX_VAULT_BYTES = 64 * 1024
const MAX_PREDECESSORS = 32
const MAX_KEY_RECORDS = 64
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/i

interface Revision {
  id: string
  predecessors: string[]
  payload: string
  createdAtMs: number
}

interface Records {
  revisions: Revision[]
  keys: UserKeyRecord[]
}

function records(state: SimState, userId: string): Records {
  const all = state.area('vault', () => new Map<string, Records>())
  if (!all.has(userId)) all.set(userId, { revisions: [], keys: [] })
  return all.get(userId)!
}

/** The revisions no later save replaced; two saves from one state leave two heads. */
function heads(own: Records): UserVaultHead[] {
  const replaced = new Set(own.revisions.flatMap((revision) => revision.predecessors))
  return own.revisions
    .filter((revision) => !replaced.has(revision.id))
    .map((revision) => ({ revision: revision.id, predecessors: revision.predecessors, payload: revision.payload, updated_at: isoTime(Math.floor(revision.createdAtMs / 1000) * 1000) }))
}

async function saveVault(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<{ payload?: unknown; predecessors?: unknown }>(context)
  if (typeof body.payload !== 'string') refuse(400, 'Bad request')
  if (new TextEncoder().encode(body.payload).length > MAX_VAULT_BYTES) refuse(413, 'a vault payload may hold at most 64 KiB', 'Payload too large')
  const predecessors = (body.predecessors ?? []) as string[]
  if (!Array.isArray(predecessors)) refuse(400, 'Bad request')
  if (predecessors.length > MAX_PREDECESSORS) refuse(400, `a save may name at most ${MAX_PREDECESSORS} predecessors`, 'Bad request')
  if (predecessors.some((revision) => typeof revision !== 'string' || !ULID.test(revision))) refuse(400, 'Bad request')
  const own = records(context.state, person.id)
  own.revisions.push({ id: context.state.nextId('vault'), predecessors: predecessors.map((revision) => revision.toUpperCase()), payload: body.payload, createdAtMs: context.state.now() })
  context.state.changed()
  return json({ heads: heads(own) })
}

function deleteVault(context: Context): Response {
  records(context.state, signedIn(context).id).revisions = []
  context.state.changed()
  return new Response(null, { status: 204 })
}

async function publishKey(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<{ key_id?: unknown; public_key?: unknown; has_recovery?: unknown }>(context)
  if (typeof body.key_id !== 'string' || typeof body.public_key !== 'string' || typeof body.has_recovery !== 'boolean') refuse(400, 'Bad request')
  const keyBytes = new TextEncoder().encode(body.key_id).length
  if (keyBytes === 0 || keyBytes > 128) refuse(400, 'key_id must hold 1 to 128 bytes', 'Bad request')
  const publicKey = decodeKey(body.public_key) ?? refuse(400, 'public_key must be 32 bytes of base64', 'Bad request')
  const own = records(context.state, person.id)
  if (own.keys.length >= MAX_KEY_RECORDS) refuse(409, 'the user has published the most key records allowed', 'Conflict')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', publicKey))
  const record: UserKeyRecord = {
    record_id: context.state.nextId('key'),
    key_id: body.key_id,
    public_key: btoa(String.fromCharCode(...publicKey)),
    fingerprint: [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
    has_recovery: body.has_recovery,
    created_at: isoTime(Math.floor(context.state.now() / 1000) * 1000),
  }
  own.keys.push(record)
  context.state.changed()
  return json(record, 201)
}

function decodeKey(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bytes = Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
    return bytes.length === 32 ? bytes : null
  } catch {
    return null
  }
}

function listKeys(context: Context): Response {
  signedIn(context)
  const userId = context.params.id!
  // The node parses the user id first; an id of no person in the realm holds no keys.
  if (!/^[0-9A-Z]{26}@[A-Za-z0-9_-]{43}$/.test(userId)) refuse(400, 'Bad request')
  const keys = findPerson(context.state.world, userId) ? [...records(context.state, userId).keys] : []
  keys.sort((left, right) => (left.created_at === right.created_at ? (left.record_id < right.record_id ? 1 : -1) : left.created_at < right.created_at ? 1 : -1))
  return json({ keys })
}
