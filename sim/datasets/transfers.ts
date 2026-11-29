// RO-Crate archives in and out: an upload, an import that writes the files and creates the dataset,
// and an export that packs the dataset with its readable files; both run as compute jobs.
import type { ArchiveReportRow, ExportReportDetail, ImportReportDetail } from '../../src/lib/rocrateArchive'
import { isoTime, nodeAddress, readJson, signedIn, type Context, type Handler } from '../context'
import { isTerminal, phaseAt, type SimJob } from '../compute/model'
import { computeArea } from '../compute/store'
import { systemJob } from '../data/jobs'
import { zipArchive, zipEntries, type ZipEntry } from '../data/zip'
import { hashParts } from '../random'
import { json, Refusal, refuse } from '../router'
import type { SimState } from '../state'
import type { Bucket, Person } from '../world'
import { copyOf, DESCRIPTOR_ID, typesOf, type Crate } from './crate'
import { admission, readable } from './documents'
import { datasetStore } from './store'

export const transferRoutes: Record<string, Handler> = {
  'POST /metadata/rocrate/uploads': uploadArchive,
  'POST /metadata/rocrate/imports': submitImport,
  'POST /metadata/{document_id}/rocrate/exports': submitExport,
}

interface Upload {
  bytes: Uint8Array
  userId: string
  nodeSlug: string
  expiresAtMs: number
  claimed: boolean
}

interface Transfer {
  rows: Array<ArchiveReportRow<ImportReportDetail | ExportReportDetail>>
  digest: string
  artifact: { bytes: Uint8Array; name: string } | null
}

interface TransferArea {
  uploads: Map<string, Upload>
  jobs: Map<string, Transfer>
  keys: Map<string, string>
}

const UPLOAD_MS = 3_600_000
const MAX_ACTIVE = 4

function transferArea(state: SimState): TransferArea {
  return state.area('rocrate-transfers', () => ({ uploads: new Map(), jobs: new Map(), keys: new Map() }))
}

/** A content digest of 64 hex digits; the node names a BLAKE3 hash here. */
function digestOf(bytes: Uint8Array): string {
  let text = ''
  for (let index = 0; index < bytes.length; index += 4096) text += String.fromCharCode(...bytes.subarray(index, index + 4096))
  return [0, 1, 2, 3, 4, 5, 6, 7].map((turn) => hashParts('content', turn, text).toString(16).padStart(8, '0')).join('')
}

function jobUrls(context: Context, jobId: string) {
  const api = nodeAddress(context.origin, context.node.slug).api
  return { owner_node_url: api, status_url: `${api}/compute/jobs/${jobId}`, report_url: `${api}/compute/jobs/${jobId}/report` }
}

function activeTransfers(state: SimState, person: Person): number {
  const now = state.now()
  return computeArea(state).jobs.filter((job) => transferArea(state).jobs.has(job.id) && job.userId === person.id && !isTerminal(phaseAt(job, now).state)).length
}

async function uploadArchive(context: Context): Promise<Response> {
  const person = signedIn(context)
  const type = (context.request.headers.get('Content-Type') ?? '').split(';')[0]!.trim()
  if (type !== 'application/zip' && type !== 'application/vnd.eln+zip') refuse(400, 'Content-Type is neither application/zip nor application/vnd.eln+zip')
  const bytes = new Uint8Array(await context.request.arrayBuffer())
  const uploadId = context.state.nextId('upload')
  const expiresAtMs = context.state.now() + UPLOAD_MS
  transferArea(context.state).uploads.set(uploadId, { bytes, userId: person.id, nodeSlug: context.node.slug, expiresAtMs, claimed: false })
  return json({ upload_id: uploadId, blake3: digestOf(bytes), size: bytes.length, expires_at: isoTime(expiresAtMs), owner_node_url: nodeAddress(context.origin, context.node.slug).api }, 201)
}

/** The crate file of an archive: at its root, or in its one top folder as an ELN file keeps it. */
function crateEntry(entries: ZipEntry[]): { crate: ZipEntry; root: string } | null {
  const crate = entries.find((entry) => entry.name === DESCRIPTOR_ID) ?? entries.find((entry) => /^[^/]+\/ro-crate-metadata\.json$/.test(entry.name))
  return crate ? { crate, root: crate.name.slice(0, -DESCRIPTOR_ID.length) } : null
}

async function submitImport(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<{ source?: { kind?: string; upload_id?: string }; target?: { bucket?: string; prefix?: string }; metadata?: { group_id?: string; path?: string; public?: boolean }; idempotency_key?: string }>(context)
  const area = transferArea(context.state)
  const replay = body.idempotency_key ? area.keys.get(`${person.id}:${body.idempotency_key}`) : undefined
  if (replay) return json({ job_id: replay, created: false, ...jobUrls(context, replay) }, 202)
  const upload = area.uploads.get(body.source?.upload_id ?? '')
  if (body.source?.kind !== 'upload' || !upload || upload.userId !== person.id || upload.nodeSlug !== context.node.slug || upload.claimed) refuse(404, 'The upload could not be found.')
  if (upload.expiresAtMs < context.state.now()) refuse(400, 'The upload expired.')
  const { bucket: name, prefix = '' } = body.target ?? {}
  const { group_id: groupId, path } = body.metadata ?? {}
  if (!name || !groupId || !path?.trim()) refuse(400, 'Bucket, prefix and metadata path must be given.')
  const bucket = context.state.world.buckets.find((entry) => entry.name === name && entry.nodeSlug === context.node.slug) ?? refuse(404, 'The target bucket is not on this node.')
  const group = context.state.group(groupId)
  if (bucket.groupId !== group.id || !group.members.includes(person.id) || group.viewers.includes(person.id)) refuse(403, 'You may not write to that group, bucket or prefix.')
  const store = datasetStore(context.state)
  if ([...store.documents.values()].some((document) => document.groupId === group.id && document.path === path.trim())) refuse(409, 'The metadata path already exists.')
  if (activeTransfers(context.state, person) >= MAX_ACTIVE) refuse(409, 'Too many RO-Crate transfers are active.')
  upload.claimed = true
  const outcome = await importArchive(context, person, upload.bytes, bucket, prefix, { groupId: group.id, path: path.trim(), public: Boolean(body.metadata?.public) })
  const job = systemJob(context, person, 'import_rocrate', { groupId: group.id, bucket }, outcome.failed ? { fate: 'failed', error: { message: outcome.failed, kind: 'permanent' } } : {}, { unit: 'entries', total: outcome.rows.length })
  job.result = { document_id: outcome.documentId, entries_total: outcome.rows.length, imported: outcome.rows.filter((row) => row.code === 'imported').length, unlisted: outcome.rows.filter((row) => row.code === 'unlisted').length, failed: outcome.rows.filter((row) => row.code === 'invalid').length, report_digest: outcome.digest }
  area.jobs.set(job.id, { rows: outcome.rows, digest: outcome.digest, artifact: null })
  if (body.idempotency_key) area.keys.set(`${person.id}:${body.idempotency_key}`, job.id)
  return json({ job_id: job.id, created: true, ...jobUrls(context, job.id) }, 202)
}

// Files the crate names go to the bucket under the prefix; the crate then names them by their key.
async function importArchive(context: Context, person: Person, bytes: Uint8Array, bucket: Bucket, prefix: string, metadata: { groupId: string; path: string; public: boolean }) {
  const rows: Array<ArchiveReportRow<ImportReportDetail>> = []
  let entries: ZipEntry[] = []
  try {
    entries = await zipEntries(bytes)
  } catch (error) {
    return { rows, digest: digestOf(bytes), documentId: null, failed: `The archive cannot be read: ${error instanceof Error ? error.message : String(error)}` }
  }
  const found = crateEntry(entries)
  if (!found) return { rows, digest: digestOf(bytes), documentId: null, failed: 'The archive holds no ro-crate-metadata.json.' }
  let crate: Crate
  try {
    crate = JSON.parse(new TextDecoder().decode(found.crate.body)) as Crate
  } catch {
    return { rows, digest: digestOf(bytes), documentId: null, failed: 'The ro-crate-metadata.json is not JSON.' }
  }
  const store = datasetStore(context.state)
  const refused = admission(store, crate, metadata.groupId, metadata.path)
  if (refused) {
    const detail = (await refused.json()) as { error: string }
    rows.push({ entry_key: found.crate.name, code: 'invalid', message: detail.error, detail: { archive_path: found.crate.name } })
    return { rows, digest: digestOf(bytes), documentId: null, failed: detail.error }
  }
  const imported = copyOf(crate)
  const named = new Set(imported['@graph'].filter((entity) => typesOf(entity).includes('File')).map((entity) => String(entity['@id'])))
  for (const entry of entries) {
    if (entry === found.crate || !entry.name.startsWith(found.root)) continue
    const relative = entry.name.slice(found.root.length)
    if (!named.has(relative)) {
      rows.push({ entry_key: entry.name, code: 'unlisted', message: 'The crate names no File entity for this entry.', detail: { archive_path: entry.name } })
      continue
    }
    const key = `${prefix}${relative}`
    const version = context.state.store.put(bucket, key, entry.body, 'application/octet-stream', person.id)
    const id = `s3://${bucket.name}/${key}`
    for (const entity of imported['@graph']) if (entity['@id'] === relative) entity['@id'] = id
    for (const entity of imported['@graph']) {
      if (!Array.isArray(entity.hasPart)) continue
      entity.hasPart = entity.hasPart.map((part: unknown) => ((part as { '@id'?: string })?.['@id'] === relative ? { '@id': id } : part))
    }
    rows.push({ entry_key: entry.name, code: 'imported', message: null, detail: { archive_path: entry.name, target_key: key, version_id: version.versionId, blake3: digestOf(entry.body), size: entry.body.length } })
  }
  const document = store.create({ ...metadata, crate: imported, by: person.id, message: 'Import RO-Crate archive' })
  context.state.changed()
  return { rows, digest: digestOf(bytes), documentId: document.id, failed: null }
}

// Every File the dataset names by an Aruna key is packed when the caller may read it.
async function submitExport(context: Context): Promise<Response> {
  const person = signedIn(context)
  const { document } = readable(context)
  const body = await readJson<{ idempotency_key?: string }>(context).catch(() => ({ idempotency_key: undefined }))
  const area = transferArea(context.state)
  const replay = body.idempotency_key ? area.keys.get(`${person.id}:${body.idempotency_key}`) : undefined
  const artifactUrl = (jobId: string) => `${nodeAddress(context.origin, context.node.slug).api}/compute/jobs/${jobId}/artifacts/rocrate`
  if (replay) return json({ job_id: replay, created: false, ...jobUrls(context, replay), artifact_url: artifactUrl(replay) }, 202)
  if (activeTransfers(context.state, person) >= MAX_ACTIVE) refuse(409, 'Too many RO-Crate transfers are active.')
  const store = datasetStore(context.state)
  const crate = copyOf(store.head(document).crate)
  const files: ZipEntry[] = []
  const rows: Array<ArchiveReportRow<ExportReportDetail>> = []
  const omitted = { external: 0, denied: 0, missing: 0, offline: 0, unsupported: 0 }
  for (const entity of crate['@graph'].filter((entry) => typesOf(entry).includes('File'))) {
    const id = String(entity['@id'])
    const match = /^s3:\/\/([^/]+)\/(.+)$/.exec(id)
    if (!match) {
      if (/^https?:/.test(id)) omitted.external++
      continue
    }
    const bucket = context.state.world.buckets.find((entry) => entry.name === match[1])
    const head = bucket ? context.state.store.head(bucket, match[2]!) : null
    if (!bucket || !head || head.deleteMarker) {
      omitted.missing++
      rows.push({ entry_key: id, code: 'missing', message: 'The file is not stored anymore.', detail: { entity_id: id } })
    } else if (!context.state.group(bucket.groupId).members.includes(person.id)) {
      omitted.denied++
      rows.push({ entry_key: id, code: 'denied', message: 'You may not read this file.', detail: { entity_id: id } })
    } else if (context.state.scenario.offlineNode === bucket.nodeSlug) {
      omitted.offline++
      rows.push({ entry_key: id, code: 'offline', message: 'The node that holds the file did not answer.', detail: { entity_id: id } })
    } else {
      const zipPath = `${bucket.name}/${head.key}`
      files.push({ name: zipPath, body: context.state.store.read(head, 0, head.size) })
      entity['@id'] = zipPath
      rows.push({ entry_key: id, code: 'included', message: null, detail: { entity_id: id, zip_path: zipPath, source: bucket.nodeSlug === context.node.slug ? 'local' : 'remote', resolved_version: head.versionId } })
    }
  }
  const archive = zipArchive([{ name: DESCRIPTOR_ID, body: new TextEncoder().encode(JSON.stringify(crate, null, 2)) }, ...files])
  const digest = digestOf(archive)
  const job = systemJob(context, person, 'export_rocrate', { groupId: document.groupId }, {}, { unit: 'entities', total: rows.length })
  job.result = { artifact: { blake3: digest, size: archive.length, expires_at_ms: context.state.now() + UPLOAD_MS }, included: files.length, omitted, report_digest: digest }
  area.jobs.set(job.id, { rows, digest, artifact: { bytes: archive, name: `ro-crate-${document.id}.zip` } })
  if (body.idempotency_key) area.keys.set(`${person.id}:${body.idempotency_key}`, job.id)
  return json({ job_id: job.id, created: true, ...jobUrls(context, job.id), artifact_url: artifactUrl(job.id) }, 202)
}

/** One page of a finished transfer's report rows, as `/compute/jobs/{id}/report` answers it. */
export function transferReport(state: SimState, job: SimJob, url: URL): { rows: unknown[]; next_cursor?: string; report_digest: string } | null {
  const transfer = transferArea(state).jobs.get(job.id)
  if (!transfer) return null
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 100))
  const offset = Number(url.searchParams.get('cursor') ?? 0) || 0
  const rows = transfer.rows.slice(offset, offset + limit)
  return { rows, ...(offset + limit < transfer.rows.length ? { next_cursor: String(offset + limit) } : {}), report_digest: transfer.digest }
}

/** The export's archive once the job finished; an import or a pending export has none. */
export function transferArtifact(state: SimState, job: SimJob, finished: boolean, head: boolean): Response {
  const artifact = transferArea(state).jobs.get(job.id)?.artifact
  if (!artifact || !finished) throw new Refusal(404, 'The export artifact is not available.', 'Not found')
  const headers = { 'Content-Type': 'application/zip', 'Content-Length': String(artifact.bytes.length), 'Content-Disposition': `attachment; filename="${artifact.name}"` }
  return new Response(head ? null : artifact.bytes.slice(), { headers })
}
