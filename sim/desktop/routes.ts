// Device routes: only the simulated computer's own node serves them; a server answers 404
// before any sign-in check, as the real one does.
import type { DeviceDraft, EntryAction, FolderMode } from '../../src/lib/deviceApi'
import { FOLDER_MODES } from '../../src/lib/deviceApi'
import { paging, readJson, signedIn, type Context, type Handler } from '../context'
import { checkRoutes } from '../datasets/checks'
import { datasetStore } from '../datasets/store'
import { runningOn } from '../compute/store'
import { json, refuse } from '../router'
import { everyNode } from '../world'
import { adopt, computer } from './computer'
import { countersOf, decide, findFolder, folderArea, linkFolder, replaceAll, sweep, type SimFolder, type SimTransfer } from './folders'

export const deviceRoutes: Record<string, Handler> = Object.fromEntries(
  Object.entries({
    'GET /device/folders': (context) => json({ folders: folderArea(context.state).folders.map(folderView) }),
    'POST /device/folders': bind,
    'GET /device/folders/{folder_id}': (context) => json(folderView(folder(context))),
    'DELETE /device/folders/{folder_id}': unbind,
    'POST /device/folders/{folder_id}/pause': (context) => json(folderView(Object.assign(folder(context), { state: 'paused' }))),
    'POST /device/folders/{folder_id}/resume': (context) => json(folderView(Object.assign(folder(context), { state: 'active' }))),
    'POST /device/folders/{folder_id}/sync': (context) => (sweep(context.state, folder(context)), json(folderView(folder(context)))),
    'GET /device/folders/{folder_id}/entries': entries,
    'POST /device/folders/{folder_id}/entries/{path}/actions': entryAction,
    'GET /device/folders/{folder_id}/actions': (context) => json({ actions: folder(context).actions, next_cursor: null }),
    'POST /device/folders/{folder_id}/actions': folderAction,
    'POST /device/buckets': createBucket,
    'GET /device/transfers': transfers,
    'GET /device/compute': compute,
    'GET /device/compute/runs/{job_id}/crate': () => refuse(404, 'This computer wrote no run record for that run.'),
    'GET /device/drafts': (context) => json({ drafts: drafts(context) }),
    'POST /device/drafts/preview': (context) => checkRoutes['POST /metadata/profile/validation/preview']!(context),
    'GET /device/documents': (context) => json({ documents: documents(context).map((entry) => entry.known) }),
    'PUT /device/documents/{document_id}/selection': select,
    'GET /device/sync/status': syncStatus,
    'POST /device/sync/run': (context) => {
      for (const entry of folderArea(context.state).folders) if (entry.state === 'active') sweep(context.state, entry)
      return json({ started: true })
    },
  } satisfies Record<string, Handler>).map(([route, handler]) => [route, ownNode(handler)]),
)

// The owner of the computer is whoever signs in on it; a server has none of these routes.
function ownNode(handler: Handler): Handler {
  return (context) => {
    if (context.node.kind !== 'user') return refuse(404, 'Not found')
    adopt(context.state, signedIn(context))
    return handler(context)
  }
}

function folder(context: Context): SimFolder {
  return findFolder(context.state, context.params.folder_id!)
}

function folderView(entry: SimFolder) {
  const { id, root, groupId, remote, mode, propagateDeletes, state, createdMs, reconciledMs } = entry
  return {
    folder_id: id, root, local_bucket: `folder-${id.toLowerCase()}`, group_id: groupId, remote, mode, propagate_deletes: propagateDeletes, state,
    counters: countersOf(entry), last_reconcile_ms: reconciledMs, created_at_ms: createdMs, message: null, last_error: null, last_error_at_ms: null,
  }
}

interface BindBody {
  root?: string
  group_id?: string
  remote_node_id?: string
  remote_bucket?: string
  remote_prefix?: string
  create_bucket?: boolean
  mode?: string
  propagate_deletes?: boolean
}

async function bind(context: Context): Promise<Response> {
  const { state } = context
  const person = signedIn(context)
  const body = await readJson<BindBody>(context)
  if (!body.root?.startsWith('/')) refuse(400, 'The folder must be an absolute path.')
  if (!FOLDER_MODES.includes(body.mode as FolderMode)) refuse(400, 'Unknown mode')
  const group = state.group(body.group_id ?? '')
  state.requireWriter(person, group)
  const name = body.remote_bucket ?? ''
  if (body.create_bucket) state.addBucket(name, group.id, slugOf(context, body.remote_node_id))
  else if (state.bucket(name).groupId !== group.id) refuse(400, 'The bucket belongs to another group.')
  const linked = linkFolder(state, {
    root: body.root!, groupId: group.id, remote: { node_id: body.remote_node_id ?? '', bucket: name, prefix: body.remote_prefix ?? '' },
    mode: body.mode as FolderMode, propagateDeletes: body.propagate_deletes !== false,
  })
  return json(folderView(linked), 201)
}

function slugOf(context: Context, nodeId: string | undefined): string {
  return everyNode(context.state.world).find((node) => node.id === nodeId)?.slug ?? refuse(400, 'Unknown node')
}

async function createBucket(context: Context): Promise<Response> {
  const body = await readJson<{ name?: string; group_id?: string; node_id?: string }>(context)
  const group = context.state.group(body.group_id ?? '')
  context.state.requireWriter(signedIn(context), group)
  context.state.addBucket(body.name ?? '', group.id, slugOf(context, body.node_id))
  return json({ name: body.name, node_id: body.node_id, group_id: group.id }, 201)
}

function unbind(context: Context): Response {
  const area = folderArea(context.state)
  const gone = folder(context)
  area.folders = area.folders.filter((entry) => entry !== gone)
  context.state.changed()
  return new Response(null, { status: 204 })
}

function entries(context: Context): Response {
  const wanted = context.url.searchParams.get('state')
  const { limit, offset } = paging(context.url, 50)
  const all = folder(context).entries.filter((entry) => !wanted || entry.state === wanted)
  return json({ entries: all.slice(offset, offset + limit), next_cursor: offset + limit < all.length ? String(offset + limit) : null })
}

const ACTIONS: EntryAction[] = ['replace_local', 'keep_local', 'remove_local', 'resolve']

async function entryAction(context: Context): Promise<Response> {
  const body = await readJson<{ action?: EntryAction; expected?: { fingerprint?: string; blake3?: string } }>(context)
  if (!body.action || !ACTIONS.includes(body.action)) refuse(400, 'Unknown action')
  return json(decide(context.state, folder(context), context.params.path!, body.action!, body.expected ?? {}))
}

async function folderAction(context: Context): Promise<Response> {
  const body = await readJson<{ confirm?: string }>(context)
  const entry = folder(context)
  if (body.confirm !== entry.root.split('/').at(-1)) refuse(400, 'Type the folder name to confirm.')
  replaceAll(context.state, entry)
  return json(folderView(entry))
}

function transfers(context: Context): Response {
  const area = folderArea(context.state)
  const view = (transfer: SimTransfer) => {
    const from = area.folders.find((entry) => entry.id === transfer.folderId)!
    const share = Math.min(1, Math.max(0, (context.state.now() - transfer.startMs) / transfer.durationMs))
    const paused = from.state !== 'active'
    const state = transfer.message ? 'retrying' : share >= 1 ? 'done' : paused ? 'queued' : 'transferring'
    return {
      id: transfer.id, direction: transfer.direction, folder_id: transfer.folderId, path: transfer.path, bucket: from.remote.bucket, key: `${from.remote.prefix}${transfer.path}`,
      state, bytes_total: transfer.bytes, bytes_done: transfer.message || paused ? 0 : Math.round(transfer.bytes * share), attempts: transfer.message ? 2 : 1,
      next_attempt_ms: transfer.message ? context.state.now() + 120_000 : null, message: transfer.message,
    }
  }
  const of = (direction: SimTransfer['direction']) => area.transfers.filter((entry) => entry.direction === direction).map(view)
  return json({ uploads: of('upload'), downloads: of('download') })
}

function compute(context: Context): Response {
  const { settings } = computer(context.state)
  const { backend, maxCpuCores, maxRamBytes, maxDiskBytes, maxConcurrent } = settings.compute
  const enabled = backend !== 'off'
  return json({
    enabled, backend: enabled ? (backend === 'auto' ? 'docker' : backend) : null, healthy: enabled, paused: false, message: null, queued: 0,
    limits: { max_cpu_cores: maxCpuCores, max_ram_bytes: maxRamBytes, max_disk_bytes: maxDiskBytes, max_concurrent: maxConcurrent },
    running: runningOn(context.state, context.node.slug).length,
  })
}

/** The documents this computer knows: those of the owner's groups, the first two kept offline. */
function documents(context: Context) {
  const store = datasetStore(context.state)
  const person = signedIn(context)
  const kept = context.state.area('desktop-offline', () => new Map<string, boolean>())
  return store.visible(person).filter((document) => store.isMember(document.groupId, person)).map((document, index) => {
    const selected = kept.get(document.id) ?? index < 2
    const clock = document.branches.get('main')?.length ?? 1
    return { document, known: { documentId: document.id, path: document.path, groupId: document.groupId, selected, origin: 'realm', localClockSize: selected ? clock : 0, realmClockSize: clock } }
  })
}

async function select(context: Context): Promise<Response> {
  const { selected } = await readJson<{ selected?: boolean }>(context)
  const id = context.params.document_id!
  if (!documents(context).some((entry) => entry.document.id === id)) refuse(404, 'Not found')
  context.state.area('desktop-offline', () => new Map<string, boolean>()).set(id, selected === true)
  return json(documents(context).find((entry) => entry.document.id === id)!.known)
}

function drafts(context: Context): DeviceDraft[] {
  const person = signedIn(context)
  const group = context.state.world.groups.find((entry) => entry.members.includes(person.id) && !entry.viewers.includes(person.id))
  if (!group) return []
  return [{ draft_id: context.state.world.epochMs.toString(36), group_id: group.id, path: 'datasets/field-notes-december', public: false, status: 'pending', document_id: null, created_at_ms: context.state.now() - 7_200_000 }]
}

function syncStatus(context: Context): Response {
  const { folders } = folderArea(context.state)
  const kept = documents(context).filter((entry) => entry.known.selected)
  const datasets = folders.map((entry) => {
    const counters = countersOf(entry)
    return { folderId: entry.id, label: entry.root.split('/').at(-1)!, state: entry.state === 'binding' ? 'pending' : entry.state, pendingUploads: counters.uploading, unsyncedFiles: counters.uploading, conflicts: counters.conflicts + counters.pending_replacements + counters.remote_deleted, lastError: null }
  })
  const lastSyncMs = Math.max(0, ...folders.map((entry) => entry.reconciledMs ?? 0))
  return json({
    realmReachable: true, lastSyncMs: lastSyncMs || null, pendingTotal: datasets.reduce((sum, entry) => sum + entry.pendingUploads, 0), datasets,
    documents: kept.map(({ document }) => ({ documentId: document.id, path: document.path, groupId: document.groupId, state: 'synced', pendingEdits: 0, localOnly: false, validationFindings: 0, lastError: null, lastSyncedMs: lastSyncMs || null })),
  })
}
