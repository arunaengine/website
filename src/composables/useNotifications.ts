import { computed, ref, watch } from 'vue'
import {
  ApiError,
  apiRequest,
  apiUrl,
  type ApiNotification,
  type ApiRequestOptions,
  type MarkReadRequest,
  type MarkReadResponse,
  type NotificationListResponse,
  type NotificationStateResponse,
  type UnreadCountResponse,
} from '@/lib/api'
import { useAruna } from '@/composables/useAruna'
import { reportGlobalError } from '@/composables/useGlobalErrors'
import { readSseFrames, type SseFrame } from '@/lib/sse'
import { errorMessage } from '@/lib/utils'

const STREAM_RETRY_MS = 3_000
const PAGE_SIZE = 20

const { apiBaseUrl, authToken, currentUser, sessionEpoch } = useAruna()

// An answer belongs to the session and account that asked; one for an earlier one is dropped.
function bound(): () => boolean {
  const epoch = sessionEpoch.value
  const user = currentUser.value?.id
  return () => epoch === sessionEpoch.value && user === currentUser.value?.id
}

// false once the backend answered 404/405: endpoints not deployed; bell hidden.
const supported = ref(true)
// true once the backend answered 403, e.g. a path-restricted token; bell hidden.
const forbidden = ref(false)
const unreadCount = ref(0)
const unreadCapped = ref(false)
const items = ref<ApiNotification[]>([])
const nextCursor = ref<string | null>(null)
const listLoaded = ref(false)
const listLoading = ref(false)
const loadingMore = ref(false)
const listError = ref<string | null>(null)
// A failed next page keeps the rows read so far; the bell offers a retry beside its pager.
const moreError = ref<string | null>(null)
// Each reload of the first page or session switch starts a new list; a next page asked for an
// older list is dropped, so it never joins rows past a boundary that moved.
let listGeneration = 0
const dashboardRevision = ref(0)
// In-flight mark-read requests. Concurrent markRead calls are allowed (rows can
// be marked back-to-back within a network RTT); `marking` stays truthy while any
// request is pending so the "Mark all read" header button remains disabled.
const markingCount = ref(0)
const marking = computed(() => markingCount.value > 0)

const available = computed(() => supported.value && !forbidden.value && Boolean(currentUser.value))
// Badge text, at most 99+; a capped count is a lower bound, which can be small too.
const unreadDisplay = computed(() => {
  if (!unreadCount.value) return ''
  return unreadCount.value > 99 ? '99+' : `${unreadCount.value}${unreadCapped.value ? '+' : ''}`
})

function request<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  return apiRequest<T>(path, options, { baseUrl: apiBaseUrl.value, token: authToken.value })
}

// 404/405 = endpoints absent (older backend); 403 = this token may not read
// notifications. Both permanently hide the bell for the current session/token.
function noteUnavailable(err: unknown): boolean {
  if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
    supported.value = false
    return true
  }
  if (err instanceof ApiError && err.status === 403) {
    forbidden.value = true
    return true
  }
  return false
}

async function fetchUnread(): Promise<void> {
  if (!currentUser.value || !supported.value || forbidden.value) return
  const current = bound()
  try {
    const res = await request<UnreadCountResponse>('/system/notifications/unread')
    if (!current()) return
    unreadCount.value = res.count
    unreadCapped.value = res.capped
  } catch (err) {
    // Transient failures (502/503/network) keep the last known count silently;
    // a background poll must never surface an error banner.
    if (current()) noteUnavailable(err)
  }
}

async function loadNotifications(): Promise<void> {
  if (!available.value || listLoading.value) return
  const current = bound()
  listGeneration++
  listLoading.value = true
  loadingMore.value = false
  listError.value = null
  moreError.value = null
  try {
    const page = await request<NotificationListResponse>('/system/notifications', {
      query: { limit: PAGE_SIZE },
    })
    if (!current()) return
    items.value = page.notifications
    nextCursor.value = page.next_cursor ?? null
    listLoaded.value = true
  } catch (err) {
    if (current() && !noteUnavailable(err)) listError.value = errorMessage(err)
  } finally {
    if (current()) listLoading.value = false
  }
}

async function loadMore(): Promise<void> {
  if (!available.value || !nextCursor.value || loadingMore.value) return
  const session = bound()
  const generation = listGeneration
  const cursor = nextCursor.value
  const current = () => session() && generation === listGeneration
  loadingMore.value = true
  moreError.value = null
  try {
    const page = await request<NotificationListResponse>('/system/notifications', {
      query: { limit: PAGE_SIZE, cursor },
    })
    if (!current() || cursor !== nextCursor.value) return
    const known = new Set(items.value.map((n) => n.id))
    items.value = [...items.value, ...page.notifications.filter((n) => !known.has(n.id))]
    nextCursor.value = page.next_cursor ?? null
  } catch (err) {
    if (current() && !noteUnavailable(err)) moreError.value = errorMessage(err)
  } finally {
    if (current()) loadingMore.value = false
  }
}

interface MarkSnapshot {
  count: number
  capped: boolean
}

function snapshot(): MarkSnapshot {
  return { count: unreadCount.value, capped: unreadCapped.value }
}

function restore(s: MarkSnapshot) {
  unreadCount.value = s.count
  unreadCapped.value = s.capped
}

// Optimistic: flip read flags and decrement the badge immediately, roll back on
// failure, and reconcile with a background fetchUnread on success (the server count
// is a capped lower bound, so local arithmetic drifts once capped was true).
// Ids outside the loaded pages are sent too.
async function markRead(ids: string[]): Promise<void> {
  const read = new Set(items.value.filter((n) => n.read).map((n) => n.id))
  const targets = [...new Set(ids)].filter((id) => !read.has(id))
  if (!targets.length) return
  const before = snapshot()
  const targetSet = new Set(targets)
  items.value = items.value.map((n) => (targetSet.has(n.id) ? { ...n, read: true } : n))
  unreadCount.value = Math.max(0, unreadCount.value - targets.length)
  const current = bound()
  markingCount.value++
  try {
    const body: MarkReadRequest = { ids: targets }
    await request<MarkReadResponse>('/system/notifications/read', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    if (current()) void fetchUnread()
  } catch (err) {
    if (!current()) return
    // Roll back only the ids this call flipped, so a concurrent mark or a page
    // appended by loadMore/loadNotifications while this request was in flight
    // survives (a whole-array restore would clobber it).
    items.value = items.value.map((n) => (targetSet.has(n.id) && n.read ? { ...n, read: false } : n))
    restore(before)
    if (!noteUnavailable(err)) reportGlobalError(`Could not mark notification read: ${errorMessage(err)}`)
  } finally {
    if (current()) markingCount.value--
  }
}

// Mark everything read via the inclusive up_to_ms sweep. Uses the newest loaded
// record's timestamp as a floor so client-clock skew cannot miss loaded rows.
async function markAllRead(): Promise<void> {
  if (marking.value) return
  const before = snapshot()
  const wasUnread = new Set(items.value.filter((n) => !n.read).map((n) => n.id))
  const newestLoadedMs = items.value[0]?.created_at_ms ?? 0
  const upTo = Math.max(Date.now(), newestLoadedMs)
  items.value = items.value.map((n) => (n.read ? n : { ...n, read: true }))
  unreadCount.value = 0
  unreadCapped.value = false
  const current = bound()
  markingCount.value++
  try {
    const body: MarkReadRequest = { ids: [], up_to_ms: upTo }
    await request<MarkReadResponse>('/system/notifications/read', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    if (current()) void fetchUnread()
  } catch (err) {
    if (!current()) return
    // Un-flag only the rows this sweep marked read; leaves rows a concurrent
    // markRead flipped (and any page loaded meanwhile) intact.
    items.value = items.value.map((n) => (wasUnread.has(n.id) ? { ...n, read: false } : n))
    restore(before)
    if (!noteUnavailable(err)) reportGlobalError(`Could not mark notifications read: ${errorMessage(err)}`)
  } finally {
    if (current()) markingCount.value--
  }
}

let streamAbort: AbortController | undefined
let streamRetry: number | undefined
let streamGeneration = 0
let lastStateEpoch: string | undefined
let lastStateRevision: number | undefined

function applyStateEvent(data: string) {
  try {
    const payload = JSON.parse(data) as NotificationStateResponse
    if (
      typeof payload.epoch !== 'string' ||
      !Number.isSafeInteger(payload.revision) ||
      payload.revision < 0 ||
      !Number.isSafeInteger(payload.unread?.count) ||
      payload.unread.count < 0 ||
      typeof payload.unread.capped !== 'boolean'
    ) {
      return
    }
    const previousCount = unreadCount.value
    const previousCapped = unreadCapped.value
    const unreadChanged = previousCount !== payload.unread.count || previousCapped !== payload.unread.capped
    const revisionChanged =
      lastStateEpoch !== undefined &&
      lastStateRevision !== undefined &&
      (lastStateEpoch !== payload.epoch || lastStateRevision !== payload.revision)
    unreadCount.value = payload.unread.count
    unreadCapped.value = payload.unread.capped
    lastStateEpoch = payload.epoch
    lastStateRevision = payload.revision
    if (revisionChanged) dashboardRevision.value++
    // Fewer unread means rows were read, so the loaded pages stay and only their flags change.
    const onlyRead = payload.unread.count < previousCount && !(payload.unread.capped && !previousCapped)
    if (onlyRead && payload.unread.count === 0 && !payload.unread.capped) {
      items.value = items.value.map((n) => (n.read ? n : { ...n, read: true }))
    }
    if (listLoaded.value && unreadChanged && !onlyRead) void loadNotifications()
  } catch {
    // Ignore malformed frames; the next valid state reconciles the client.
  }
}

function applyStreamFrame(frame: SseFrame) {
  if (frame.event === 'state') applyStateEvent(frame.data)
}

function readStream(response: Response) {
  return readSseFrames(response.body, applyStreamFrame)
}

function stopStream() {
  streamGeneration++
  streamAbort?.abort()
  streamAbort = undefined
  if (streamRetry !== undefined) window.clearTimeout(streamRetry)
  streamRetry = undefined
}

async function connectStream(generation: number) {
  if (!currentUser.value || !authToken.value || document.hidden || generation !== streamGeneration) return
  const controller = new AbortController()
  streamAbort = controller
  try {
    const response = await fetch(apiUrl('/system/notifications/stream', {}, { baseUrl: apiBaseUrl.value }), {
      headers: {
        Accept: 'text/event-stream',
        Authorization: `Bearer ${authToken.value}`,
      },
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) throw new ApiError(response.status, `${response.status} ${response.statusText}`)
    await readStream(response)
  } catch (err) {
    if (controller.signal.aborted || generation !== streamGeneration) return
    if (err instanceof ApiError && err.status === 401) {
      forbidden.value = true
      return
    }
    if (noteUnavailable(err)) return
  } finally {
    if (streamAbort === controller) streamAbort = undefined
  }
  if (generation === streamGeneration && currentUser.value && !document.hidden) {
    streamRetry = window.setTimeout(() => void connectStream(generation), STREAM_RETRY_MS)
  }
}

function restartStream() {
  stopStream()
  if (!currentUser.value || !authToken.value || !supported.value || forbidden.value || document.hidden) return
  void connectStream(streamGeneration)
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  // Sign-in/out lifecycle: re-probe availability for a fresh identity, clear
  // state when signed out, and use the backend SSE wake stream while signed in.
  // Another account, API base or realm session starts over with nothing of the one before.
  watch(
    () => `${sessionEpoch.value}|${currentUser.value?.id ?? ''}`,
    (userId, previousUserId) => {
      if (userId === previousUserId) return
      supported.value = true
      forbidden.value = false
      listGeneration++
      lastStateEpoch = undefined
      lastStateRevision = undefined
      unreadCount.value = 0
      unreadCapped.value = false
      items.value = []
      nextCursor.value = null
      listLoaded.value = false
      listLoading.value = false
      loadingMore.value = false
      markingCount.value = 0
      listError.value = null
      moreError.value = null
      restartStream()
    },
    { immediate: true },
  )
  watch([authToken, apiBaseUrl], () => {
    supported.value = true
    forbidden.value = false
    restartStream()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopStream()
    else restartStream()
  })
  window.addEventListener('online', restartStream)
  window.addEventListener('offline', stopStream)
}

// Forces a dashboard refetch after a change the notification stream does not
// report, such as a system job that created a dataset.
function bumpDashboard() {
  dashboardRevision.value++
}

export function useNotifications() {
  return {
    available,
    unreadCount,
    unreadCapped,
    unreadDisplay,
    items,
    nextCursor,
    listLoaded,
    listLoading,
    loadingMore,
    listError,
    moreError,
    dashboardRevision,
    bumpDashboard,
    marking,
    fetchUnread,
    loadNotifications,
    loadMore,
    markRead,
    markAllRead,
  }
}
