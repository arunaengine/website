// The linked folders of the simulated computer: their files, what is moving and the owner's decisions.
// The files come from the bucket a folder is linked to, so both sides show the same names.
import type { ActionRecord, EntryAction, EntrySide, EntryState, FolderCounters, FolderEntry, FolderMode, FolderState, RemoteBinding } from '../../src/lib/deviceApi'
import { refuse } from '../router'
import { hashParts, makeUlid } from '../random'
import type { SimState } from '../state'
import type { ObjectVersion } from '../storage'
import type { Bucket, Person } from '../world'
import { computer, firstName } from './computer'

const MIB = 1024 * 1024
const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const BIND_MS = 3_000

export interface SimFolder {
  id: string
  root: string
  groupId: string
  remote: RemoteBinding
  mode: FolderMode
  propagateDeletes: boolean
  state: FolderState
  createdMs: number
  reconciledMs: number | null
  entries: FolderEntry[]
  actions: ActionRecord[]
}

/** A file on its way: how far it is follows from the clock. */
export interface SimTransfer {
  id: string
  direction: 'upload' | 'download'
  folderId: string
  path: string
  bytes: number
  startMs: number
  durationMs: number
  /** Set on a transfer that failed and waits for its next try. */
  message: string | null
}

export interface FolderArea {
  ownerId: string
  folders: SimFolder[]
  transfers: SimTransfer[]
}

export function folderArea(state: SimState): FolderArea {
  const { owner } = computer(state)
  const area = state.area<FolderArea>('desktop-folders', () => seedFolders(state, owner))
  // Another person signed in on this computer, so it shows folders of their groups.
  if (area.ownerId !== owner.id) Object.assign(area, seedFolders(state, owner))
  settle(state, area)
  return area
}

export function findFolder(state: SimState, id: string): SimFolder {
  return folderArea(state).folders.find((folder) => folder.id === id) ?? refuse(404, 'Not found')
}

export function countersOf(folder: SimFolder): FolderCounters {
  const count = (...states: EntryState[]) => folder.entries.filter((entry) => states.includes(entry.state)).length
  return {
    in_sync: count('in_sync'),
    uploading: count('local_new', 'local_changed', 'local_deleted'),
    observed: folder.entries.length,
    conflicts: count('conflict'),
    pending_replacements: count('pending_replace'),
    remote_deleted: count('remote_deleted'),
    errors: count('error'),
  }
}

/** Links a folder; its files arrive a moment later. */
export function linkFolder(state: SimState, input: Pick<SimFolder, 'root' | 'groupId' | 'remote' | 'mode' | 'propagateDeletes'>): SimFolder {
  const area = folderArea(state)
  if (area.folders.some((folder) => folder.root === input.root)) refuse(409, 'That folder is linked already.')
  const folder: SimFolder = { ...input, id: state.nextId('folder'), state: 'binding', createdMs: state.now(), reconciledMs: null, entries: [], actions: [] }
  area.folders.push(folder)
  state.changed()
  return folder
}

/** Looks at the folder again: failed files are tried once more and then arrive. */
export function sweep(state: SimState, folder: SimFolder) {
  const area = folderArea(state)
  for (const transfer of area.transfers) {
    if (transfer.folderId !== folder.id || !transfer.message) continue
    Object.assign(transfer, { message: null, startMs: state.now(), durationMs: 20_000 })
  }
  for (const entry of folder.entries.filter((item) => item.state === 'error')) markSynced(state, folder, entry)
  folder.reconciledMs = state.now()
  state.changed()
}

/** Applies the owner's decision on one file, refused when the file changed since it was shown. */
export function decide(state: SimState, folder: SimFolder, path: string, action: EntryAction, expected: { fingerprint?: string; blake3?: string }): FolderEntry {
  const entry = folder.entries.find((item) => item.path === path) ?? refuse(404, 'Not found')
  if (entry.local?.fingerprint !== expected.fingerprint || entry.local?.blake3 !== expected.blake3) refuse(412, 'The local file changed since it was shown.')
  const before = entry.local?.blake3 ?? null
  if (action === 'replace_local') entry.local = entry.remote
  else if (action === 'remove_local') folder.entries = folder.entries.filter((item) => item !== entry)
  else if (action === 'resolve' && entry.conflicted_copy) {
    folder.entries.push({ ...entry, path: entry.conflicted_copy, local: entry.remote, state: 'in_sync', reason: null, conflicted_copy: null, message: null })
  }
  markSynced(state, folder, entry)
  record(state, folder, { action, scope: 'entry', path, before, after: action === 'remove_local' ? null : (entry.local?.blake3 ?? null) })
  return entry
}

/** Takes the realm's version of every waiting file at once. */
export function replaceAll(state: SimState, folder: SimFolder) {
  for (const entry of folder.entries.filter((item) => item.state === 'conflict' || item.state === 'pending_replace')) {
    entry.local = entry.remote
    markSynced(state, folder, entry)
  }
  record(state, folder, { action: 'replace_local', scope: 'all_pending', path: null, before: null, after: null })
}

function record(state: SimState, folder: SimFolder, entry: { action: string; scope: 'entry' | 'all_pending'; path: string | null; before: string | null; after: string | null }) {
  const actor = computer(state).owner.id
  folder.actions.push({ action: entry.action, scope: entry.scope, path: entry.path, actor, at_ms: state.now(), before_blake3: entry.before, after_blake3: entry.after, outcome: 'applied', message: null })
  state.changed()
}

// The local file is what both sides hold from now on; the bucket gets it when it differs.
function markSynced(state: SimState, folder: SimFolder, entry: FolderEntry) {
  const bucket = state.world.buckets.find((item) => item.name === folder.remote.bucket)
  if (bucket && entry.local && entry.local !== entry.remote) {
    const body = new Uint8Array(Math.min(entry.local.size ?? 0, 8 * MIB)).fill(10)
    entry.remote = sideOf(state.store.put(bucket, `${folder.remote.prefix}${entry.path}`, body, 'application/octet-stream', computer(state).owner.id))
  }
  Object.assign(entry, { state: 'in_sync', reason: null, conflicted_copy: null, message: null, updated_at_ms: state.now() })
}

// Moves what is due by now: a finished link lists its files, a finished transfer is in sync.
function settle(state: SimState, area: FolderArea) {
  const now = state.now()
  for (const folder of area.folders) {
    if (folder.state !== 'binding' || now - folder.createdMs < BIND_MS) continue
    folder.state = 'active'
    folder.reconciledMs = now
    folder.entries = remoteFiles(state, folder.remote).map((version) => syncedEntry(version, folder.remote.prefix))
  }
  for (const transfer of [...area.transfers]) {
    const folder = area.folders.find((item) => item.id === transfer.folderId)
    if (!folder) area.transfers = area.transfers.filter((item) => item !== transfer)
    else if (!transfer.message && folder.state === 'active' && now >= transfer.startMs + transfer.durationMs) {
      const entry = folder.entries.find((item) => item.path === transfer.path)
      if (entry && entry.state !== 'in_sync') markSynced(state, folder, entry)
    }
  }
}

function remoteFiles(state: SimState, remote: RemoteBinding): ObjectVersion[] {
  const bucket = state.world.buckets.find((item) => item.name === remote.bucket)
  return bucket ? state.store.list(bucket, remote.prefix, '', '', 1000).objects : []
}

function sideOf(version: ObjectVersion): EntrySide {
  const hash = hashParts(version.source, version.versionId).toString(16).padStart(8, '0')
  return { size: version.size, modified_at_ms: version.lastModifiedMs, fingerprint: `${version.size}-${version.lastModifiedMs}`, blake3: hash.repeat(8), version_id: version.versionId }
}

function syncedEntry(version: ObjectVersion, prefix: string): FolderEntry {
  const side = sideOf(version)
  return { path: version.key.slice(prefix.length), state: 'in_sync', local: side, remote: side, reason: null, conflicted_copy: null, message: null, updated_at_ms: version.lastModifiedMs }
}

const EXAMPLES: Array<{ name: string; prefix: string; mode: FolderMode; state: FolderState }> = [
  { name: 'Projects/sample-sheets', prefix: 'metadata/', mode: 'two_way', state: 'active' },
  { name: 'Sequencing/run-2026-12', prefix: 'raw/', mode: 'upload_only', state: 'active' },
  { name: 'Results/counts', prefix: 'processed/', mode: 'download_only', state: 'active' },
  { name: 'Pictures/plots', prefix: 'figures/', mode: 'two_way', state: 'paused' },
]

function seedFolders(state: SimState, owner: Person): FolderArea {
  const { world, seed } = state
  const now = state.now()
  const groups = world.groups.filter((group) => group.members.includes(owner.id) && !group.viewers.includes(owner.id))
  const buckets = world.buckets.filter((bucket) => groups.some((group) => group.id === bucket.groupId))
  const area: FolderArea = { ownerId: owner.id, folders: [], transfers: [] }
  EXAMPLES.forEach((example, index) => {
    const bucket = holding(state, buckets, example.prefix, index)
    if (!bucket) return
    const createdMs = now - (40 - index * 9) * DAY_MS
    const remote = { node_id: state.node(bucket.nodeSlug).id, bucket: bucket.name, prefix: example.prefix }
    const entries = remoteFiles(state, remote).map((version) => syncedEntry(version, example.prefix))
    area.folders.push({
      id: makeUlid(createdMs, seed, 'folder', owner.id, index), root: `/home/${firstName(owner)}/${example.name}`, groupId: bucket.groupId, remote,
      mode: example.mode, propagateDeletes: true, state: example.state, createdMs, reconciledMs: now - (index + 1) * MINUTE_MS, entries, actions: [],
    })
  })
  const [sheets, reads, counts] = area.folders
  if (sheets) seedDecisions(sheets, owner, now)
  if (reads) seedUploads(state, area, reads, now)
  if (counts?.entries[0]) {
    const [first] = counts.entries
    Object.assign(first!, { state: 'remote_new', local: null })
    area.transfers.push({ id: makeUlid(now, seed, 'transfer', counts.id), direction: 'download', folderId: counts.id, path: first!.path, bytes: first!.remote!.size ?? 0, startMs: now, durationMs: 45_000, message: null })
  }
  return area
}

/** The next bucket that holds files under the prefix, starting at another one for each folder. */
function holding(state: SimState, buckets: Bucket[], prefix: string, from: number): Bucket | undefined {
  return [...buckets.slice(from), ...buckets.slice(0, from)].find((bucket) => state.store.list(bucket, prefix, '', '', 1).objects.length > 0)
}

// One file of each kind that waits for its owner, and a past decision for the history.
function seedDecisions(folder: SimFolder, owner: Person, now: number) {
  const edited = (entry: FolderEntry, agoMs: number): EntrySide => ({ ...entry.local!, size: (entry.local!.size ?? 0) + 214, modified_at_ms: now - agoMs, fingerprint: `edited-${agoMs}`, blake3: 'c4'.repeat(32) })
  const [conflict, waiting, deleted, failed] = folder.entries
  if (conflict) Object.assign(conflict, { state: 'conflict', local: edited(conflict, 95 * MINUTE_MS), conflicted_copy: copyName(conflict.path) })
  if (waiting) Object.assign(waiting, { state: 'pending_replace', local: edited(waiting, 5 * DAY_MS), reason: 'local_modified' })
  if (deleted) Object.assign(deleted, { state: 'remote_deleted', remote: null })
  if (failed) Object.assign(failed, { state: 'error', message: 'The file could not be read: permission denied.' })
  const kept = folder.entries.at(-1)
  if (kept) folder.actions.push({ action: 'keep_local', scope: 'entry', path: kept.path, actor: owner.id, at_ms: now - 2 * DAY_MS, before_blake3: null, after_blake3: null, outcome: 'applied', message: null })
}

function copyName(path: string): string {
  return path.replace(/(\.[^.]+)?$/, ' (Aruna copy)$1')
}

// Three new sequencing files: one is almost sent, one has just started and one waits for its next try.
function seedUploads(state: SimState, area: FolderArea, folder: SimFolder, now: number) {
  const files = [
    { path: 'S25_R1.fastq', bytes: 7 * MIB, startMs: now - 20_000, durationMs: 60_000, message: null },
    { path: 'S25_R2.fastq', bytes: 6 * MIB, startMs: now, durationMs: 90_000, message: null },
    { path: 'S26_R1.fastq', bytes: 5 * MIB, startMs: now, durationMs: 0, message: 'The node closed the connection.' },
  ]
  files.forEach((file, index) => {
    const local = { size: file.bytes, modified_at_ms: now - 4 * MINUTE_MS, fingerprint: `new-${index}`, blake3: `${index}b`.repeat(32), version_id: null }
    folder.entries.push({ path: file.path, state: 'local_new', local, remote: null, reason: null, conflicted_copy: null, message: null, updated_at_ms: now })
    area.transfers.push({ ...file, id: makeUlid(now, state.seed, 'transfer', folder.id, index), direction: 'upload', folderId: folder.id })
  })
}
