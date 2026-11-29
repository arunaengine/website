// Bucket encryption: the mode, key generations, unlock state, key holders and the key audit.
// No vault is simulated, so no holder has a sealed copy and a locked bucket stays locked.
import type {
  BucketAuditResponse,
  BucketEncryptionResponse,
  BucketHolderEntry,
  BucketHoldersResponse,
  BucketTokensResponse,
  BucketUnlockStatus,
  PutBucketEncryptionRequest,
  RecoveryStatus,
  SealedCopiesResponse,
} from '../../src/lib/api'
import { readJson, type Context, type Handler } from '../context'
import { hashParts, makeSecret } from '../random'
import { json, Refusal } from '../router'
import { bucketAdmin, bucketRead, noContent, type BucketAccess } from './access'
import type { EncryptionSetting } from './model'

export const keyRoutes: Record<string, Handler> = {
  'GET /data/buckets/{bucket}/storage/encryption': (context) => json(status(bucketRead(context), context.state.now())),
  'PUT /data/buckets/{bucket}/storage/encryption': changeMode,
  'POST /data/buckets/{bucket}/storage/encryption/unlock': unlock,
  'POST /data/buckets/{bucket}/storage/encryption/extend': (context) => {
    const access = holderOf(context)
    encrypted(access)
    return conflict(access.profile.encryption.locked ? 'bucket_locked' : 'session_mismatch', 'The unlock session is not current.')
  },
  'POST /data/buckets/{bucket}/storage/encryption/lock': lock,
  'GET /data/buckets/{bucket}/storage/encryption/holders': (context) => json(holders(context, encrypted(holderOrAdmin(context)))),
  'POST /data/buckets/{bucket}/storage/encryption/holders': grantHolder,
  'DELETE /data/buckets/{bucket}/storage/encryption/holders/{user}': removeHolder,
  'GET /data/buckets/{bucket}/storage/encryption/copies/me': (context) => (holderOf(context), json({ copies: [] } satisfies SealedCopiesResponse)),
  'POST /data/buckets/{bucket}/storage/encryption/rotate': rotate,
  'GET /data/buckets/{bucket}/storage/encryption/audit': audit,
  // Scoped S3 key grants exist only for keys made against an encrypted bucket; the realm has none.
  'GET /data/buckets/{bucket}/storage/encryption/tokens': (context) => (holderOrAdmin(context), json({ tokens: [] } satisfies BucketTokensResponse)),
  // No simulated bucket uses ABE, so its key records are missing, as the node answers.
  'GET /data/buckets/{bucket}/abe/grants': (context) => (bucketRead(context), notFound()),
  'GET /data/buckets/{bucket}/abe/requests': (context) => (holderOf(context), notFound()),
  'POST /data/buckets/{bucket}/abe/requests': (context) => (bucketRead(context), notFound()),
  'POST /data/buckets/{bucket}/abe/epoch': (context) => (holderOf(context), notFound()),
  'POST /data/buckets/{bucket}/abe/rekey': (context) => (holderOf(context), notFound()),
}

function notFound(): never {
  throw new Refusal(404, 'Not found', 'Not found')
}

function conflict(code: string, message: string): never {
  throw new Refusal(409, message, code)
}

/** The creator, the group admins and explicit grants hold the bucket's key. */
function holderIds(access: BucketAccess): string[] {
  const { group, profile } = access
  return [...new Set([...group.admins, ...profile.encryption.granted.map((grant) => grant.userId)])].filter((id) => group.members.includes(id))
}

function holderOf(context: Context): BucketAccess {
  const access = bucketRead(context)
  if (!holderIds(access).includes(access.person.id)) throw new Refusal(403, 'The caller holds no key of this bucket.', 'not_holder')
  return access
}

function holderOrAdmin(context: Context): BucketAccess {
  const access = bucketRead(context)
  if (!access.admin && !holderIds(access).includes(access.person.id)) throw new Refusal(403, 'Forbidden', 'Forbidden')
  return access
}

function encrypted(access: BucketAccess): BucketAccess {
  if (access.profile.encryption.mode === 'off') conflict('not_encrypted', 'The bucket is not encrypted.')
  return access
}

function unlockState(setting: EncryptionSetting, now: number): BucketUnlockStatus {
  if (setting.locked) return { state: 'locked', lock_reason: setting.lockReason, locked_at_ms: setting.lockedAtMs, session_id: null, unlocked_at_ms: null, deadline_ms: null, max_deadline_ms: null }
  return { state: 'unlocked', lock_reason: null, locked_at_ms: null, session_id: null, unlocked_at_ms: setting.events[0]?.atMs ?? now, deadline_ms: null, max_deadline_ms: setting.maxUnlockMs ? now + setting.maxUnlockMs : null }
}

function publicKey(setting: EncryptionSetting, generation: number) {
  const key = `${makeSecret(43, 'bucket-key', setting.bucketId ?? '', generation).replace(/[-_]/g, 'A')}=`
  const fingerprint = [0, 1, 2, 3, 4, 5, 6, 7].map((turn) => hashParts('fingerprint', key, turn).toString(16).padStart(8, '0')).join('')
  return { key, fingerprint }
}

// Vault-locked keys need a sealed copy per holder, and no vault means none is ready yet.
// The rule counts two ready holders, or one with a recovery code, which no simulated user has.
function recovery(access: BucketAccess): RecoveryStatus {
  const ready = access.profile.encryption.mode === 'vault_locked' ? 0 : holderIds(access).length
  return { state: ready >= 2 ? 'met' : 'degraded', ready_holders: ready, ready_with_recovery: 0 }
}

function status(access: BucketAccess, now: number): BucketEncryptionResponse {
  const setting = access.profile.encryption
  const on = setting.mode !== 'off' && setting.keyGeneration > 0
  const active = on ? publicKey(setting, setting.keyGeneration) : null
  const vault = setting.mode === 'vault_locked'
  const holder = holderIds(access).includes(access.person.id)
  return {
    bucket: access.bucket.name,
    mode: setting.mode,
    bucket_id: setting.bucketId,
    storage_generation: setting.storageGeneration,
    key_generation: setting.keyGeneration,
    public_key: active?.key ?? null,
    fingerprint: active?.fingerprint ?? null,
    cipher: setting.cipher,
    block_keys: setting.blockKeys,
    max_unlock_ms: setting.maxUnlockMs,
    unlock: on ? unlockState(setting, now) : null,
    generations: on ? [{ generation: setting.keyGeneration, role: 'active', public_key: active!.key, fingerprint: active!.fingerprint, unlock: unlockState(setting, now) }] : [],
    holders: on ? (vault ? { ready: 0, pending: holderIds(access).length, missing_key: 0 } : { ready: holderIds(access).length, pending: 0, missing_key: 0 }) : null,
    recovery: on ? recovery(access) : null,
    transition: null,
    caller: { holder: on && holder, ready_copy: on && holder && !vault, admin: access.admin },
    abe: null,
  }
}

function record(context: Context, access: BucketAccess, action: string, generation: number | null) {
  const now = context.state.now()
  access.profile.encryption.events.unshift({ id: context.state.nextId('key-event'), atMs: now, action, actor: access.person.id, generation })
}

async function changeMode(context: Context): Promise<Response> {
  const access = bucketAdmin(context)
  const body = await readJson<PutBucketEncryptionRequest>(context)
  const setting = access.profile.encryption
  if (!['off', 'node_managed', 'vault_locked'].includes(body.mode)) throw new Refusal(400, 'Bad request', 'Bad request')
  if (body.expected_generation !== setting.storageGeneration) conflict('stale_generation', 'The encryption settings changed meanwhile.')
  if (setting.locked) conflict('bucket_locked', 'The bucket is locked.')
  if (body.mode !== 'off' && !setting.bucketId) setting.bucketId = context.state.nextId('bucket-id')
  if (body.mode !== 'off' && setting.keyGeneration === 0) setting.keyGeneration = 1
  setting.mode = body.mode
  if (body.cipher) setting.cipher = body.cipher
  if (body.block_keys) setting.blockKeys = body.block_keys
  if (body.max_unlock_ms !== undefined) setting.maxUnlockMs = body.max_unlock_ms
  setting.storageGeneration++
  record(context, access, 'mode_change', setting.keyGeneration || null)
  context.state.changed()
  return json(status(access, context.state.now()))
}

// The node checks the key bytes against the generation's public key; no simulated key matches.
async function unlock(context: Context): Promise<Response> {
  const access = encrypted(holderOf(context))
  const generation = Number(context.url.searchParams.get('generation'))
  if (generation !== access.profile.encryption.keyGeneration) conflict('stale_generation', 'Another key generation is active.')
  const bytes = new Uint8Array(await context.request.arrayBuffer())
  if (bytes.length !== 32) throw new Refusal(400, 'A bucket key has exactly 32 bytes.', 'wrong_key')
  throw new Refusal(400, 'The key does not match the bucket.', 'wrong_key')
}

function lock(context: Context): Response {
  const access = encrypted(holderOrAdmin(context))
  const setting = access.profile.encryption
  const now = context.state.now()
  if (!setting.locked) {
    setting.locked = true
    setting.lockedAtMs = now
    setting.lockReason = 'manual'
    record(context, access, 'lock', setting.keyGeneration)
    context.state.changed()
  }
  return json(unlockState(setting, now))
}

function holders(context: Context, access: BucketAccess): BucketHoldersResponse {
  const setting = access.profile.encryption
  const entries = holderIds(access).map((userId): BucketHolderEntry => {
    const grant = setting.granted.find((entry) => entry.userId === userId)
    const origin = grant ? 'explicit' : userId === access.group.admins[0] ? 'creator' : 'admin'
    return {
      user_id: userId,
      name: context.state.world.people.find((person) => person.id === userId)?.name ?? null,
      origin,
      state: setting.mode === 'vault_locked' ? 'pending' : 'ready',
      has_recovery: null,
      granted_by: grant?.by ?? null,
      granted_at_ms: grant?.atMs ?? null,
    }
  })
  return { holders: entries, complete: true, unresolved: 0, recovery: recovery(access), revision: revisionOf(access) }
}

function revisionOf(access: BucketAccess): string {
  return hashParts('holders', access.bucket.name, ...holderIds(access)).toString(16)
}

async function grantHolder(context: Context): Promise<Response> {
  const access = encrypted(bucketAdmin(context))
  const { user_id: userId } = await readJson<{ user_id?: string }>(context)
  if (!userId || !access.group.members.includes(userId)) throw new Refusal(400, 'Invalid user id', 'Bad request')
  const setting = access.profile.encryption
  const now = context.state.now()
  if (!holderIds(access).includes(userId)) setting.granted.push({ userId, by: access.person.id, atMs: now })
  record(context, access, 'holder_grant', setting.keyGeneration)
  context.state.changed()
  return json(holders(context, access).holders.find((entry) => entry.user_id === userId))
}

function removeHolder(context: Context): Response {
  const access = encrypted(bucketAdmin(context))
  const setting = access.profile.encryption
  const userId = context.params.user!
  if (context.url.searchParams.get('revision') !== revisionOf(access)) conflict('stale_holders', 'The holders changed meanwhile.')
  const index = setting.granted.findIndex((grant) => grant.userId === userId)
  if (index < 0) notFound()
  setting.granted.splice(index, 1)
  record(context, access, 'holder_remove', setting.keyGeneration)
  context.state.changed()
  return noContent()
}

async function rotate(context: Context): Promise<Response> {
  const access = encrypted(bucketAdmin(context))
  const { expected_generation: expected } = await readJson<{ expected_generation?: number }>(context)
  const setting = access.profile.encryption
  if (expected !== setting.storageGeneration) conflict('stale_generation', 'The encryption settings changed meanwhile.')
  if (setting.locked) conflict('bucket_locked', 'The bucket is locked.')
  setting.keyGeneration++
  setting.storageGeneration++
  record(context, access, 'rotate', setting.keyGeneration)
  context.state.changed()
  return json(status(access, context.state.now()))
}

function audit(context: Context): Response {
  const access = holderOrAdmin(context)
  const limit = Math.min(200, Math.max(1, Number(context.url.searchParams.get('limit')) || 50))
  const cursor = context.url.searchParams.get('cursor')
  if (cursor && !/^\d+$/.test(cursor)) throw new Refusal(400, 'Invalid cursor', 'Bad request')
  const offset = Number(cursor ?? 0)
  const all = access.profile.encryption.events
  const page = all.slice(offset, offset + limit).map((event) => ({
    event_id: event.id,
    at_ms: event.atMs,
    action: event.action,
    actor_user_id: event.actor,
    node_id: context.node.id,
    generation: event.generation,
    deadline_ms: null,
    reason: null,
    outcome: 'applied',
  }))
  return json({ events: page, ...(offset + limit < all.length ? { next_cursor: String(offset + limit) } : {}) } satisfies BucketAuditResponse)
}
