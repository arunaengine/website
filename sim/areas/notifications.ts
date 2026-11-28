// Notifications, their unread count, watches and the server-sent state stream.
import type {
  ApiNotification,
  ApiWatch,
  CreateWatchRequest,
  MarkReadRequest,
  MarkReadResponse,
  NotificationListResponse,
  NotificationStateResponse,
  UnreadCountResponse,
  WatchListResponse,
} from '../../src/lib/api'
import { paging, readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { SimNotification, SimState } from '../state'
import type { Person } from '../world'

const UNREAD_CAP = 100
const KEEP_ALIVE_MS = 15_000

export const notificationRoutes: Record<string, Handler> = {
  'GET /system/notifications': listNotifications,
  'GET /system/notifications/unread': (context) => json(unread(context.state, signedIn(context))),
  'POST /system/notifications/read': markRead,
  'GET /system/notifications/stream': stateStream,
  'GET /system/notifications/watches': (context) => {
    const person = signedIn(context)
    return json({ watches: watchesOf(context.state, person) } satisfies WatchListResponse)
  },
  'POST /system/notifications/watches': async (context) => {
    const person = signedIn(context)
    const body = await readJson<CreateWatchRequest>(context)
    if (!body.path_prefix || !body.events?.length) refuse(400, 'Bad request')
    const watch: ApiWatch = { id: context.state.nextId('watch'), path_prefix: body.path_prefix, events: body.events, created_at_ms: context.state.now(), authorized: true }
    context.state.watches.set(watch.id, { ...watch, userId: person.id })
    return json(watch, 201)
  },
  'DELETE /system/notifications/watches/{id}': (context) => {
    const person = signedIn(context)
    const watch = context.state.watches.get(context.params.id!)
    if (!watch || watch.userId !== person.id) refuse(404, 'Not found')
    context.state.watches.delete(watch.id)
    return new Response(null, { status: 204 })
  },
}

function watchesOf(state: SimState, person: Person): ApiWatch[] {
  return [...state.watches.values()].filter((watch) => watch.userId === person.id).map(({ userId: _user, ...watch }) => watch)
}

function own(state: SimState, person: Person): SimNotification[] {
  return state.notifications.filter((entry) => entry.userId === person.id)
}

function unread(state: SimState, person: Person): UnreadCountResponse {
  const count = own(state, person).filter((entry) => !entry.read).length
  return { count: Math.min(count, UNREAD_CAP), capped: count > UNREAD_CAP }
}

function apiNotification(state: SimState, entry: SimNotification): ApiNotification {
  return {
    id: entry.id,
    category: entry.category,
    kind: entry.kind,
    class: 'direct',
    created_at_ms: entry.createdAtMs,
    read: entry.read,
    realm_id: state.world.realmId,
    ...(entry.groupId ? { group_id: entry.groupId } : {}),
    ...(entry.bucket ? { bucket: entry.bucket } : {}),
    ...(entry.key ? { key: entry.key } : {}),
    ...(entry.actorUserId ? { actor_user_id: entry.actorUserId } : {}),
  }
}

function listNotifications(context: Context): Response {
  const person = signedIn(context)
  const { limit, offset } = paging(context.url, 20, 100)
  const all = own(context.state, person)
  const page = all.slice(offset, offset + limit)
  const next = offset + limit < all.length ? String(offset + limit) : undefined
  return json({ notifications: page.map((entry) => apiNotification(context.state, entry)), ...(next ? { next_cursor: next } : {}) } satisfies NotificationListResponse)
}

async function markRead(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<MarkReadRequest>(context)
  const ids = new Set(body.ids ?? [])
  let marked = 0
  for (const entry of own(context.state, person)) {
    const hit = ids.has(entry.id) || (body.up_to_ms !== undefined && entry.createdAtMs <= body.up_to_ms)
    if (hit && !entry.read) {
      entry.read = true
      marked++
    }
  }
  if (marked) context.state.changed()
  return json({ marked } satisfies MarkReadResponse)
}

// The stream sends the state at once and again whenever it changes; comments keep it open.
function stateStream(context: Context): Response {
  const person = signedIn(context)
  const { state } = context
  const encoder = new TextEncoder()
  let sent = -1
  const frame = (): Uint8Array => {
    sent = state.revision
    const payload: NotificationStateResponse = { epoch: `sim-${state.seed}`, revision: state.revision, unread: unread(state, person) }
    return encoder.encode(`event: state\ndata: ${JSON.stringify(payload)}\n\n`)
  }
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(frame()),
    pull: async (controller) => {
      await state.waitForChange(sent, KEEP_ALIVE_MS)
      controller.enqueue(state.revision !== sent ? frame() : encoder.encode(': keep-alive\n\n'))
    },
  })
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' } })
}
