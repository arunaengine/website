// Realm settings a realm admin changes: secrets, the email profile, sign-in providers, admins, node names.
import { paging, readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import type { Person } from '../world'
import { adminStore, type AuditRow, type RealmSecret } from './store'

export const settingRoutes: Record<string, Handler> = {
  'GET /system/realm/secrets': listSecrets,
  'POST /system/realm/secrets': createSecret,
  'GET /system/realm/secrets/{name}': (context) => json(view(findSecret(context))),
  'PUT /system/realm/secrets/{name}': replaceSecret,
  'DELETE /system/realm/secrets/{name}': deleteSecret,
  'GET /system/realm/email': readEmail,
  'PUT /system/realm/email': writeEmail,
  'DELETE /system/realm/email': deleteEmail,
  'PUT /system/realm/oidc-providers/{id}': setProvider,
  'DELETE /system/realm/oidc-providers/{id}': removeProvider,
  'PUT /system/realm/admins/{user_id}': (context) => changeAdmin(context, true),
  'DELETE /system/realm/admins/{user_id}': (context) => changeAdmin(context, false),
  'PATCH /system/realm/nodes/{node_id}': renameNode,
}

const KIND_FIELDS: Record<string, string[] | null> = { bearer: ['token'], basic: ['password', 'username'], header: ['value'], hmac: ['key'], fields: null }
const NAME_RULE = "a secret name is 1 to 64 of a-z, 0-9, '.', '_' and '-', starting with a letter or digit"

function admin(context: Context): Person {
  const person = signedIn(context)
  context.state.requireRealmAdmin(person)
  return person
}

/** A change to the realm configuration is written by a management node only. */
function managementAdmin(context: Context): Person {
  const person = admin(context)
  if (context.node.kind !== 'management') refuse(403, 'Forbidden')
  return person
}

function secretName(name: string): string {
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) refuse(400, NAME_RULE, 'Bad request')
  return name
}

function view(secret: RealmSecret) {
  return {
    name: secret.name,
    kind: secret.kind,
    description: secret.description,
    settings: secret.settings,
    fields: secret.fields,
    uses: secret.uses,
    readable: false,
    incomplete: false,
    revision: `${secret.revision}.${secret.valueId}`,
    created_by: secret.createdBy,
    created_at_ms: secret.createdAtMs,
    updated_by: secret.updatedBy,
    updated_at_ms: secret.updatedAtMs,
  }
}

function findSecret(context: Context): RealmSecret {
  admin(context)
  const name = secretName(context.params.name!)
  return adminStore(context.state).secrets.find((entry) => entry.name === name) ?? refuse(404, 'Not found')
}

function listSecrets(context: Context): Response {
  admin(context)
  const cursor = context.url.searchParams.get('cursor')
  if (cursor !== null) secretName(cursor)
  const { limit } = paging(context.url, 50, 200)
  const sorted = [...adminStore(context.state).secrets].sort((left, right) => (left.name < right.name ? -1 : 1))
  const after = sorted.filter((entry) => cursor === null || entry.name > cursor)
  const page = after.slice(0, limit)
  return json({ secrets: page.map(view), ...(after.length > limit ? { next_cursor: page.at(-1)!.name } : {}) })
}

function audit(context: Context, action: string, actor: Person, name: string) {
  const store = adminStore(context.state)
  const atMs = context.state.now()
  const row: AuditRow = { audit_id: context.state.nextId('audit'), action, actor: actor.id, target: name, secret: { scope: 'realm', name }, result: 'succeeded', recorded_at_ms: atMs }
  store.audit.push(row)
}

async function createSecret(context: Context): Promise<Response> {
  const person = managementAdmin(context)
  const body = await readJson<{ name?: string; kind?: string; description?: string; settings?: Record<string, string>; fields?: Record<string, string>; uses?: unknown[]; readable?: boolean }>(context)
  if (body.readable) refuse(400, 'only user secrets can be readable', 'Bad request')
  const kind = body.kind ?? ''
  if (!(kind in KIND_FIELDS)) refuse(400, `unknown secret kind ${kind}`, 'Bad request')
  const name = secretName(body.name ?? '')
  const names = Object.keys(body.fields ?? {}).sort()
  const expected = KIND_FIELDS[kind]
  const fieldsValid = names.length > 0 && Object.values(body.fields ?? {}).every((value) => typeof value === 'string' && value.length > 0) && (expected === null || JSON.stringify(names) === JSON.stringify(expected))
  if (!fieldsValid) refuse(400, 'the fields do not match the kind, are empty, or have invalid names', 'Bad request')
  if ((body.description ?? '').length > 1024) refuse(400, 'the description is longer than 1024 characters', 'Bad request')
  const store = adminStore(context.state)
  if (store.secrets.some((entry) => entry.name === name)) refuse(409, 'a secret with this name exists', 'Conflict')
  const now = context.state.now()
  // The value is never kept: no route of the realm reads it back.
  const secret: RealmSecret = { name, kind, description: body.description ?? '', settings: body.settings ?? {}, fields: names, uses: body.uses ?? [], revision: context.state.nextId('revision'), valueId: context.state.nextId('value'), createdBy: person.id, createdAtMs: now, updatedBy: person.id, updatedAtMs: now }
  store.secrets.push(secret)
  audit(context, 'secret_created', person, name)
  context.state.changed()
  return json(view(secret), 201)
}

/** The `If-Match` revision, if any; a stale one is refused with 412. */
function checkRevision(context: Context, secret: RealmSecret) {
  const header = context.request.headers.get('If-Match')
  if (header === null) return
  const expected = header.trim().replace(/^W\//, '').replace(/^"|"$/g, '')
  if (expected !== `${secret.revision}.${secret.valueId}`) refuse(412, 'the secret changed since the given revision', 'Precondition failed')
}

async function replaceSecret(context: Context): Promise<Response> {
  const person = managementAdmin(context)
  const secret = findSecret(context)
  checkRevision(context, secret)
  const body = await readJson<{ description?: string; settings?: Record<string, string>; uses?: unknown[] }>(context)
  if ((body.description ?? '').length > 1024) refuse(400, 'the description is longer than 1024 characters', 'Bad request')
  Object.assign(secret, { description: body.description ?? '', settings: body.settings ?? {}, uses: body.uses ?? [], revision: context.state.nextId('revision'), updatedBy: person.id, updatedAtMs: context.state.now() })
  audit(context, 'secret_replaced', person, secret.name)
  context.state.changed()
  return json(view(secret))
}

function deleteSecret(context: Context): Response {
  const person = managementAdmin(context)
  const secret = findSecret(context)
  checkRevision(context, secret)
  const store = adminStore(context.state)
  store.secrets = store.secrets.filter((entry) => entry !== secret)
  audit(context, 'secret_deleted', person, secret.name)
  context.state.changed()
  return new Response(null, { status: 204 })
}

/** Whether the realm sends notification emails; an opt-in needs it. */
export function realmSendsEmail(state: SimState): boolean {
  return adminStore(state).email !== null
}

function readEmail(context: Context): Response {
  const person = signedIn(context)
  const email = adminStore(context.state).email
  if (!email) return json({ configured: false })
  if (!person.realmAdmin) return json({ configured: true })
  return json({ configured: true, profile: emailView(email) })
}

function emailView(email: NonNullable<ReturnType<typeof adminStore>['email']>) {
  return { host: email.host, port: email.port, tls: email.tls, username: email.username, from: email.from, has_password: email.hasPassword, revision: email.revision, changed_by: email.changedBy, changed_at_ms: email.changedAtMs }
}

// The node only checks that a sender can be built from the settings; it contacts no mail server.
async function writeEmail(context: Context): Promise<Response> {
  const body = await readJson<{ host?: string; port?: number | null; tls?: string; username?: string | null; password?: string | null; from?: string }>(context)
  const host = (body.host ?? '').trim()
  const from = (body.from ?? '').trim()
  if (!['starttls', 'tls', 'plain'].includes(body.tls ?? '')) refuse(400, 'Bad request')
  const address = /<([^<>]+)>\s*$/.exec(from)?.[1] ?? from
  if (!/^[^\s@<>]+@[^\s@<>]+$/.test(address)) refuse(400, 'the SMTP sender address is invalid', 'Bad request')
  if (!/^[A-Za-z0-9.-]+$/.test(host)) refuse(400, 'the SMTP host is invalid', 'Bad request')
  const person = managementAdmin(context)
  const store = adminStore(context.state)
  const keeps = !body.password && store.email?.hasPassword === true && (body.username ?? null) === store.email.username
  // Like the node: a password needs a username, and a new or changed username needs a password.
  if (body.password && !body.username) refuse(400, 'invalid email profile: a password needs a username', 'Bad request')
  if (body.username && !body.password && !keeps) refuse(400, 'a new or changed username needs a password', 'Bad request')
  store.email = { host, port: body.port ?? null, tls: body.tls as 'starttls' | 'tls' | 'plain', username: body.username ?? null, from, hasPassword: Boolean(body.password) || keeps, revision: context.state.nextId('email'), changedBy: person.id, changedAtMs: context.state.now() }
  context.state.changed()
  return json(emailView(store.email))
}

function deleteEmail(context: Context): Response {
  managementAdmin(context)
  adminStore(context.state).email = null
  context.state.changed()
  return new Response(null, { status: 204 })
}

function providerList(context: Context) {
  const issuer = `${context.origin}/__sim/idp`
  return adminStore(context.state).providers.map((provider) => ({
    id: provider.id,
    issuer: provider.issuer ?? issuer,
    audience: provider.audience,
    discovery_url: provider.discoveryUrl ?? `${issuer}/.well-known/openid-configuration`,
  }))
}

function federationUrl(text: unknown): boolean {
  try {
    const url = new URL(String(text))
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    return url.protocol === 'https:' || (url.protocol === 'http:' && loopback)
  } catch {
    return false
  }
}

async function setProvider(context: Context): Promise<Response> {
  const body = await readJson<{ issuer?: string; audience?: string; discovery_url?: string }>(context)
  const known = ['issuer', 'audience', 'discovery_url']
  const shaped = Object.keys(body).every((key) => known.includes(key)) && known.every((key) => typeof (body as Record<string, unknown>)[key] === 'string')
  if (!shaped) return new Response('Failed to deserialize the JSON body into the target type', { status: 422 })
  managementAdmin(context)
  const id = context.params.id!
  const invalid = (reason: string) => refuse(400, `invalid OIDC provider: ${reason}`, 'Bad request')
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) invalid('id must hold 1 to 64 characters of a-z, A-Z, 0-9, - and _')
  if (!body.audience!.trim()) invalid('audience must not be empty')
  if (!federationUrl(body.issuer)) invalid('issuer must be an HTTPS URL')
  if (!federationUrl(body.discovery_url)) invalid('discovery_url must be an HTTPS URL')
  const store = adminStore(context.state)
  const entry = { id, issuer: body.issuer!, audience: body.audience!, discoveryUrl: body.discovery_url! }
  const at = store.providers.findIndex((provider) => provider.id === id)
  if (at >= 0) store.providers[at] = entry
  else store.providers.push(entry)
  context.state.changed()
  return json(providerList(context))
}

function removeProvider(context: Context): Response {
  managementAdmin(context)
  const store = adminStore(context.state)
  const id = context.params.id!
  if (!store.providers.some((provider) => provider.id === id)) refuse(404, 'Not found')
  if (store.providers.length === 1) refuse(409, 'the last OIDC provider cannot be removed', 'Conflict')
  store.providers = store.providers.filter((provider) => provider.id !== id)
  context.state.changed()
  return json(providerList(context))
}

function changeAdmin(context: Context, grant: boolean): Response {
  const person = signedIn(context)
  const userId = context.params.user_id!
  if (!/^[0-9A-Z]{26}@[A-Za-z0-9_-]{43}$/.test(userId)) refuse(400, 'Bad request')
  if (!person.realmAdmin || context.node.kind !== 'management') refuse(403, 'Forbidden')
  const target = context.state.world.people.find((entry) => entry.id === userId) ?? refuse(400, 'Bad request')
  const admins = context.state.world.people.filter((entry) => entry.realmAdmin)
  if (!grant && target.realmAdmin && admins.length === 1) refuse(409, 'the realm keeps at least one realm administrator', 'Conflict')
  target.realmAdmin = grant
  context.state.changed()
  return json(context.state.world.people.filter((entry) => entry.realmAdmin).map((entry) => entry.id).sort())
}

async function renameNode(context: Context): Promise<Response> {
  admin(context)
  const body = await readJson<{ display_name?: string | null; place?: string | null; coordinates?: { lat: number; lon: number } | null }>(context)
  const node = context.state.world.nodes.find((entry) => entry.id === context.params.node_id) ?? refuse(404, 'Not found')
  const coordinates = body.coordinates
  if (coordinates && (Math.abs(coordinates.lat) > 90 || Math.abs(coordinates.lon) > 180)) refuse(400, 'Bad request')
  if ('display_name' in body) node.name = body.display_name?.trim() || node.slug
  if ('place' in body) node.place = body.place?.trim() ?? ''
  if (coordinates) node.coordinates = { lat: Math.round(coordinates.lat * 1e7) / 1e7, lon: Math.round(coordinates.lon * 1e7) / 1e7 }
  context.state.changed()
  return json({ node_id: node.id, display_name: 'display_name' in body ? (body.display_name?.trim() || null) : node.name, place: node.place || null, coordinates: node.coordinates })
}
