// Staging from source connectors and permanent deletes, as system jobs of the compute area.
// A staging source is outside the realm and never reachable, so staging fails as the node does then.
import type { CreateStagingJobResponse, StagingBatchRequest, StagingJob } from '../../src/lib/api'
import type { StorageDeletionScope, StoragePurgeSubmission } from '../../src/lib/storageDeletion'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { isTerminal, phaseAt, type Plan, type SimJob } from '../compute/model'
import { computeArea } from '../compute/store'
import { json, Refusal, refuse } from '../router'
import type { SimState } from '../state'
import type { Bucket, Person } from '../world'
import { bucketAdmin, bucketRead, bucketWrite } from './access'
import { dataArea } from './model'

export const jobRoutes: Record<string, Handler> = {
  'POST /data/staging': async (context) => {
    await stagingTarget(context)
    throw new Refusal(502, 'The source connector could not be read; nothing was staged.', 'Bad gateway')
  },
  'POST /data/staging/batch': async (context) => {
    const { body } = await stagingTarget(context)
    const items = [...(body.items ?? []), ...(body.prefixes ?? []).map((prefix) => ({ source_path: prefix.source_prefix, target_key: prefix.target_prefix }))]
    if (items.length > 1000) refuse(400, 'The batch would exceed 1000 objects.')
    return json({ results: items.map((item) => ({ ...item, status: 'error', error: 'The source connector could not be read.' })) })
  },
  'GET /data/staging/jobs': listStaging,
  'POST /data/staging/jobs': submitStaging,
  'GET /data/staging/jobs/{job_id}': (context) => {
    const person = signedIn(context)
    const job = stagingJobs(context.state, person).find((entry) => entry.id === context.params.job_id) ?? refuse(404, 'Not found')
    return json(stagingView(context.state, job))
  },
  'POST /data/storage/purge/jobs': submitPurge,
  'GET /data/storage/purge/jobs/{job_id}': (context) => json(purgeView(context, ownPurge(context))),
  'POST /data/storage/purge/jobs/{job_id}/{action}': controlPurge,
}

/** A system job of the compute area, at home on the answering node. */
export function systemJob(context: Context, person: Person, kind: string, scope: { groupId: string; bucket?: Bucket }, plan: Partial<Plan>, progress: SimJob['progress']): SimJob {
  const { groupId, bucket } = scope
  const job: SimJob = {
    id: context.state.nextId('job'),
    kind,
    userId: person.id,
    groupId,
    home: context.node.slug,
    executor: null,
    submittedMs: context.state.now(),
    plan: { queueMs: 500, prepareMs: 500, runMs: 2_000, fate: 'succeeded', exitCode: null, stdout: '', stderr: '', ...plan },
    cancelMs: null,
    deleted: false,
    spec: { image: '', command: [], env: {}, tags: { 'aruna-engine.org/group': groupId }, workdir: null, resources: {}, inputs: [], outputs: [] },
    workspace: { mode: 'none' },
    ...(bucket ? { target: { bucket: bucket.name } } : {}),
    progress,
    transfer: 0,
    written: [],
  }
  computeArea(context.state).jobs.push(job)
  context.state.changed()
  return job
}

// The target bucket on this node with WRITE for the caller, and the group's connector here.
async function stagingTarget(context: Context) {
  const body = await readJson<StagingBatchRequest & { key?: string }>(context)
  if (body.node_id && body.node_id !== context.node.id) refuse(400, 'node_id names another node.')
  const access = bucketWrite(context, body.bucket)
  if (access.group.id !== body.group_id) refuse(404, 'The bucket belongs to another group.')
  const connector = dataArea(context.state).connectors.find((entry) => entry.connector_id === body.connector_id && entry.group_id === access.group.id && entry.nodeSlug === context.node.slug)
  if (!connector) throw new Refusal(404, 'The connector is not registered on this node.', 'connector_not_found')
  if ((body.strategy as string) === 'sync') refuse(501, 'The sync strategy is declared but not implemented.')
  return { body, access, connector }
}

function stagingJobs(state: SimState, person: Person): SimJob[] {
  return computeArea(state).jobs.filter((job) => job.kind === 'staging' && job.userId === person.id && !job.deleted)
}

/** The connector and bucket a staging job reads and writes; a seeded job uses its group's connector. */
function stagingOf(state: SimState, job: SimJob) {
  const stored = dataArea(state).staging.get(job.id)
  if (stored) return stored
  const connector = dataArea(state).connectors.find((entry) => entry.group_id === job.groupId && entry.nodeSlug === job.home)
  return { connectorId: connector?.connector_id ?? '', bucket: job.target?.bucket ?? '', strategy: 'snapshot' as const }
}

/** Whether a staging job still reads through the connector, which then cannot be removed. */
export function connectorBusy(state: SimState, connectorId: string): boolean {
  return computeArea(state).jobs.some((job) => job.kind === 'staging' && stagingOf(state, job).connectorId === connectorId && !isTerminal(phaseAt(job, state.now()).state))
}

function stagingView(state: SimState, job: SimJob): StagingJob {
  const phase = phaseAt(job, state.now())
  const details = stagingOf(state, job)
  const done = phase.state === 'succeeded'
  const failed = phase.state === 'failed' || phase.state === 'cancelled' || phase.state === 'not_run'
  const total = job.progress.total ?? null
  const items = phase.progress.current
  return {
    job_id: job.id,
    strategy: details.strategy,
    group_id: job.groupId ?? '',
    connector_id: details.connectorId,
    bucket: details.bucket,
    state: done ? 'done' : failed ? 'failed' : phase.state === 'queued' || phase.state === 'claimed' ? 'queued' : 'running',
    phase: done ? 'completed' : failed ? 'failed' : phase.state === 'running' ? 'downloading' : phase.state === 'queued' ? 'queued' : 'discovering',
    submitted_at: isoTime(job.submittedMs),
    finished_at: phase.finishedMs === null ? null : isoTime(phase.finishedMs),
    error: failed ? job.plan.error?.message ?? null : null,
    paused_until: null,
    progress: { items_current: items, items_total: total, bytes_current: items * 2_097_152, bytes_total: total === null ? null : total * 2_097_152, current_path: null },
    errors: [],
  }
}

function listStaging(context: Context): Response {
  const person = signedIn(context)
  const jobs = stagingJobs(context.state, person).filter((job) => job.home === context.node.slug).sort((left, right) => right.submittedMs - left.submittedMs)
  const limit = Math.min(200, Math.max(1, Number(context.url.searchParams.get('limit')) || 50))
  const offset = Number(context.url.searchParams.get('cursor') ?? 0) || 0
  const page = jobs.slice(offset, offset + limit)
  return json({ jobs: page.map((job) => stagingView(context.state, job)), ...(offset + limit < jobs.length ? { next_cursor: String(offset + limit) } : {}) })
}

async function submitStaging(context: Context): Promise<Response> {
  const { body, access, connector } = await stagingTarget(context)
  const count = (body.items?.length ?? 0) + (body.prefixes?.length ?? 0)
  if (!count && !body.table) refuse(400, 'Name at least one item, prefix or table.')
  const error = { message: 'The source connector could not be read.', kind: 'retryable' as const }
  const job = systemJob(context, access.person, 'staging', { groupId: access.group.id, bucket: access.bucket }, { fate: 'failed', error }, { unit: 'items', total: count || undefined })
  dataArea(context.state).staging.set(job.id, { connectorId: connector.connector_id, bucket: access.bucket.name, strategy: body.strategy === 'reference' ? 'reference' : 'snapshot' })
  return json({ job_id: job.id, created: true } satisfies CreateStagingJobResponse, 202)
}

function scopePrefix(scope: StorageDeletionScope): string {
  return scope.kind === 'file' ? scope.key : scope.kind === 'prefix' ? scope.prefix : ''
}

// A purge removes every version under its scope at once; the job then reports what it removed.
async function submitPurge(context: Context): Promise<Response> {
  const body = await readJson<{ scope?: StorageDeletionScope; idempotency_key?: string; delete_storage_files?: boolean; confirm?: string }>(context)
  const scope = body.scope ?? refuse(400, 'Invalid scope')
  if (!body.idempotency_key) refuse(400, 'Invalid idempotency key')
  const access = bucketAdmin(context, scope.bucket)
  const area = dataArea(context.state)
  const kept = [...area.purges.entries()].find(([, entry]) => entry.idempotencyKey === body.idempotency_key)
  if (kept) return json({ job_id: kept[0], created: false, status_url: `/api/v1/compute/jobs/${kept[0]}` } satisfies StoragePurgeSubmission, 200)
  if (scope.kind === 'bucket' && body.confirm !== scope.bucket) refuse(400, '`confirm` does not name the bucket.')
  const { store } = context.state
  const prefix = scopePrefix(scope)
  const versions = store.listVersions(access.bucket, prefix).filter((entry) => scope.kind !== 'file' || entry.key === prefix)
  for (const version of versions) store.removeVersion(access.bucket, version.key, version.versionId)
  if (scope.kind === 'bucket') {
    context.state.world.buckets = context.state.world.buckets.filter((entry) => entry.name !== access.bucket.name)
    store.dropBucket(access.bucket.name)
  }
  const job = systemJob(context, access.person, 'storage_purge', { groupId: access.group.id, bucket: access.bucket }, {}, { unit: 'entries', total: versions.length })
  job.result = { scope, versions_removed: versions.length, multipart_uploads_removed: 0, batches_completed: 1, bucket_deleted: scope.kind === 'bucket', emptiness_proven: true }
  area.purges.set(job.id, { paused: false, deleteFiles: Boolean(body.delete_storage_files), idempotencyKey: body.idempotency_key })
  return json({ job_id: job.id, created: true, status_url: `/api/v1/compute/jobs/${job.id}` } satisfies StoragePurgeSubmission, 201)
}

function ownPurge(context: Context): SimJob {
  const person = signedIn(context)
  const job = computeArea(context.state).jobs.find((entry) => entry.id === context.params.job_id && entry.kind === 'storage_purge' && entry.home === context.node.slug)
  if (!job) refuse(404, 'No purge job with this id on this node')
  if (job.userId !== person.id) refuse(403, 'Forbidden')
  return job
}

function purgeView(context: Context, job: SimJob) {
  const entry = dataArea(context.state).purges.get(job.id)
  const state = phaseAt(job, context.state.now()).state
  const paused = Boolean(entry?.paused) && !isTerminal(state)
  return { job_id: job.id, state: paused ? 'paused' : state, paused, delete_storage_files: entry?.deleteFiles ?? false }
}

function controlPurge(context: Context): Response {
  const job = ownPurge(context)
  const action = context.params.action
  if (action !== 'pause' && action !== 'resume' && action !== 'abort') refuse(400, 'Unknown action')
  if (isTerminal(phaseAt(job, context.state.now()).state)) refuse(409, 'The purge already ended.')
  const entry = dataArea(context.state).purges.get(job.id) ?? { paused: false, deleteFiles: false, idempotencyKey: '' }
  if (action === 'abort') job.cancelMs = context.state.now()
  else entry.paused = action === 'pause'
  dataArea(context.state).purges.set(job.id, entry)
  context.state.changed()
  return json(purgeView(context, job))
}
