// The provider keys a user keeps on the node, sealed in this browser. The vault
// holders keep ciphertext heads; the master key stays here as a WebCrypto
// handle and is remembered in IndexedDB so one passphrase entry serves the
// whole browser until the user locks the keys or signs out. Several heads are
// merged once the key is known and saved with every merged head as predecessor.
import { computed, ref, shallowRef, watch } from 'vue'
import {
  apiErrorMessage,
  deleteVault,
  listUserKeys,
  publishUserKey,
  readVault,
  saveVault,
  vaultConflicted,
  vaultUnavailable,
  vaultUnsupported,
  type ApiClientOptions,
  type UserVaultHead,
} from '@/lib/api'
import { validateBrowserProvider, type BrowserProvider } from '@/lib/assistant/browserProviders'
import { assistantChatScopeKey } from '@/lib/assistant/chatHistory'
import {
  MAX_VAULT_PAYLOAD_BYTES,
  MIN_KEY_HOLDER_PASSPHRASE_LENGTH,
  VaultUnlockError,
  activeKeypair,
  changePassphrase as rewrapMaster,
  checkPayloadSize,
  createVault,
  needsUpgrade,
  openData,
  openKeypair,
  parseVaultPayload,
  passphraseLongEnough,
  payloadSize,
  rotateKeypair,
  sealData,
  unlockVault,
  unlockWithRecovery as unwrapWithRecovery,
  upgradePassphrase,
  vaultSecrets,
  type VaultPayload,
  type VaultSecret,
  type VaultSecretEntry,
} from '@/lib/vault/crypto'
import type { X25519Pair } from '@/lib/vault/hpke'
import { browserKeyStore } from '@/lib/vault/keyStore'
import { closeKeyWorker } from '@/lib/vault/keyWorker'
import { onWake } from '@/lib/poll'
import { apiBaseUrl, authToken, realmInfo, sessionEpoch, sessionRestored, userInfo } from './aruna/state'

export type VaultState = 'absent' | 'locked' | 'unlocked' | 'unsupported'
/**
 * The key directory check after an unlock. `mismatch`: the newest published key is
 * not one of this vault's keys. `unavailable`: the check or the publish did not finish.
 */
export type OwnKeyState = 'unknown' | 'matches' | 'mismatch' | 'unavailable'
/** What one tab tells the other tabs of this browser about the vault of one account scope. */
export type VaultEvent = 'created' | 'unlocked' | 'locked' | 'saved' | 'reset'

const VAULT_CHANNEL = 'aruna.vault'
const VAULT_EVENTS: readonly VaultEvent[] = ['created', 'unlocked', 'locked', 'saved', 'reset']

const REPLACED = 'Your provider keys were changed in another browser. Unlock them again.'

interface Head {
  revision: string
  payload: VaultPayload
}

interface Merged {
  payload: VaultPayload
  providers: BrowserProvider[]
  secrets: VaultSecretEntry[]
  revisions: string[]
}

interface Content {
  providers: BrowserProvider[]
  secrets: VaultSecretEntry[]
}

const state = ref<VaultState>('absent')
const loaded = ref(false)
const loading = ref(false)
const error = ref<string | null>(null)
const providers = ref<BrowserProvider[]>([])
/** Private secrets of the unlocked vault; empty while it is locked. */
const secrets = ref<VaultSecretEntry[]>([])
/** The size of the held payload and its keypairs, none of which is secret. */
const payloadBytes = ref(0)
const keypairCount = ref(0)
const activeKeyId = ref<string | null>(null)
const ownKey = ref<OwnKeyState>('unknown')
/** True while the vault comes from this browser's cache because no holder answered. */
const fromCache = ref(false)
/**
 * True once for a browser that unlocked a vault the holders no longer have and
 * never cached, which is a vault from before vaults moved to the holders.
 */
const recreateNotice = ref(false)
/** A recovery code and the id of the saved recovery block it opens. */
interface HeldRecovery {
  code: string
  block: string
  /** Only a read sent after this many reads may rule the code out; none may while its save runs. */
  settled: number
}
/** The recovery code of a vault this account and session made, in memory only, until dismissed. */
const recovery = shallowRef<HeldRecovery | null>(null)
/** The recovery block id of the head unlocked now. */
const unlockedBlock = shallowRef<string | null>(null)
/** The held code while the head with its recovery block is unlocked; otherwise hidden, not dropped. */
const recoveryCode = computed(() => {
  const held = recovery.value
  return state.value === 'unlocked' && held && unlockedBlock.value === held.block ? held.code : null
})
const NOTICE_PREFIX = 'aruna.vault.recreateNotice:'
const keyStore = browserKeyStore()
let payload: VaultPayload | null = null
/** What the holders returned, newest first. */
let heads: Head[] = []
/** The heads whose content `payload` holds; the next save replaces them. */
let predecessors: string[] = []
let masterKey: CryptoKey | null = null
let scopeKey = ''
let generation = 0
let requested = false
let inFlight: Promise<void> | null = null
let keyCheck: Promise<void> | null = null
/** Grows with every account or session change, unlike `generation`, which a lock advances too. */
let sessionGeneration = 0
/** Grows when a read, create, unlock or save starts, so an older follow-up read yields to it. */
let vaultWork = 0
/** Counts the vault reads sent to the node, so a held code yields only to a read sent after its save. */
let readsSent = 0
/** Grows with every lock in this tab, so a create a lock ended after its save can say so. */
let locks = 0

function client() {
  return { baseUrl: apiBaseUrl.value, token: authToken.value }
}

/** API base, realm and user, the same scope the chat store uses. */
function currentScope(): string {
  const token = authToken.value.trim()
  const userId = userInfo.value?.user.user_id ?? ''
  const realmId = userInfo.value?.realm.realm_id ?? realmInfo.value?.realm_id ?? ''
  if (!token || !userId || !realmId || !apiBaseUrl.value) return ''
  return assistantChatScopeKey({ apiBaseUrl: apiBaseUrl.value, realmId, userId })
}

/** The API base and token a vault write began with, and the account scope they belong to. */
interface WriteTarget {
  scope: string
  client: ApiClientOptions
}

function writeTarget(): WriteTarget {
  return { scope: currentScope(), client: client() }
}

/** True once a lock, or an account, session or API base change, ended the write. */
function writeEnded(run: number, target: WriteTarget): boolean {
  return run !== generation || target.scope !== currentScope()
}

async function rememberKey(scope: string, key: CryptoKey) {
  try {
    await keyStore?.save(scope, key)
  } catch {
    // Without a usable store the key lives in memory for this tab only.
  }
}

function forgetKey(scope: string) {
  if (!scope) return
  void keyStore?.remove(scope).catch(() => {
    // A store that cannot be written also could not have kept the key.
  })
}

function cacheHeads(scope: string, list: UserVaultHead[]) {
  if (!scope) return
  void keyStore?.saveHeads(scope, list).catch(() => {
    // Without a usable store there is no cache; the holders still have the vault.
  })
}

async function cachedHeads(scope: string): Promise<UserVaultHead[] | null> {
  try {
    return (await keyStore?.loadHeads(scope)) ?? null
  } catch {
    return null
  }
}

function noticeState(scope: string): string | null {
  try {
    return globalThis.localStorage?.getItem(NOTICE_PREFIX + scope) ?? null
  } catch {
    return null
  }
}

function storeNotice(scope: string, value: 'pending' | 'seen') {
  try {
    globalThis.localStorage?.setItem(NOTICE_PREFIX + scope, value)
  } catch {
    // Without storage the notice shows once per page load at most.
  }
}

function dismissRecreateNotice() {
  recreateNotice.value = false
  if (scopeKey) storeNotice(scopeKey, 'seen')
}

function forgetKeys() {
  void keyStore?.clear().catch(() => {
    // Same as above: nothing was kept where nothing can be written.
  })
}

async function rememberedKey(scope: string): Promise<CryptoKey | null> {
  try {
    return (await keyStore?.load(scope)) ?? null
  } catch {
    return null
  }
}

async function openContent(current: VaultPayload, key: CryptoKey): Promise<Content> {
  const data = await openData(key, current)
  return {
    providers: data.providers.map((provider, index) => validateBrowserProvider(provider, `providers[${index}]`)),
    secrets: vaultSecrets(data),
  }
}

/** Sizes the held payload again after it changed. */
function measure() {
  payloadBytes.value = payload ? payloadSize(payload) : 0
  keypairCount.value = payload?.keys.length ?? 0
  activeKeyId.value = payload ? activeKeypair(payload.keys)?.id ?? null : null
}

/** Both lists by id, the newer save of an entry winning; a delete in one head does not win. */
export function mergeSecrets(left: VaultSecretEntry[], right: VaultSecretEntry[]): VaultSecretEntry[] {
  const byId = new Map(left.map((entry) => [entry.id, entry]))
  for (const entry of right) {
    const known = byId.get(entry.id)
    if (!known || entry.updatedAt > known.updatedAt) byId.set(entry.id, entry)
  }
  return [...byId.values()]
}

function clearLocal() {
  closeKeyWorker()
  generation += 1
  sessionGeneration += 1
  inFlight = null
  keyCheck = null
  payload = null
  heads = []
  predecessors = []
  masterKey = null
  providers.value = []
  secrets.value = []
  ownKey.value = 'unknown'
  fromCache.value = false
  recreateNotice.value = false
  recovery.value = null
  state.value = 'absent'
  loaded.value = false
  loading.value = false
  error.value = null
  measure()
}

/** The id of a payload's recovery block: its salt and wrapped key, which a new block replaces. */
function recoveryBlock(current: VaultPayload | null): string | null {
  const block = current?.recovery
  return block ? [block.salt, block.nonce, block.wrapped].join('\u0000') : null
}

/** Drops a held code once read `read`, sent after its save, returns no head with its recovery block. */
function matchRecovery(read: number) {
  const held = recovery.value
  if (!held || read <= held.settled) return
  if (!heads.some((head) => recoveryBlock(head.payload) === held.block)) recovery.value = null
}

function unlocked(merged: Merged, key: CryptoKey) {
  payload = merged.payload
  unlockedBlock.value = recoveryBlock(merged.payload)
  predecessors = merged.revisions
  masterKey = key
  providers.value = merged.providers
  secrets.value = merged.secrets
  state.value = 'unlocked'
  loaded.value = true
  measure()
}

function parseHeads(list: UserVaultHead[]): Head[] {
  return list
    .map((head) => ({ revision: head.revision, payload: parseVaultPayload(head.payload) }))
    .sort((a, b) => (a.revision < b.revision ? 1 : a.revision > b.revision ? -1 : 0))
}

/**
 * The newest head the key opens, with the providers and keypairs of every head
 * the key opens, newer entries first. Other heads stay out of the merge.
 */
async function mergeHeads(list: Head[], key: CryptoKey): Promise<Merged> {
  let base: Merged | null = null
  for (const head of list) {
    let entries: Content
    try {
      entries = await openContent(head.payload, key)
    } catch (cause) {
      if (cause instanceof VaultUnlockError) continue
      throw cause
    }
    if (!base) {
      base = { payload: head.payload, providers: entries.providers, secrets: entries.secrets, revisions: [head.revision] }
      continue
    }
    const keys = base.payload.keys
    const added = head.payload.keys.filter((entry) => !keys.some((known) => known.id === entry.id))
    base.payload = { ...base.payload, keys: [...keys, ...added] }
    base.providers = reapplyChange(entries.providers, [], base.providers)
    base.secrets = mergeSecrets(base.secrets, entries.secrets)
    base.revisions.push(head.revision)
  }
  if (!base) throw new VaultUnlockError('This key does not open the vault.')
  if (base.revisions.length > 1) base.payload = { ...base.payload, data: await sealData(key, { providers: base.providers, secrets: base.secrets }) }
  return base
}

/** Takes what the holders returned; with a key it merges, so true means a save is due. */
async function adoptHeads(list: UserVaultHead[], run: number, key = masterKey, current = () => true): Promise<boolean> {
  const parsed = parseHeads(list)
  const merged = key && parsed.length ? await mergeHeads(parsed, key) : null
  if (run !== generation || !current()) throw new Error(REPLACED)
  heads = parsed
  cacheHeads(scopeKey, list)
  if (merged && key) {
    unlocked(merged, key)
    return merged.revisions.length > 1
  }
  payload = parsed[0]?.payload ?? null
  predecessors = parsed[0] ? [parsed[0].revision] : []
  measure()
  return false
}

// Puts what the node holds into place, opening it with a key this browser remembers. `current`
// must still hold after every await before the state or the cache changes.
async function settle(scope: string, list: UserVaultHead[], current = () => true): Promise<boolean> {
  if (!list.length) {
    const run = generation
    const lost = await rememberedKey(scope) && !(await cachedHeads(scope))
    if (run !== generation || !current()) throw new Error(REPLACED)
    if (lost && noticeState(scope) !== 'seen') storeNotice(scope, 'pending')
    cacheHeads(scope, [])
    heads = []
    predecessors = []
    payload = null
    masterKey = null
    providers.value = []
    secrets.value = []
    state.value = 'absent'
    measure()
    forgetKey(scope)
    return false
  }
  const run = generation
  const key = masterKey ?? await rememberedKey(scope)
  if (key) {
    try {
      return await adoptHeads(list, run, key, current)
    } catch (cause) {
      if (!(cause instanceof VaultUnlockError)) throw cause
      // A lock or session change during the merge owns the remembered key now.
      if (run !== generation || !current()) throw new Error(REPLACED)
      forgetKey(scope)
    }
  }
  await adoptHeads(list, run, null, current)
  if (run !== generation || !current()) throw new Error(REPLACED)
  masterKey = null
  providers.value = []
  secrets.value = []
  state.value = 'locked'
  return false
}

/** Saves `next` over every held head and takes the heads the holder answers with. */
async function putPayload(next: VaultPayload, run: number, target = writeTarget(), parents = predecessors): Promise<boolean> {
  if (writeEnded(run, target)) throw new Error(REPLACED)
  const response = await saveVault({ payload: JSON.stringify(next), predecessors: parents }, target.client)
  if (run !== generation) throw new Error(REPLACED)
  return adoptHeads(response.heads, run)
}

/**
 * Compares the newest key in the directory with this vault's active keypair, opened
 * so its public key is known to match the private key. Publishes the active key when
 * the directory holds none, an older key of this vault, or a key of the vault before a reset.
 */
async function checkOwnKey(run: number, created: boolean) {
  const current = payload
  const key = masterKey
  const active = current && activeKeypair(current.keys)
  const userId = userInfo.value?.user.user_id
  const saved = active && heads.some((head) => head.payload.keys.some((entry) => entry.id === active.id))
  if (!current || !key || !active || !userId || !saved) {
    ownKey.value = 'unavailable'
    return
  }
  // A lock or a session change while this runs makes the answer stale.
  const stale = () => run !== generation || masterKey !== key
  try {
    await openKeypair(key, active)
    const newest = (await listUserKeys(userId, client())).keys[0]
    if (stale()) return
    if (newest?.public_key === active.public) {
      ownKey.value = 'matches'
      return
    }
    const known = newest && current.keys.some((entry) => entry.public === newest.public_key)
    if (newest && !known) {
      // Only the vault that the node keeps now may follow the key of a deleted one.
      const newer = created || Date.parse(active.created_at) > Date.parse(newest.created_at)
      const kept = newer ? (await readVault(client())).heads : []
      if (stale()) return
      if (!kept.some((head) => parseVaultPayload(head.payload).keys.some((entry) => entry.id === active.id))) {
        ownKey.value = 'mismatch'
        return
      }
    }
    await publishUserKey({ key_id: active.id, public_key: active.public, has_recovery: Boolean(current.recovery) }, client())
    if (!stale()) ownKey.value = 'matches'
  } catch {
    if (!stale()) ownKey.value = 'unavailable'
  }
}

/** One directory check at a time, so two callers never publish the same key twice. */
function checkOnce(run: number, created = false): Promise<void> {
  const check = keyCheck ?? checkOwnKey(run, created).finally(() => {
    if (keyCheck === check) keyCheck = null
  })
  keyCheck = check
  return check
}

/** Adds a keypair when the vault has none, saves it with any merge, then checks the directory. */
async function finishUnlock(run: number, saveDue: boolean, created = false) {
  if (payload && masterKey && !activeKeypair(payload.keys)) {
    const keys = await rotateKeypair(masterKey, payload.keys)
    if (run !== generation || !payload) return
    payload = { ...payload, keys }
    saveDue = true
  }
  if (saveDue) await saveMerge(run)
  if (run === generation) await checkOnce(run, created)
}

/** Saves a merge once; when that fails the next save carries the merge. */
async function saveMerge(run: number, target?: WriteTarget) {
  if (!payload) return
  try {
    await putPayload(payload, run, target)
  } catch {
    // The merged payload and its predecessors stay in place for the next save.
  }
}

function load(): Promise<void> {
  requested = true
  const scope = currentScope()
  if (!scope) return Promise.resolve()
  if (inFlight && scope === scopeKey) return inFlight
  scopeKey = scope
  const run = generation
  vaultWork += 1
  loading.value = true
  error.value = null
  const promise = (async () => {
    try {
      const read = ++readsSent
      const response = await readVault(client())
      if (run !== generation) return
      const mergeDue = await settle(scope, response.heads)
      if (run !== generation) return
      matchRecovery(read)
      fromCache.value = false
      recreateNotice.value = state.value === 'absent' && noticeState(scope) === 'pending'
      loaded.value = true
      if (state.value === 'unlocked') await finishUnlock(run, mergeDue)
    } catch (cause) {
      if (run !== generation) return
      if (vaultUnsupported(cause)) {
        state.value = 'unsupported'
        loaded.value = true
        return
      }
      if (vaultUnavailable(cause)) {
        const cached = await loadCached(scope, run)
        // A lock or a newer read during the cache read owns the state now.
        if (cached || run !== generation) return
      }
      error.value = apiErrorMessage(cause)
    } finally {
      if (run === generation) {
        loading.value = false
        inFlight = null
      }
    }
  })()
  inFlight = promise
  return promise
}

/** Opens the heads this browser cached last; the directory check waits for the holders. */
async function loadCached(scope: string, run: number): Promise<boolean> {
  const cached = await cachedHeads(scope)
  if (run !== generation || !cached?.length) return false
  await settle(scope, cached)
  if (run !== generation) return false
  fromCache.value = true
  ownKey.value = 'unavailable'
  loaded.value = true
  return true
}

function requireScope(): string {
  const scope = currentScope()
  if (!scope) throw new Error('Sign in to keep provider keys on this node.')
  return scope
}

function requirePayload(): VaultPayload {
  if (!payload) throw new Error('There are no provider keys on this node yet.')
  return payload
}

function requireUnlocked(): { current: VaultPayload; key: CryptoKey } {
  if (!payload || !masterKey || state.value !== 'unlocked') throw new Error('Unlock your provider keys first.')
  return { current: payload, key: masterKey }
}

/** Saves over the held heads; when a holder lost a concurrent write, rebuilds on a fresh read once. */
async function saveWithRetry(build: (current: VaultPayload) => Promise<VaultPayload>): Promise<void> {
  const run = generation
  const target = writeTarget()
  requirePayload()
  vaultWork += 1
  for (let attempt = 0; ; attempt += 1) {
    // The payload and the heads it replaces are taken together; when newer heads arrive during
    // the build, the change is built again on them so their content is never dropped.
    let base: VaultPayload
    let parents: string[]
    let next: VaultPayload
    do {
      if (run !== generation) throw new Error(REPLACED)
      base = requirePayload()
      parents = predecessors
      next = await build(base)
    } while (base !== payload || parents !== predecessors)
    try {
      if (await putPayload(next, run, target, parents)) await saveMerge(run, target)
      return
    } catch (cause) {
      if (!vaultConflicted(cause) || attempt > 0 || run !== generation) throw cause
      const response = await readVault(target.client)
      if (run !== generation || !response.heads.length) throw new Error(REPLACED)
      await adoptHeads(response.heads, run)
    }
  }
}

/** The local edit, by entry id, on the list another browser may have changed since. */
export function reapplyChange<T extends { id: string }>(
  remote: T[],
  base: T[],
  next: T[],
): T[] {
  const removed = new Set(base.filter((entry) => !next.some((candidate) => candidate.id === entry.id)).map((entry) => entry.id))
  const changed = next.filter((candidate) => {
    const before = base.find((entry) => entry.id === candidate.id)
    return !before || JSON.stringify(before) !== JSON.stringify(candidate)
  })
  const kept = remote
    .filter((entry) => !removed.has(entry.id))
    .map((entry) => changed.find((candidate) => candidate.id === entry.id) ?? entry)
  const added = changed.filter((candidate) => !kept.some((entry) => entry.id === candidate.id))
  return [...kept, ...added]
}

function lock() {
  const scope = scopeKey
  dropKey()
  forgetKey(scope)
  announce(scope, 'locked')
}

/** Ends the unlocked state in this tab only; the remembered key is left to the caller. */
function dropKey() {
  locks += 1
  closeKeyWorker()
  // Work started before the lock belongs to the unlocked vault: none of it may open it again.
  generation += 1
  inFlight = null
  loading.value = false
  keyCheck = null
  masterKey = null
  providers.value = []
  secrets.value = []
  ownKey.value = 'unknown'
  state.value = payload ? 'locked' : 'absent'
}

function requireHolderLength(passphrase: string) {
  if (!passphraseLongEnough(passphrase, true)) {
    throw new Error(`The passphrase needs at least ${MIN_KEY_HOLDER_PASSPHRASE_LENGTH} characters.`)
  }
}

async function create(passphrase: string, withRecovery: boolean): Promise<string | null> {
  const scope = requireScope()
  if (state.value === 'unsupported') throw new Error('This node cannot keep provider keys.')
  // Creating over a vault that could not be read would replace it.
  if (!loaded.value || error.value) {
    throw new Error('The provider keys on this node could not be read yet. Reload the page and try again.')
  }
  if (payload) throw new Error('Your provider keys are already set up.')
  requireHolderLength(passphrase)
  vaultWork += 1
  const run = generation
  const session = sessionGeneration
  const lockCount = locks
  const target = writeTarget()
  const created = await createVault(passphrase, withRecovery)
  created.payload.keys = await rotateKeypair(created.masterKey, [])
  if (writeEnded(run, target)) {
    if (session === sessionGeneration && locks !== lockCount) {
      throw new Error('Your provider keys were locked before they were saved, so nothing was saved.')
    }
    throw new Error(REPLACED)
  }
  // Held before the save: when its answer is lost, a later read that finds this block shows it.
  const block = recoveryBlock(created.payload)
  const held = created.recoveryCode && block ? { code: created.recoveryCode, block, settled: Infinity } : null
  recovery.value = held
  const request = { payload: JSON.stringify(created.payload), predecessors: [] }
  const response = await saveVault(request, target.client).finally(() => {
    if (held) held.settled = readsSent
  })
  try {
    if (run !== generation) throw new Error(REPLACED)
    await adoptHeads(response.heads, run, created.masterKey)
    if (run !== generation) throw new Error(REPLACED)
  } catch (cause) {
    // A lock in this session after the save keeps the new vault, and its code for the next unlock.
    if (run === generation || session !== sessionGeneration || locks === lockCount) throw cause
    const next = held ? 'Your recovery code appears after the next unlock.' : 'Unlock them to use them.'
    throw new Error(`Your provider keys were set up and then locked. ${next}`)
  }
  if (noticeState(scope) === 'pending') dismissRecreateNotice()
  await rememberKey(scope, created.masterKey)
  announce(scope, 'created')
  await finishUnlock(run, false, true)
  return created.recoveryCode
}

/** Tries the heads newest first, so a head saved with another passphrase does not block. */
async function unlockWith(
  open: (current: VaultPayload) => Promise<CryptoKey>,
  upgrade?: (current: VaultPayload) => Promise<VaultPayload>,
) {
  const scope = requireScope()
  requirePayload()
  vaultWork += 1
  const run = generation
  let key: CryptoKey | null = null
  let failure: unknown = null
  for (const head of heads) {
    try {
      key = await open(head.payload)
      break
    } catch (cause) {
      if (!(cause instanceof VaultUnlockError)) throw cause
      failure ??= cause
    }
  }
  if (!key) throw failure
  const merged = await mergeHeads(heads, key)
  // A pbkdf2 wrap moves to argon2id with the next save; when it fails the next unlock tries again.
  const upgraded = upgrade && needsUpgrade(merged.payload) ? await upgrade(merged.payload).catch(() => null) : null
  if (run !== generation) throw new Error(REPLACED)
  unlocked(upgraded ? { ...merged, payload: upgraded } : merged, key)
  await rememberKey(scope, key)
  announce(scope, 'unlocked')
  await finishUnlock(run, merged.revisions.length > 1 || upgraded !== null)
}

function unlock(passphrase: string): Promise<void> {
  return unlockWith(
    (current) => unlockVault(current, passphrase),
    (current) => upgradePassphrase(current, passphrase),
  )
}

function unlockWithRecovery(recoveryCode: string): Promise<void> {
  return unlockWith((current) => unwrapWithRecovery(current, recoveryCode))
}

/** The current passphrase or the recovery code proves the change; the keys stay unlocked. */
async function changePassphrase(secret: VaultSecret, newPassphrase: string): Promise<void> {
  requireHolderLength(newPassphrase)
  requirePayload()
  await saveWithRetry((current) => rewrapMaster(current, secret, newPassphrase))
  announce(scopeKey, 'saved')
}

/** Retires the active keypair, adds a new one and publishes it. */
async function rotateKey(): Promise<void> {
  const { key } = requireUnlocked()
  const run = generation
  await saveWithRetry(async (current) => ({ ...current, keys: await rotateKeypair(key, current.keys) }))
  announce(scopeKey, 'saved')
  if (run === generation) await checkOnce(run)
}

/** Checks the key directory again and waits for the answer and any publication. */
async function checkKey(): Promise<OwnKeyState> {
  if (state.value === 'unlocked') await checkOnce(generation)
  return ownKey.value
}

/** A check that stays true while the vault stays unlocked with the same key. */
function whileUnlocked(): () => boolean {
  const key = masterKey
  const run = generation
  return () => key !== null && masterKey === key && run === generation && state.value === 'unlocked'
}

/** Opens a keypair of the unlocked vault by id, retired ones included; null when it has none. */
async function openUserKey(keyId: string): Promise<X25519Pair | null> {
  const { current, key } = requireUnlocked()
  const entry = current.keys.find((candidate) => candidate.id === keyId)
  return entry ? openKeypair(key, entry) : null
}

/** Ends every read, unlock and key check already running, for good. */
function endRunningWork() {
  generation += 1
  inFlight = null
  loading.value = false
  keyCheck = null
}

async function reset(): Promise<void> {
  const scope = scopeKey
  const session = sessionGeneration
  // Work running before or during the deletion read the old vault; none of it may restore it.
  endRunningWork()
  await deleteVault(client())
  // The deletion belongs to this account and session; another one keeps its own state.
  if (session !== sessionGeneration) return
  endRunningWork()
  recovery.value = null
  payload = null
  masterKey = null
  providers.value = []
  secrets.value = []
  state.value = 'absent'
  measure()
  forgetKey(scope)
  announce(scope, 'reset')
  const work = vaultWork
  // A save made at the same time on another holder outlives the delete.
  // A read, create, unlock or save that began meanwhile owns the state; this answer is older.
  const current = () => session === sessionGeneration && work === vaultWork
  try {
    const response = await readVault(client())
    if (current()) await settle(scope, response.heads, current)
  } catch (cause) {
    if (current()) throw cause
  }
}

/** Drops the held recovery code once the user stored it. */
function dismissRecovery() {
  recovery.value = null
}

async function saveProviders(next: BrowserProvider[]): Promise<void> {
  const { key } = requireUnlocked()
  const base = providers.value
  const run = generation
  try {
    await saveWithRetry(async (current) => {
      const content = await openContent(current, key)
      const merged = reapplyChange(content.providers, base, next)
      return { ...current, data: await sealData(key, { providers: merged, secrets: content.secrets }) }
    })
    announce(scopeKey, 'saved')
  } catch (cause) {
    if (cause instanceof VaultUnlockError) {
      // A lock or session change since the save began owns the vault; it stays as it is.
      if (run === generation) lock()
      throw new Error(REPLACED)
    }
    throw cause
  }
}

/** Saves the private secrets; the payload is sized before it is sent. */
async function saveSecrets(next: VaultSecretEntry[]): Promise<void> {
  const { key } = requireUnlocked()
  const base = secrets.value
  const run = generation
  try {
    await saveWithRetry(async (current) => {
      const content = await openContent(current, key)
      const merged = reapplyChange(content.secrets, base, next)
      return checkPayloadSize({ ...current, data: await sealData(key, { providers: content.providers, secrets: merged }) })
    })
    announce(scopeKey, 'saved')
  } catch (cause) {
    if (cause instanceof VaultUnlockError) {
      if (run === generation) lock()
      throw new Error(REPLACED)
    }
    throw cause
  }
}

/** Adds a private secret, or replaces the one with the same id. */
function upsertSecret(entry: { id?: string; name: string; value: string; note?: string }): Promise<void> {
  const saved: VaultSecretEntry = {
    id: entry.id ?? globalThis.crypto.randomUUID(),
    name: entry.name,
    value: entry.value,
    ...(entry.note ? { note: entry.note } : {}),
    updatedAt: new Date().toISOString(),
  }
  const known = secrets.value.some((candidate) => candidate.id === saved.id)
  return saveSecrets(known ? secrets.value.map((candidate) => (candidate.id === saved.id ? saved : candidate)) : [...secrets.value, saved])
}

function deleteSecret(id: string): Promise<void> {
  return saveSecrets(secrets.value.filter((entry) => entry.id !== id))
}

/** Tells the other tabs of this browser; without BroadcastChannel a storage event carries it. */
function announce(scope: string, event: VaultEvent) {
  if (!scope) return
  const message = { scope, event, from: TAB_ID, at: Date.now() }
  if (channel) {
    channel.postMessage(message)
    return
  }
  try {
    globalThis.localStorage?.setItem(VAULT_CHANNEL, JSON.stringify(message))
  } catch {
    // Without storage the other tabs see the change on their next read.
  }
}

// Another tab changed the vault of this scope: a lock or reset there ends the key here too,
// and every event reads the vault again, which opens it with a key the other tab remembered.
function hear(message: unknown) {
  if (!message || typeof message !== 'object') return
  const { scope, event, from } = message as { scope?: unknown; event?: unknown; from?: unknown }
  if (from === TAB_ID || typeof scope !== 'string' || !VAULT_EVENTS.includes(event as VaultEvent)) return
  if (!scope || scope !== currentScope()) return
  if (event === 'locked' || event === 'reset') {
    dropKey()
    if (event === 'reset') {
      recovery.value = null
      payload = null
      state.value = 'absent'
    }
  }
  if (requested) void load()
}

const TAB_ID = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
// Only a browser page listens; a test or worker without a window keeps to itself.
const browserPage = typeof window !== 'undefined' && typeof window.addEventListener === 'function'
const channel = browserPage && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(VAULT_CHANNEL) : null
if (channel) channel.onmessage = (event: MessageEvent) => hear(event.data)
else if (browserPage) {
  window.addEventListener('storage', (event) => {
    if (event.key !== VAULT_CHANNEL || !event.newValue) return
    try {
      hear(JSON.parse(event.newValue))
    } catch {
      // A value another program wrote is not an event.
    }
  })
}
onWake(() => {
  if (requested) void load()
})

// A token or node change forgets every remembered key, whether or not this
// tab loaded the vault; a realm or user change only starts over with what the
// node holds for the new scope. Restoring the stored token at startup keeps them.
watch(sessionEpoch, () => {
  const scope = scopeKey
  scopeKey = ''
  clearLocal()
  if (sessionRestored()) return
  forgetKeys()
  announce(scope, 'locked')
}, { flush: 'sync' })
watch(currentScope, (scope) => {
  if (scope === scopeKey) return
  scopeKey = ''
  clearLocal()
  if (scope && requested) void load()
})

export function useUserVault() {
  return {
    state,
    loaded,
    loading,
    error,
    providers,
    secrets,
    payloadBytes,
    maxPayloadBytes: MAX_VAULT_PAYLOAD_BYTES,
    keypairCount,
    activeKeyId,
    ownKey,
    fromCache,
    recreateNotice,
    recoveryCode,
    load,
    create,
    unlock,
    unlockWithRecovery,
    lock,
    changePassphrase,
    reset,
    saveProviders,
    upsertSecret,
    deleteSecret,
    rotateKey,
    checkKey,
    openUserKey,
    whileUnlocked,
    dismissRecreateNotice,
    dismissRecovery,
  }
}
