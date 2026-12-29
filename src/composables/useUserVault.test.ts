import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { validateBrowserProvider } from '@/lib/assistant/browserProviders'
import { assistantChatScopeKey } from '@/lib/assistant/chatHistory'
import * as Crypto from '@/lib/vault/crypto'

// A stand-in for the vault holders: each save is a head that replaces its
// predecessors, so two saves from the same state stay as two heads. Every
// restart below re-imports the modules, so the fakes tell the status apart by
// a field rather than by a class that would differ per import.
interface FakeHead {
  revision: string
  predecessors: string[]
  payload: string
  updated_at: string
}
const node = { heads: [] as FakeHead[], count: 0, unsupported: false }
function refused(status: number, message: string) {
  return Object.assign(new Error(message), { status })
}
function status(error: unknown): number {
  return (error as { status?: number })?.status ?? 0
}
const readVault = vi.fn(async () => {
  if (node.unsupported) throw refused(404, 'no such route')
  return { heads: [...node.heads] }
})
const saveVault = vi.fn(async (request: { payload: string; predecessors: string[] }, _client?: object) => {
  node.count += 1
  const head = {
    revision: `R${String(node.count).padStart(4, '0')}`,
    predecessors: request.predecessors,
    payload: request.payload,
    updated_at: '2026-10-01T00:00:00Z',
  }
  node.heads = [...node.heads.filter((known) => !request.predecessors.includes(known.revision)), head]
  return { heads: [...node.heads] }
})
const deleteVault = vi.fn(async () => {
  node.heads = []
})
// The key directory, newest record first.
const directory: { key_id: string; public_key: string; has_recovery: boolean; created_at?: string }[] = []
const listUserKeys = vi.fn(async (userId: string) => {
  if (!userId.startsWith('u-1')) throw refused(400, 'wrong user')
  return { keys: [...directory] }
})
const publishUserKey = vi.fn(async (request: { key_id: string; public_key: string; has_recovery: boolean }) => {
  directory.unshift(request)
  return request
})

// The remembered key and the cached heads, as the browser's IndexedDB would keep them.
const rememberedLoads = vi.fn(async (scope: string) => remembered.get(scope) ?? null)
const cachedLoads = vi.fn(async (scope: string): Promise<FakeHead[] | null> => cached.get(scope) ?? null)
const remembered = new Map<string, CryptoKey>()
const cached = new Map<string, FakeHead[]>()
/** Runs inside the vault's heads cache write, so a test can act right after the heads are taken. */
let onSaveHeads: (() => void) | null = null
const SCOPE = assistantChatScopeKey({ apiBaseUrl: 'https://node.test/api/v1', realmId: 'r-1', userId: 'u-1' })
const stored = new Map<string, string>()
function stubStorage() {
  vi.stubGlobal('localStorage', {
    getItem: (name: string) => stored.get(name) ?? null,
    setItem: (name: string, value: string) => stored.set(name, value),
  })
}
stubStorage()

vi.mock('@/lib/api', () => ({
  ApiError: class extends Error {},
  apiRequest: async () => {
    throw new Error('No other request belongs in this test.')
  },
  defaultApiBaseUrl: () => '/api/v1',
  readVault,
  saveVault,
  deleteVault,
  listUserKeys,
  publishUserKey,
  vaultConflicted: (error: unknown) => status(error) === 409,
  vaultUnavailable: (error: unknown) => status(error) === 503,
  vaultUnsupported: (error: unknown) => status(error) === 404 || status(error) === 405,
  apiErrorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
vi.mock('@/lib/vault/keyStore', () => ({
  browserKeyStore: () => ({
    load: (scope: string) => rememberedLoads(scope),
    save: async (scope: string, key: CryptoKey) => {
      remembered.set(scope, key)
    },
    remove: async (scope: string) => {
      remembered.delete(scope)
    },
    loadHeads: (scope: string) => cachedLoads(scope),
    saveHeads: async (scope: string, heads: FakeHead[]) => {
      onSaveHeads?.()
      if (heads.length) cached.set(scope, heads)
      else cached.delete(scope)
    },
    clear: async () => {
      remembered.clear()
      cached.clear()
    },
  }),
}))
const FAST = vi.hoisted(() => ({ kdf: { name: 'argon2id' as const, iterations: 1, memory_kib: 64, parallelism: 1 } }))
vi.mock('@/lib/vault/crypto', async (importOriginal) => {
  const original = await importOriginal<typeof Crypto>()
  return {
    ...original,
    createVault: (passphrase: string, withRecovery: boolean) =>
      original.createVault(passphrase, withRecovery, FAST),
  }
})

const work = validateBrowserProvider({ id: 'p-1', kind: 'anthropic', label: 'Work', model: 'claude', apiKey: 'sk-1' })
const local = validateBrowserProvider({
  id: 'p-2',
  kind: 'openai_compatible',
  label: 'Local',
  model: 'llama',
  baseUrl: 'http://localhost:11434/v1',
  protocol: 'chat_completions',
})

/** A fresh portal start: new module state against the same node and browser store. */
async function boot(options: { load?: boolean; user?: string } = {}) {
  vi.resetModules()
  const state = await import('@/composables/aruna/state')
  state.apiBaseUrl.value = 'https://node.test/api/v1'
  state.authToken.value = 'token'
  state.userInfo.value = { user: { user_id: options.user ?? 'u-1' }, realm: { realm_id: 'r-1' } } as never
  const { useUserVault } = await import('./useUserVault')
  const vault = useUserVault()
  if (options.load !== false) await vault.load()
  return { vault, state }
}

/** What the node holds, opened the way another browser would open it. */
async function nodeProviders(passphrase: string) {
  expect(node.heads).toHaveLength(1)
  const payload = Crypto.parseVaultPayload(node.heads[0].payload)
  const key = await Crypto.unlockVault(payload, passphrase)
  return (await Crypto.openData(key, payload)).providers
}

beforeEach(() => {
  node.heads = []
  node.count = 0
  node.unsupported = false
  remembered.clear()
  cached.clear()
  stored.clear()
  onSaveHeads = null
  directory.length = 0
  listUserKeys.mockClear()
  publishUserKey.mockClear()
  readVault.mockClear()
  saveVault.mockClear()
  deleteVault.mockClear()
})

describe('useUserVault', () => {
  it('creates the keys and opens them again on the next start', async () => {
    const { vault } = await boot()
    expect(vault.state.value).toBe('absent')

    const code = await vault.create('correct horse', true)

    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){12}[0-9A-HJKMNP-TV-Z]{4}$/)
    expect(vault.state.value).toBe('unlocked')
    expect(saveVault.mock.calls[0][0].predecessors).toEqual([])
    expect(remembered.size).toBe(1)
    expect([...remembered.values()][0].extractable).toBe(false)

    const restarted = await boot()
    expect(restarted.vault.state.value).toBe('unlocked')
    expect(restarted.vault.providers.value).toEqual([])
  })

  it('lock forgets the remembered key until the passphrase is entered again', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vault.saveProviders([work])

    vault.lock()

    expect(vault.state.value).toBe('locked')
    expect(vault.providers.value).toEqual([])
    expect(remembered.size).toBe(0)

    const restarted = await boot()
    expect(restarted.vault.state.value).toBe('locked')
    await expect(restarted.vault.unlock('wrong horse')).rejects.toThrow('Wrong passphrase.')
    expect(restarted.vault.state.value).toBe('locked')
    await restarted.vault.unlock('correct horse')
    expect(restarted.vault.state.value).toBe('unlocked')
    expect(restarted.vault.providers.value).toEqual([work])
    expect(remembered.size).toBe(1)
  })

  it('merges two heads on load and saves over both', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    const first = node.heads[0]
    // Another browser saves from the same state, so the holders keep two heads.
    const other = await boot()
    await other.vault.saveProviders([local])
    node.heads = [first, ...node.heads]

    const restarted = await boot()

    expect(saveVault.mock.calls.at(-1)?.[0].predecessors).toEqual(['R0002', 'R0001'])
    expect(restarted.vault.providers.value).toEqual([local])
    expect(await nodeProviders('correct horse')).toEqual([local])
  })

  it('merges the heads a save answers with', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vault.saveProviders([work])
    // Another browser adds a provider from the same state.
    const other = await boot()
    await other.vault.saveProviders([...other.vault.providers.value, local])
    const edited = { ...work, label: 'Work (edited)' }

    await vault.saveProviders([edited])

    expect(saveVault.mock.calls.at(-1)?.[0].predecessors).toEqual(['R0004', 'R0003'])
    expect(vault.providers.value).toEqual([edited, local])
    expect(await nodeProviders('correct horse')).toEqual([edited, local])
  })

  it('builds a save again on a newer head adopted while it was sealed', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vault.saveProviders([work])
    // Another browser adds a provider; this browser reads it while its own save is sealed.
    const other = await boot()
    await other.vault.saveProviders([...other.vault.providers.value, local])
    const newer = node.heads[0]!.revision
    const seal = crypto.subtle.encrypt.bind(crypto.subtle)
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const held = vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce(async (...args) => {
      await gate
      return seal(...args)
    })
    const edited = { ...work, label: 'Work (edited)' }

    const saving = vault.saveProviders([edited])
    await vi.waitFor(() => expect(held).toHaveBeenCalled())
    held.mockRestore()
    await vault.load()
    expect(vault.providers.value).toEqual([work, local])
    release()
    await saving

    expect(saveVault.mock.calls.at(-1)?.[0].predecessors).toEqual([newer])
    expect(vault.providers.value).toEqual([edited, local])
    expect(await nodeProviders('correct horse')).toEqual([edited, local])
  })

  it('merges the heads on unlock with the passphrase', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    vault.lock()
    node.heads.push({ ...node.heads[0], revision: 'R0009' })

    const restarted = await boot()
    expect(restarted.vault.state.value).toBe('locked')
    expect(saveVault).toHaveBeenCalledTimes(1)
    await restarted.vault.unlock('correct horse')

    expect(saveVault.mock.calls.at(-1)?.[0].predecessors).toEqual(['R0009', 'R0001'])
    expect(node.heads).toHaveLength(1)
  })

  it('keeps a head another master key sealed out of the merge', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)

    // The other browser reset the keys and set them up again with a new master key,
    // while this one still saved on the old vault.
    const other = await boot()
    await other.vault.reset()
    await other.vault.create('new horse battery', false)
    await vault.saveProviders([work])

    expect(node.heads).toHaveLength(2)
    expect(vault.providers.value).toEqual([work])
    const again = await boot()
    again.vault.lock()
    await again.vault.unlock('new horse battery')
    expect(again.vault.providers.value).toEqual([])
    expect(node.heads).toHaveLength(2)
  })

  it('retries once on a lost concurrent write', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    saveVault.mockRejectedValueOnce(refused(409, 'retry'))

    await vault.saveProviders([work])

    expect(await nodeProviders('correct horse')).toEqual([work])
    expect(readVault).toHaveBeenCalledTimes(2)
  })

  it('opens the keys with the recovery code and sets a new passphrase from it', async () => {
    const { vault } = await boot()
    const code = await vault.create('forgotten passphrase', true)
    await vault.saveProviders([work])
    vault.lock()

    await expect(vault.unlockWithRecovery('nope')).rejects.toThrow('The recovery code is wrong.')
    await vault.unlockWithRecovery(code ?? '')
    expect(vault.providers.value).toEqual([work])

    await vault.changePassphrase({ recoveryCode: code ?? '' }, 'remembered passphrase')
    vault.lock()
    await vault.unlock('remembered passphrase')
    expect(vault.state.value).toBe('unlocked')
    expect(await nodeProviders('remembered passphrase')).toEqual([work])
  })

  it('changes the passphrase and refuses the old one', async () => {
    const { vault } = await boot()
    await vault.create('first passphrase', false)

    await expect(vault.changePassphrase({ passphrase: 'wrong' }, 'second passphrase')).rejects.toThrow('Wrong passphrase.')
    await vault.changePassphrase({ passphrase: 'first passphrase' }, 'second passphrase')

    const restarted = await boot()
    restarted.vault.lock()
    await expect(restarted.vault.unlock('first passphrase')).rejects.toThrow('Wrong passphrase.')
    await restarted.vault.unlock('second passphrase')
    expect(restarted.vault.state.value).toBe('unlocked')
  })

  it('reset deletes the keys on the node and in this browser', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vault.saveProviders([work])

    await vault.reset()

    expect(vault.state.value).toBe('absent')
    expect(node.heads).toEqual([])
    expect(remembered.size).toBe(0)
    expect(vault.providers.value).toEqual([])
  })

  it('creates the keys again after a reset in the same tab', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vault.saveProviders([work])

    await vault.reset()
    await vault.create('new horse battery', false)

    expect(vault.state.value).toBe('unlocked')
    expect(saveVault.mock.calls.at(-1)?.[0].predecessors).toEqual([])
    expect(await nodeProviders('new horse battery')).toEqual([])
  })

  it('creates a keypair with the vault and publishes it', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', true)

    const saved = Crypto.parseVaultPayload(node.heads[0].payload)
    expect(saved.keys).toHaveLength(1)
    expect(saveVault).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(vault.ownKey.value).toBe('matches'))
    expect(publishUserKey.mock.calls[0][0]).toEqual({ key_id: saved.keys[0].id, public_key: saved.keys[0].public, has_recovery: true })

    // The next unlock finds its own key and publishes nothing.
    const restarted = await boot()
    await vi.waitFor(() => expect(restarted.vault.ownKey.value).toBe('matches'))
    expect(publishUserKey).toHaveBeenCalledTimes(1)
  })

  it('adds a keypair on unlock to a vault without one', async () => {
    const created = await Crypto.createVault('correct horse', false, FAST)
    node.heads = [{ revision: 'R0000', predecessors: [], payload: JSON.stringify(created.payload), updated_at: '' }]
    const { vault } = await boot()

    await vault.unlock('correct horse')

    expect(saveVault.mock.calls[0][0].predecessors).toEqual(['R0000'])
    const saved = Crypto.parseVaultPayload(node.heads[0].payload)
    expect(Crypto.activeKeypair(saved.keys)).not.toBeNull()
    await vi.waitFor(() => expect(vault.ownKey.value).toBe('matches'))
    expect(directory[0].public_key).toBe(saved.keys[0].public)
  })

  it('moves a pbkdf2 vault to argon2id after a passphrase unlock, not after a recovery unlock', async () => {
    const legacy = { kdf: { name: 'pbkdf2-sha256' as const, iterations: 500 } }
    const actual = await vi.importActual<typeof Crypto>('@/lib/vault/crypto')
    const created = await actual.createVault('correct horse', true, legacy)
    created.payload.keys = await Crypto.rotateKeypair(created.masterKey, [])
    node.heads = [{ revision: 'R0000', predecessors: [], payload: JSON.stringify(created.payload), updated_at: '' }]
    const first = await boot()

    await first.vault.unlockWithRecovery(created.recoveryCode ?? '')
    expect(saveVault).not.toHaveBeenCalled()
    first.vault.lock()
    const { vault } = await boot()
    await vault.unlock('correct horse')

    expect(saveVault.mock.calls[0][0].predecessors).toEqual(['R0000'])
    const saved = Crypto.parseVaultPayload(node.heads[0].payload)
    expect(saved.kdf).toMatchObject({ name: 'argon2id', iterations: 3, memory_kib: 65536, parallelism: 1 })
    expect(saved.recovery?.kdf).toEqual(legacy.kdf)
    expect(await nodeProviders('correct horse')).toEqual([])
    const recovered = await Crypto.unlockWithRecovery(saved, created.recoveryCode ?? '')
    expect((await Crypto.openData(recovered, saved)).providers).toEqual([])
  })

  it('reports a directory key that is not its own', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vi.waitFor(() => expect(vault.ownKey.value).toBe('matches'))
    directory.unshift({ key_id: 'k-other', public_key: btoa('o'.repeat(32)), has_recovery: false })

    const restarted = await boot()

    await vi.waitFor(() => expect(restarted.vault.ownKey.value).toBe('mismatch'))
    expect(publishUserKey).toHaveBeenCalledTimes(1)
  })

  it('publishes the key of a vault that was set up again after a reset', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vault.reset()

    await vault.create('new horse battery', false)

    const saved = Crypto.parseVaultPayload(node.heads[0].payload)
    expect(directory[0].public_key).toBe(Crypto.activeKeypair(saved.keys)?.public)
    expect(vault.ownKey.value).toBe('matches')
  })

  it('publishes that key at the next start when it failed before', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    directory[0].created_at = '2026-10-01T00:00:00Z'
    await vault.reset()
    publishUserKey.mockRejectedValueOnce(refused(503, 'vault_unavailable'))
    await vault.create('new horse battery', false)
    expect(vault.ownKey.value).toBe('unavailable')

    const restarted = await boot()

    await vi.waitFor(() => expect(restarted.vault.ownKey.value).toBe('matches'))
    const saved = Crypto.parseVaultPayload(node.heads[0].payload)
    expect(directory[0].public_key).toBe(Crypto.activeKeypair(saved.keys)?.public)
  })

  it('never publishes the key of a vault that was reset in another browser', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    const other = await Crypto.createVault('new horse battery', false, FAST)
    node.heads = [{ revision: 'R0009', predecessors: [], payload: JSON.stringify(other.payload), updated_at: '' }]
    // The clock of this browser runs ahead, so its key looks newer than the one of the new vault.
    directory.unshift({ key_id: 'k-new', public_key: btoa('n'.repeat(32)), has_recovery: false, created_at: '2026-10-01T00:00:00Z' })

    expect(await vault.checkKey()).toBe('mismatch')
    expect(directory[0].key_id).toBe('k-new')
  })

  it('publishes again after a rotation, and when the directory holds an older own key', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vi.waitFor(() => expect(vault.ownKey.value).toBe('matches'))

    publishUserKey.mockRejectedValueOnce(refused(503, 'vault_unavailable'))
    await vault.rotateKey()
    await vi.waitFor(() => expect(vault.ownKey.value).toBe('unavailable'))

    const restarted = await boot()
    await vi.waitFor(() => expect(restarted.vault.ownKey.value).toBe('matches'))
    const saved = Crypto.parseVaultPayload(node.heads[0].payload)
    expect(saved.keys).toHaveLength(2)
    expect(directory[0].public_key).toBe(Crypto.activeKeypair(saved.keys)?.public)
  })

  it('does not publish a keypair the holders did not keep', async () => {
    const created = await Crypto.createVault('correct horse', false, FAST)
    node.heads = [{ revision: 'R0000', predecessors: [], payload: JSON.stringify(created.payload), updated_at: '' }]
    const { vault } = await boot()
    saveVault.mockRejectedValueOnce(refused(503, 'vault_unavailable'))

    await vault.unlock('correct horse')

    await vi.waitFor(() => expect(vault.ownKey.value).toBe('unavailable'))
    expect(publishUserKey).not.toHaveBeenCalled()
  })

  it('finishes the directory check before create and unlock resolve', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', true)
    expect(vault.ownKey.value).toBe('matches')
    expect(publishUserKey).toHaveBeenCalledTimes(1)

    vault.lock()
    directory.length = 0
    await vault.unlock('correct horse')

    expect(vault.ownKey.value).toBe('matches')
    expect(publishUserKey).toHaveBeenCalledTimes(2)
  })

  it('checks the directory on request and publishes a missing key once', async () => {
    const { vault } = await boot()
    expect(await vault.checkKey()).toBe('unknown')
    await vault.create('correct horse', false)
    directory.length = 0
    listUserKeys.mockClear()

    const answers = await Promise.all([vault.checkKey(), vault.checkKey()])

    expect(answers).toEqual(['matches', 'matches'])
    expect(listUserKeys).toHaveBeenCalledTimes(1)
    expect(publishUserKey).toHaveBeenCalledTimes(2)
    expect(directory).toHaveLength(1)
  })

  it('opens a retired keypair by id for an older bucket copy', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    const first = Crypto.parseVaultPayload(node.heads[0].payload).keys[0]
    await vault.rotateKey()

    const pair = await vault.openUserKey(first.id)

    expect(pair && btoa(String.fromCharCode(...pair.publicKey))).toBe(first.public)
    expect(await vault.openUserKey('not-in-this-vault')).toBeNull()
    vault.lock()
    await expect(vault.openUserKey(first.id)).rejects.toThrow('Unlock your provider keys first.')
  })

  it('ends a key disclosure binding when the vault locks or the session changes', async () => {
    const { vault, state } = await boot()
    await vault.create('correct horse', false)
    const beforeLock = vault.whileUnlocked()
    expect(beforeLock()).toBe(true)

    vault.lock()
    expect(beforeLock()).toBe(false)
    await vault.unlock('correct horse')
    expect(beforeLock()).toBe(false)
    const afterUnlock = vault.whileUnlocked()
    state.sessionEpoch.value += 1
    expect(afterUnlock()).toBe(false)
  })

  it('stays locked when a read that began before the lock finishes after it', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    const lifetime = vault.whileUnlocked()
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle)
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const held = vi.spyOn(crypto.subtle, 'decrypt').mockImplementationOnce(async (...args) => {
      await gate
      return decrypt(...args)
    })

    const reading = vault.load()
    await vi.waitFor(() => expect(held).toHaveBeenCalled())
    vault.lock()
    release()
    await reading
    held.mockRestore()

    expect(vault.state.value).toBe('locked')
    expect(vault.loading.value).toBe(false)
    expect(lifetime()).toBe(false)
    expect(vault.whileUnlocked()()).toBe(false)
  })

  it('writes no error from a cache read that a lock and a newer read overtook', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    readVault.mockRejectedValueOnce(refused(503, 'vault_unavailable'))
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const loadHeads = cachedLoads.mockImplementationOnce(async (scope: string) => {
      await gate
      return cached.get(scope) ?? null
    })

    const old = vault.load()
    await vi.waitFor(() => expect(loadHeads).toHaveBeenCalled())
    vault.lock()
    await vault.load()
    release()
    await old

    expect(vault.error.value).toBeNull()
    expect(vault.state.value).toBe('locked')
  })

  it('applies a reset only to the session that started it', async () => {
    const { vault, state } = await boot()
    await vault.create('correct horse', false)
    let finish!: () => void
    deleteVault.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)))

    const resetting = vault.reset()
    state.sessionEpoch.value += 1
    await vault.load()
    expect(vault.state.value).toBe('locked')
    finish()
    await resetting

    expect(vault.state.value).toBe('locked')
    expect(readVault).toHaveBeenCalledTimes(2)
  })

  it('drops a read that was running when a reset deleted the vault', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle)
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const held = vi.spyOn(crypto.subtle, 'decrypt').mockImplementationOnce(async (...args) => {
      await gate
      return decrypt(...args)
    })

    const reading = vault.load()
    await vi.waitFor(() => expect(held).toHaveBeenCalled())
    held.mockRestore()
    await vault.reset()
    release()
    await reading

    expect(vault.state.value).toBe('absent')
    expect(vault.loading.value).toBe(false)
  })

  it('drops a read that began while a reset deleted the vault', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    let deleted!: () => void
    deleteVault.mockImplementationOnce(() => new Promise<void>((resolve) => (deleted = () => {
      node.heads = []
      resolve()
    })))
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle)
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const held = vi.spyOn(crypto.subtle, 'decrypt').mockImplementationOnce(async (...args) => {
      await gate
      return decrypt(...args)
    })

    const resetting = vault.reset()
    const reading = vault.load()
    await vi.waitFor(() => expect(held).toHaveBeenCalled())
    held.mockRestore()
    deleted()
    await resetting
    release()
    await reading

    expect(vault.state.value).toBe('absent')
  })

  it('lets the delayed read after a reset leave alone a vault created meanwhile', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    let answer!: () => void
    readVault.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve({ heads: [] }))))

    const resetting = vault.reset()
    await vi.waitFor(() => expect(answer).toBeDefined())
    await vault.create('other horse battery', false)
    answer()
    await resetting

    expect(vault.state.value).toBe('unlocked')
    expect(remembered.size).toBe(1)
  })

  it('lets a reset that waits on the browser store leave alone a vault created meanwhile', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let waiting = false
    rememberedLoads.mockImplementationOnce(async (scope: string) => {
      waiting = true
      await gate
      return remembered.get(scope) ?? null
    })

    const resetting = vault.reset()
    await vi.waitFor(() => expect(waiting).toBe(true))
    await vault.create('other horse battery', false)
    release()
    await resetting

    expect(vault.state.value).toBe('unlocked')
    expect(remembered.size).toBe(1)
    expect(node.heads).toHaveLength(1)
  })

  it('reports no failed read after a reset once a newer read took over', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    let fail!: () => void
    readVault.mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new Error('offline')))))

    const resetting = vault.reset()
    await vi.waitFor(() => expect(fail).toBeDefined())
    await vault.load()
    fail()

    await expect(resetting).resolves.toBeUndefined()
    expect(vault.state.value).toBe('absent')

    readVault.mockRejectedValueOnce(new Error('offline'))
    await expect(vault.reset()).rejects.toThrow('offline')
  })

  it('drops an unlock that was running when a reset deleted the vault', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    vault.lock()
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle)
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const held = vi.spyOn(crypto.subtle, 'decrypt').mockImplementationOnce(async (...args) => {
      await gate
      return decrypt(...args)
    })

    const unlocking = vault.unlock('correct horse')
    await vi.waitFor(() => expect(held).toHaveBeenCalled())
    held.mockRestore()
    await vault.reset()
    release()

    await expect(unlocking).rejects.toThrow('changed in another browser')
    expect(vault.state.value).toBe('absent')
    expect(remembered.size).toBe(0)
  })

  it('refuses a holder passphrase shorter than twelve characters', async () => {
    const { vault } = await boot()
    await expect(vault.create('eleven char', false)).rejects.toThrow('at least 12 characters')
    expect(saveVault).not.toHaveBeenCalled()

    await vault.create('twelve chars', false)
    await expect(vault.changePassphrase({ passphrase: 'twelve chars' }, 'too short')).rejects.toThrow(
      'at least 12 characters',
    )
    expect(saveVault).toHaveBeenCalledTimes(1)
  })

  it('opens the cached vault when no holder answers', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vault.saveProviders([work])
    readVault.mockRejectedValueOnce(refused(503, 'vault_unavailable'))

    const restarted = await boot()

    expect(restarted.vault.state.value).toBe('unlocked')
    expect(restarted.vault.fromCache.value).toBe(true)
    expect(restarted.vault.error.value).toBeNull()
    expect(restarted.vault.providers.value).toEqual([work])
    expect(restarted.vault.ownKey.value).toBe('unavailable')
    expect(listUserKeys).toHaveBeenCalledTimes(1)
  })

  it('unlocks the cached vault with the passphrase after a lock', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vault.saveProviders([work])
    vault.lock()
    expect(cached.size).toBe(1)
    readVault.mockRejectedValueOnce(refused(503, 'vault_unavailable'))

    const restarted = await boot()
    expect(restarted.vault.state.value).toBe('locked')
    await restarted.vault.unlock('correct horse')

    expect(restarted.vault.providers.value).toEqual([work])
  })

  it('reports an unreachable holder without a cache', async () => {
    readVault.mockRejectedValueOnce(refused(503, 'vault_unavailable'))

    const { vault } = await boot()

    expect(vault.fromCache.value).toBe(false)
    expect(vault.error.value).toBe('vault_unavailable')
    expect(vault.loaded.value).toBe(false)
  })

  it('forgets the cache with the vault and with the session', async () => {
    const { vault, state } = await boot()
    await vault.create('correct horse', false)
    await vault.reset()
    expect(cached.size).toBe(0)

    await vault.create('correct horse', false)
    expect(cached.size).toBe(1)
    state.sessionEpoch.value += 1
    await Promise.resolve()
    expect(cached.size).toBe(0)
  })

  it('shows the recreate notice once for a vault from before the holders', async () => {
    // An older portal remembered a key, but the holders have no vault and nothing is cached.
    remembered.set(SCOPE, {} as CryptoKey)
    const { vault } = await boot()
    expect(remembered.size).toBe(0)
    expect(vault.recreateNotice.value).toBe(true)

    const restarted = await boot()
    expect(restarted.vault.recreateNotice.value).toBe(true)
    restarted.vault.dismissRecreateNotice()
    expect(restarted.vault.recreateNotice.value).toBe(false)

    expect((await boot()).vault.recreateNotice.value).toBe(false)
  })

  it('creating the vault again ends the notice', async () => {
    remembered.set(SCOPE, {} as CryptoKey)
    const { vault } = await boot()

    await vault.create('correct horse', false)

    expect(vault.recreateNotice.value).toBe(false)
    await vault.reset()
    expect((await boot()).vault.recreateNotice.value).toBe(false)
  })

  it('shows no notice when another browser deleted a cached vault', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    node.heads = []

    const restarted = await boot()

    expect(restarted.vault.state.value).toBe('absent')
    expect(restarted.vault.recreateNotice.value).toBe(false)
    expect(cached.size).toBe(0)
  })

  it('reports a node without the route', async () => {
    node.unsupported = true
    const { vault } = await boot()

    expect(vault.state.value).toBe('unsupported')
    expect(vault.loaded.value).toBe(true)
    await expect(vault.create('x', false)).rejects.toThrow('cannot keep provider keys')
  })

  it('keeps vaults of foreign users with the same ULID apart by their full user id', async () => {
    const scopeOf = (userId: string) =>
      assistantChatScopeKey({ apiBaseUrl: 'https://node.test/api/v1', realmId: 'r-1', userId })
    const foreign = await boot({ user: 'u-1@home-a' })
    await foreign.vault.create('correct horse', false)

    // The serving realm and the full foreign id name the scope, not the home realm alone.
    expect([...remembered.keys()]).toEqual([scopeOf('u-1@home-a')])
    expect(listUserKeys).toHaveBeenCalledWith('u-1@home-a', expect.anything())

    for (const user of ['u-1@home-c', 'u-1']) {
      const other = await boot({ user })
      expect(other.vault.state.value).toBe('locked')
      expect(remembered.has(scopeOf(user))).toBe(false)
    }
    expect((await boot({ user: 'u-1@home-a' })).vault.state.value).toBe('unlocked')
  })

  it('a session change forgets the key and starts over', async () => {
    const { vault, state } = await boot()
    await vault.create('correct horse', false)

    state.sessionEpoch.value += 1

    expect(vault.state.value).toBe('absent')
    expect(vault.loaded.value).toBe(false)
    expect(remembered.size).toBe(0)
  })

  it('a session change forgets every key, even in a tab that never loaded', async () => {
    const { vault, state } = await boot({ load: false })
    remembered.set('another scope', {} as CryptoKey)

    state.sessionEpoch.value += 1
    await Promise.resolve()

    expect(remembered.size).toBe(0)
    expect(vault.loaded.value).toBe(false)
  })

  it('refuses to create before the node answered, or after it failed to', async () => {
    const { vault } = await boot({ load: false })
    await expect(vault.create('x', false)).rejects.toThrow('could not be read yet')

    readVault.mockRejectedValueOnce(new Error('offline'))
    const failed = await boot()
    expect(failed.vault.error.value).toBe('offline')
    await expect(failed.vault.create('x', false)).rejects.toThrow('could not be read yet')
    expect(saveVault).not.toHaveBeenCalled()
  })

  it('locks no newer session when an older save finds its key no longer opens the vault', async () => {
    const { vault, state } = await boot()
    await vault.create('correct horse', false)
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const held = vi.spyOn(crypto.subtle, 'decrypt').mockImplementationOnce(async () => {
      await gate
      throw new DOMException('The key does not fit.', 'OperationError')
    })

    const saving = vault.saveProviders([work])
    await vi.waitFor(() => expect(held).toHaveBeenCalled())
    held.mockRestore()
    state.sessionEpoch.value += 1
    await vault.load()
    await vault.unlock('correct horse')
    release()
    await expect(saving).rejects.toThrow('changed in another browser')

    expect(vault.state.value).toBe('unlocked')
    expect(remembered.size).toBe(1)
  })

  it('keeps the key of a newer session when an older read finds its remembered key no longer fits', async () => {
    const { vault, state } = await boot()
    await vault.create('correct horse', false)
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const held = vi.spyOn(crypto.subtle, 'decrypt').mockImplementationOnce(async () => {
      await gate
      throw new DOMException('The key does not fit.', 'OperationError')
    })

    const reading = vault.load()
    await vi.waitFor(() => expect(held).toHaveBeenCalled())
    held.mockRestore()
    state.sessionEpoch.value += 1
    await vault.load()
    await vault.unlock('correct horse')
    release()
    await reading

    expect(vault.state.value).toBe('unlocked')
    expect(remembered.size).toBe(1)
  })

  it('stays cleared when a session change lands right after a read took the heads', async () => {
    const { vault, state } = await boot()
    await vault.create('correct horse', false)
    vault.lock()
    onSaveHeads = () => queueMicrotask(() => (state.sessionEpoch.value += 1))

    await vault.load()

    expect(vault.state.value).toBe('absent')
  })

  it('remembers no key of a vault it made when a lock lands right after the save', async () => {
    const { vault } = await boot()
    onSaveHeads = () => queueMicrotask(() => vault.lock())

    await expect(vault.create('correct horse', false)).rejects.toThrow(
      'Your provider keys were set up and then locked. Unlock them to use them.',
    )

    expect(vault.state.value).toBe('locked')
    expect(remembered.size).toBe(0)
  })

  it('says plainly that nothing was saved when a lock comes before the save', async () => {
    const { vault } = await boot()
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const derive = crypto.subtle.importKey.bind(crypto.subtle)
    const held = vi.spyOn(crypto.subtle, 'importKey').mockImplementationOnce(async (...args) => {
      await gate
      return derive(...args)
    })

    const creating = vault.create('correct horse', true)
    await vi.waitFor(() => expect(held).toHaveBeenCalled())
    held.mockRestore()
    vault.lock()
    release()

    await expect(creating).rejects.toThrow('Your provider keys were locked before they were saved, so nothing was saved.')
    expect(saveVault).not.toHaveBeenCalled()
  })

  it('sends no new vault once the account changed while its keys were made', async () => {
    const { vault, state } = await boot()
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const derive = crypto.subtle.importKey.bind(crypto.subtle)
    const held = vi.spyOn(crypto.subtle, 'importKey').mockImplementationOnce(async (...args) => {
      await gate
      return derive(...args)
    })

    const creating = vault.create('correct horse', true)
    await vi.waitFor(() => expect(held).toHaveBeenCalled())
    held.mockRestore()
    state.userInfo.value = { user: { user_id: 'u-2' }, realm: { realm_id: 'r-1' } } as never
    release()

    await expect(creating).rejects.toThrow('changed in another browser')
    expect(saveVault).not.toHaveBeenCalled()
  })

  it('sends a vault save only in the session it began in, with the token it began with', async () => {
    const { vault, state } = await boot()
    await vault.create('correct horse', false)
    const seal = crypto.subtle.encrypt.bind(crypto.subtle)
    function holdSeal() {
      let release!: () => void
      const gate = new Promise<void>((resolve) => (release = resolve))
      const held = vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce(async (...args) => {
        await gate
        return seal(...args)
      })
      return { held, release }
    }

    const first = holdSeal()
    const saving = vault.saveProviders([work])
    await vi.waitFor(() => expect(first.held).toHaveBeenCalled())
    first.held.mockRestore()
    state.authToken.value = 'token-2'
    first.release()
    await saving
    expect(saveVault.mock.calls.at(-1)?.[1]).toEqual({ baseUrl: 'https://node.test/api/v1', token: 'token' })

    const sent = saveVault.mock.calls.length
    const second = holdSeal()
    const ended = vault.saveProviders([work, local])
    await vi.waitFor(() => expect(second.held).toHaveBeenCalled())
    second.held.mockRestore()
    state.sessionEpoch.value += 1
    second.release()

    await expect(ended).rejects.toThrow('changed in another browser')
    expect(saveVault).toHaveBeenCalledTimes(sent)
  })

  it('holds the recovery code of a new vault until it is dismissed, hidden while locked', async () => {
    const { vault } = await boot()
    const code = await vault.create('correct horse', true)

    expect(vault.recoveryCode.value).toBe(code)
    vault.lock()
    expect(vault.recoveryCode.value).toBeNull()
    await vault.unlock('correct horse')
    expect(vault.recoveryCode.value).toBe(code)

    vault.dismissRecovery()
    expect(vault.recoveryCode.value).toBeNull()
    vault.lock()
    await vault.unlock('correct horse')
    expect(vault.recoveryCode.value).toBeNull()
  })

  it('shows the code of a vault whose creation a lock ended once the same session unlocks', async () => {
    const { vault } = await boot()
    onSaveHeads = () => queueMicrotask(() => vault.lock())

    await expect(vault.create('correct horse', true)).rejects.toThrow(
      'Your provider keys were set up and then locked. Your recovery code appears after the next unlock.',
    )
    onSaveHeads = null
    expect(vault.recoveryCode.value).toBeNull()
    await vault.unlock('correct horse')

    expect(vault.recoveryCode.value).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){12}[0-9A-HJKMNP-TV-Z]{4}$/)
  })

  it('keeps the code of a vault saved while the session changed from the new session', async () => {
    const { vault, state } = await boot()
    const save = saveVault.getMockImplementation()!
    saveVault.mockImplementationOnce(async (request) => {
      state.sessionEpoch.value += 1
      return save(request)
    })

    await expect(vault.create('correct horse', true)).rejects.toThrow('changed in another browser')
    await vault.load()
    await vault.unlock('correct horse')

    expect(vault.recoveryCode.value).toBeNull()
  })

  it('shows the code of a vault whose save answer was lost once a later read finds it', async () => {
    const { vault } = await boot()
    const save = saveVault.getMockImplementation()!
    saveVault.mockImplementationOnce(async (request) => {
      await save(request)
      throw new TypeError('network down')
    })

    await expect(vault.create('correct horse', true)).rejects.toThrow('network down')
    await vault.load()
    await vault.unlock('correct horse')

    expect(vault.recoveryCode.value).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){12}[0-9A-HJKMNP-TV-Z]{4}$/)
    expect(saveVault).toHaveBeenCalledOnce()
  })

  it('keeps the code of a save in flight through a read that finds no vault yet', async () => {
    const { vault } = await boot()
    const save = saveVault.getMockImplementation()!
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    saveVault.mockImplementationOnce(async (request) => {
      await gate
      await save(request)
      throw new TypeError('network down')
    })

    const creating = vault.create('correct horse', true)
    await vi.waitFor(() => expect(saveVault).toHaveBeenCalled())
    await vault.load()
    expect(vault.state.value).toBe('absent')
    release()
    await expect(creating).rejects.toThrow('network down')
    await vault.load()
    await vault.unlock('correct horse')

    expect(vault.recoveryCode.value).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){12}[0-9A-HJKMNP-TV-Z]{4}$/)
  })

  it('shows a recovery code only while the head with its recovery block is unlocked', async () => {
    const other = await boot()
    await other.vault.create('other horse battery', false)
    const theirs = node.heads[0]
    node.heads = []
    remembered.clear()
    const { vault } = await boot()
    const code = await vault.create('correct horse', true)
    node.heads = [theirs, ...node.heads]
    vault.lock()
    await vault.load()

    await vault.unlock('other horse battery')
    expect(vault.state.value).toBe('unlocked')
    expect(vault.recoveryCode.value).toBeNull()

    vault.lock()
    await vault.unlock('correct horse')
    expect(vault.recoveryCode.value).toBe(code)
  })

  it('keeps a recovery code while a read still returns its head behind a newer one', async () => {
    const { vault } = await boot()
    const code = await vault.create('correct horse', true)
    const ours = node.heads[0]
    const other = await boot()
    await other.vault.reset()
    await other.vault.create('other horse battery', false)
    node.heads = [ours, ...node.heads]
    vault.lock()
    remembered.clear()

    await vault.load()
    expect(vault.state.value).toBe('locked')
    await vault.unlock('correct horse')

    expect(vault.recoveryCode.value).toBe(code)
  })

  it('drops a recovery code once the vault on the node carries another recovery block', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', true)
    const other = await boot()
    await other.vault.reset()
    await other.vault.create('other horse battery', true)

    await vault.load()
    expect(vault.state.value).toBe('locked')
    await vault.unlock('other horse battery')

    expect(vault.recoveryCode.value).toBeNull()
  })

  it('never shows a recovery code to another session, or after a reset', async () => {
    const { vault, state } = await boot()
    await vault.create('correct horse', true)
    state.sessionEpoch.value += 1
    await vault.load()
    await vault.unlock('correct horse')
    expect(vault.recoveryCode.value).toBeNull()

    vault.lock()
    await vault.reset()
    await vault.create('correct horse', true)
    // A save on another holder outlives the delete, so the keys open again after the reset.
    deleteVault.mockImplementationOnce(async () => {})
    await vault.reset()
    expect(vault.state.value).toBe('locked')
    await vault.unlock('correct horse')
    expect(vault.recoveryCode.value).toBeNull()
  })

  it('refuses to save while locked', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    vault.lock()

    await expect(vault.saveProviders([work])).rejects.toThrow('Unlock your provider keys first.')
  })
})

// Two tabs of one browser: each boot is its own module state, while the key store, the
// storage and the channel are shared like IndexedDB, localStorage and BroadcastChannel.
describe('useUserVault across tabs', () => {
  const channels = new Set<FakeChannel>()
  const listeners: Array<{ type: string; listener: (event: unknown) => void }> = []
  class FakeChannel {
    onmessage: ((event: { data: unknown }) => void) | null = null
    constructor(readonly name: string) {
      channels.add(this)
    }
    postMessage(data: unknown) {
      for (const other of channels) {
        if (other !== this && other.name === this.name) queueMicrotask(() => other.onmessage?.({ data: structuredClone(data) }))
      }
    }
    close() {
      channels.delete(this)
    }
  }

  function stubWindow(channel: boolean) {
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: unknown) => void) => listeners.push({ type, listener }),
      removeEventListener: () => {},
    })
    vi.stubGlobal('BroadcastChannel', channel ? FakeChannel : undefined)
  }

  function dispatch(type: string, event: unknown) {
    for (const entry of [...listeners]) if (entry.type === type) entry.listener(event)
  }

  afterEach(() => {
    channels.clear()
    listeners.length = 0
    vi.unstubAllGlobals()
    stubStorage()
  })

  it('keeps the remembered key when the startup restores the stored token', async () => {
    const first = await boot()
    await first.vault.create('correct horse', false)
    await first.vault.saveProviders([work])
    expect(remembered.size).toBe(1)

    // A reload: the token is restored into a fresh module state that had no session yet.
    vi.resetModules()
    const state = await import('@/composables/aruna/state')
    state.apiBaseUrl.value = 'https://node.test/api/v1'
    const { useUserVault } = await import('./useUserVault')
    const vault = useUserVault()
    state.restoredEpoch.value = state.sessionEpoch.value + 1
    state.sessionEpoch.value += 1
    state.authToken.value = 'token'
    state.userInfo.value = { user: { user_id: 'u-1' }, realm: { realm_id: 'r-1' } } as never
    await Promise.resolve()
    expect(remembered.size).toBe(1)

    await vault.load()
    expect(vault.state.value).toBe('unlocked')
    expect(vault.providers.value).toEqual([work])

    // A sign-in after that is a switch and forgets the keys.
    state.sessionEpoch.value += 1
    await Promise.resolve()
    expect(remembered.size).toBe(0)
    expect(vault.state.value).toBe('absent')
  })

  it('opens the keys another tab created or unlocked, and locks them with it', async () => {
    stubWindow(true)
    const a = await boot()
    const b = await boot()
    expect(b.vault.state.value).toBe('absent')

    await a.vault.create('correct horse', false)
    await vi.waitFor(() => expect(b.vault.state.value).toBe('unlocked'))

    a.vault.lock()
    await vi.waitFor(() => expect(b.vault.state.value).toBe('locked'))
    expect(b.vault.providers.value).toEqual([])
    expect(remembered.size).toBe(0)

    await a.vault.unlock('correct horse')
    await vi.waitFor(() => expect(b.vault.state.value).toBe('unlocked'))
  })

  it('takes the providers another tab saved and ends the keys it reset', async () => {
    stubWindow(true)
    const a = await boot()
    await a.vault.create('correct horse', false)
    const b = await boot()
    expect(b.vault.state.value).toBe('unlocked')

    await a.vault.saveProviders([work])
    await vi.waitFor(() => expect(b.vault.providers.value).toEqual([work]))

    await a.vault.reset()
    await vi.waitFor(() => expect(b.vault.state.value).toBe('absent'))
    expect(b.vault.providers.value).toEqual([])
  })

  it('takes the private secrets another tab saved or deleted', async () => {
    stubWindow(true)
    const a = await boot()
    await a.vault.create('correct horse', false)
    const b = await boot()

    await a.vault.upsertSecret({ name: 'Bank PIN', value: '1234' })
    await vi.waitFor(() => expect(b.vault.secrets.value.map((entry) => entry.value)).toEqual(['1234']))

    await a.vault.deleteSecret(a.vault.secrets.value[0]!.id)
    await vi.waitFor(() => expect(b.vault.secrets.value).toEqual([]))
  })

  it('ignores the events of another account scope', async () => {
    stubWindow(true)
    const a = await boot()
    await a.vault.create('correct horse', false)
    const b = await boot({ user: 'u-1@home-b' })
    const before = b.vault.state.value
    const reads = readVault.mock.calls.length

    a.vault.lock()
    await Promise.resolve()
    await Promise.resolve()
    expect(readVault.mock.calls.length).toBe(reads)
    expect(b.vault.state.value).toBe(before)
  })

  it('carries the events through storage without BroadcastChannel', async () => {
    stubWindow(false)
    const a = await boot()
    const b = await boot()
    await a.vault.create('correct horse', false)
    await b.vault.load()
    expect(b.vault.state.value).toBe('unlocked')

    a.vault.lock()
    const message = stored.get('aruna.vault')
    expect(JSON.parse(message ?? '{}')).toEqual(expect.objectContaining({ scope: SCOPE, event: 'locked' }))
    dispatch('storage', { key: 'aruna.vault', newValue: message })
    await vi.waitFor(() => expect(b.vault.state.value).toBe('locked'))
  })

  it('reads the vault again when the page wakes', async () => {
    stubWindow(true)
    const { vault } = await boot()
    const reads = readVault.mock.calls.length
    await vault.create('correct horse', false)
    node.heads = []
    const after = readVault.mock.calls.length

    dispatch('focus', {})
    await vi.waitFor(() => expect(vault.state.value).toBe('absent'))
    expect(readVault.mock.calls.length).toBeGreaterThan(Math.max(reads, after))
  })
})

describe('private vault secrets', () => {
  async function nodeData(passphrase: string) {
    expect(node.heads).toHaveLength(1)
    const payload = Crypto.parseVaultPayload(node.heads[0].payload)
    return Crypto.openData(await Crypto.unlockVault(payload, passphrase), payload)
  }

  it('seals them with the passphrase beside the providers and opens them on the next start', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vault.saveProviders([work])

    await vault.upsertSecret({ name: 'Bank PIN', value: 'pin-4711', note: 'card' })

    expect(vault.secrets.value).toEqual([expect.objectContaining({ name: 'Bank PIN', value: 'pin-4711', note: 'card' })])
    expect(node.heads[0].payload).not.toContain('pin-4711')
    const data = await nodeData('correct horse')
    expect(data.providers).toEqual([work])
    expect(data.secrets).toEqual(vault.secrets.value)

    // A provider save keeps the private secrets, and a later start opens both.
    await vault.saveProviders([work, local])
    expect((await nodeData('correct horse')).secrets).toEqual(vault.secrets.value)
    const restarted = await boot()
    expect(restarted.vault.secrets.value).toEqual(vault.secrets.value)
    expect(restarted.vault.providers.value).toEqual([work, local])
  })

  it('opens a vault saved before private secrets with none', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)

    expect(vault.secrets.value).toEqual([])
    expect((await nodeData('correct horse')).secrets).toBeUndefined()
  })

  it('edits one by id and deletes it', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vault.upsertSecret({ name: 'a', value: '1' })
    await vault.upsertSecret({ name: 'b', value: '2' })
    const [first, second] = vault.secrets.value

    await vault.upsertSecret({ id: first!.id, name: 'a', value: '1b' })
    expect(vault.secrets.value.map((entry) => [entry.id, entry.value])).toEqual([[first!.id, '1b'], [second!.id, '2']])

    await vault.deleteSecret(first!.id)
    expect(vault.secrets.value.map((entry) => entry.name)).toEqual(['b'])
    expect((await nodeData('correct horse')).secrets?.map((entry) => entry.name)).toEqual(['b'])
  })

  it('merges the private secrets of two heads by id', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    await vault.upsertSecret({ name: 'shared', value: 'v1' })
    const id = vault.secrets.value[0]!.id
    const first = node.heads[0]
    // Another browser edits the shared one and adds its own, so the holders keep two heads.
    const other = await boot()
    await other.vault.upsertSecret({ id, name: 'shared', value: 'v2' })
    await other.vault.upsertSecret({ name: 'theirs', value: 't' })
    node.heads = [first!, ...node.heads]

    const restarted = await boot()

    expect(restarted.vault.secrets.value.map((entry) => [entry.name, entry.value])).toEqual([['shared', 'v2'], ['theirs', 't']])
    expect(node.heads).toHaveLength(1)
    expect((await nodeData('correct horse')).secrets?.map((entry) => entry.value)).toEqual(['v2', 't'])
  })

  it('keeps the newer save of an entry whatever head it sits in', async () => {
    const { mergeSecrets } = await import('./useUserVault')
    const old = { id: 's1', name: 'a', value: 'old', updatedAt: '2026-12-01T10:00:00.000Z' }
    const fresh = { ...old, value: 'new', updatedAt: '2026-12-01T11:00:00.000Z' }
    const other = { id: 's2', name: 'b', value: 'b', updatedAt: '2026-12-01T09:00:00.000Z' }

    expect(mergeSecrets([old], [fresh, other])).toEqual([fresh, other])
    expect(mergeSecrets([fresh], [old])).toEqual([fresh])
  })

  it('refuses a save over 64 KiB before sending it', async () => {
    const { vault } = await boot()
    await vault.create('correct horse', false)
    const saves = saveVault.mock.calls.length
    expect(vault.maxPayloadBytes).toBe(64 * 1024)
    const size = vault.payloadBytes.value
    expect(size).toBeGreaterThan(0)

    await expect(vault.upsertSecret({ name: 'big', value: 'x'.repeat(60 * 1024) })).rejects.toThrow('The vault is full.')

    expect(saveVault.mock.calls.length).toBe(saves)
    expect(vault.secrets.value).toEqual([])
    expect(vault.payloadBytes.value).toBe(size)
    await vault.upsertSecret({ name: 'small', value: 'x'.repeat(1024) })
    expect(vault.payloadBytes.value).toBeGreaterThan(size + 1024)
    expect(vault.payloadBytes.value).toBe(new TextEncoder().encode(node.heads[0]!.payload).length)
  })

  it('drops them from memory on lock and on a session change, and opens them again on unlock', async () => {
    const { vault, state } = await boot()
    await vault.create('correct horse', false)
    await vault.upsertSecret({ name: 'a', value: '1' })

    vault.lock()
    expect(vault.secrets.value).toEqual([])
    await expect(vault.upsertSecret({ name: 'b', value: '2' })).rejects.toThrow('Unlock your provider keys first.')

    await vault.unlock('correct horse')
    expect(vault.secrets.value.map((entry) => entry.value)).toEqual(['1'])

    state.sessionEpoch.value += 1
    expect(vault.secrets.value).toEqual([])
    expect(vault.payloadBytes.value).toBe(0)
  })
})
