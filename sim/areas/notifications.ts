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
import { realmSendsEmail } from '../admin/settings'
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
  'GET /system/notifications/email': (context) =>
    json(emailOptIns(context.state).get(signedIn(context).id) ?? refuse(404, 'The caller receives no notification emails')),
  'PUT /system/notifications/email': setEmail,
  'DELETE /system/notifications/email': (context) => {
    emailOptIns(context.state).delete(signedIn(context).id)
    context.state.changed()
    return new Response(null, { status: 204 })
  },
  'GET /system/notifications/webhook': (context) => {
    const hook = webhooks(context.state).get(signedIn(context).id) ?? refuse(404, 'The caller has no webhook')
    const { secret: _secret, ...stored } = hook
    return json(stored)
  },
  'PUT /system/notifications/webhook': setWebhook,
  'DELETE /system/notifications/webhook': (context) => {
    webhooks(context.state).delete(signedIn(context).id)
    context.state.changed()
    return new Response(null, { status: 204 })
  },
  'DELETE /system/notifications/watches/{id}': (context) => {
    const person = signedIn(context)
    const watch = context.state.watches.get(context.params.id!)
    if (!watch || watch.userId !== person.id) refuse(404, 'Not found')
    context.state.watches.delete(watch.id)
    return new Response(null, { status: 204 })
  },
}

const EMAIL_CATEGORIES = ['group.membership', 'share.upload', 'bucket.encryption']

interface EmailOptIn {
  categories: string[]
  created_at_ms: number
}

// The address stays sealed on the node, so only the categories and the time are kept and shown.
function emailOptIns(state: SimState): Map<string, EmailOptIn> {
  return state.area('notification-emails', () => new Map<string, EmailOptIn>())
}

// An opt-in needs the realm email profile; removing the profile later keeps the opt-ins.
async function setEmail(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<{ address?: string; categories?: string[] }>(context)
  if (!body.categories?.length || body.categories.some((category) => !EMAIL_CATEGORIES.includes(category))) refuse(400, 'No category, or an unknown one')
  // The node compares the trimmed, lowercase address with the verified one.
  const normal = (address: string | undefined) => (address ?? '').trim().toLowerCase()
  if (!body.address || normal(body.address) !== normal(person.email)) refuse(400, "The address is not the caller's verified address")
  if (!realmSendsEmail(context.state)) refuse(409, 'The realm sends no email.')
  const opt: EmailOptIn = { categories: [...new Set(body.categories!)].sort(), created_at_ms: context.state.now() }
  emailOptIns(context.state).set(person.id, opt)
  context.state.changed()
  return json(opt)
}

interface Webhook {
  subscription_id: string
  url: string
  event: string
  created_at_ms: number
  secret: string
}

function webhooks(state: SimState): Map<string, Webhook> {
  return state.area('notification-webhooks', () => new Map<string, Webhook>())
}

// The subscription is stored; deliveries would leave the realm, and the simulation sends none.
async function setWebhook(context: Context): Promise<Response> {
  const person = signedIn(context)
  const { url } = await readJson<{ url?: string }>(context)
  let parsed: URL | null = null
  try {
    parsed = new URL(url ?? '')
  } catch {
    parsed = null
  }
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || new TextEncoder().encode(url ?? '').length > 2048) refuse(400, 'Not an http or https URL, a URL with credentials, or longer than 2048 bytes')
  const hook: Webhook = { subscription_id: context.state.nextId('webhook'), url: url!, event: 'share.upload', created_at_ms: context.state.now(), secret: [...context.state.secret(32, 'webhook')].map((char) => char.charCodeAt(0).toString(16).padStart(2, '0')).join('').slice(0, 64) }
  webhooks(context.state).set(person.id, hook)
  context.state.changed()
  return json(hook)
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
