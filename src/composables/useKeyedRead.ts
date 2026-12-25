// One read of a locked bucket with the caller's scoped key, and what it waits for: the personal
// vault, a key from a key holder, or a copy still being prepared. Waits resume on their own.
import { getCurrentScope, onScopeDispose, ref, watch } from 'vue'
import { ApiError } from '@/lib/api'
import {
  ReadWaitError,
  fetchEnvelope,
  ownGrants,
  readWithGrant,
  requestKey,
  usableGrant,
  type KeyedTarget,
  type ReadWait,
} from '@/lib/vault/keyedRead'
import { closeKeyWorker } from '@/lib/vault/keyWorker'
import { authToken, sessionEpoch, userInfo } from './aruna/state'
import { localNodeId, nodeApiBaseReady } from './s3/endpoints'
import { useS3 } from './useS3'
import { useUserVault } from './useUserVault'

export const POLL_MS = 15_000

/** A newer read, a cancel or a session change ended this one. */
export class ReadEndedError extends Error {
  constructor() {
    super('The read was canceled.')
    this.name = 'ReadEndedError'
  }
}

/** A file to read; an absent node is the connected one, an absent version the current one. */
export interface KeyedObject {
  bucket: string
  key: string
  nodeId?: string | null
  versionId?: string | null
}

export function useKeyedRead() {
  const vault = useUserVault()
  // Taken at the start, so a view with a storage session of its own reads through that one.
  const s3 = useS3()
  /** What the current read waits for; `vault` and `setup` ask the user to open or create their vault. */
  const wait = ref<ReadWait | 'vault' | 'setup' | null>(null)
  /** Files of this view whose read waits for a key, as `bucket` and `key` joined by a zero byte. */
  const pending = ref(new Set<string>())
  let run = 0
  let wake: (() => void) | null = null
  let abort: AbortController | null = null
  /** The current read opens an object key or downloads with it. */
  let opening = false

  function cancel() {
    run += 1
    wait.value = null
    abort?.abort()
    abort = null
    // An object key the ended read still opens ends with the worker.
    if (opening) closeKeyWorker()
    opening = false
    wake?.()
  }
  if (getCurrentScope()) onScopeDispose(cancel)

  /** Waits until `ready` holds or `ms` pass; a cancel ends the wait at once. */
  function until(ready: () => boolean, ms?: number): Promise<void> {
    return new Promise((resolve) => {
      const stop = watch(ready, (now) => now && finish())
      const timer = ms === undefined ? undefined : setTimeout(finish, ms)
      function finish() {
        stop()
        clearTimeout(timer)
        wake = null
        resolve()
      }
      wake = finish
      if (ready()) finish()
    })
  }

  function unmark(file: string) {
    if (!pending.value.has(file)) return
    pending.value.delete(file)
    pending.value = new Set(pending.value)
  }

  /** Starts a read; a newer read, a cancel or a session change ends it. */
  function begin() {
    cancel()
    const mine = run
    const epoch = sessionEpoch.value
    return { mine, ended: () => mine !== run || epoch !== sessionEpoch.value }
  }

  /** The pinned version's bytes; throws `ReadEndedError` once a newer read or a cancel took over. */
  function read(target: KeyedTarget): Promise<Blob> {
    return readFor(begin(), target)
  }

  async function readFor({ mine, ended }: ReturnType<typeof begin>, target: KeyedTarget): Promise<Blob> {
    const check = () => {
      if (ended()) throw new ReadEndedError()
    }
    const file = `${target.bucket}\u0000${target.key}`
    try {
      const envelope = await fetchEnvelope(target)
      check()
      let grant = usableGrant(await ownGrants(target), envelope, target.key)
      check()
      if (!grant) {
        if (!vault.loaded.value) await vault.load()
        check()
        if (vault.state.value === 'absent') {
          // A grant is sealed to a published vault key; the request is made once one exists.
          wait.value = 'setup'
          await until(() => ended() || (vault.state.value === 'unlocked' && !vault.recoveryCode.value))
          check()
          await vault.checkKey()
          check()
        }
        grant = await requestKey(target)
        check()
      }
      while (!grant || !usableGrant([grant], envelope, target.key)) {
        wait.value = 'pending'
        pending.value = new Set(pending.value).add(file)
        await until(ended, POLL_MS)
        check()
        try {
          // Repeating the request lets an unlocked node issue it and renews a stale one.
          const issued = await requestKey(target)
          check()
          grant = usableGrant([...(issued ? [issued] : []), ...(await ownGrants(target))], envelope, target.key)
          check()
        } catch (cause) {
          check()
          // A refusal is final; a network or server failure waits for the next interval.
          if (cause instanceof ApiError && cause.status < 500 && cause.status !== 429) throw cause
        }
      }
      unmark(file)
      if (!vault.loaded.value) await vault.load()
      check()
      if (vault.state.value !== 'unlocked') {
        wait.value = 'vault'
        await until(() => ended() || vault.state.value === 'unlocked')
        check()
      }
      wait.value = null
      const userId = userInfo.value?.user.user_id
      if (!userId) throw new ReadEndedError()
      const open = vault.whileUnlocked()
      const guard = () => {
        check()
        if (!open()) throw new Error('Your personal vault closed during the read.')
      }
      const controller = new AbortController()
      abort = controller
      opening = true
      try {
        const blob = await readWithGrant(target, envelope, grant, userId, vault, guard, controller.signal)
        check()
        return blob
      } finally {
        if (mine === run) {
          opening = false
          abort = null
        }
      }
    } catch (cause) {
      unmark(file)
      if (!ended() && cause instanceof ReadWaitError) wait.value = cause.wait
      else if (!ended()) wait.value = null
      throw ended() ? new ReadEndedError() : cause
    }
  }

  /** Reads `object` after resolving its node API and pinned version. */
  async function readObject(object: KeyedObject): Promise<Blob> {
    const action = begin()
    const node = object.nodeId || localNodeId()
    // A cancel ends the wait for the node's address too.
    const waiting = new AbortController()
    abort = waiting
    const baseUrl = node ? await nodeApiBaseReady(node, waiting.signal) : null
    if (action.ended()) throw new ReadEndedError()
    if (!baseUrl) throw new Error('The node publishes no API address.')
    const client = { baseUrl, token: authToken.value }
    let versionId = object.versionId
    try {
      versionId ||= (await s3.headObject(object.bucket, object.key, object.nodeId)).versionId
    } catch (cause) {
      throw action.ended() ? new ReadEndedError() : cause
    }
    if (action.ended()) throw new ReadEndedError()
    if (!versionId) throw new Error('The node named no version for this file.')
    return readFor(action, { bucket: object.bucket, key: object.key, versionId, client })
  }

  /** Saves `object` as `name`; false when the read waits or ended. Other failures are thrown. */
  async function save(object: KeyedObject, name: string): Promise<boolean> {
    try {
      saveBlob(await readObject(object), name)
      return true
    } catch (cause) {
      if (cause instanceof ReadEndedError || cause instanceof ReadWaitError) return false
      throw cause
    }
  }

  return { wait, pending, read, readObject, save, cancel }
}

/** Saves a read file under `name` through a short-lived blob URL. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
