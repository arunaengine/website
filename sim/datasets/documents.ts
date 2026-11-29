// Metadata document routes: list, read, create, replace, delete and the single-entity edits.
import type {
  CreateMetadataResponse,
  ListMetadataResponse,
  MetadataDocumentSummary,
  MetadataRoCrateResponse,
} from '../../src/lib/api'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { hashParts } from '../random'
import { json, refuse } from '../router'
import type { Person } from '../world'
import { copyOf, DESCRIPTOR_ID, entityOf, pageView, partIds, refIds, rootOf, structuralViolations, summaryView, typesOf, type Crate, type Entity } from './crate'
import type { SimDocument } from './model'
import { datasetStore, type DatasetStore } from './store'
import { verdictOf } from './validation'

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/
const SCAFFOLD_FIELDS = new Set(['group_id', 'path', 'name', 'description', 'date_published', 'license', 'public', 'message', 'storage_location'])
const CRATE_FIELDS = new Set(['group_id', 'path', 'public', 'rocrate', 'message', 'storage_location'])
const REPLACE_FIELDS = new Set(['rocrate', 'public', 'expected_revision', 'message'])
const PROFILE_TYPE = 'http://www.w3.org/ns/dx/prof/Profile'

export const documentRoutes: Record<string, Handler> = {
  'GET /metadata': (context) => listDocuments(context, null),
  'POST /metadata': createDocument,
  'GET /metadata/groups/{group_id}': (context) => listDocuments(context, groupParam(context)),
  'GET /metadata/groups/{group_id}/path': resolvePath,
  'GET /metadata/{document_id}': (context) => json(readable(context).summary),
  'DELETE /metadata/{document_id}': deleteDocument,
  'GET /metadata/{document_id}/rocrate': exportCrate,
  'PUT /metadata/{document_id}/rocrate': replaceCrate,
  'POST /metadata/{document_id}/rocrate/entities/data': (context) => putEntity(context, true),
  'POST /metadata/{document_id}/rocrate/entities/contextual': (context) => putEntity(context, false),
  'DELETE /metadata/{document_id}/rocrate/entities/data': removeEntity,
}

/** The caller if the request carries a session; anonymous callers see public documents only. */
export function viewer(context: Context): Person | null {
  return context.state.actor(context.request)
}

export function readable(context: Context): { store: DatasetStore; document: SimDocument; summary: MetadataDocumentSummary } {
  const store = datasetStore(context.state)
  const document = store.readable(context.params.document_id!, viewer(context))
  return { store, document, summary: store.summary(document) }
}

export function writable(context: Context): { store: DatasetStore; document: SimDocument; person: Person } {
  const person = signedIn(context)
  const store = datasetStore(context.state)
  return { store, document: store.writable(context.params.document_id!, person), person }
}

function groupParam(context: Context): string {
  const id = context.params.group_id!
  if (!ULID.test(id)) refuse(400, 'Bad request')
  return id
}

function listDocuments(context: Context, groupId: string | null): Response {
  const { url } = context
  const person = viewer(context)
  const store = datasetStore(context.state)
  const filter = groupId ?? url.searchParams.get('group_id')
  if (filter && !ULID.test(filter)) refuse(400, 'Bad request')
  const include = url.searchParams.get('include')
  if (include && include.split(',').some((entry) => entry.trim() !== 'summary')) refuse(400, 'Bad request')
  const order = url.searchParams.get('order') ?? 'created'
  if (order !== 'created' && order !== 'recent') refuse(400, 'Bad request')
  const ceiling = person ? 1000 : 100
  const limit = Math.min(ceiling, Math.max(1, Number(url.searchParams.get('limit')) || 50))
  const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0)
  let list = store.byPrefix(store.visible(person), url.searchParams.get('path_prefix'))
  if (filter) list = list.filter((document) => document.groupId === filter)
  if (order === 'recent') list = [...list].sort((left, right) => store.head(right).atMs - store.head(left).atMs || (left.id < right.id ? 1 : -1))
  const page = list.slice(offset, offset + limit).map((document) => store.listItem(document, include === 'summary'))
  const response: ListMetadataResponse = { documents: page, limit, offset, total_returned: page.length, ...(limit >= 24 ? { total_estimate: list.length } : {}) }
  return json(response)
}

function resolvePath(context: Context): Response {
  const groupId = groupParam(context)
  const path = (context.url.searchParams.get('path') ?? '').replace(/^\/+|\/+$/g, '')
  if (!path) refuse(400, 'Bad request')
  const store = datasetStore(context.state)
  const claims = store.visible(viewer(context)).filter((document) => document.groupId === groupId && document.path === path)
  if (!claims.length) refuse(404, 'Not found')
  return json({ winner: store.summary(claims[0]!), conflicts: claims.slice(1).map((document) => document.id) })
}

function unknownFields(body: Record<string, unknown>, known: Set<string>) {
  if (Object.keys(body).some((key) => !known.has(key))) refuse(400, 'Bad request')
}

function checkMessage(message: unknown): string | undefined {
  if (message === undefined || message === null) return undefined
  if (typeof message !== 'string' || new TextEncoder().encode(message.trim()).length > 4096 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(message)) refuse(400, 'Bad request')
  return message.trim() || undefined
}

/** The verdict a write must pass: structural rules first, then the Profile, as the node enforces. */
export function admission(store: DatasetStore, crate: unknown, groupId: string, path: string): Response | null {
  const violations = structuralViolations(crate)
  if (violations.length) return json({ error: 'Metadata validation failed', code: 'Bad request', violations }, 400)
  const root = rootOf(crate as Crate)
  if (typesOf(root).includes(PROFILE_TYPE) && !path.startsWith('profiles/')) refuse(400, 'A Profile root belongs under profiles/.')
  const verdict = verdictOf(store, crate as Crate, groupId)
  if (verdict.state === 'invalid') return json({ error: 'Metadata Profile validation failed', code: 'Bad request', findings: verdict.findings }, 400)
  return null
}

function scaffold(body: Record<string, unknown>): Crate {
  const fields = ['name', 'description', 'date_published'] as const
  if (fields.some((field) => typeof body[field] !== 'string')) refuse(400, 'Bad request')
  return {
    '@context': 'https://w3id.org/ro/crate/1.3/context',
    '@graph': [
      { '@id': DESCRIPTOR_ID, '@type': 'CreativeWork', conformsTo: { '@id': 'https://w3id.org/ro/crate/1.3' }, about: { '@id': './' } },
      {
        '@id': './',
        '@type': 'Dataset',
        name: body.name,
        description: body.description,
        datePublished: body.date_published,
        ...(typeof body.license === 'string' && body.license ? { license: { '@id': body.license } } : {}),
      },
    ],
  }
}

async function createDocument(context: Context): Promise<Response> {
  const person = signedIn(context)
  const store = datasetStore(context.state)
  const body = await readJson<Record<string, unknown>>(context)
  if (!body || typeof body !== 'object' || Array.isArray(body)) refuse(400, 'Bad request')
  const fromCrate = 'rocrate' in body
  unknownFields(body, fromCrate ? CRATE_FIELDS : SCAFFOLD_FIELDS)
  const message = checkMessage(body.message)
  if (typeof body.group_id !== 'string' || !ULID.test(body.group_id)) refuse(400, 'Bad request')
  const path = typeof body.path === 'string' ? body.path.replace(/^\/+|\/+$/g, '') : ''
  if (!path) refuse(400, 'Bad request')
  if (!store.isWriter(body.group_id, person)) refuse(403, 'Forbidden')
  if (fromCrate && (!body.rocrate || typeof body.rocrate !== 'object' || Array.isArray(body.rocrate))) refuse(400, 'Bad request')
  const crate = fromCrate ? (body.rocrate as Crate) : scaffold(body)
  const refused = admission(store, crate, body.group_id, path)
  if (refused) return refused
  const document = store.create({ groupId: body.group_id, path, public: body.public === true, crate, by: person.id, message })
  const location = body.storage_location as { bucket?: string; prefix?: string } | undefined
  if (location?.bucket) document.location = { bucket: location.bucket, prefix: location.prefix ?? '', default: false }
  const response: CreateMetadataResponse = store.summary(document)
  return json(response, 201)
}

function deleteDocument(context: Context): Response {
  const { store, document } = writable(context)
  store.remove(document)
  return new Response(null, { status: 204 })
}

// A client that ranks `application/ld+json` above `application/json` gets the bare crate.
function wantsBare(request: Request): boolean {
  const accept = (request.headers.get('Accept') ?? '').split(',').map((entry) => entry.trim().split(';')[0])
  const linked = accept.indexOf('application/ld+json')
  const plain = accept.indexOf('application/json')
  return linked >= 0 && (plain < 0 || linked < plain)
}

function exportCrate(context: Context): Response {
  const { store, document } = readable(context)
  const { url } = context
  const view = url.searchParams.get('view') ?? 'full'
  const head = store.head(document)
  const crate = head.crate
  const vary = { Vary: 'accept' }
  if (view === 'raw') {
    const digest = (text: string) => [...Array(8).keys()].map((turn) => hashParts('digest', turn, text).toString(16).padStart(8, '0')).join('')
    return json({ raw: copyOf(crate), winning_event_id: head.event, projection_state: 'materialized', projected_event_id: head.event, context_digest: digest(JSON.stringify(crate['@context'])), dataset_digest: digest(JSON.stringify(crate['@graph'])) }, 200, vary)
  }
  let response: MetadataRoCrateResponse
  if (view === 'full') response = { rocrate: copyOf(crate), total_data_entities: null, returned_data_entities: null, next_offset: null, next_cursor: null, revision: head.event }
  else if (view === 'summary') response = { rocrate: summaryView(crate, '?view=summary'), total_data_entities: null, returned_data_entities: null, next_offset: null, next_cursor: null }
  else if (view === 'page') {
    const after = url.searchParams.get('after')
    if (after && url.searchParams.has('offset')) refuse(400, 'Bad request')
    const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit')) || 100))
    const page = pageView(crate, Math.max(0, Number(url.searchParams.get('offset')) || 0), limit, after)
    response = { rocrate: page.crate, total_data_entities: page.total, returned_data_entities: page.returned, next_offset: page.nextOffset, next_cursor: page.nextCursor }
  } else refuse(400, 'Bad request')
  if (wantsBare(context.request)) return json(response.rocrate, 200, { ...vary, 'Content-Type': 'application/ld+json' })
  return json(response, 200, vary)
}

function checkRevision(store: DatasetStore, document: SimDocument, expected: unknown) {
  if (expected === undefined || expected === null) return
  if (typeof expected !== 'string' || !ULID.test(expected)) refuse(400, 'Bad request')
  if (store.head(document).event !== expected) refuse(412, 'A newer edit landed; read the crate again.', 'Precondition failed')
}

async function replaceCrate(context: Context): Promise<Response> {
  const { store, document, person } = writable(context)
  const body = await readJson<Record<string, unknown>>(context)
  if (!body || typeof body !== 'object' || Array.isArray(body)) refuse(400, 'Bad request')
  unknownFields(body, REPLACE_FIELDS)
  const message = checkMessage(body.message)
  if (!body.rocrate || typeof body.rocrate !== 'object' || Array.isArray(body.rocrate)) refuse(400, 'Bad request')
  checkRevision(store, document, body.expected_revision)
  const refused = admission(store, body.rocrate, document.groupId, document.path)
  if (refused) return refused
  if (typeof body.public === 'boolean') document.public = body.public
  store.commit(document, body.rocrate as Crate, person.id, message)
  return json(store.summary(document))
}

async function putEntity(context: Context, linked: boolean): Promise<Response> {
  const { store, document, person } = writable(context)
  const entity = await readJson<Entity>(context)
  if (!entity || typeof entity !== 'object' || Array.isArray(entity) || '@graph' in entity || typeof entity['@id'] !== 'string') refuse(400, 'Bad request')
  const crate = store.copyCrate(document)
  const rootId = rootOf(crate)?.['@id']
  if (entity['@id'] === DESCRIPTOR_ID || entity['@id'] === rootId) refuse(400, 'Bad request')
  crate['@graph'] = [...crate['@graph'].filter((entry) => entry['@id'] !== entity['@id']), entity]
  const root = rootOf(crate)!
  if (linked && !partIds(crate).includes(entity['@id'])) root.hasPart = [...refIds(root.hasPart).map((id) => ({ '@id': id })), { '@id': entity['@id'] }]
  const refused = admission(store, crate, document.groupId, document.path)
  if (refused) return refused
  store.commit(document, crate, person.id, undefined)
  return json(store.summary(document))
}

function removeEntity(context: Context): Response {
  const { store, document, person } = writable(context)
  const id = context.url.searchParams.get('id') ?? ''
  const expected = context.url.searchParams.get('expected_revision')
  if (!expected || !ULID.test(expected)) refuse(400, 'Bad request')
  const crate = store.copyCrate(document)
  const entity = entityOf(crate, id)
  if (!entity || !partIds(crate).includes(id) || !typesOf(entity).includes('File')) refuse(400, 'Bad request')
  checkRevision(store, document, expected)
  crate['@graph'] = crate['@graph'].filter((entry) => entry['@id'] !== id)
  const root = rootOf(crate)!
  root.hasPart = refIds(root.hasPart).filter((part) => part !== id).map((part) => ({ '@id': part }))
  store.commit(document, crate, person.id, undefined)
  return json(store.summary(document))
}

