// The visitor's side of share links: open, list, download tickets, uploads and shared datasets.
// A visitor is never signed in; every request carries `Authorization: Share <token>`.
import type { Context, Handler } from '../context'
import { isoTime, readJson } from '../context'
import { entityOf, rootOf as crateRoot, typesOf } from '../datasets/crate'
import { datasetStore } from '../datasets/store'
import { Refusal, json, refuse } from '../router'
import type { Bucket } from '../world'
import { bucketHere, covers, passwordHash, relativePath, rootOf, shareStore, ticketBody, ticketShare, ticketText, TICKET_SECONDS, VISIT_SECONDS, visitToken, type ShareLink } from './store'

export const visitRoutes: Record<string, Handler> = {
  'POST /shares/open': openShare,
  'GET /shares/visit/files': listFiles,
  'POST /shares/visit/tickets': fileTicket,
  'GET /shares/download': download,
  'PUT /shares/visit/uploads': upload,
  'GET /shares/visit/dataset': readDataset,
  'GET /shares/visit/dataset/files': listPart,
  'POST /shares/visit/dataset/tickets': datasetTicket,
}

// The simulated node is reached over loopback only, so every visitor comes from that network.
const VISITOR_NETWORK = '127.0.0.0/24'

function unavailable(): never {
  throw new Refusal(404, 'this link does not work anymore', 'share_unavailable')
}

function nowSeconds(context: Context): number {
  return Math.floor(context.state.now() / 1000)
}

function seconds(value: number): string {
  return isoTime(value * 1000).replace('.000Z', 'Z')
}

function shareToken(context: Context): string {
  const header = context.request.headers.get('Authorization') ?? ''
  const [scheme, token] = header.split(' ')
  return scheme === 'Share' && token ? token.trim() : unavailable()
}

/** An active link on this node whose creator is still a member of its group. */
function activeLink(context: Context, id: string): ShareLink {
  const link = shareStore(context.state).links.find((entry) => entry.id === id && entry.nodeSlug === context.node.slug)
  if (!link || link.revokedAtMs !== null || (link.expiresAt !== null && nowSeconds(context) >= link.expiresAt)) unavailable()
  const group = context.state.world.groups.find((entry) => entry.id === link.groupId)
  if (!group?.members.includes(link.createdBy)) unavailable()
  return link
}

function log(context: Context, link: ShareLink, action: ShareLink['events'][number]['action'], key: string | null = null, bytes: number | null = null) {
  link.events.push({ id: context.state.nextId('share-event'), atMs: context.state.now(), action, key, bytes, client: VISITOR_NETWORK })
  context.state.changed()
}

async function openShare(context: Context): Promise<Response> {
  const [id, secret, extra] = shareToken(context).split('.')
  if (!id || !secret || extra !== undefined || id === 'v') unavailable()
  const link = activeLink(context, id)
  if (link.secret !== secret) unavailable()
  const text = await context.request.text()
  let password: string | undefined
  try {
    password = text ? (JSON.parse(text) as { password?: string }).password : undefined
  } catch {
    return refuse(400, 'Bad request')
  }
  if (link.passwordHash !== null) {
    if (password === undefined) throw new Refusal(401, 'this link needs a password', 'password_required')
    if (passwordHash(context.state, link.id, password) !== link.passwordHash) {
      log(context, link, 'wrong_password')
      throw new Refusal(401, 'the password is not correct', 'wrong_password')
    }
  }
  const expiresAt = Math.min(nowSeconds(context) + VISIT_SECONDS, link.expiresAt ?? Number.MAX_SAFE_INTEGER)
  log(context, link, 'open')
  const target = link.target
  const name = target.kind === 'bucket' ? target.bucket : target.kind === 'folder' ? target.prefix.slice(0, -1).split('/').at(-1)! : target.kind === 'object' ? target.key.split('/').at(-1)! : null
  return json({ visit_token: visitToken(context.state, link, expiresAt), expires_at: seconds(expiresAt), share: { kind: target.kind, name, mode: link.mode, expires_at: link.expiresAt === null ? null : seconds(link.expiresAt) } })
}

/** The link and visit end a visit token admits; link tokens open nothing here. */
function visited(context: Context): { link: ShareLink; visitEnd: number } {
  const [marker, id, end, mac] = shareToken(context).split('.')
  if (marker !== 'v' || !id || !end || !mac) unavailable()
  const link = activeLink(context, id)
  const visitEnd = Number(end)
  if (visitToken(context.state, link, visitEnd) !== `v.${id}.${end}.${mac}` || visitEnd <= nowSeconds(context)) unavailable()
  return { link, visitEnd }
}

function readsOnly(link: ShareLink) {
  if (link.mode === 'upload') throw new Refusal(403, 'this link only accepts uploads', 'upload_only')
}

function linkBucket(context: Context, link: ShareLink): Bucket {
  if (link.target.kind === 'dataset') throw new Refusal(400, 'this link shares a dataset; use the dataset route', 'dataset_link')
  try {
    return bucketHere(context.state, link.target.bucket, context.node.slug)
  } catch {
    return unavailable()
  }
}

function listing(context: Context, bucket: Bucket, root: string, keep: (key: string) => boolean) {
  const limit = Number(context.url.searchParams.get('limit') ?? 100)
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) refuse(400, 'limit must be 1 to 1000', 'Bad request')
  const folder = context.url.searchParams.get('prefix') ?? ''
  if (folder && !(folder.endsWith('/') && relativePath(folder.slice(0, -1)))) refuse(400, 'prefix must be a relative folder ending with `/`', 'Bad request')
  const page = context.state.store.list(bucket, `${root}${folder}`, '/', context.url.searchParams.get('cursor') ?? '', limit)
  return {
    files: page.objects.filter((object) => keep(object.key)).map((object) => ({ name: object.key.slice(root.length), size: object.size, last_modified: isoTime(object.lastModifiedMs) })),
    folders: page.prefixes.filter((prefix) => prefix.startsWith(root)).map((prefix) => prefix.slice(root.length)),
    next_cursor: page.truncated ? page.nextToken : null,
  }
}

function listFiles(context: Context): Response {
  const { link } = visited(context)
  readsOnly(link)
  const bucket = linkBucket(context, link)
  return json(listing(context, bucket, rootOf(link.target), (key) => covers(link.target, bucket.name, key)))
}

function ticket(context: Context, link: ShareLink, visitEnd: number, bucket: Bucket, key: string): Response {
  const version = context.state.store.head(bucket, key)
  if (!version || version.deleteMarker) refuse(404, 'Not found')
  const expiresAt = Math.min(nowSeconds(context) + TICKET_SECONDS, visitEnd)
  const text = ticketText(context.state, link, { share: link.id, bucket: bucket.name, key, versionId: version.versionId, expiresAt, nonce: context.state.nextId('ticket') })
  return json({ path: `/api/v1/shares/download?ticket=${text}`, expires_at: seconds(expiresAt) })
}

async function fileTicket(context: Context): Promise<Response> {
  const { link, visitEnd } = visited(context)
  readsOnly(link)
  const body = await readJson<{ name?: string }>(context)
  if (typeof body.name !== 'string' || !relativePath(body.name)) refuse(400, 'the object key or file name is not a valid relative path', 'Bad request')
  const bucket = linkBucket(context, link)
  const key = `${rootOf(link.target)}${body.name}`
  if (!covers(link.target, bucket.name, key)) refuse(404, 'Not found')
  return ticket(context, link, visitEnd, bucket, key)
}

function download(context: Context): Response {
  const text = context.url.searchParams.get('ticket') ?? unavailable()
  const link = activeLink(context, ticketShare(text) ?? unavailable())
  const body = ticketBody(context.state, link, text) ?? unavailable()
  const spent = shareStore(context.state).spent
  if (body.expiresAt < nowSeconds(context) || spent.has(body.nonce)) unavailable()
  spent.add(body.nonce)
  const bucket = bucketHere(context.state, body.bucket, context.node.slug)
  const version = context.state.store.head(bucket, body.key, body.versionId) ?? refuse(404, 'Not found')
  const bytes = context.state.store.read(version, 0, version.size)
  log(context, link, 'download', body.key, bytes.length)
  const name = body.key.split('/').at(-1)!.replace(/"/g, '')
  return new Response(bytes as BodyInit, { headers: { 'Content-Type': version.contentType, 'Content-Length': String(bytes.length), 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${name}"` } })
}

/** The key an upload lands at; a taken name gets a number before its extension. */
function freeKey(context: Context, bucket: Bucket, wanted: string): string {
  const taken = (key: string) => {
    const head = context.state.store.head(bucket, key)
    return Boolean(head && !head.deleteMarker)
  }
  if (!taken(wanted)) return wanted
  const dot = wanted.lastIndexOf('.')
  const slash = wanted.lastIndexOf('/')
  const [stem, extension] = dot > slash + 1 ? [wanted.slice(0, dot), wanted.slice(dot)] : [wanted, '']
  for (let number = 1; ; number++) {
    const key = `${stem} (${number})${extension}`
    if (!taken(key)) return key
  }
}

async function upload(context: Context): Promise<Response> {
  const { link } = visited(context)
  if (link.mode === 'read') throw new Refusal(403, 'this link does not accept uploads', 'read_only')
  const name = context.url.searchParams.get('name') ?? refuse(400, 'Bad request')
  if (!relativePath(name)) refuse(400, 'the object key or file name is not a valid relative path', 'Bad request')
  const bucket = linkBucket(context, link)
  const key = freeKey(context, bucket, `${rootOf(link.target)}${name}`)
  const body = new Uint8Array(await context.request.arrayBuffer())
  const type = context.request.headers.get('Content-Type') || 'application/octet-stream'
  context.state.store.put(bucket, key, body, type, link.createdBy)
  log(context, link, 'upload', key, body.length)
  context.state.notify({ userId: link.createdBy, kind: 'share_upload', category: 'shares', groupId: link.groupId, bucket: bucket.name, key })
  return json({ name: key.slice(rootOf(link.target).length), size: body.length }, 201)
}

interface Part {
  entityId: string
  name: string | null
  bucket: Bucket
  key: string
  folder: boolean
}

/** The shared dataset and the parts of it this node holds. */
function datasetParts(context: Context, link: ShareLink) {
  if (link.target.kind !== 'dataset') throw new Refusal(400, 'this link does not share a dataset', 'not_dataset')
  const store = datasetStore(context.state)
  const document = store.documents.get(link.target.dataset_id) ?? unavailable()
  const crate = store.head(document).crate
  const root = crateRoot(crate)
  const parts: Part[] = []
  const ids = ([] as unknown[]).concat(root?.hasPart ?? []).map((entry) => (entry as { '@id'?: string })['@id']).filter((entry): entry is string => typeof entry === 'string')
  for (const id of ids) {
    const found = /^s3:\/\/([^/]+)\/(.*)$/.exec(id)
    const bucket = found && context.state.world.buckets.find((entry) => entry.name === found[1])
    if (!found || !bucket || bucket.nodeSlug !== context.node.slug) continue
    const entity = entityOf(crate, id)
    const folder = typesOf(entity).includes('Dataset') || found[2]!.endsWith('/') || found[2] === ''
    parts.push({ entityId: id, name: typeof entity?.name === 'string' ? entity.name : null, bucket, key: found[2]!, folder })
  }
  return { document, crate, parts }
}

function readDataset(context: Context): Response {
  const { link } = visited(context)
  const { document, crate, parts } = datasetParts(context, link)
  return json({ dataset_id: document.id, rocrate: crate, files: parts.map((part) => ({ entity_id: part.entityId, name: part.name, kind: part.folder ? 'folder' : 'file' })) })
}

function namedPart(context: Context, link: ShareLink, entityId: string): Part {
  return datasetParts(context, link).parts.find((part) => part.entityId === entityId) ?? refuse(404, 'Not found')
}

function listPart(context: Context): Response {
  const { link } = visited(context)
  const part = namedPart(context, link, context.url.searchParams.get('part') ?? refuse(400, 'Bad request'))
  if (!part.folder) refuse(400, 'this part is a file; request a ticket for it', 'Bad request')
  const root = part.key && !part.key.endsWith('/') ? `${part.key}/` : part.key
  return json(listing(context, part.bucket, root, () => true))
}

async function datasetTicket(context: Context): Promise<Response> {
  const { link, visitEnd } = visited(context)
  const body = await readJson<{ entity_id?: string; name?: string }>(context)
  const part = namedPart(context, link, body.entity_id ?? refuse(400, 'Bad request'))
  if (part.folder === (body.name === undefined)) refuse(400, 'name a file below a folder part, and only there', 'Bad request')
  if (body.name !== undefined && !relativePath(body.name)) refuse(400, 'the object key or file name is not a valid relative path', 'Bad request')
  const root = part.key && !part.key.endsWith('/') ? `${part.key}/` : part.key
  return ticket(context, link, visitEnd, part.bucket, part.folder ? `${root}${body.name}` : part.key)
}
