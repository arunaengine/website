// Identifiers and repositories: w3id records, connectors, requirement checks and repository links.
// No repository is reachable from the simulated realm, so every call that would contact one
// answers as the node does when the repository is unavailable.
import type {
  RepositoryCheck,
  RepositoryConnector,
  RepositoryConnectorRequest,
  RepositoryKind,
} from '../../src/lib/api'
import type { ProfileValidationFinding } from '../../src/lib/api/profileValidation'
import type { PersistentIdView } from '../../src/lib/pid'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import { refIds, rootOf, textOf, type Crate } from './crate'
import { readable, writable } from './documents'
import { datasetStore } from './store'

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/
const ZENODO = 'https://w3id.org/aruna/profiles/repository/zenodo'
const INVENIO = 'https://w3id.org/aruna/profiles/repository/invenio'
const UNAVAILABLE = 'The repository did not answer.'

export const publishRoutes: Record<string, Handler> = {
  'GET /metadata/{document_id}/pids': persistentIds,
  'GET /metadata/repository/kinds': (context) => (signedIn(context), json(kinds())),
  'GET /metadata/groups/{group_id}/repositories': (context) => json({ connectors: groupConnectors(context) }),
  'POST /metadata/groups/{group_id}/repositories': createConnector,
  'GET /metadata/groups/{group_id}/repositories/{connector_id}': (context) => json(connectorOf(context)),
  'PUT /metadata/groups/{group_id}/repositories/{connector_id}': replaceConnector,
  'DELETE /metadata/groups/{group_id}/repositories/{connector_id}': deleteConnector,
  'GET /metadata/groups/{group_id}/repositories/{connector_id}/records': (context) => (connectorOf(context), refuse(503, UNAVAILABLE, 'Service unavailable')),
  'POST /metadata/groups/{group_id}/repositories/{connector_id}/harvests': (context) => (connectorOf(context, true), refuse(503, UNAVAILABLE, 'Service unavailable')),
  'POST /metadata/repository/imports': (context) => remoteCall(context, null),
  'POST /metadata/{document_id}/repository/exports': (context) => remoteCall(context, 'repository'),
  'POST /metadata/{document_id}/repository/check': repositoryCheck,
  // A link is made only after the repository answered, so no simulated dataset has one.
  'GET /metadata/{document_id}/repository/links': (context) => (signedIn(context), readable(context), json([])),
  'POST /metadata/{document_id}/repository/links': (context) => remoteCall(context, ''),
  'GET /metadata/{document_id}/repository/links/{link_id}': noLink,
  'PATCH /metadata/{document_id}/repository/links/{link_id}': noLink,
  'DELETE /metadata/{document_id}/repository/links/{link_id}': noLink,
  'POST /metadata/{document_id}/repository/links/{link_id}/accept-remote': noLink,
  'POST /metadata/{document_id}/repository/links/{link_id}/publish': noLink,
  'POST /metadata/{document_id}/repository/links/{link_id}/pull': noLink,
  'POST /metadata/{document_id}/repository/links/{link_id}/push': noLink,
  'PUT /metadata/{document_id}/repository/links/{link_id}/token': noLink,
}

// Every document's w3id is minted shortly after it was created, as the authority does.
function persistentIds(context: Context): Response {
  const { store, document } = readable(context)
  const view: PersistentIdView = {
    kind: 'conceptual',
    provider: 'w3id',
    value: store.graphIri(document),
    state: 'active',
    document_id: document.id,
    job_id: `${document.id.slice(0, 10)}${document.id.slice(-16)}`,
    failure: null,
    requested_at_ms: document.createdAtMs,
    minted_at_ms: document.createdAtMs + 1000,
    withdrawn_at_ms: null,
  }
  const identifier = textOf(rootOf(store.head(document).crate)?.identifier)
  const doi = /^https:\/\/doi\.org\/(10\..+)$/.exec(identifier)?.[1]
  return json([doi ? { ...view, secondary_identifiers: [{ kind: 'doi', value: doi, origin: 'imported' as const }] } : view])
}

function kinds(): RepositoryKind[] {
  const shapes = (extra: string) => [`@prefix sh: <http://www.w3.org/ns/shacl#> .\n@prefix schema: <http://schema.org/> .\n\n<#Record> a sh:NodeShape ;\n  sh:property [ sh:path schema:name ; sh:minCount 1 ] ;\n  sh:property [ sh:path schema:description ; sh:minCount 1 ] ;\n  sh:property [ sh:path [ sh:alternativePath ( schema:author schema:creator ) ] ; sh:minCount 1 ]${extra} .\n`]
  return [{
    kind: 'invenio',
    capabilities: { drafts: true, reserve_identifier: true, versions: true, review: true, pull: true, search: true, import: true, release_date: false, identifier_kind: 'doi' },
    profiles: [
      { iri: ZENODO, name: 'Zenodo record', shapes: shapes('') },
      { iri: INVENIO, name: 'InvenioRDM record', shapes: shapes(' ;\n  sh:property [ sh:path schema:publisher ; sh:minCount 1 ]') },
    ],
    targets: [{ name: 'record', select: { root: true }, min: 1 }, { name: 'file', select: { type: 'File' } }],
  }]
}

function groupOf(context: Context, change = false) {
  const person = signedIn(context)
  const groupId = context.params.group_id!
  if (!ULID.test(groupId)) refuse(400, 'Bad request')
  const store = datasetStore(context.state)
  if (!(change ? store.isWriter(groupId, person) : store.isMember(groupId, person))) refuse(403, 'Forbidden')
  return { store, groupId }
}

function groupConnectors(context: Context): RepositoryConnector[] {
  const { store, groupId } = groupOf(context)
  return [...store.connectors.values()].filter((connector) => connector.group_id === groupId).sort((left, right) => (left.connector_id < right.connector_id ? -1 : 1))
}

function connectorOf(context: Context, change = false): RepositoryConnector {
  const { store, groupId } = groupOf(context, change)
  const id = context.params.connector_id!
  if (!ULID.test(id)) refuse(400, 'Bad request')
  const connector = store.connectors.get(id)
  if (!connector || connector.group_id !== groupId) refuse(404, 'Not found')
  return connector
}

function checkedRequest(body: Partial<RepositoryConnectorRequest>): RepositoryConnectorRequest {
  if (!body.name?.trim()) refuse(400, 'name: a connector needs a name')
  if (body.kind !== 'invenio' && body.kind !== 'oai_pmh') refuse(400, 'kind: use invenio or oai_pmh')
  let endpoint: URL
  try {
    endpoint = new URL(body.endpoint ?? '')
  } catch {
    return refuse(400, 'endpoint: not a URL')
  }
  if (endpoint.protocol !== 'https:') refuse(400, 'endpoint: must use https')
  return body as RepositoryConnectorRequest
}

async function createConnector(context: Context): Promise<Response> {
  const { store, groupId } = groupOf(context, true)
  const body = checkedRequest(await readJson<Partial<RepositoryConnectorRequest>>(context))
  const at = isoTime(context.state.now())
  const connector: RepositoryConnector = { connector_id: store.newId('connector'), group_id: groupId, name: body.name.trim(), kind: body.kind, endpoint: body.endpoint, community: body.community ?? null, has_secret_config: Boolean(body.secret_config?.token), created_at: at, updated_at: at }
  store.connectors.set(connector.connector_id, connector)
  context.state.changed()
  return json(connector, 201)
}

async function replaceConnector(context: Context): Promise<Response> {
  const connector = connectorOf(context, true)
  const body = checkedRequest(await readJson<Partial<RepositoryConnectorRequest>>(context))
  if (body.kind !== connector.kind) refuse(400, 'kind: a connector keeps its kind')
  if (body.endpoint !== connector.endpoint && connector.has_secret_config && body.secret_config === undefined) refuse(400, 'secret_config: a changed endpoint needs a new token or its removal')
  Object.assign(connector, { name: body.name.trim(), endpoint: body.endpoint, community: body.community ?? null, updated_at: isoTime(context.state.now()) })
  if (body.secret_config !== undefined) connector.has_secret_config = Boolean(body.secret_config.token)
  context.state.changed()
  return json(connector)
}

function deleteConnector(context: Context): Response {
  const connector = connectorOf(context, true)
  datasetStore(context.state).connectors.delete(connector.connector_id)
  context.state.changed()
  return new Response(null, { status: 204 })
}

/** A call that needs the repository: the connector must exist, then the repository does not answer. */
async function remoteCall(context: Context, nested: string | null): Promise<Response> {
  if (context.params.document_id) writable(context)
  const person = signedIn(context)
  const body = await readJson<Record<string, unknown>>(context)
  const request = (nested ? body[nested] : body) as { group_id?: string; connector_id?: string } | undefined
  const store = datasetStore(context.state)
  const connector = store.connectors.get(request?.connector_id ?? '')
  if (!connector || connector.group_id !== request?.group_id) refuse(404, 'Not found')
  if (!store.isWriter(connector.group_id, person)) refuse(403, 'Forbidden')
  return refuse(503, UNAVAILABLE, 'Service unavailable')
}

function noLink(context: Context): Response {
  signedIn(context)
  readable(context)
  return refuse(404, 'Not found')
}

/** The requirement Profile check runs on the node alone, without the repository. */
async function repositoryCheck(context: Context): Promise<Response> {
  const { store, document } = writable(context)
  const body = await readJson<{ group_id?: string; connector_id?: string; metadata?: Record<string, unknown> }>(context)
  const connector = store.connectors.get(body.connector_id ?? '')
  if (!connector || connector.group_id !== body.group_id) refuse(404, 'Not found')
  if (connector.kind !== 'invenio') refuse(400, 'This repository kind cannot publish.', 'not_supported')
  const iri = connector.endpoint.includes('zenodo.org') ? ZENODO : INVENIO
  const findings = requirementFindings(store.head(document).crate, iri)
  const check: RepositoryCheck = {
    kind: connector.kind,
    profile: { iri, revision: 'builtin' },
    ready: findings.length === 0,
    findings,
    mapping: [{ entity_id: './', target: 'record', group: null, field: null }],
  }
  return json(check)
}

function requirementFindings(crate: Crate, iri: string): ProfileValidationFinding[] {
  const root = rootOf(crate)
  const finding = (path: string, message: string): ProfileValidationFinding => ({ code: 'constraint_violation', severity: 'violation', focus_node: './', path, rule: 'http://www.w3.org/ns/shacl#minCount', message, profile_revision: 'builtin', completeness: 'complete' })
  const findings: ProfileValidationFinding[] = []
  if (!textOf(root?.name)) findings.push(finding('<http://schema.org/name>', 'The dataset needs a title.'))
  if (!textOf(root?.description)) findings.push(finding('<http://schema.org/description>', 'The dataset needs a description.'))
  if (!refIds(root?.author).length && !refIds(root?.creator).length) findings.push(finding('(<http://schema.org/author> | <http://schema.org/creator>)', 'The dataset needs creators; each person needs a name or family name and each organization a name.'))
  if (iri === INVENIO && !refIds(root?.publisher).length) findings.push(finding('<http://schema.org/publisher>', 'The dataset needs a publisher.'))
  return findings
}
