// Portal-wide change signals. A change made in one view, by the assistant or in another tab of
// the same account and API base tells every live list of that topic to read again. Signals carry
// no data, so a list always reads the node itself.
import { getCurrentScope, onScopeDispose, reactive, readonly } from 'vue'
import { apiBaseUrl, userInfo } from './aruna/state'

export const PORTAL_EVENT_TOPICS = [
  'vault',
  'providers',
  'datasets',
  'profiles',
  'buckets',
  'objects',
  'usage',
  'runs',
  'workflows',
  'automations',
  'notebooks',
  'applets',
  'secrets',
  'workbench',
] as const

export type PortalEventTopic = (typeof PORTAL_EVENT_TOPICS)[number]
export type PortalEventDetail = Record<string, unknown>
/** `peer` is true for a signal another tab sent. */
export type PortalEventHandler = (topics: PortalEventTopic[], detail?: PortalEventDetail, peer?: boolean) => void

/** How long a list waits for the next signal of a busy stretch before it reads once. */
export const PORTAL_EVENT_DELAY_MS = 300

const CHANNEL_NAME = 'aruna.portal'
const STORAGE_KEY = 'aruna.portalEvent'

interface PortalMessage {
  scope: string
  sender: string
  sequence: number
  topics: PortalEventTopic[]
  detail?: PortalEventDetail
}

interface Listener {
  topics: Set<PortalEventTopic>
  handler: PortalEventHandler
}

const revisions = reactive(
  Object.fromEntries(PORTAL_EVENT_TOPICS.map((topic) => [topic, 0])) as Record<PortalEventTopic, number>,
)
const listeners = new Set<Listener>()
const sender = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID()
  : `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
let sequence = 0
let channel: BroadcastChannel | null = null
let connected = false

/** The account a signal belongs to; a tab of another user or API base ignores it. */
function scopeKey(): string {
  return `${apiBaseUrl.value}\u0000${userInfo.value?.user.user_id ?? ''}`
}

function knownTopics(value: unknown): PortalEventTopic[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((topic): topic is PortalEventTopic => (PORTAL_EVENT_TOPICS as readonly unknown[]).includes(topic)))]
}

function isDetail(value: unknown): value is PortalEventDetail {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function deliver(topics: PortalEventTopic[], detail: PortalEventDetail | undefined, peer: boolean) {
  for (const topic of topics) revisions[topic]++
  for (const listener of [...listeners]) {
    const hit = topics.filter((topic) => listener.topics.has(topic))
    if (!hit.length) continue
    try {
      listener.handler(hit, detail, peer)
    } catch {
      // One failing list never keeps the others from reading again.
    }
  }
}

function receive(data: unknown) {
  if (!isDetail(data)) return
  const message = data as Partial<PortalMessage>
  if (message.sender === sender || message.scope !== scopeKey()) return
  const topics = knownTopics(message.topics)
  if (topics.length) deliver(topics, isDetail(message.detail) ? message.detail : undefined, true)
}

function connect() {
  if (connected) return
  if (typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME)
      channel.onmessage = (event: MessageEvent) => receive(event.data)
      connected = true
      return
    } catch {
      channel = null
    }
  }
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
  connected = true
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return
    try {
      receive(JSON.parse(event.newValue))
    } catch {
      // A value some other code wrote under the key is not a signal.
    }
  })
}

/** Tells this tab and the other tabs of the same account that `topics` changed. */
export function emitPortalEvent(topics: PortalEventTopic | PortalEventTopic[], detail?: PortalEventDetail) {
  const list = knownTopics(Array.isArray(topics) ? topics : [topics])
  if (!list.length) return
  connect()
  deliver(list, detail, false)
  const message: PortalMessage = { scope: scopeKey(), sender, sequence: ++sequence, topics: list, ...(detail ? { detail } : {}) }
  try {
    if (channel) channel.postMessage(message)
    else if (typeof window !== 'undefined') window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(message))
  } catch {
    // A detail the browser cannot copy or a full storage keeps the signal in this tab only.
  }
}

/** Calls `handler` on every signal of `topics` until the calling scope or the returned stop ends it.
 * With `delay`, the signals of a busy stretch come as one call once `delay` ms pass without another. */
export function onPortalEvent(
  topics: PortalEventTopic | PortalEventTopic[],
  handler: PortalEventHandler,
  options: { delay?: number } = {},
): () => void {
  connect()
  let timer: ReturnType<typeof setTimeout> | null = null
  let held = new Set<PortalEventTopic>()
  const coalesced: PortalEventHandler = (hit) => {
    for (const topic of hit) held.add(topic)
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      const all = [...held]
      held = new Set()
      try {
        handler(all)
      } catch {
        // As with an immediate call, a failing list stays on its own.
      }
    }, options.delay)
  }
  const listener: Listener = { topics: new Set(Array.isArray(topics) ? topics : [topics]), handler: options.delay ? coalesced : handler }
  listeners.add(listener)
  const stop = () => {
    listeners.delete(listener)
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  if (getCurrentScope()) onScopeDispose(stop)
  return stop
}

export function usePortalEvents() {
  connect()
  return { revisions: readonly(revisions), emit: emitPortalEvent, on: onPortalEvent }
}
