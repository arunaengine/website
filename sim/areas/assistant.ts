// The assistant: a person's providers per node, the realm's central setup and the chats a node keeps.
// No model is reached: the scripted setup answers from `sim/assistant/`, any other as unreachable.
import type { AssistantChatHead, AssistantChatTurn, AssistantModel, AssistantProviderKind } from '../../src/lib/api'
import { completion, SCRIPTED_MODEL } from '../assistant/reply'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import type { Person } from '../world'

// The node's proxy takes any tail path; these are the ones it lets through for some provider kind.
export const PROXY_PATHS = [
  'GET /system/assistant/providers/{id}/proxy/v1/models',
  'GET /system/assistant/providers/{id}/proxy/models',
  'POST /system/assistant/providers/{id}/proxy/v1/messages',
  'POST /system/assistant/providers/{id}/proxy/v1/chat/completions',
  'POST /system/assistant/providers/{id}/proxy/v1/responses',
  'POST /system/assistant/providers/{id}/proxy/responses',
]

export const assistantRoutes: Record<string, Handler> = {
  'GET /system/assistant/providers': (context) => json({ providers: ownProviders(context).map(summary) }),
  'POST /system/assistant/providers': createProvider,
  'PATCH /system/assistant/providers/{id}': patchProvider,
  'DELETE /system/assistant/providers/{id}': deleteProvider,
  'GET /system/assistant/providers/{id}/models': providerModels,
  'POST /system/assistant/providers/{id}/test': testProvider,
  'POST /system/assistant/providers/chatgpt/login': (context) => (signedIn(context), refuse(502, 'ChatGPT login unavailable', 'Bad gateway')),
  'POST /system/assistant/providers/{id}/login/poll': pollLogin,
  'GET /system/assistant/central': readCentral,
  'PUT /system/assistant/central': writeCentral,
  'DELETE /system/assistant/central': deleteCentral,
  'POST /system/assistant/central/test': testCentral,
  ...Object.fromEntries(PROXY_PATHS.map((path) => [path, proxyCall])),
  'GET /access/users/me/assistant/chats': listChats,
  'PUT /access/users/me/assistant/chats/{id}': putChat,
  'DELETE /access/users/me/assistant/chats/{id}': deleteChat,
  'GET /access/users/me/assistant/chats/{id}/turns': readTurns,
  'PUT /access/users/me/assistant/chats/{id}/turns/{seq}': putTurn,
}

const CENTRAL_ID = 'central'
const KINDS: AssistantProviderKind[] = ['anthropic', 'openai', 'openrouter', 'openai_compatible', 'chatgpt']
const DEFAULT_BASE: Partial<Record<AssistantProviderKind, string>> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com',
  openrouter: 'https://openrouter.ai/api',
  chatgpt: 'https://chatgpt.com/backend-api/codex',
}
const FORBIDDEN_HEADERS = new Set(['authorization', 'x-api-key', 'anthropic-version', 'chatgpt-account-id', 'session_id', 'cookie', 'host', 'connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length'])
const MAX_CHATS = 20
const MAX_TURNS = 120
const MAX_TURN_BYTES = 256 * 1024
const MAX_CHAT_BYTES = 8 * 1024 * 1024
const DAY_MS = 86_400_000

interface Provider {
  id: string
  userId: string
  kind: AssistantProviderKind
  label: string
  baseUrl: string
  models: string[]
  defaultModel: string | null
  createdAtMs: number
  /** Header names only; the values and the key are never kept, as nothing reads them back. */
  headerNames: string[]
  names?: Record<string, string>
}

interface Central {
  provider: Provider
  dailyLimit: number | null
  userHeader: string
  sessionHeader: string
  changedAtMs: number
  /** The seeded example that answers from a script instead of a provider. */
  scripted?: boolean
}

interface Chat {
  head: { id: string; title: string; subject: string | null; createdAtMs: number; updatedAtMs: number; firstSeq: number; nextSeq: number; revision: number }
  turns: Map<number, { payload: string; updatedAtMs: number }>
  deleted: boolean
}

interface AssistantStore {
  /** Providers are node-local, keyed by node slug. */
  providers: Map<string, Provider[]>
  central: Central | null
  /** Chats are node-local too, keyed by node slug and person. */
  chats: Map<string, Chat[]>
  /** Scripted calls per person on the current UTC day. */
  used: Map<string, { day: number; calls: number }>
}

function store(state: SimState): AssistantStore {
  return state.area('assistant', (): AssistantStore => ({ providers: new Map(), central: state.scenario.scriptedAssistant ? scriptedCentral(state) : null, chats: new Map(), used: new Map() }))
}

function scriptedCentral(state: SimState): Central {
  const admin = state.world.people.find((person) => person.realmAdmin)
  const at = state.world.epochMs
  const provider: Provider = { id: CENTRAL_ID, userId: admin?.id ?? '', kind: 'openai_compatible', label: 'Example assistant (scripted)', baseUrl: 'https://scripted-assistant.invalid', models: [SCRIPTED_MODEL], defaultModel: SCRIPTED_MODEL, createdAtMs: at, headerNames: [], names: { [SCRIPTED_MODEL]: 'Scripted example, no language model' } }
  return { provider, dailyLimit: null, userHeader: 'x-user-id', sessionHeader: 'x-session-id', changedAtMs: at, scripted: true }
}

/** The switch on /__sim: on seeds the scripted setup where none is, off removes only that one. */
export function setScripted(state: SimState, on: boolean) {
  state.scenario.scriptedAssistant = on
  const area = store(state)
  if (on && !area.central) area.central = scriptedCentral(state)
  if (!on && area.central?.scripted) area.central = null
}

function nodeProviders(context: Context): Provider[] {
  const providers = store(context.state).providers
  if (!providers.has(context.node.slug)) providers.set(context.node.slug, [])
  return providers.get(context.node.slug)!
}

function ownProviders(context: Context): Provider[] {
  const person = signedIn(context)
  return nodeProviders(context).filter((entry) => entry.userId === person.id)
}

function findProvider(context: Context): Provider {
  return ownProviders(context).find((entry) => entry.id === context.params.id) ?? refuse(404, 'Not found')
}

function reasoningEfforts(kind: AssistantProviderKind, id: string): string[] {
  if (kind === 'chatgpt') return id.startsWith('gpt-5.6') ? ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] : id.startsWith('gpt-5') ? ['minimal', 'low', 'medium', 'high', 'xhigh'] : []
  if (kind === 'anthropic') return id.includes('claude') && !id.includes('haiku') ? ['off', 'low', 'medium', 'high'] : []
  return /^(o3|o4|gpt-5)/.test(id) ? ['low', 'medium', 'high'] : []
}

function models(provider: Provider): Array<AssistantModel & { static: boolean }> {
  return provider.models.map((id) => {
    const efforts = reasoningEfforts(provider.kind, id)
    return { id, display_name: provider.names?.[id] ?? null, static: provider.kind === 'chatgpt', ...(efforts.length ? { reasoning_efforts: efforts } : {}) }
  })
}

function summary(provider: Provider) {
  return {
    provider_id: provider.id,
    kind: provider.kind,
    label: provider.label,
    base_url: provider.baseUrl,
    models: models(provider),
    default_model: provider.defaultModel,
    created_at: isoTime(Math.floor(provider.createdAtMs / 1000) * 1000),
    status: 'ready',
  }
}

/** The node's base URL check for a server node: an https origin on a public host. */
function baseUrl(input: string): string {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return refuse(400, 'base_url is invalid', 'Bad request')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || input.includes('?') || input.includes('#')) {
    refuse(400, 'base_url must be an HTTP origin without credentials, query, or fragment', 'Bad request')
  }
  if (url.protocol !== 'https:') refuse(400, 'server nodes require an https public base_url', 'Bad request')
  const host = url.hostname.toLowerCase()
  const local = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')
  if (local || privateAddress(host)) refuse(400, 'server nodes require a public base_url host', 'Bad request')
  return input.replace(/\/+$/, '')
}

function privateAddress(host: string): boolean {
  if (host.startsWith('[')) return /^\[(::1?|f[cd]|fe80)/.test(host)
  const parts = host.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return false
  const [first, second] = parts as [number, number]
  return first === 10 || first === 127 || first === 0 || (first === 169 && second === 254) || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168) || (first === 100 && second >= 64 && second <= 127)
}

function kindOf(kind: unknown): AssistantProviderKind {
  return KINDS.includes(kind as AssistantProviderKind) ? (kind as AssistantProviderKind) : refuse(400, 'unknown assistant provider kind', 'Bad request')
}

function providerBase(kind: AssistantProviderKind, requested: string | undefined): string {
  if (requested !== undefined) return baseUrl(requested)
  if (kind === 'openai_compatible') refuse(400, 'openai_compatible requires base_url', 'Bad request')
  return DEFAULT_BASE[kind]!
}

function headerNames(input: Record<string, string> | undefined): string[] {
  const names = Object.keys(input ?? {})
  if (names.length > 64) refuse(400, 'at most 64 custom headers are allowed', 'Bad request')
  for (const name of names) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) refuse(400, 'custom header name is invalid', 'Bad request')
    if (FORBIDDEN_HEADERS.has(name.toLowerCase())) refuse(400, 'custom authentication and hop-by-hop headers are not allowed', 'Bad request')
  }
  return names.map((name) => name.toLowerCase())
}

interface ProviderInput {
  kind?: string
  label?: string
  api_key?: string
  base_url?: string
  headers?: Record<string, string>
  models?: Array<{ id: string }>
  default_model?: string
}

async function createProvider(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<ProviderInput>(context)
  const kind = kindOf(body.kind)
  if (kind === 'chatgpt') refuse(400, 'use the ChatGPT login route', 'Bad request')
  if (typeof body.label !== 'string') refuse(400, 'request body is invalid', 'Bad request')
  const provider: Provider = {
    id: context.state.nextId('provider'),
    userId: person.id,
    kind,
    label: body.label,
    baseUrl: providerBase(kind, body.base_url),
    models: (body.models ?? []).map((model) => model.id),
    defaultModel: body.default_model ?? null,
    createdAtMs: context.state.now(),
    headerNames: headerNames(body.headers),
  }
  nodeProviders(context).push(provider)
  context.state.changed()
  return json(summary(provider), 201)
}

async function patchProvider(context: Context): Promise<Response> {
  const provider = findProvider(context)
  const body = await readJson<ProviderInput>(context)
  const next = { ...provider }
  if (body.label !== undefined) next.label = body.label
  if (body.models !== undefined) next.models = body.models.map((model) => model.id)
  if (body.default_model !== undefined) next.defaultModel = body.default_model
  if (body.base_url !== undefined) next.baseUrl = baseUrl(body.base_url)
  if (body.headers !== undefined) next.headerNames = headerNames(body.headers)
  Object.assign(provider, next)
  context.state.changed()
  return json(summary(provider))
}

function deleteProvider(context: Context): Response {
  const provider = findProvider(context)
  const list = nodeProviders(context)
  list.splice(list.indexOf(provider), 1)
  context.state.changed()
  return new Response(null, { status: 204 })
}

function providerModels(context: Context): Response {
  if (context.params.id === CENTRAL_ID) {
    signedIn(context)
    return json({ models: models(centralOrMissing(context.state).provider) })
  }
  findProvider(context)
  return refuse(502, 'assistant upstream unavailable', 'Bad gateway')
}

function testProvider(context: Context): Response {
  findProvider(context)
  return json({ ok: false, message: 'Provider connection failed' })
}

function pollLogin(context: Context): Response {
  const provider = findProvider(context)
  // A ChatGPT provider is made only by a login, which never starts here.
  if (provider.kind !== 'chatgpt') refuse(404, 'Not found')
  return refuse(502, 'ChatGPT login unavailable', 'Bad gateway')
}

async function proxyCall(context: Context): Promise<Response> {
  const person = signedIn(context)
  if (context.params.id !== CENTRAL_ID) findProvider(context)
  else if (centralOrMissing(context.state).scripted) return scriptedCall(context, person)
  return refuse(502, 'assistant upstream unavailable', 'Bad gateway')
}

// The scripted setup is an OpenAI compatible endpoint: its models and chat completions only.
async function scriptedCall(context: Context, person: Person): Promise<Response> {
  const path = context.url.pathname.replace(/^.*\/proxy/, '')
  if (path === '/v1/models') return json({ object: 'list', data: [{ id: SCRIPTED_MODEL, object: 'model', owned_by: 'scripted example' }] })
  if (path !== '/v1/chat/completions') refuse(404, 'Not found')
  const body = await readJson<Parameters<typeof completion>[0]>(context)
  const { state } = context
  const used = store(state).used
  const day = Math.floor(state.now() / DAY_MS)
  const entry = used.get(person.id)
  used.set(person.id, { day, calls: entry?.day === day ? entry.calls + 1 : 1 })
  return completion(body, state.now(), (kind) => state.nextId(kind))
}

function centralOrMissing(state: SimState): Central {
  return store(state).central ?? refuse(404, 'Not found')
}

function nextMidnight(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS + DAY_MS
}

function centralView(context: Context, central: Central, admin: boolean) {
  const provider = summary(central.provider)
  return {
    kind: provider.kind,
    label: provider.label,
    models: provider.models,
    default_model: provider.default_model,
    daily_limit: central.dailyLimit,
    used_today: usedToday(context, central),
    resets_at: isoTime(nextMidnight(context.state.now())),
    ...(admin
      ? {
          admin: {
            base_url: central.provider.baseUrl,
            holder_node: context.state.world.nodes.find((node) => node.kind === 'management')!.id,
            changed_by: central.provider.userId,
            changed_at: isoTime(Math.floor(central.changedAtMs / 1000) * 1000),
            user_header: central.userHeader,
            session_header: central.sessionHeader,
          },
        }
      : {}),
  }
}

// Only the scripted setup answers calls here, so only its calls are counted.
function usedToday(context: Context, central: Central): number {
  const entry = central.scripted ? store(context.state).used.get(signedIn(context).id) : undefined
  return entry?.day === Math.floor(context.state.now() / DAY_MS) ? entry.calls : 0
}

function readCentral(context: Context): Response {
  const person = signedIn(context)
  return json(centralView(context, centralOrMissing(context.state), person.realmAdmin))
}

function identityHeader(input: string | undefined, fallback: string): string {
  const name = input ?? fallback
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) refuse(400, 'identity header name is invalid', 'Bad request')
  if (FORBIDDEN_HEADERS.has(name.toLowerCase())) refuse(400, 'identity header names must not be authentication or hop-by-hop headers', 'Bad request')
  return name.toLowerCase()
}

async function writeCentral(context: Context): Promise<Response> {
  const person = signedIn(context)
  context.state.requireRealmAdmin(person)
  const body = await readJson<ProviderInput & { daily_limit?: number | null; user_header?: string; session_header?: string }>(context)
  const kind = kindOf(body.kind)
  if (kind === 'chatgpt') refuse(400, 'a ChatGPT login cannot be the central assistant', 'Bad request')
  if (typeof body.label !== 'string' || !Array.isArray(body.models)) refuse(400, 'request body is invalid', 'Bad request')
  const ids = body.models.map((model) => model.id)
  if (body.default_model && !ids.includes(body.default_model)) refuse(400, 'default_model must be one of the allowed models', 'Bad request')
  const now = context.state.now()
  const central: Central = {
    provider: { id: CENTRAL_ID, userId: person.id, kind, label: body.label, baseUrl: providerBase(kind, body.base_url), models: ids, defaultModel: body.default_model ?? null, createdAtMs: now, headerNames: [] },
    dailyLimit: body.daily_limit ?? null,
    userHeader: identityHeader(body.user_header, 'x-user-id'),
    sessionHeader: identityHeader(body.session_header, 'x-session-id'),
    changedAtMs: now,
  }
  store(context.state).central = central
  context.state.changed()
  return json(centralView(context, central, true))
}

function deleteCentral(context: Context): Response {
  context.state.requireRealmAdmin(signedIn(context))
  centralOrMissing(context.state)
  store(context.state).central = null
  context.state.changed()
  return new Response(null, { status: 204 })
}

function testCentral(context: Context): Response {
  context.state.requireRealmAdmin(signedIn(context))
  const central = centralOrMissing(context.state)
  if (central.scripted) return json({ ok: true, message: 'The scripted example answers without a language model.', models: models(central.provider) })
  return json({ ok: false, message: 'Provider connection failed', models: [] })
}

function ownChats(context: Context, person: Person): Chat[] {
  const chats = store(context.state).chats
  const key = `${context.node.slug} ${person.id}`
  if (!chats.has(key)) chats.set(key, [])
  return chats.get(key)!
}

function chatId(context: Context): string {
  const id = context.params.id!
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) refuse(400, 'chat id must be 1 to 64 characters from A-Z, a-z, 0-9, _ and -', 'Bad request')
  return id
}

function liveChat(context: Context): Chat {
  const person = signedIn(context)
  const id = chatId(context)
  const chat = ownChats(context, person).find((entry) => entry.head.id === id) ?? refuse(404, 'Not found')
  if (chat.deleted) refuse(410, 'the chat was deleted', 'Gone')
  return chat
}

function chatBytes(chat: Chat): number {
  let total = 0
  for (const turn of chat.turns.values()) total += new TextEncoder().encode(turn.payload).length
  return total
}

function headOf(chat: Chat): AssistantChatHead {
  const { head } = chat
  const seconds = (ms: number) => isoTime(Math.floor(ms / 1000) * 1000)
  return { id: head.id, title: head.title, subject: head.subject, created_at: seconds(head.createdAtMs), updated_at: seconds(head.updatedAtMs), first_seq: head.firstSeq, next_seq: head.nextSeq, bytes: chatBytes(chat), revision: head.revision }
}

function listChats(context: Context): Response {
  const person = signedIn(context)
  const live = ownChats(context, person).filter((chat) => !chat.deleted)
  live.sort((left, right) => right.head.updatedAtMs - left.head.updatedAtMs)
  return json({ chats: live.map(headOf) })
}

async function putChat(context: Context): Promise<Response> {
  const person = signedIn(context)
  const id = chatId(context)
  const body = await readJson<{ title?: string; subject?: string | null; revision?: number }>(context)
  const title = (body.title ?? '').trim()
  if (!title || [...title].length > 80) refuse(400, 'title must be 1 to 80 characters', 'Bad request')
  if (body.subject && [...body.subject].length > 200) refuse(400, 'subject must be at most 200 characters', 'Bad request')
  const chats = ownChats(context, person)
  const now = context.state.now()
  const chat = chats.find((entry) => entry.head.id === id)
  if (chat) {
    if (chat.deleted) refuse(410, 'the chat was deleted', 'Gone')
    if (body.revision !== undefined && body.revision !== chat.head.revision) refuse(409, 'the chat changed in another browser', 'Conflict')
    Object.assign(chat.head, { title, subject: body.subject ?? null, revision: chat.head.revision + 1, updatedAtMs: now })
    context.state.changed()
    return json(headOf(chat))
  }
  if (chats.filter((entry) => !entry.deleted).length >= MAX_CHATS) refuse(413, 'a user may keep at most 20 chats', 'Payload too large')
  const created: Chat = { head: { id, title, subject: body.subject ?? null, createdAtMs: now, updatedAtMs: now, firstSeq: 0, nextSeq: 0, revision: 1 }, turns: new Map(), deleted: false }
  chats.push(created)
  context.state.changed()
  return json(headOf(created))
}

function deleteChat(context: Context): Response {
  const person = signedIn(context)
  const id = chatId(context)
  const chat = ownChats(context, person).find((entry) => entry.head.id === id)
  if (chat && !chat.deleted) {
    chat.deleted = true
    chat.turns.clear()
    Object.assign(chat.head, { firstSeq: chat.head.nextSeq, updatedAtMs: context.state.now(), revision: chat.head.revision + 1 })
    context.state.changed()
  }
  return new Response(null, { status: 204 })
}

function readTurns(context: Context): Response {
  const chat = liveChat(context)
  const after = context.url.searchParams.get('after')
  const from = after === null ? chat.head.firstSeq : Math.max(Number(after) + 1, chat.head.firstSeq)
  const turns: AssistantChatTurn[] = [...chat.turns.entries()]
    .filter(([seq]) => seq >= from)
    .sort(([left], [right]) => left - right)
    .map(([seq, turn]) => ({ seq, payload: turn.payload, updated_at: isoTime(Math.floor(turn.updatedAtMs / 1000) * 1000) }))
  return json({ turns })
}

async function putTurn(context: Context): Promise<Response> {
  const seqText = context.params.seq!
  if (!/^\d+$/.test(seqText)) return new Response('Invalid URL: Cannot parse `seq`', { status: 400 })
  const seq = Number(seqText)
  const body = await readJson<{ payload?: string; revision?: number }>(context)
  if (typeof body.payload !== 'string') refuse(400, 'Bad request')
  const bytes = new TextEncoder().encode(body.payload).length
  if (bytes > MAX_TURN_BYTES) refuse(413, 'a turn payload may hold at most 256 KiB', 'Payload too large')
  const chat = liveChat(context)
  const { head } = chat
  const stale = () => refuse(409, `the next turn seq is ${head.nextSeq}`, 'Conflict')
  if (body.revision !== undefined && body.revision !== head.revision) stale()
  if (seq !== head.nextSeq && seq !== head.nextSeq - 1) stale()
  if (seq === head.nextSeq - 1 && !chat.turns.has(seq)) stale()
  const person = signedIn(context)
  const replaced = chat.turns.get(seq)
  const others = ownChats(context, person).reduce((total, entry) => total + chatBytes(entry), 0)
  const replacedBytes = replaced ? new TextEncoder().encode(replaced.payload).length : 0
  if (others - replacedBytes + bytes > MAX_CHAT_BYTES) refuse(413, 'the chats of a user may hold at most 8 MiB together', 'Payload too large')
  chat.turns.set(seq, { payload: body.payload, updatedAtMs: context.state.now() })
  head.nextSeq = Math.max(head.nextSeq, seq + 1)
  while (head.nextSeq - head.firstSeq > MAX_TURNS) chat.turns.delete(head.firstSeq++)
  head.updatedAtMs = context.state.now()
  head.revision++
  context.state.changed()
  return json(headOf(chat))
}
