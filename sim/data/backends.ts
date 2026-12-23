// A group's own storages on one node: backends, import roots, links into buckets, file rules,
// renames, the group's storage default and where each bucket keeps its bytes.
// Nothing outside is contacted: a probe of remote storage fails as an unreachable store does.
import type {
  BackendImport,
  BackendImportRenames,
  BackendImportRequest,
  BucketLimits,
  DuplicatePreview,
  FileRule,
  GroupBackendRequest,
  GroupBackendResponse,
  GroupRoutingResponse,
  ImportRoot,
  LinkStatus,
  RoutingTarget,
  StorageBucket,
} from '../../src/lib/api'
import { isoTime, paging, readJson, type Context, type Handler } from '../context'
import { json, Refusal, refuse } from '../router'
import type { Group } from '../world'
import { groupAccess, noContent } from './access'
import { dataArea, profileOf, type SimBackend, type SimImport } from './model'
import { checkedLimits, openLink } from './spread'

export const backendRoutes: Record<string, Handler> = {
  'GET /data/groups/{group_id}/storage/backends': (context) => json({ backends: backendsHere(context, groupAccess(context, true).group).map(publicBackend) }),
  'POST /data/groups/{group_id}/storage/backends': createBackend,
  'PUT /data/groups/{group_id}/storage/backends/{backend_id}': replaceBackend,
  'DELETE /data/groups/{group_id}/storage/backends/{backend_id}': deleteBackend,
  'POST /data/groups/{group_id}/storage/backends/{backend_id}/enable': (context) => {
    const backend = ownBackend(context)
    backend.disabled = false
    context.state.changed()
    return json(publicBackend(backend))
  },
  'GET /data/groups/{group_id}/storage/import-roots': (context) => (groupAccess(context, true), json({ roots: importRoots() })),
  'GET /data/groups/{group_id}/storage/imports': (context) => json({ imports: importsHere(context, groupAccess(context, true).group).map(publicImport) }),
  'POST /data/groups/{group_id}/storage/imports': createImport,
  'GET /data/groups/{group_id}/storage/imports/{import_id}': (context) => json(publicImport(ownImport(context))),
  'PUT /data/groups/{group_id}/storage/imports/{import_id}': updateImport,
  'DELETE /data/groups/{group_id}/storage/imports/{import_id}': deleteImport,
  'POST /data/groups/{group_id}/storage/imports/{import_id}/run': runImport,
  'GET /data/groups/{group_id}/storage/imports/{import_id}/discovery': (context) => json({ rules: fileRules(context).get(ownImport(context).import_id) ?? [] }),
  'PUT /data/groups/{group_id}/storage/imports/{import_id}/discovery': saveRules,
  // No clean-up step ever runs here, and no file is stored twice.
  'GET /data/groups/{group_id}/storage/imports/{import_id}/organize/job': (context) => (ownImport(context), json(null)),
  'GET /data/groups/{group_id}/storage/imports/{import_id}/organize/status': (context) => (ownImport(context), json({ conflicts: [] } satisfies LinkStatus)),
  'POST /data/groups/{group_id}/storage/imports/{import_id}/organize/duplicates/preview': (context) => (ownImport(context), json({ total: 0, bytes: 0, complete: true, items: [], next: null } satisfies DuplicatePreview)),
  'GET /data/groups/{group_id}/storage/imports/{import_id}/rename': (context) => (ownImport(context), json({ count: 0, complete: true, files: [], next: null, progress: null } satisfies BackendImportRenames)),
  'POST /data/groups/{group_id}/storage/imports/{import_id}/rename': (context) => {
    ownImport(context)
    const now = context.state.now()
    return json({ migrated: 0, skipped: 0, failed: 0, started_at_ms: now, finished_at_ms: now })
  },
  'GET /data/groups/{group_id}/storage/routing': (context) => json(groupRouting(context, groupAccess(context, true).group)),
  'PUT /data/groups/{group_id}/storage/routing': putGroupRouting,
  'GET /data/groups/{group_id}/storage/buckets': storageBuckets,
}

// Every node offers one read-only instrument folder to every group, as an operator may.
function importRoots(): ImportRoot[] {
  return [{ name: 'instrument-share', writable: false }]
}

function backendsHere(context: Context, group: Group): SimBackend[] {
  return dataArea(context.state).backends.filter((backend) => backend.group_id === group.id && backend.nodeSlug === context.node.slug)
}

function importsHere(context: Context, group: Group): SimImport[] {
  return dataArea(context.state).imports.filter((entry) => entry.groupId === group.id && entry.nodeSlug === context.node.slug)
}

function publicBackend(backend: SimBackend): GroupBackendResponse {
  const { nodeSlug: _node, ...rest } = backend
  return rest
}

function publicImport(entry: SimImport): BackendImport {
  const { groupId: _group, nodeSlug: _node, ...rest } = entry
  return rest
}

function ownBackend(context: Context): SimBackend {
  const { group } = groupAccess(context, true)
  return backendsHere(context, group).find((backend) => backend.backend_id === context.params.backend_id) ?? refuse(404, 'Not found')
}

function ownImport(context: Context): SimImport {
  const { group } = groupAccess(context, true)
  return importsHere(context, group).find((entry) => entry.import_id === context.params.import_id) ?? refuse(404, 'Not found')
}

const KINDS = ['s3', 'gcs', 'azblob', 'azdls', 'b2', 'fs']

function validBackend(body: GroupBackendRequest) {
  if (!body.name?.trim() || !KINDS.includes(String(body.kind).toLowerCase())) refuse(400, 'Unknown kind or missing name')
  const config = body.public_config ?? {}
  if (body.kind === 'fs') {
    if (!importRoots().some((root) => root.name === config.root)) refuse(400, 'The import root is not offered to this group.')
    if (config.folder && !config.folder.endsWith('/')) refuse(400, 'A folder ends with /.')
    return
  }
  if (config.endpoint && !config.endpoint.startsWith('https://')) refuse(400, 'An endpoint must be an https URL.')
  // The probe writes a test object to the storage; no remote store is reachable from here.
  refuse(400, 'The probe failed: the storage did not answer.')
}

async function createBackend(context: Context): Promise<Response> {
  const { group } = groupAccess(context, true)
  const body = await readJson<GroupBackendRequest>(context)
  validBackend(body)
  const backend: SimBackend = { nodeSlug: context.node.slug, backend_id: context.state.nextId('backend'), group_id: group.id, kind: body.kind, name: body.name.trim(), public_config: { ...body.public_config }, disabled: false, cleanup: body.cleanup ?? { mode: 'retain' } }
  dataArea(context.state).backends.push(backend)
  context.state.changed()
  return json(publicBackend(backend), 201)
}

async function replaceBackend(context: Context): Promise<Response> {
  const backend = ownBackend(context)
  const body = await readJson<GroupBackendRequest>(context)
  if (body.kind !== backend.kind) refuse(400, 'The kind of a backend stays.')
  validBackend(body)
  backend.name = body.name.trim()
  backend.public_config = { ...body.public_config }
  backend.cleanup = body.cleanup ?? { mode: 'retain' }
  context.state.changed()
  return json(publicBackend(backend))
}

function deleteBackend(context: Context): Response {
  const backend = ownBackend(context)
  const area = dataArea(context.state)
  const used = area.imports.some((entry) => entry.backend_id === backend.backend_id || entry.write_backend_id === backend.backend_id) || [...area.profiles.values()].some((profile) => profile.backendId === backend.backend_id)
  if (used) refuse(409, 'A bucket or link still uses this storage.')
  area.backends.splice(area.backends.indexOf(backend), 1)
  context.state.changed()
  return noContent()
}

function relativeFolder(value: string | undefined): string {
  const folder = value ?? ''
  if (folder && (!folder.endsWith('/') || folder.startsWith('/') || folder.split('/').includes('..'))) refuse(400, 'A folder is a relative path ending with /.')
  return folder
}

async function createImport(context: Context): Promise<Response> {
  const { group } = groupAccess(context, true)
  const body = await readJson<BackendImportRequest>(context)
  const backend = backendsHere(context, group).find((entry) => entry.backend_id === body.backend_id) ?? refuse(400, 'Unknown backend')
  const bucket = context.state.world.buckets.find((entry) => entry.name === body.bucket && entry.groupId === group.id && entry.nodeSlug === context.node.slug) ?? refuse(400, 'The bucket is not on this node or not in this group.')
  const keyPrefix = relativeFolder(body.key_prefix)
  const backendPrefix = relativeFolder(body.backend_prefix)
  const overlap = importsHere(context, group).some((entry) => entry.bucket === bucket.name && (entry.key_prefix.startsWith(keyPrefix) || keyPrefix.startsWith(entry.key_prefix)))
  if (overlap) throw new Refusal(409, 'Another rule imports into an overlapping folder.', 'Conflict')
  const entry: SimImport = {
    import_id: context.state.nextId('import'),
    groupId: group.id,
    nodeSlug: context.node.slug,
    backend_id: backend.backend_id,
    backend_prefix: backendPrefix,
    bucket: bucket.name,
    key_prefix: keyPrefix,
    write_backend_id: body.write_backend_id ?? null,
    write_prefix: body.write_prefix ?? null,
    write_pattern: body.write_pattern ?? null,
    ...(body.schedule ? { schedule: body.schedule } : {}),
    created_at: isoTime(context.state.now()),
    last_run: null,
  }
  dataArea(context.state).imports.push(entry)
  context.state.changed()
  return json(publicImport(entry), 201)
}

async function updateImport(context: Context): Promise<Response> {
  const entry = ownImport(context)
  const body = await readJson<{ schedule?: string | null; write_pattern?: string }>(context)
  if (body.schedule && body.schedule.trim().split(/\s+/).length !== 5) refuse(400, 'A schedule has five fields.')
  if (body.schedule) entry.schedule = body.schedule
  else delete entry.schedule
  if (body.write_pattern !== undefined) entry.write_pattern = body.write_pattern
  context.state.changed()
  return json(publicImport(entry))
}

function deleteImport(context: Context): Response {
  const entry = ownImport(context)
  const area = dataArea(context.state)
  if (area.spreads.has(entry.bucket) && entry.key_prefix === '') refuse(409, 'The link holds files of the bucket.')
  area.imports.splice(area.imports.indexOf(entry), 1)
  context.state.changed()
  return noContent()
}

// A run lists the storage folder: a local import root has nothing new, a remote store fails.
function runImport(context: Context): Response {
  const entry = ownImport(context)
  if (entry.last_run?.state === 'running') throw new Refusal(409, 'The last run of this rule has not finished.', 'Conflict')
  const backend = dataArea(context.state).backends.find((candidate) => candidate.backend_id === entry.backend_id)
  const local = backend?.kind === 'fs'
  const jobId = context.state.nextId('import-run')
  entry.last_run = { job_id: jobId, state: local ? 'succeeded' : 'failed', started_at: isoTime(context.state.now()), imported: 0, skipped: 0, failed: 0, errors: [], error: local ? null : 'The storage did not answer.' }
  context.state.changed()
  return json({ job_id: jobId })
}

function fileRules(context: Context): Map<string, FileRule[]> {
  return context.state.area('data-rules', () => new Map<string, FileRule[]>())
}

async function saveRules(context: Context): Promise<Response> {
  const entry = ownImport(context)
  const body = await readJson<{ rules?: FileRule[] }>(context)
  const rules = body.rules ?? refuse(400, 'Bad request')
  const patterns = new Set<string>()
  for (const rule of rules) {
    if (!rule.pattern || patterns.has(rule.pattern)) refuse(400, 'Patterns overlap')
    patterns.add(rule.pattern)
    relativeFolder(rule.folder)
  }
  fileRules(context).set(entry.import_id, rules)
  context.state.changed()
  return json({ rules })
}

function groupRouting(context: Context, group: Group): GroupRoutingResponse {
  const stored = dataArea(context.state).groupRouting.get(`${group.id}@${context.node.slug}`)
  const target: RoutingTarget | null = stored?.backendId ? { backend_id: stored.backendId } : null
  return { group_id: group.id, default_target: target, bucket_template: stored?.template ?? null, bucket: stored?.shared ?? null, ...(stored?.limits ? { bucket_limits: stored.limits } : {}), warnings: [] }
}

async function putGroupRouting(context: Context): Promise<Response> {
  const { group } = groupAccess(context, true)
  const body = await readJson<{ default_target?: RoutingTarget | null; bucket_template?: string | null; bucket?: string | null; bucket_limits?: BucketLimits | null }>(context)
  const backendId = body.default_target?.backend_id ?? null
  if (body.default_target?.class) refuse(400, 'The group default names a backend.')
  if (backendId) {
    const backend = backendsHere(context, group).find((entry) => entry.backend_id === backendId) ?? refuse(400, 'The group does not own that backend.')
    if (backend.kind === 'fs') refuse(400, 'An fs backend serves imports only.')
  }
  const routes = dataArea(context.state).groupRouting
  const key = `${group.id}@${context.node.slug}`
  // Left out keeps the stored limits, an empty object clears them.
  const given = body.bucket_limits
  const limits = !given ? (routes.get(key)?.limits ?? null) : Object.keys(given).length ? checkedLimits(given) : null
  routes.set(key, { backendId, template: body.bucket_template || null, shared: body.bucket ?? null, limits: backendId ? limits : null })
  context.state.changed()
  return json(groupRouting(context, group))
}

// Group admins only, as the node gates it; the list names the storage each bucket writes to.
function storageBuckets(context: Context): Response {
  const { group } = groupAccess(context, true)
  const { limit } = paging(context.url, 100, 1000)
  const after = context.url.searchParams.get('after') ?? ''
  const own = context.state.world.buckets
    .filter((bucket) => bucket.groupId === group.id && bucket.nodeSlug === context.node.slug && bucket.name > after)
    .sort((left, right) => (left.name < right.name ? -1 : 1))
  const page = own.slice(0, limit).map((bucket): StorageBucket => {
    const profile = profileOf(context.state, bucket)
    const whole = openLink(context.state, bucket)
    const backend = dataArea(context.state).backends.find((entry) => entry.backend_id === profile.backendId)
    return { bucket: bucket.name, backend_id: profile.backendId, provider_bucket: backend?.public_config.bucket ?? whole?.backend_prefix.split('/')[0] ?? null, folder: null, shared: false, import_id: whole?.import_id ?? null, write_pattern: whole?.write_pattern ?? null }
  })
  return json({ buckets: page, next: own.length > limit ? page.at(-1)!.bucket : null })
}
