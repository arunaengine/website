// Tool runs, notebook sessions, TES tasks, DRS reads and the jobs a node runs, on the simulated clock.
import type { JobState, SubmitExecutionRequest } from '../../src/lib/jobs'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import { drsRoutes } from '../compute/drs'
import { isTerminal, jobStatus, phaseAt, type SimJob } from '../compute/model'
import { sessionRoutes } from '../compute/session'
import { computeArea, openJobs, ownJob, runningOn, type ComputeConfig, type ComputeQuota } from '../compute/store'
import { nativeSubmit } from '../compute/submit'
import { decodeToken, encodeToken, requestCancel, tesRoutes } from '../compute/tes'
import { transferArtifact, transferReport } from '../datasets/transfers'
import type { Person } from '../world'

const LISTED_STATES: JobState[] = ['queued', 'claimed', 'preparing', 'ready', 'running', 'cancelling', 'indeterminate', 'succeeded', 'failed', 'cancelled', 'awaiting_key']
const JOB_KINDS = ['probe', 'execution', 'write_run_crate', 'terminal_cleanup', 'staging', 'import_rocrate', 'export_rocrate', 'harvest', 'mint_persistent_id', 'storage_purge', 'copy_object', 'register_identifiers', 'backend_import', 'storage_purge_files', 'webhook_delivery', 'email_delivery', 'plugin_work', 'workflow_run', 'session']
const REPORT_KINDS = ['import_rocrate', 'export_rocrate']

export const computeRoutes: Record<string, Handler> = {
  'GET /compute/jobs': listJobs,
  'POST /compute/jobs': async (context) => {
    const { job, created } = nativeSubmit(context, signedIn(context), await readJson<SubmitExecutionRequest>(context))
    const view = statusOf(context, job)
    const api = context.apiBase
    return json({ job_id: job.id, created, submission_id: view.family?.submission_id, canonical_job_id: job.id, state: view.state, origin_node_url: api, status_url: `${api}/compute/jobs/${job.id}` }, created ? 201 : 200)
  },
  'GET /compute/jobs/{job_id}': (context) => json(statusOf(context, ownJob(context.state, signedIn(context), context.params.job_id!))),
  'POST /compute/jobs/{job_id}/cancel': (context) => {
    const job = ownJob(context.state, signedIn(context), context.params.job_id!)
    const live = requestCancel(context, job.id)
    return json(statusOf(context, job), live ? 202 : 200)
  },
  'DELETE /compute/jobs/{job_id}': deleteJob,
  'GET /compute/jobs/{job_id}/audit': auditTrail,
  'GET /compute/jobs/{job_id}/report': jobReport,
  'GET /compute/jobs/{job_id}/artifacts/rocrate': (context) => crateArtifact(context, false),
  'HEAD /compute/jobs/{job_id}/artifacts/rocrate': (context) => crateArtifact(context, true),
  'GET /compute/runs/{run_id}': runLinks,
  'GET /compute/config': (context) => (realmAdmin(context), json(computeArea(context.state).config)),
  'PUT /compute/config': storeConfig,
  'GET /compute/snapshots': snapshots,
  'POST /compute/drain': drain,
  'GET /system/jobs': nodeJobs,
  ...tesRoutes,
  ...sessionRoutes,
  ...drsRoutes,
}

function statusOf(context: Context, job: SimJob) {
  return jobStatus(job, context.state.now(), context.state.world, context.origin, context.node.slug)
}

function realmAdmin(context: Context): Person {
  const person = signedIn(context)
  context.state.requireRealmAdmin(person)
  return person
}

// The node lists only the caller's jobs it admitted itself, newest first.
function listJobs(context: Context): Response {
  const person = signedIn(context)
  const { url, state } = context
  const limit = Math.min(200, Number(url.searchParams.get('limit')) || 50)
  const offset = decodeToken(url.searchParams.get('cursor'))
  const wanted = url.searchParams.get('state')
  if (wanted && !LISTED_STATES.includes(wanted as JobState)) refuse(400, 'Bad request')
  // Child tasks of workflow runs belong to the workflow area, which is not connected here yet.
  if (url.searchParams.get('workflow_run')) refuse(501, 'The simulated node does not list the tasks of a workflow run yet.')
  const now = state.now()
  const all = computeArea(state).jobs.filter((job) => job.userId === person.id && !job.deleted && job.home === context.node.slug && (!wanted || phaseAt(job, now).state === wanted))
  const page = all.slice(offset, offset + limit)
  const next = offset + limit < all.length ? encodeToken(offset + limit) : undefined
  return json({ jobs: page.map((job) => statusOf(context, job)), ...(next ? { next_cursor: next } : {}) })
}

function deleteJob(context: Context): Response {
  const job = ownJob(context.state, signedIn(context), context.params.job_id!)
  if (job.home !== context.node.slug) refuse(404, 'Not found')
  const { state } = phaseAt(job, context.state.now())
  const settled = isTerminal(state) || (job.kind !== 'execution' && state === 'indeterminate')
  if (!settled) refuse(409, `the job is ${state}; cancel it before deleting it`)
  job.deleted = true
  context.state.changed()
  return new Response(null, { status: 204 })
}

// Records of an external job as they would be appended: spec, claim, launch, receipt, updates, outputs.
function auditTrail(context: Context): Response {
  const job = ownJob(context.state, signedIn(context), context.params.job_id!)
  if (job.kind !== 'execution') refuse(404, 'Not found')
  const scope = context.url.searchParams.get('scope') ?? 'family'
  if (scope !== 'family' && scope !== 'submission') refuse(400, 'Bad request')
  const { limit, offset } = { limit: Math.min(64, Math.max(1, Number(context.url.searchParams.get('limit')) || 64)), offset: decodeToken(context.url.searchParams.get('cursor')) }
  const view = statusOf(context, job)
  const now = context.state.now()
  const phase = phaseAt(job, now)
  const digest = view.family!.request_digest
  const execution = view.family!.canonical_execution_id ?? ''
  const base = { request_digest: digest, conflicting_family: false }
  const records: Array<Record<string, unknown>> = [{ kind: 'spec', ...base, digest: `${digest.slice(0, 56)}00000001`, at_ms: job.submittedMs, job_id: job.id, spec_digest: digest }]
  const claimed = job.submittedMs + job.plan.queueMs
  if (execution) {
    records.push({ kind: 'claim', ...base, digest: `${digest.slice(0, 56)}00000002`, at_ms: claimed, job_id: job.id, canonical_alias: true, spec_digest: digest })
    records.push({ kind: 'launch', ...base, digest: `${digest.slice(0, 56)}00000003`, at_ms: claimed + 200, job_id: job.id, sequence: 1, spec_digest: digest, plan_digest: digest })
    records.push({ kind: 'receipt', ...base, digest: `${digest.slice(0, 56)}00000004`, at_ms: claimed + 400, job_id: job.id, execution_id: execution, spec_digest: digest })
    if (phase.startedMs !== null) records.push({ kind: 'update', ...base, digest: `${digest.slice(0, 56)}00000005`, at_ms: phase.startedMs, execution_id: execution, sequence: 1, state: 'running' })
  }
  if (job.cancelMs !== null && job.cancelMs <= now) records.push({ kind: 'cancel', ...base, digest: `${digest.slice(0, 56)}00000006`, at_ms: job.cancelMs, job_id: job.id, spec_digest: digest })
  if (execution && phase.finishedMs !== null) records.push({ kind: 'update', ...base, digest: `${digest.slice(0, 56)}00000007`, at_ms: phase.finishedMs, execution_id: execution, sequence: 2, state: phase.state })
  if (phase.state === 'succeeded') records.push({ kind: 'output', ...base, digest: `${digest.slice(0, 56)}00000008`, at_ms: phase.finishedMs, job_id: job.id, execution_id: execution, outputs: view.family!.outputs })
  const page = records.slice(offset, offset + limit)
  const next = offset + limit < records.length ? encodeToken(offset + limit) : undefined
  return json({ submission_id: view.family!.submission_id, request_digest: digest, scope, records: page, conflicts: [], ...(next ? { next_cursor: next } : {}), projection_digest: view.family!.projection_digest, responder_node_id: context.node.id, partial: false })
}

// Notebook sessions and RO-Crate transfers keep a report once they finished; other kinds keep none.
function jobReport(context: Context): Response {
  const job = ownJob(context.state, signedIn(context), context.params.job_id!)
  if (!job.runtime && !REPORT_KINDS.includes(job.kind)) refuse(404, 'Not found')
  const { state } = phaseAt(job, context.state.now())
  if (!isTerminal(state)) return json({ code: 'report_pending', state }, 404)
  const transfer = transferReport(context.state, job, context.url)
  if (transfer) return json(transfer)
  const digest = statusOf(context, job).family?.projection_digest ?? job.id
  // The imitated kernel stages and touches nothing it could report.
  return json({ rows: [], report_digest: digest })
}

function crateArtifact(context: Context, head: boolean): Response {
  const job = ownJob(context.state, signedIn(context), context.params.job_id!)
  const finished = phaseAt(job, context.state.now()).state === 'succeeded'
  if (!head) return transferArtifact(context.state, job, finished, false)
  try {
    return transferArtifact(context.state, job, finished, true)
  } catch {
    return new Response(null, { status: 404 })
  }
}

function runLinks(context: Context): Response {
  const person = signedIn(context)
  const job = computeArea(context.state).jobs.find((entry) => entry.id === context.params.run_id && entry.kind === 'execution')
  if (!job || job.userId !== person.id) refuse(404, 'Not found')
  const { state } = phaseAt(job, context.state.now())
  // The simulated node writes no run datasets, so a finished run says so instead of pretending one exists.
  const status = isTerminal(state) ? { status: 'failed', message: 'The simulated node does not write run datasets.' } : { status: 'pending' }
  return json({ run_id: job.id, logical_job_id: job.id, run_crate: null, run_crate_iri: null, run_crate_status: status })
}

async function storeConfig(context: Context): Promise<Response> {
  realmAdmin(context)
  const body = await readJson<ComputeConfig>(context)
  const positive = (value: unknown) => typeof value === 'number' && value > 0
  const pairs = new Set((body.links ?? []).map((link) => `${link.from}>${link.to}`))
  if (!Array.isArray(body.links) || pairs.size !== body.links.length || body.links.some((link) => !link.from || !link.to || !positive(link.bandwidth_bytes_per_sec))) refuse(400, 'A duplicate directed link or a zero bandwidth is refused.')
  if (![body.pessimistic_bandwidth_bytes_per_sec, body.witness_base_delay_ms, body.catch_up_after_ms, body.session_idle_after_ms].every(positive)) refuse(400, 'Bandwidth, witness delay, catch-up wait and session idle time must be greater than zero.')
  if ((body.group_quotas ?? []).some((entry) => !context.state.world.groups.some((group) => group.id === entry.group_id))) refuse(400, 'Bad request')
  const area = computeArea(context.state)
  area.config = { ...body, default_group_quota: body.default_group_quota ?? {}, group_quotas: body.group_quotas ?? [] }
  context.state.changed()
  return json(area.config)
}

function reserved(jobs: SimJob[]) {
  return {
    count: jobs.length,
    cpu_cores: jobs.reduce((sum, job) => sum + (job.spec.resources.cpu_cores ?? 1), 0),
    ram_bytes: jobs.reduce((sum, job) => sum + Math.round((job.spec.resources.ram_gb ?? 1.073741824) * 1e9), 0),
    disk_bytes: 0,
  }
}

function snapshots(context: Context): Response {
  realmAdmin(context)
  const { state } = context
  const area = computeArea(state)
  const now = state.now()
  const open = openJobs(state)
  const groupId = context.url.searchParams.get('group_id')
  if (groupId && !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(groupId)) refuse(400, 'Bad request')
  const nodes = state.world.nodes.map((node) => {
    const running = runningOn(state, node.slug).filter((job) => job.kind === 'execution')
    const offline = state.scenario.offlineNode === node.slug
    return {
      node_id: node.id,
      membership_generation: 3,
      publisher_generation: 100 + Math.floor((now - state.world.epochMs) / 60_000) % 1000,
      observed_at_ms: offline ? now - 3_600_000 : now - 5_000,
      compute_draining: area.draining.has(node.slug),
      leaving: false,
      reserved: node.compute ? reserved(running) : reserved([]),
      demand_groups: node.compute ? new Set(open.map((job) => job.groupId)).size : 0,
      demand_truncated: false,
      telemetry: offline ? 'stale' : 'fresh',
      telemetry_age_ms: offline ? 3_600_000 : 5_000,
    }
  })
  const quota = (id: string): ComputeQuota => area.config.group_quotas.find((entry) => entry.group_id === id)?.quota ?? area.config.default_group_quota
  const group = groupId ? { group_id: groupId, demand: reserved(open.filter((job) => job.groupId === groupId)), truncated: false, quota: quota(groupId) } : undefined
  return json({ operator_draining: area.draining.has(context.node.slug), nodes, ...(group ? { group } : {}) })
}

async function drain(context: Context): Promise<Response> {
  realmAdmin(context)
  const body = await readJson<{ draining?: boolean }>(context)
  if (typeof body.draining !== 'boolean') refuse(400, 'Bad request')
  const area = computeArea(context.state)
  const slug = context.node.slug
  const changed = area.draining.has(slug) !== body.draining
  if (body.draining) area.draining.add(slug)
  else if (changed) {
    area.draining.delete(slug)
    // Runs that waited for the drain to end are planned now.
    const now = context.state.now()
    for (const job of area.jobs) if (job.executor === slug && job.plan.queueMs === Infinity) job.plan.queueMs = now - job.submittedMs + 3_000
  }
  if (changed) context.state.changed()
  return json({ draining: body.draining, changed })
}

// What this node runs right now: realm admins see all, others what they may read, visitors only kinds.
function nodeJobs(context: Context): Response {
  const { state, url } = context
  let person: Person | null = null
  try {
    person = state.actor(context.request)
  } catch {
    person = null
  }
  const asked = (url.searchParams.get('kind') ?? '').split(',').map((kind) => kind.trim()).filter(Boolean)
  const unknown = asked.find((kind) => !JOB_KINDS.includes(kind))
  if (unknown) refuse(400, `"${unknown}" is no job kind`)
  const now = state.now()
  const jobs = runningOn(state, context.node.slug)
    .filter((job) => !asked.length || asked.includes(job.runtime ? 'session' : job.kind))
    .sort((left, right) => (phaseAt(left, now).startedMs ?? 0) - (phaseAt(right, now).startedMs ?? 0))
  const row = (job: SimJob, detail: boolean) => {
    const phase = phaseAt(job, now)
    const base = { kind: job.kind, session: Boolean(job.runtime), state: phase.cancelRequested ? 'cancelling' : 'running' }
    if (!detail) return base
    const bucket = job.target?.bucket ?? job.workspace.bucket
    return { job_id: job.id, ...base, ...(bucket ? { target: { bucket, ...(job.target?.path ? { path: job.target.path } : {}) } } : {}), progress: phase.progress, ...(phase.startedMs !== null ? { started_at: isoTime(phase.startedMs) } : {}) }
  }
  if (!person) return json({ jobs: jobs.map((job) => row(job, false)), hidden: 0 })
  if (person.realmAdmin) return json({ jobs: jobs.map((job) => row(job, true)), hidden: 0 })
  const readable = (job: SimJob) => {
    if (job.userId === person!.id) return true
    const bucketName = job.target?.bucket ?? job.workspace.bucket
    const groupId = bucketName ? state.world.buckets.find((bucket) => bucket.name === bucketName)?.groupId : job.groupId
    return Boolean(groupId && state.world.groups.find((group) => group.id === groupId)?.members.includes(person!.id))
  }
  const shown = jobs.filter(readable)
  return json({ jobs: shown.map((job) => row(job, true)), hidden: jobs.length - shown.length })
}
