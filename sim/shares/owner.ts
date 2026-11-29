// The owner's side of share links: create, list, copy and revoke on the node that holds the data.
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { datasetStore } from '../datasets/store'
import { json, Refusal, refuse } from '../router'
import type { Person } from '../world'
import { bucketHere, linkStatus, linkToken, passwordHash, relativePath, shareStore, type ShareLink, type ShareMode, type ShareTarget } from './store'

export const ownerRoutes: Record<string, Handler> = {
  'POST /shares': createShare,
  'GET /shares': (context) => {
    const person = signedIn(context)
    return json({ shares: ownLinks(context, person).map((link) => info(context, link)) })
  },
  'GET /shares/{id}': (context) => json(details(context, ownLink(context))),
  'DELETE /shares/{id}': revokeShare,
  'GET /shares/{id}/log': shareLog,
}

const MODES: ShareMode[] = ['read', 'read_upload', 'upload']
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/i

function seconds(ms: number): string {
  return isoTime(Math.floor(ms / 1000) * 1000).replace('.000Z', 'Z')
}

export function info(context: Context, link: ShareLink) {
  const nowSeconds = Math.floor(context.state.now() / 1000)
  const last = link.events.filter((event) => event.action !== 'wrong_password').at(-1)
  return {
    id: link.id,
    target: link.target,
    mode: link.mode,
    label: link.label,
    created_at: seconds(link.createdAtMs),
    expires_at: link.expiresAt === null ? null : seconds(link.expiresAt * 1000),
    password: link.passwordHash !== null,
    revoked_at: link.revokedAtMs === null ? null : seconds(link.revokedAtMs),
    status: linkStatus(link, nowSeconds),
    downloads: link.events.filter((event) => event.action === 'download').length,
    uploads: link.events.filter((event) => event.action === 'upload').length,
    last_access_at: last ? isoTime(last.atMs) : null,
  }
}

function details(context: Context, link: ShareLink) {
  return { share: info(context, link), token: linkToken(link) }
}

function ownLinks(context: Context, person: Person): ShareLink[] {
  return shareStore(context.state).links.filter((link) => link.nodeSlug === context.node.slug && link.createdBy === person.id)
}

/** Another person's link answers 404 like an unknown one. */
function ownLink(context: Context): ShareLink {
  const person = signedIn(context)
  const id = context.params.id!
  if (!ULID.test(id)) refuse(404, 'Not found')
  return ownLinks(context, person).find((link) => link.id === id.toUpperCase()) ?? refuse(404, 'Not found')
}

/** The group a target belongs to, after the node's checks that it lives here and is readable. */
function resolveTarget(context: Context, person: Person, target: ShareTarget, mode: ShareMode): string {
  if (target.kind === 'dataset') {
    if (!ULID.test(target.dataset_id ?? '')) refuse(400, 'dataset_id is not a dataset id', 'Bad request')
    // Metadata reaches every node, so any node holds a readable copy to share.
    const store = datasetStore(context.state)
    const document = store.documents.get(target.dataset_id.toUpperCase())
    if (!document || !store.canRead(document, person)) throw new Refusal(404, 'this node holds no readable copy of the dataset', 'dataset_not_here')
    return document.groupId
  }
  if (target.kind === 'folder' && !(target.prefix.endsWith('/') && relativePath(target.prefix.slice(0, -1)))) refuse(400, 'a folder prefix is a relative path that ends with `/`', 'Bad request')
  if (target.kind === 'object' && !relativePath(target.key)) refuse(400, 'the object key or file name is not a valid relative path', 'Bad request')
  if (mode !== 'read' && target.kind === 'object') refuse(400, 'upload links need a bucket or folder', 'Bad request')
  const bucket = bucketHere(context.state, target.bucket, context.node.slug)
  // Members hold the admin or user role, which grants READ and WRITE on the group's data.
  context.state.requireMember(person, context.state.group(bucket.groupId))
  return bucket.groupId
}

function parseTarget(input: unknown): ShareTarget {
  const target = input as Record<string, unknown> | null
  const text = (key: string) => (typeof target?.[key] === 'string' ? (target[key] as string) : refuse(422, 'Unprocessable entity', 'Bad request'))
  if (target?.kind === 'bucket') return { kind: 'bucket', bucket: text('bucket') }
  if (target?.kind === 'folder') return { kind: 'folder', bucket: text('bucket'), prefix: text('prefix') }
  if (target?.kind === 'object') return { kind: 'object', bucket: text('bucket'), key: text('key') }
  if (target?.kind === 'dataset') return { kind: 'dataset', dataset_id: text('dataset_id') }
  return refuse(422, 'Unprocessable entity', 'Bad request')
}

async function createShare(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<{ target?: unknown; mode?: string; label?: string; expires_at?: string; password?: string }>(context)
  const mode = MODES.find((entry) => entry === body.mode) ?? refuse(422, 'Unprocessable entity', 'Bad request')
  const target = parseTarget(body.target)
  if (body.password !== undefined && (body.password.length === 0 || new TextEncoder().encode(body.password).length > 1024)) refuse(400, 'a password has 1 to 1024 bytes', 'Bad request')
  const groupId = resolveTarget(context, person, target, mode)
  const label = body.label ?? ''
  if (new TextEncoder().encode(label).length > 256) refuse(400, 'the label is longer than 256 bytes', 'Bad request')
  let expiresAt: number | null = null
  if (body.expires_at !== undefined) {
    const ms = Date.parse(body.expires_at)
    if (Number.isNaN(ms)) refuse(422, 'Unprocessable entity', 'Bad request')
    expiresAt = Math.max(0, Math.floor(ms / 1000))
    if (expiresAt <= Math.floor(context.state.now() / 1000)) refuse(400, 'the expiry must lie in the future', 'Bad request')
  }
  const id = context.state.nextId('share')
  const link: ShareLink = { id, nodeSlug: context.node.slug, groupId, target, mode, createdBy: person.id, createdAtMs: context.state.now(), label, expiresAt, passwordHash: body.password === undefined ? null : passwordHash(context.state, id, body.password), secret: context.state.secret(43, 'share-secret'), revokedAtMs: null, events: [] }
  shareStore(context.state).links.push(link)
  context.state.changed()
  return json(details(context, link), 201)
}

function revokeShare(context: Context): Response {
  const link = ownLink(context)
  if (link.revokedAtMs === null) link.revokedAtMs = context.state.now()
  context.state.changed()
  return new Response(null, { status: 204 })
}

function shareLog(context: Context): Response {
  const link = ownLink(context)
  const after = context.url.searchParams.get('after')
  const limit = Math.min(1000, Math.max(1, Number(context.url.searchParams.get('limit')) || 100))
  const rest = after ? link.events.filter((event) => event.id > after) : link.events
  const page = rest.slice(0, limit)
  return json({
    entries: page.map((event) => ({ id: event.id, at: isoTime(event.atMs), action: event.action, key: event.key, bytes: event.bytes, client: event.client })),
    next: rest.length > limit ? page.at(-1)!.id : null,
  })
}
