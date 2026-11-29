import { contentUrlValues, parseDataIdentity, primaryContentUrl } from './crate/dataIdentity'
import { PROCESS_RUN_PROFILE_URI } from './profiles/builtinProfiles'

// Parses the backend's Process Run Crate into the dedicated run UI model.
// Returns null unless the root declares the exact profile and references a
// CreateAction, so other crates retain the generic rendering.

export interface RunCrateFileRef {
  id: string
  name: string
  contentSize?: string
  contentUrl?: string
  contentUrls?: string[]
  /** A DOI or other identifier the crate gives the file, such as for a database release. */
  identifier?: string
  /** The release or version the crate names for the file. */
  version?: string
  /** The bucket's database at admission and the releases the file belongs to. */
  partOf?: RunCratePart[]
  /** The device the file came from, by its node id. */
  device?: string
  /** The public source that delivered the bytes of a reference input, such as a mirror. */
  servedBy?: string
}

/** A dataset an input belongs to: its bucket's database metadata or a release. */
export interface RunCratePart {
  id: string
  kind: 'database' | 'release'
  name?: string
  version?: string
  /** Links the crate gives for it, such as a DOI. */
  links: string[]
}

/** Where the run executed: the node, its executor kind and any reason the crate records. */
export interface RunCrateSite {
  nodeId?: string
  kind?: string
  reason?: string
}

export interface RunCrateAgent {
  id: string
  name?: string
  identifier?: string
}

export interface RunCrateInstrument {
  id: string
  name?: string
  identifier?: string
  version?: string
}

export interface RunCrateContainer {
  id: string
  name?: string
  reference?: string
  registry?: string
  tag?: string
  sha256?: string
  url?: string
}

export interface RunCrateModel {
  runId?: string
  /** The CreateAction's @id, so other sections can skip run-owned entities. */
  actionId?: string
  name?: string
  actionName?: string
  command?: string
  instrument?: RunCrateInstrument
  container?: RunCrateContainer
  actionStatus?: string
  startTime?: string
  endTime?: string
  error?: string
  agent?: RunCrateAgent
  workspaceBucket?: string
  site?: RunCrateSite
  cpuCores?: string
  ramBytes?: string
  inputs: RunCrateFileRef[]
  outputs: RunCrateFileRef[]
  /** The workflow run the crate records, when it records one. */
  workflowRunId?: string
  /** The node that coordinated the workflow run and holds its record. */
  coordinator?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function graphOf(crate: unknown): Array<Record<string, unknown>> {
  if (!isRecord(crate)) return []
  const graph = crate['@graph']
  return Array.isArray(graph) ? graph.filter(isRecord) : []
}

function typesOf(entity: Record<string, unknown>): string[] {
  const t = entity['@type']
  if (typeof t === 'string') return [t]
  if (Array.isArray(t)) return t.filter((x): x is string => typeof x === 'string')
  return []
}

function idOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return idOf(value[0])
  if (isRecord(value)) return idOf(value['@id'])
  return undefined
}

function stringOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined
  if (typeof value === 'number') return String(value)
  if (Array.isArray(value)) return stringOf(value[0])
  if (isRecord(value)) return stringOf(value['@id'])
  return undefined
}

function refIdsOf(value: unknown): string[] {
  const refs = Array.isArray(value) ? value : value !== undefined && value !== null ? [value] : []
  const ids: string[] = []
  for (const ref of refs) {
    const id = idOf(ref)
    if (id) ids.push(id)
  }
  return ids
}

const WORKSPACE_PREFIX = 'workspace/'
const ARUNA_TERMS = 'https://w3id.org/aruna/terms/'
const WORKSPACE_PROPERTY_ID = `${ARUNA_TERMS}workspace-bucket`
const WFRUN = 'https://w3id.org/ro/terms/workflow-run#'

const DATABASE_PREFIX = '#bucket-metadata-'
const WORKFLOW_RUN_PROFILE = 'https://w3id.org/ro/wfrun/workflow/'
const WORKFLOW_RUN_ID = '#workflow-run-'
const WORKFLOW_RUN_PATH = /\/compute\/workflow-runs\/([^/?#]+)\/?(?:[?#].*)?$/

/**
 * The workflow run an action records: an `@id` of `#workflow-run-<id>`, an identifier or url that
 * names the run's API path, or a `#run-<id>` action of a crate that conforms to Workflow Run Crate.
 */
export function workflowRunIdOf(action: Record<string, unknown>, crate?: unknown): string | undefined {
  const id = typeof action['@id'] === 'string' ? action['@id'] : ''
  if (id.startsWith(WORKFLOW_RUN_ID) && id.length > WORKFLOW_RUN_ID.length) return id.slice(WORKFLOW_RUN_ID.length)
  for (const value of [...refIdsOf(action.identifier), ...refIdsOf(action.url), ...refIdsOf(action.sameAs)]) {
    const match = WORKFLOW_RUN_PATH.exec(value)
    if (match) return decodeURIComponent(match[1])
  }
  if (!id.startsWith('#run-') || crate === undefined) return undefined
  const graph = graphOf(crate)
  const rootId = idOf(graph.find((entity) => entity['@id'] === 'ro-crate-metadata.json')?.about)
  const root = rootId ? graph.find((entity) => entity['@id'] === rootId) : undefined
  return refIdsOf(root?.conformsTo).some((profile) => profile.startsWith(WORKFLOW_RUN_PROFILE)) ? id.slice('#run-'.length) || undefined : undefined
}

function partOf(id: string, byId: Map<string, Record<string, unknown>>): RunCratePart | null {
  const entity = byId.get(id)
  if (!entity || !typesOf(entity).includes('Dataset')) return null
  const database = id.startsWith(DATABASE_PREFIX)
  const links = database ? [entity.identifier].flat() : refIdsOf(entity.isBasedOn)
  return {
    id,
    kind: database ? 'database' : 'release',
    name: stringOf(entity.name)?.replace(/ \(at admission\)$/, ''),
    version: stringOf(entity.version),
    links: links.filter((link): link is string => typeof link === 'string' && Boolean(link)),
  }
}

function deviceOf(value: unknown, byId: Map<string, Record<string, unknown>>): string | undefined {
  const device = refIdsOf(value).map((id) => byId.get(id)).find((entity) => entity && typesOf(entity).includes('IndividualProduct'))
  return device ? stringOf(device.identifier) : undefined
}

// The node names this property `<file id>#source-served-by`, with the source URL as its value.
function servedByOf(id: string, value: unknown, byId: Map<string, Record<string, unknown>>): string | undefined {
  const property = refIdsOf(value).find((ref) => ref === `${id}#source-served-by`)
  return property ? stringOf(byId.get(property)?.value) : undefined
}

function fileRef(id: string, byId: Map<string, Record<string, unknown>>): RunCrateFileRef {
  const entity = byId.get(id)
  const parts = refIdsOf(entity?.isPartOf).map((partId) => partOf(partId, byId)).filter((part): part is RunCratePart => part !== null)
  const fallbackName = id.startsWith(WORKSPACE_PREFIX)
    ? id.slice(WORKSPACE_PREFIX.length)
    : (id.split('/').filter(Boolean).pop() ?? id)
  return {
    id,
    name: stringOf(entity?.name) || fallbackName,
    contentSize: stringOf(entity?.contentSize),
    contentUrl: primaryContentUrl(contentUrlValues(entity?.contentUrl)),
    contentUrls: contentUrlValues(entity?.contentUrl),
    identifier: stringOf(entity?.identifier),
    version: stringOf(entity?.version),
    partOf: parts.length ? parts : undefined,
    device: deviceOf(entity?.isBasedOn, byId),
    servedBy: servedByOf(id, entity?.additionalProperty, byId),
  }
}

function instrumentOf(
  value: unknown,
  byId: Map<string, Record<string, unknown>>,
): RunCrateInstrument | undefined {
  const id = idOf(value)
  if (!id) return undefined
  const entity = byId.get(id)
  const direct = id.startsWith('#') ? undefined : id
  const name = stringOf(entity?.name)
  const identifier = stringOf(entity?.identifier) ?? direct
  const version = stringOf(entity?.softwareVersion)
  return name || identifier || version ? { id, name, identifier, version } : undefined
}

function containerOf(
  value: unknown,
  byId: Map<string, Record<string, unknown>>,
): RunCrateContainer | undefined {
  const id = idOf(value)
  if (!id) return undefined
  const entity = byId.get(id)
  const direct = id.startsWith('#') ? undefined : id
  const name = stringOf(entity?.name)
  const reference = stringOf(entity?.identifier) ?? direct
  const registry = stringOf(entity?.registry ?? entity?.[`${WFRUN}registry`])
  const tag = stringOf(entity?.tag ?? entity?.[`${WFRUN}tag`])
  const sha256 = stringOf(entity?.sha256 ?? entity?.[`${WFRUN}sha256`])
  const rawUrl = stringOf(entity?.url)
  const url = rawUrl && /^https?:\/\//i.test(rawUrl) ? rawUrl : undefined
  return name || reference || registry || tag || sha256 || url
    ? { id, name, reference, registry, tag, sha256, url }
    : undefined
}

// One additional property of the action by its Aruna term, such as the workspace bucket.
function propertyOf(
  value: unknown,
  byId: Map<string, Record<string, unknown>>,
  propertyId: string,
): string | undefined {
  for (const id of refIdsOf(value)) {
    const property = byId.get(id)
    if (stringOf(property?.propertyID) === propertyId) return stringOf(property?.value)
  }
  return undefined
}

function siteOf(value: unknown, byId: Map<string, Record<string, unknown>>): RunCrateSite | undefined {
  const id = idOf(value)
  const place = id ? byId.get(id) : undefined
  if (!place) return undefined
  const site = { nodeId: stringOf(place.identifier), kind: stringOf(place.additionalType), reason: stringOf(place.description) }
  return site.nodeId || site.kind || site.reason ? site : undefined
}

// Actual crates carry the schema.org local name; tolerate full IRIs too.
function actionStatusOf(value: unknown): string | undefined {
  const raw = stringOf(value)
  if (!raw) return undefined
  const slash = raw.lastIndexOf('/')
  return slash >= 0 ? raw.slice(slash + 1) : raw
}

export function parseRunCrate(crate: unknown, documentPath: string): RunCrateModel | null {
  const graph = graphOf(crate)
  if (!graph.length) return null
  const byId = new Map<string, Record<string, unknown>>()
  for (const entity of graph) {
    const id = entity['@id']
    if (typeof id === 'string' && !byId.has(id)) byId.set(id, entity)
  }

  const descriptor = byId.get('ro-crate-metadata.json')
  const rootId = idOf(descriptor?.about)
  const root = rootId ? byId.get(rootId) : undefined
  if (!refIdsOf(root?.conformsTo).includes(PROCESS_RUN_PROFILE_URI)) return null
  const mentionedId = idOf(root?.mentions)
  const mentioned = mentionedId ? byId.get(mentionedId) : undefined
  const action =
    mentioned && typesOf(mentioned).includes('CreateAction')
      ? mentioned
      : graph.find((entity) => typesOf(entity).includes('CreateAction'))
  if (!action) return null

  const actionId = typeof action['@id'] === 'string' ? action['@id'] : ''
  const runId = actionId.startsWith('#run-')
    ? actionId.slice('#run-'.length)
    : documentPath.startsWith('runs/')
      ? documentPath.slice('runs/'.length)
      : undefined

  const agentId = idOf(action.agent)
  const agentEntity = agentId ? byId.get(agentId) : undefined
  const agent: RunCrateAgent | undefined = agentId
    ? { id: agentId, name: stringOf(agentEntity?.name), identifier: stringOf(agentEntity?.identifier) }
    : undefined

  return {
    runId,
    actionId: actionId || undefined,
    name: stringOf(root?.name),
    actionName: stringOf(action.name),
    command: stringOf(action.description),
    instrument: instrumentOf(action.instrument, byId),
    container: containerOf(action.containerImage ?? action[`${WFRUN}containerImage`], byId),
    actionStatus: actionStatusOf(action.actionStatus),
    startTime: stringOf(action.startTime),
    endTime: stringOf(action.endTime),
    error: stringOf(action.error),
    agent,
    workspaceBucket: propertyOf(action.additionalProperty, byId, WORKSPACE_PROPERTY_ID),
    site: siteOf(action.location, byId),
    cpuCores: propertyOf(action.additionalProperty, byId, `${ARUNA_TERMS}cpu-cores`),
    ramBytes: propertyOf(action.additionalProperty, byId, `${ARUNA_TERMS}ram-bytes`),
    inputs: refIdsOf(action.object).map((id) => fileRef(id, byId)),
    outputs: refIdsOf(action.result).map((id) => fileRef(id, byId)),
    workflowRunId: workflowRunIdOf(action, crate),
    coordinator: propertyOf(action.additionalProperty, byId, `${ARUNA_TERMS}node-id`),
  }
}

/** Ids of the entities the run provenance panel already presents itself. */
export function runClaimedIds(run: RunCrateModel): string[] {
  const ids = [run.actionId, run.agent?.id, run.instrument?.id, run.container?.id]
  for (const file of [...run.inputs, ...run.outputs]) ids.push(file.id, ...(file.partOf ?? []).map((part) => part.id))
  return ids.filter((id): id is string => Boolean(id))
}

/** The run's end state as a state word for stateBadge, or null when the crate gives none. */
export function runState(run: RunCrateModel): string | null {
  if (run.actionStatus === 'CompletedActionStatus') return 'succeeded'
  if (run.actionStatus === 'FailedActionStatus') return 'failed'
  return run.actionStatus || null
}

/** How long the run took, such as "4m 12s"; empty when a time is missing or malformed. */
export function runDuration(run: RunCrateModel): string {
  const start = run.startTime ? Date.parse(run.startTime) : NaN
  const end = run.endTime ? Date.parse(run.endTime) : NaN
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return ''
  const sec = Math.round((end - start) / 1000)
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ${sec % 60}s`
  return `${Math.floor(min / 60)}h ${min % 60}m`
}

/** The host of a source URL, or the URL itself when it has none. */
export function sourceHost(url: string): string {
  return URL.canParse(url) ? new URL(url).host || url : url
}

/** The source that served an input of the record, found by any URL the run gives the input. */
export function servedSource(run: RunCrateModel | null, urls: string[]): string | undefined {
  return run?.inputs.find((input) => input.servedBy && input.contentUrls?.some((url) => urls.includes(url)))?.servedBy
}

/** The one bucket folder every result went to; null when they are spread out or not in a bucket. */
export function resultsFolder(run: RunCrateModel, endpoint?: string | null): { bucket: string; prefix: string } | null {
  const places = run.outputs.map((file) => {
    const key = parseDataIdentity(file, endpoint).s3
    return key ? { bucket: key.bucket, prefix: key.key.includes('/') ? key.key.slice(0, key.key.lastIndexOf('/')) : '' } : null
  })
  const first = places[0]
  return first && places.every((place) => place?.bucket === first.bucket && place.prefix === first.prefix) ? first : null
}
