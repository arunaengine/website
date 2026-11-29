// The person's pins of the Catalog, kept in the account's attribute `ui.workbench.pins` as a comma list
// of item keys. A save reads the account first and applies only this tab's own pins and unpins, so a
// change from another tab stays. One save after another, bound to the session; a failed one waits.
import { computed, effectScope, shallowRef, watch, type ComputedRef } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { request } from '@/composables/aruna/state'
import type { UserInfoResponse } from '@/lib/api'
import { errorMessage, formatBytes } from '@/lib/utils'
import { VALUE_LIMIT } from './layouts'

export const PINS_KEY = 'ui.workbench.pins'
/** The most attributes the node keeps for one account. */
const ATTRIBUTE_LIMIT = 128

/** Where the last save stands. Only `saving` and `saved` mean the account holds what shows. */
export type PinsState = { state: 'idle' | 'saving' | 'saved' } | { state: 'failed' | 'too-large'; message: string }

// A key may hold a comma (an object key of a notebook); a comma and a percent sign are escaped.
const escapeKey = (key: string) => key.replace(/%/g, '%25').replace(/,/g, '%2C')
const unescapeKey = (key: string) => key.replace(/%2C/gi, ',').replace(/%25/g, '%')

/** The keys of a stored value, in their order, without blanks or repeats. */
export function readPins(value: string | undefined): string[] {
  const keys = (value ?? '').split(',').map((part) => unescapeKey(part.trim())).filter(Boolean)
  return [...new Set(keys)]
}

export function writePins(keys: readonly string[]): string {
  return keys.map(escapeKey).join(',')
}

/** The stored keys with this tab's changes applied: a pin goes first, an unpin leaves. */
export function applyChanges(base: readonly string[], changes: ReadonlyMap<string, boolean>): string[] {
  const added = [...changes].filter(([key, on]) => on && !base.includes(key)).map(([key]) => key).reverse()
  return [...added, ...base.filter((key) => changes.get(key) !== false)]
}

const bytes = (text: string) => new TextEncoder().encode(text).length

const base = shallowRef<string[] | null>(null)
const status = shallowRef<PinsState>({ state: 'idle' })
// This tab's pins (true) and unpins (false) that the account does not hold yet, in the order made.
const changes = shallowRef(new Map<string, boolean>())
let saveQueue: Promise<unknown> = Promise.resolve()
let installed = false

function install() {
  if (installed) return
  installed = true
  effectScope(true).run(() => {
    const { sessionEpoch, userInfo } = useAruna()
    let session = ''
    watch(
      [sessionEpoch, () => userInfo.value?.user.user_id, () => userInfo.value?.user.attributes],
      ([epoch, userId, attributes]) => {
        if (`${epoch} ${userId ?? ''}` !== session) {
          session = `${epoch} ${userId ?? ''}`
          base.value = null
          changes.value = new Map()
          status.value = { state: 'idle' }
        }
        if (userId && attributes) base.value = readPins(attributes[PINS_KEY])
      },
      { immediate: true },
    )
  })
}

/** The person's pins; one state serves the whole app. */
export function usePins() {
  install()
  const { sessionEpoch, userInfo } = useAruna()
  const pins: ComputedRef<string[]> = computed(() => applyChanges(base.value ?? [], changes.value))

  async function saveNow(epoch: number) {
    const sent = new Map(changes.value)
    if (epoch !== sessionEpoch.value || !sent.size) return
    status.value = { state: 'saving' }
    try {
      const me = await request<UserInfoResponse>('/access/users/me')
      if (epoch !== sessionEpoch.value) return
      const account = me.user.attributes
      const next = applyChanges(readPins(account[PINS_KEY]), sent)
      const value = writePins(next)
      if (bytes(value) > VALUE_LIMIT) {
        status.value = { state: 'too-large', message: `Your pins need ${formatBytes(bytes(value))} of ${formatBytes(VALUE_LIMIT)}. Unpin something to save them.` }
        return
      }
      if (account[PINS_KEY] === undefined && next.length && Object.keys(account).length >= ATTRIBUTE_LIMIT) {
        status.value = { state: 'failed', message: 'Your account holds as many settings as it can, so your pins could not be saved.' }
        return
      }
      const body = next.length ? { set_attributes: { [PINS_KEY]: value } } : { remove_attributes: [PINS_KEY] }
      const updated = await request<UserInfoResponse>('/access/users/me', { method: 'PATCH', body: JSON.stringify(body) })
      if (epoch !== sessionEpoch.value) return
      const left = new Map(changes.value)
      for (const [key, on] of sent) if (left.get(key) === on) left.delete(key)
      changes.value = left
      userInfo.value = updated
      status.value = { state: 'saved' }
      if (left.size) void save()
    } catch (err) {
      if (epoch !== sessionEpoch.value) return
      status.value = { state: 'failed', message: `Your pins could not be saved: ${errorMessage(err).replace(/\.?$/, '.')} They show here as you set them.` }
    }
  }

  /** Saves this tab's changes after any save that runs. A failed save is sent again only from here. */
  function save(): Promise<void> {
    const epoch = sessionEpoch.value
    const run = saveQueue.then(() => saveNow(epoch))
    saveQueue = run.catch(() => undefined)
    return run
  }

  /** Pins or unpins one item. A pin that would pass the node's limit is not made and says so. */
  function toggle(key: string) {
    if (base.value === null) return
    const on = !pins.value.includes(key)
    const next = new Map(changes.value)
    next.delete(key)
    if (on !== (base.value ?? []).includes(key)) next.set(key, on)
    const value = writePins(applyChanges(base.value, next))
    if (on && bytes(value) > VALUE_LIMIT) {
      status.value = { state: 'too-large', message: `Your pins would need ${formatBytes(bytes(value))} of ${formatBytes(VALUE_LIMIT)}. Unpin something first.` }
      return
    }
    changes.value = next
    if (status.value.state === 'failed') return
    void save()
  }

  /** Reads the account again, as when the page comes back to the front, unless a save waits. */
  async function refresh() {
    const epoch = sessionEpoch.value
    if (changes.value.size || status.value.state === 'saving') return
    try {
      const me = await request<UserInfoResponse>('/access/users/me')
      if (epoch !== sessionEpoch.value || changes.value.size) return
      base.value = readPins(me.user.attributes[PINS_KEY])
    } catch {
      // The next save reads the account again and says what went wrong.
    }
  }

  return {
    pins,
    ready: computed(() => base.value !== null),
    status: computed(() => status.value),
    isPinned: (key: string) => pins.value.includes(key),
    toggle,
    save,
    refresh,
  }
}
