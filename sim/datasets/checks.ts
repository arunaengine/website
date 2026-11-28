// Reads across datasets: Profile validation, backlinks, text search, data links and the audit trail.
import type { AuditPage, AuditRecord } from '../../src/lib/api/audit'
import type { DataLinkDocument, DataLinksResponse, PartTargetResponse } from '../../src/lib/api/dataLinks'
import type {
  ProfileValidationCapabilitiesResponse,
  ProfileValidationPreviewResponse,
} from '../../src/lib/api/profileValidation'
import type { MetadataSearchHit, MetadataSearchResponse } from '../../src/lib/api/search'
import type { BacklinkPreflightResponse, BacklinkPreflightTargetResult } from '../../src/lib/backlinks'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import type { Person } from '../world'
import { refIds, rootOf, structuralViolations, textOf, typesOf, withGraphRoot, type Crate, type Entity } from './crate'
import { readable, viewer } from './documents'
import type { SimDocument } from './model'
import { datasetStore, type DatasetStore } from './store'
import { EVALUATOR, statusOf, verdictOf } from './validation'

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/

export const checkRoutes: Record<string, Handler> = {
  'GET /metadata/profile/validation/capabilities': () => json(capabilities()),
  'POST /metadata/profile/validation/preview': preview,
  'GET /metadata/{document_id}/profile/validation': (context) => {
    const { store, document } = readable(context)
    return json(statusOf(store, document))
  },
  'POST /metadata/{document_id}/profile/validation/revalidate': (context) => {
    signedIn(context)
    const { store, document } = readable(context)
    return json(statusOf(store, document))
  },
  'POST /metadata/references/preflight': preflight,
  'GET /metadata/search': search,
  'GET /metadata/links': dataLinks,
  'GET /metadata/links/target': partTarget,
  'GET /metadata/audit': audit,
}

function capabilities(): ProfileValidationCapabilitiesResponse {
  return {
    evaluator: EVALUATOR,
    supported_constraints: ['sh:minCount', 'sh:maxCount', 'sh:datatype', 'sh:class', 'sh:nodeKind', 'sh:pattern', 'sh:in', 'sh:hasValue', 'sh:minLength', 'sh:maxLength'],
    unsupported_constraint_policy: 'fail_closed',
    public_profile_iri_template: 'https://w3id.org/aruna/profile/{document_id}',
  }
}

async function preview(context: Context): Promise<Response> {
  const person = signedIn(context)
  const store = datasetStore(context.state)
  const body = await readJson<{ rocrate?: unknown; group_id?: string; public?: boolean }>(context)
  if (!body || typeof body !== 'object' || Object.keys(body).some((key) => !['rocrate', 'group_id', 'public'].includes(key))) refuse(400, 'Bad request')
  if (body.group_id !== undefined && (!ULID.test(body.group_id) || !store.isMember(body.group_id, person))) refuse(403, 'Forbidden')
  const structural = structuralViolations(body.rocrate)
  const crate = structural.length ? null : withGraphRoot(body.rocrate as Crate, './')
  const verdict = crate ? verdictOf(store, crate, body.group_id ?? null) : null
  const restricted = crate && body.public ? restrictedFiles(context.state, crate, person) : []
  const response: ProfileValidationPreviewResponse = {
    accepted: !structural.length && verdict?.state !== 'invalid',
    state: verdict?.state ?? 'invalid',
    profile_id: verdict?.profileId ?? null,
    profile_iri: verdict?.profileIri ?? null,
    profile_revision: verdict?.profileRevision ?? null,
    evaluator: EVALUATOR,
    findings: verdict?.findings ?? [],
    completeness: 'complete',
    structural_violations: structural,
    ...(body.public ? { restricted_files: restricted, restricted_files_complete: true } : {}),
  }
  return json(response)
}

// Simulated buckets are never public, so every Aruna file of a public draft is restricted.
function restrictedFiles(state: SimState, crate: Crate, person: Person) {
  return crate['@graph'].filter((entity) => typesOf(entity).some((type) => type === 'File' || type === 'MediaObject')).flatMap((entity) => {
    const location = /^s3:\/\/([^/]+)\/(.+)$/.exec(String(entity['@id'])) ?? /^s3:\/\/([^/?]+)\/([^?]+)/.exec(textOf(entity.contentUrl))
    const bucket = location ? state.world.buckets.find((entry) => entry.name === location[1]) : undefined
    if (!location || !bucket) return []
    const group = state.world.groups.find((entry) => entry.id === bucket.groupId)
    if (!group?.members.includes(person.id)) return [{ entity_id: String(entity['@id']) }]
    const node = state.node(bucket.nodeSlug)
    return [{ entity_id: String(entity['@id']), group_id: bucket.groupId, permission_path: `/${state.world.realmId}/g/${bucket.groupId}/data/${node.id}/${bucket.name}/${location[2]}`, bucket: bucket.name, key: location[2]! }]
  })
}

/** The ids and content URLs every entity of the crate names. */
function namedIds(crate: Crate): Set<string> {
  const ids = new Set<string>()
  for (const entity of crate['@graph']) {
    ids.add(String(entity['@id']))
    for (const url of refIds(entity.contentUrl).concat([entity.contentUrl].flat().filter((value): value is string => typeof value === 'string'))) ids.add(url.split('?')[0]!)
  }
  return ids
}

function referencesOf(store: DatasetStore, person: Person, iri: string) {
  const all = [...store.documents.values()].filter((document) => namedIds(store.head(document).crate).has(iri))
  const visible = all.filter((document) => store.canRead(document, person))
  return { visible, hidden: visible.length < all.length }
}

function title(store: DatasetStore, document: SimDocument): string {
  return textOf(rootOf(store.head(document).crate)?.name) || document.path
}

async function preflight(context: Context): Promise<Response> {
  const person = signedIn(context)
  const { state } = context
  const store = datasetStore(state)
  const body = await readJson<{ target?: { kind?: string; bucket?: string; prefix?: string; operation?: string; content_w3ids?: string[] }; limit?: number }>(context)
  const target = body.target
  const nodes = state.world.nodes.filter((node) => node.slug !== state.scenario.offlineNode)
  let targets: BacklinkPreflightTargetResult[]
  let resolved = true
  if (target?.kind === 'bucket_prefix' && target.bucket) {
    const bucket = state.world.buckets.find((entry) => entry.name === target.bucket) ?? refuse(404, 'Not found')
    if (!store.isMember(bucket.groupId, person)) refuse(403, 'Forbidden')
    const versions = state.store.listVersions(bucket, target.prefix ?? '').filter((version) => !version.deleteMarker)
    resolved = versions.length <= 128
    const node = state.node(bucket.nodeSlug)
    const keys = [...new Set(versions.slice(0, 128).map((version) => version.key))]
    targets = keys.map((key) => {
      const iri = `s3://${bucket.name}/${key}`
      const references = referencesOf(store, person, iri)
      return {
        content_w3id: null,
        location_iri: iri,
        targeted_versions: versions.filter((version) => version.key === key).map((version) => ({ node_id: node.id, bucket: bucket.name, key, version_id: version.versionId })),
        visible_references: references.visible.map((document) => ({ document_id: document.id, title: title(store, document) })),
        hidden_references_exist: references.hidden,
        would_remove_last_resolvable_aruna_location: target.operation === 'all_versions_purge',
        location_impact_complete: true,
      }
    })
  } else if (target?.kind === 'content_w3ids' && Array.isArray(target.content_w3ids) && target.content_w3ids.length) {
    targets = target.content_w3ids.map((id) => {
      const references = referencesOf(store, person, id)
      return { content_w3id: id, location_iri: null, targeted_versions: [], visible_references: references.visible.map((document) => ({ document_id: document.id, title: title(store, document) })), hidden_references_exist: references.hidden, would_remove_last_resolvable_aruna_location: false, location_impact_complete: false }
    })
  } else refuse(400, 'Bad request')
  const failed = state.world.nodes.length - nodes.length
  const response: BacklinkPreflightResponse = {
    targets,
    next_cursor: null,
    truncated: false,
    nodes_queried: state.world.nodes.length,
    nodes_failed: failed,
    complete: resolved && failed === 0,
    failed_partitions: state.world.nodes.filter((node) => node.slug === state.scenario.offlineNode).map((node) => node.id),
    coverage: {
      queried_scope: 'realm',
      queried_forms: ['aruna_s3_url', 'path_style_url'],
      excluded_forms: [{ form: 'unread_content_w3id', reason: 'simulated objects have no content identity, so documents that cite bytes by content w3id are not found' }],
      node_freshness: nodes.map((node) => ({ node_id: node.id, index_state: 'current', oldest_status_updated_at_ms: state.now() })),
      target_resolution_complete: resolved,
      path_style_endpoint_coverage_complete: true,
      realm_coverage_complete: failed === 0,
    },
  }
  return json(response)
}

/** One hit per matching root, and per matching file of a readable document, best score first. */
export function searchDocuments(state: SimState, person: Person | null, query: { q: string; conformsTo: string | null; groupId: string | null }): MetadataSearchHit[] {
  const store = datasetStore(state)
  const term = query.q.trim().toLowerCase()
  const hits: MetadataSearchHit[] = []
  for (const document of store.visible(person)) {
    if (query.groupId && document.groupId !== query.groupId) continue
    const crate = store.head(document).crate
    const root = rootOf(crate)!
    if (query.conformsTo && !refIds(root.conformsTo).includes(query.conformsTo)) continue
    const subjects: Entity[] = term ? crate['@graph'].filter((entity) => entity['@id'] !== 'ro-crate-metadata.json') : [root]
    for (const entity of subjects) {
      const text = [entity.name, entity.description, entity.keywords].map(textOf).join(' ').toLowerCase()
      if (term && !term.split(/\s+/).every((word) => text.includes(word))) continue
      const isRoot = entity === root
      hits.push({
        document_id: document.id,
        group_id: document.groupId,
        document_path: document.path,
        graph_iri: store.graphIri(document),
        subject_iri: String(entity['@id']),
        score: (isRoot ? 2 : 1) + (textOf(entity.name).toLowerCase().includes(term) ? 1 : 0),
        title: textOf(entity.name) || document.path,
        snippet: textOf(entity.description).slice(0, 200) || null,
        subject_types: typesOf(entity).map((type) => (type.includes(':') ? type : `http://schema.org/${type}`)),
      })
    }
  }
  return hits.sort((left, right) => right.score - left.score || (left.document_id < right.document_id ? -1 : 1))
}

function search(context: Context): Response {
  const { url, state } = context
  const q = url.searchParams.get('q') ?? ''
  const conformsTo = url.searchParams.get('conforms_to')
  const groupId = url.searchParams.get('group_id')
  if (!q.trim() && !conformsTo) refuse(400, 'Bad request')
  if (groupId && !ULID.test(groupId)) refuse(400, 'Bad request')
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 25))
  const cursor = url.searchParams.get('cursor')
  const fingerprint = `${q}|${conformsTo ?? ''}|${groupId ?? ''}`
  let offset = 0
  if (cursor) {
    const [bound, at] = atob(cursor).split('#')
    if (bound !== fingerprint || !/^\d+$/.test(at ?? '')) refuse(400, 'Bad request')
    offset = Number(at)
  }
  const hits = searchDocuments(state, viewer(context), { q, conformsTo, groupId })
  const offline = state.scenario.offlineNode ? 1 : 0
  const more = offset + limit < hits.length
  const response: MetadataSearchResponse = { hits: hits.slice(offset, offset + limit), nodes_queried: state.world.nodes.length, nodes_failed: offline, truncated: false, next_cursor: more ? btoa(`${fingerprint}#${offset + limit}`) : null }
  return json(response)
}

function dataLinks(context: Context): Response {
  const person = signedIn(context)
  const store = datasetStore(context.state)
  const id = context.url.searchParams.get('id') ?? refuse(400, 'Bad request')
  const partsOnly = context.url.searchParams.get('parts_only') === 'true'
  const limit = Math.min(100, Math.max(1, Number(context.url.searchParams.get('limit')) || 25))
  const after = context.url.searchParams.get('after') ?? ''
  const matches: DataLinkDocument[] = []
  let hidden = false
  for (const document of [...store.documents.values()].sort((left, right) => (left.id < right.id ? -1 : 1))) {
    const crate = store.head(document).crate
    const links = crate['@graph'].flatMap((entity) => {
      const named = String(entity['@id'])
      const part = typesOf(entity).includes('Dataset') && named.endsWith('/') && id.startsWith(named)
      if (named !== id && !part) return []
      if (partsOnly && !part) return []
      return [{ id: named, part, subject_iris: [store.graphIri(document)] }]
    })
    if (!links.length) continue
    if (!store.canRead(document, person)) hidden = true
    else if (document.id > after) matches.push({ document_id: document.id, group_id: document.groupId, document_path: document.path, graph_iri: store.graphIri(document), title: title(store, document), links })
  }
  const page = matches.slice(0, limit)
  const response: DataLinksResponse = { documents: page, next_after: matches.length > limit ? page.at(-1)!.document_id : null, complete: !context.state.scenario.offlineNode, hidden_references_exist: hidden, nodes_failed: context.state.scenario.offlineNode ? 1 : 0, pending_materializations: 0, failed_materializations: 0 }
  return json(response)
}

function partTarget(context: Context): Response {
  signedIn(context)
  const id = context.url.searchParams.get('id') ?? ''
  const match = /^s3:\/\/([^/]+)\/(.*)$/.exec(id) ?? refuse(400, 'Bad request')
  const bucket = context.state.world.buckets.find((entry) => entry.name === match[1]) ?? refuse(404, 'Not found')
  const node = context.state.node(bucket.nodeSlug)
  const response: PartTargetResponse = { id, bucket: bucket.name, prefix: match[2]!, set_id: null, node_id: node.id, held_here: node.slug === context.node.slug }
  return json(response)
}

// Group admins read the trail of one group; every accepted revision is one row, oldest first.
function audit(context: Context): Response {
  const person = signedIn(context)
  const store = datasetStore(context.state)
  const { url, state } = context
  const groupId = url.searchParams.get('group_id') ?? ''
  const only = url.searchParams.get('document_id')
  if (!ULID.test(groupId) || (only && !ULID.test(only))) refuse(400, 'Bad request')
  state.requireGroupAdmin(person, state.group(groupId))
  const records: AuditRecord[] = []
  for (const document of store.documents.values()) {
    if (document.groupId !== groupId || (only && document.id !== only)) continue
    const line = [...document.branches.get('main')!].reverse()
    line.forEach((revision, index) => records.push({ group_id: document.groupId, document_id: document.id, graph_iri: store.graphIri(document), user_id: revision.by, node_id: state.world.nodes[0]!.id, operation: index === 0 ? 'create' : 'replace_rocrate', occurred_at_ms: revision.atMs }))
  }
  records.sort((left, right) => left.occurred_at_ms - right.occurred_at_ms || (left.document_id < right.document_id ? -1 : 1))
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50))
  const cursor = url.searchParams.get('cursor')
  if (cursor && !/^\d+$/.test(cursor)) refuse(400, 'Bad request')
  const offset = Number(cursor ?? 0)
  const page = records.slice(offset, offset + limit)
  const response: AuditPage = { records: page, partial: false, missing_overflow: 0, ...(offset + limit < records.length ? { next_cursor: String(offset + limit) } : {}) }
  return json(response)
}
