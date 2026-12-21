// A simulated job and its state at a given time, with the job and TES views the node serves.
import type { JobFamilyResponse, JobOutputResponse, JobState, JobStatusResponse } from '../../src/lib/jobs'
import type { TesInput, TesOutput, TesResources, TesState, TesTask } from '../../src/lib/tes'
import { isoTime, nodeAddress } from '../context'
import { hashParts, makeUlid } from '../random'
import { everyNode, type World } from '../world'

export type Fate = 'succeeded' | 'failed' | 'cancelled'

/** How a job goes: phase lengths from its submit, its outcome and what it printed. */
export interface Plan {
  queueMs: number
  prepareMs: number
  runMs: number
  fate: Fate
  exitCode: number | null
  stdout: string
  stderr: string
  error?: { message: string; kind: 'retryable' | 'permanent' }
  /** A state the job stays in from its start on. */
  stuck?: 'awaiting_key' | 'not_run' | 'indeterminate'
}

export interface JobSpec {
  name?: string
  description?: string
  image: string
  command: string[]
  env: Record<string, string>
  tags: Record<string, string>
  workdir: string | null
  resources: TesResources
  inputs: TesInput[]
  outputs: TesOutput[]
}

export interface WrittenOutput {
  bucket: string
  key: string
  versionId: string
  containerPath: string
  size: number
}

export interface SimJob {
  id: string
  /** `execution` or a system job kind. */
  kind: string
  userId: string
  groupId: string | null
  /** The node that admitted the job and lists it. */
  home: string
  /** The node that runs an execution; system jobs run at home. */
  executor: string | null
  submittedMs: number
  plan: Plan
  cancelMs: number | null
  deleted: boolean
  spec: JobSpec
  workspace: { mode: 'none' | 'existing'; bucket?: string }
  runtime?: string
  idempotencyKey?: string
  /** What a system job works on, as `/system/jobs` names it. */
  target?: { bucket: string; path?: string }
  awaiting?: { bucket: string; node: string; groupId: string }
  progress: { unit: string; total?: number }
  /** The public result of a finished system job. */
  result?: Record<string, unknown>
  /** Input bytes the plan moves to the executor, from the sizes at submit. */
  transfer: number
  /** Set once a succeeded run's outputs are in the object store. */
  written: WrittenOutput[] | null
}

export interface Phase {
  state: JobState
  startedMs: number | null
  finishedMs: number | null
  cancelRequested: boolean
  progress: { current: number; total?: number; unit: string }
}

/** A cancelled running job reports cancelling this long before it stops. */
export const CANCEL_DELAY_MS = 3_000
const PHASES = 5

export function phaseAt(job: SimJob, now: number): Phase {
  const { plan } = job
  const claimed = job.submittedMs + plan.queueMs
  const started = claimed + plan.prepareMs
  const ended = started + plan.runMs
  const unit = job.progress.unit
  const counted = (fraction: number) => {
    if (job.progress.total === undefined) return { current: unit === 'phases' ? Math.round(fraction * PHASES) : 0, total: unit === 'phases' ? PHASES : undefined, unit }
    return { current: Math.round(fraction * job.progress.total), total: job.progress.total, unit }
  }
  const at = (state: JobState, startedMs: number | null, finishedMs: number | null, fraction: number, cancelRequested = job.cancelMs !== null): Phase => ({ state, startedMs, finishedMs, cancelRequested, progress: counted(fraction) })
  if (plan.stuck === 'awaiting_key') return at('awaiting_key', null, null, 0)
  if (plan.stuck === 'not_run') return now < claimed ? at('queued', null, null, 0) : at('not_run', null, claimed, 0)
  if (plan.stuck === 'indeterminate') return now < started ? at('preparing', null, null, 0.4) : at('indeterminate', started, null, 0.6)
  const cancel = job.cancelMs
  if (cancel !== null && cancel < ended && now >= cancel) {
    if (cancel < claimed) return at('cancelled', null, cancel, 0)
    const stop = cancel + CANCEL_DELAY_MS
    const begun = cancel >= started ? started : null
    const reached = begun === null ? 0.4 : 0.6
    return now < stop ? at('cancelling', begun, null, reached) : at('cancelled', begun, stop, reached)
  }
  if (now < claimed) return at('queued', null, null, 0)
  if (now < started) return at('preparing', null, null, 0.4)
  if (now < ended) {
    const share = job.progress.unit === 'phases' ? 0.6 : (now - started) / Math.max(1, plan.runMs)
    return at('running', started, null, share)
  }
  if (plan.fate === 'succeeded') return at('succeeded', started, ended, 1)
  return at(plan.fate, started, ended, 0.6)
}

/** The log lines written by `untilMs`; a run stopped early printed nothing after that. */
function logUntil(text: string, untilMs: number | null): string {
  if (!text || untilMs === null) return text
  const kept = text.split('\n').filter((line) => {
    const at = Date.parse(line.slice(0, 24))
    return !line || !Number.isFinite(at) || at <= untilMs
  })
  return kept.join('\n')
}

export function isTerminal(state: JobState): boolean {
  return state === 'succeeded' || state === 'failed' || state === 'cancelled' || state === 'not_run'
}

/** The executing node once a planner placed the run; an unplaced or stuck job has none. */
function placedNode(job: SimJob, phase: Phase): string | null {
  if (!job.executor || job.plan.stuck === 'awaiting_key' || job.plan.stuck === 'not_run') return null
  if (phase.state === 'queued' || (phase.state === 'cancelled' && phase.startedMs === null && job.cancelMs! < job.submittedMs + job.plan.queueMs)) return null
  return job.executor
}

function nodeId(world: World, slug: string): string {
  return everyNode(world).find((node) => node.slug === slug)?.id ?? slug
}

function logicalState(state: JobState): JobFamilyResponse['logical_state'] {
  if (state === 'succeeded' || state === 'failed' || state === 'cancelled' || state === 'indeterminate') return state
  if (state === 'not_run') return 'failed'
  if (state === 'running' || state === 'cancelling') return 'running'
  return 'queued'
}

function executionId(job: SimJob): string {
  return makeUlid(job.submittedMs + job.plan.queueMs, 'execution', job.id)
}

function outputViews(job: SimJob, world: World, origin: string): JobOutputResponse[] {
  return (job.written ?? []).map((output) => {
    const holder = world.buckets.find((bucket) => bucket.name === output.bucket)?.nodeSlug
    return {
      bucket: output.bucket,
      key: output.key,
      version_id: output.versionId,
      execution_id: executionId(job),
      container_path: output.containerPath,
      size: output.size,
      endpoint_url: holder ? nodeAddress(origin, holder).s3 : null,
    }
  })
}

function executionResult(job: SimJob, phase: Phase, world: World, origin: string) {
  if (!isTerminal(phase.state) || phase.state === 'not_run') return undefined
  if (phase.state === 'cancelled' && phase.startedMs === null) return undefined
  const outputs = phase.state === 'succeeded' ? outputViews(job, world, origin) : []
  return {
    exit_code: phase.state === 'cancelled' ? null : job.plan.exitCode,
    workspace_bucket: job.workspace.bucket ?? null,
    stdout: logUntil(job.plan.stdout, phase.finishedMs),
    stderr: logUntil(job.plan.stderr, phase.finishedMs),
    output_record: outputs.length ? hashParts('record', job.id).toString(16).padStart(8, '0').repeat(8) : null,
    outputs: outputs.map(({ endpoint_url: _url, ...output }) => output),
  }
}

/** The replicated family of a realm execution, as `GET /compute/jobs/{id}` adds it. */
function family(job: SimJob, phase: Phase, world: World, origin: string, answering: string): JobFamilyResponse {
  const executor = placedNode(job, phase)
  const digest = (part: string) => hashParts(part, job.id).toString(16).padStart(8, '0').repeat(8)
  const listed = executor
    ? [{ execution_id: executionId(job), executor_node_id: nodeId(world, executor), state: phase.state, started_at_ms: phase.startedMs, observed_at_ms: phase.finishedMs ?? phase.startedMs ?? job.submittedMs + job.plan.queueMs, canonical: true }]
    : []
  const outputs = phase.state === 'succeeded' ? outputViews(job, world, origin) : []
  const view: JobFamilyResponse = {
    submission_id: makeUlid(job.submittedMs, 'submission', job.id),
    request_digest: digest('request'),
    canonical_job_id: job.id,
    aliases: [job.id],
    alias_count: 1,
    conflict_count: 0,
    logical_state: logicalState(phase.state),
    executions: listed.length,
    execution_list: listed,
    started_at_ms: phase.startedMs,
    duplicate_successes: 0,
    outputs,
    revision: listed.length + (isTerminal(phase.state) ? 1 : 0) + (phase.cancelRequested ? 1 : 0),
    projection_digest: digest(`projection-${phase.state}`),
    responder_node_id: nodeId(world, answering),
    partial: false,
    locally_exhausted: false,
    cancel_requested: phase.cancelRequested,
  }
  if (listed.length) view.canonical_execution_id = listed[0]!.execution_id
  if (executor) {
    const transfer = job.transfer
    view.placement = {
      executor_kind: 'docker',
      estimated_transfer_bytes: transfer,
      estimated_transfer_ms: Math.round(transfer / 125_000),
      alternatives: 0,
      rejected: world.nodes.length - 1,
      omitted: 0,
      stored_at_ms: job.submittedMs + Math.min(job.plan.queueMs, 1_000),
      target_node_id: nodeId(world, executor),
      scheduler_node_id: nodeId(world, job.home),
    }
  }
  return view
}

/** Bytes the plan expects to move: inputs another node holds than the executor; unknown sizes count none. */
export function transferOf(inputs: TesInput[], world: World, executor: string, sizeOf: (bucket: string, key: string, version?: string) => number | null): number {
  return inputs.reduce((sum, input) => {
    const url = input.url ?? ''
    const found = /^s3:\/\/([^/]+)\/(.+)$/.exec(url) ?? /^arn:aruna:[^:]+:[^:]+:s3\/([^/]+)\/(.+)@([0-9A-Z]{26})$/.exec(url)
    const holder = found && world.buckets.find((entry) => entry.name === found[1])
    if (!found || !holder || holder.nodeSlug === executor) return sum
    let key = found[2]!
    try {
      key = key.split('/').map(decodeURIComponent).join('/')
    } catch {
      return sum
    }
    return sum + (sizeOf(found[1]!, key, found[3]) ?? 0)
  }, 0)
}

/** Whether an executor claimed the job by now; one cancelled or stuck before that never was. */
function claimedBy(job: SimJob, now: number): boolean {
  if (job.plan.stuck === 'awaiting_key' || job.plan.stuck === 'not_run') return false
  const claimed = job.submittedMs + job.plan.queueMs
  return now >= claimed && !(job.cancelMs !== null && job.cancelMs < claimed)
}

export function jobStatus(job: SimJob, now: number, world: World, origin: string, answering: string): JobStatusResponse {
  const phase = phaseAt(job, now)
  const executor = placedNode(job, phase)
  const touched = Math.max(job.submittedMs, Math.min(now, phase.finishedMs ?? (phase.startedMs ?? job.submittedMs + (now >= job.submittedMs + job.plan.queueMs ? job.plan.queueMs : 0))))
  const view: JobStatusResponse = {
    job_id: job.id,
    kind: job.kind,
    state: phase.state,
    attempts: claimedBy(job, now) ? 1 : 0,
    cancel_requested: phase.cancelRequested,
    created_at: isoTime(job.submittedMs),
    updated_at: isoTime(Math.max(touched, job.cancelMs !== null && job.cancelMs <= now ? job.cancelMs : 0)),
    progress: phase.progress,
    workspace_mode: job.workspace.mode,
    locally_exhausted: false,
    writable: true,
  }
  if (phase.finishedMs !== null) view.finished_at = isoTime(phase.finishedMs)
  if (phase.startedMs !== null) view.started_at = isoTime(phase.startedMs)
  if (job.plan.error && (phase.state === 'failed' || phase.state === 'not_run' || phase.state === 'indeterminate')) view.error = job.plan.error
  if (job.workspace.bucket) view.workspace_bucket = job.workspace.bucket
  if (job.runtime) view.session_runtime = job.runtime
  if (job.groupId && job.kind === 'execution') view.group_id = job.groupId
  view.node_id = nodeId(world, executor ?? job.home)
  if (phase.state === 'awaiting_key' && job.awaiting) {
    view.awaiting_keys = [{ node_id: nodeId(world, job.awaiting.node), bucket: job.awaiting.bucket, group_id: job.awaiting.groupId }]
    view.waiting_for = 'bucket_key'
  }
  if (job.kind === 'execution') {
    const result = executionResult(job, phase, world, origin)
    if (result) view.result = result
    view.family = family(job, phase, world, origin, answering)
  } else {
    if (isTerminal(phase.state) && job.result) view.result = job.result
    view.owner_node_url = nodeAddress(origin, job.home).api
  }
  return view
}

const TES_STATES: Record<JobState, TesState> = {
  queued: 'QUEUED',
  claimed: 'QUEUED',
  preparing: 'INITIALIZING',
  ready: 'INITIALIZING',
  running: 'RUNNING',
  cancelling: 'CANCELING',
  awaiting_key: 'PAUSED',
  indeterminate: 'UNKNOWN',
  succeeded: 'COMPLETE',
  failed: 'SYSTEM_ERROR',
  cancelled: 'CANCELED',
  not_run: 'SYSTEM_ERROR',
}

export function tesState(job: SimJob, phase: Phase): TesState {
  if (phase.cancelRequested && !isTerminal(phase.state)) return 'CANCELING'
  if (phase.state === 'failed' && job.plan.exitCode !== null && job.plan.exitCode !== 0) return 'EXECUTOR_ERROR'
  return TES_STATES[phase.state]
}

export type TesView = 'MINIMAL' | 'BASIC' | 'FULL'

/** The task the TES facade projects from the job; BASIC drops the log texts. */
export function tesTask(job: SimJob, now: number, world: World, view: TesView): TesTask {
  const phase = phaseAt(job, now)
  const state = tesState(job, phase)
  if (view === 'MINIMAL') return { id: job.id, state, executors: [] } as TesTask
  const executor = placedNode(job, phase)
  const tags: Record<string, string> = { ...job.spec.tags, 'aruna-engine.org/job-id': job.id, 'aruna-engine.org/node-id': nodeId(world, executor ?? job.home) }
  // A run a computer holds for itself belongs to no realm family, so it carries no logical state.
  if (job.executor !== world.device?.slug) tags['aruna-engine.org/logical-state'] = logicalState(phase.state)
  if (job.groupId) tags['aruna-engine.org/group'] ??= job.groupId
  if (phase.state === 'awaiting_key') tags['aruna-engine.org/waiting-for'] = 'bucket_key'
  if (executor) {
    tags['aruna-engine.org/executor-kind'] = 'docker'
    tags['aruna-engine.org/estimated-transfer-bytes'] = String(job.transfer)
  }
  const terminal = isTerminal(phase.state)
  const full = view === 'FULL'
  const outputs = phase.state === 'succeeded' ? (job.written ?? []).map((output) => ({ url: `s3://${output.bucket}/${output.key}?versionId=${output.versionId}`, path: output.containerPath || output.key, size_bytes: String(output.size) })) : []
  const log = {
    logs: terminal ? [{
      ...(phase.startedMs !== null ? { start_time: isoTime(phase.startedMs) } : {}),
      ...(phase.finishedMs !== null ? { end_time: isoTime(phase.finishedMs) } : {}),
      ...(phase.state === 'cancelled' || job.plan.exitCode === null ? {} : { exit_code: job.plan.exitCode }),
      ...(full && job.plan.stdout && phase.startedMs !== null ? { stdout: logUntil(job.plan.stdout, phase.finishedMs) } : {}),
      ...(full && job.plan.stderr && phase.startedMs !== null ? { stderr: logUntil(job.plan.stderr, phase.finishedMs) } : {}),
    }] : [],
    ...(phase.startedMs !== null ? { start_time: isoTime(phase.startedMs) } : {}),
    ...(phase.finishedMs !== null ? { end_time: isoTime(phase.finishedMs) } : {}),
    outputs,
    system_logs: full && job.plan.error && (phase.state === 'failed' || phase.state === 'not_run' || phase.state === 'indeterminate') ? [job.plan.error.message] : [],
  }
  const command = job.spec.command
  return {
    id: job.id,
    state,
    ...(job.spec.name ? { name: job.spec.name } : {}),
    ...(job.spec.description ? { description: job.spec.description } : {}),
    executors: [{ image: job.spec.image, command, ...(job.spec.workdir ? { workdir: job.spec.workdir } : {}), env: job.spec.env }],
    inputs: job.spec.inputs.map((input) => ({ ...input, type: 'FILE' as const })),
    outputs: job.spec.outputs.map((output) => ({ ...output, type: 'FILE' as const })),
    resources: { ...job.spec.resources, preemptible: false },
    tags,
    logs: [log],
    creation_time: isoTime(job.submittedMs),
  }
}
