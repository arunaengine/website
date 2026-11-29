// A job of the jobs listing as a run: a tool run, a notebook session or a system job. The job
// behind a workflow run counts as a system job; the run itself comes from its own adapter.
// A distributed job takes its state from its family.
import type { NodeJob } from '@/lib/api/nodes'
import { jobKindLabel, type JobOutputResponse, type JobStatusResponse } from '@/lib/jobs'
import { sessionRuntimeById } from '@/lib/notebook/runtimes'
import { isFinishedState, knownBytes, knownText, knownTime, millisTime, runActions, type Run, type RunFile, type RunHolder, type RunKind, type RunState } from './run'

// awaiting_key waits for a locked bucket; not_run is a family whose nodes left the realm.
const STATES = new Map<string, RunState>([
  ['queued', 'queued'],
  ['claimed', 'queued'],
  ['awaiting_key', 'queued'],
  ['preparing', 'starting'],
  ['ready', 'starting'],
  ['running', 'running'],
  ['cancelling', 'cancelling'],
  ['canceling', 'cancelling'],
  ['indeterminate', 'unknown'],
  ['succeeded', 'completed'],
  ['failed', 'failed'],
  ['not_run', 'failed'],
  ['cancelled', 'cancelled'],
  ['canceled', 'cancelled'],
])

export function jobState(state: string | null | undefined): RunState {
  return STATES.get(state ?? '') ?? 'unknown'
}

function jobKind(job: JobStatusResponse): RunKind {
  if (job.session_runtime !== undefined) return 'session'
  if (job.kind === 'execution') return 'tool'
  return 'system'
}

function outputFile(output: JobOutputResponse): RunFile {
  return {
    name: knownText(output.container_path) ?? output.key,
    bucket: knownText(output.bucket),
    key: knownText(output.key),
    versionId: knownText(output.version_id),
    nodeId: null,
    url: null,
    size: knownBytes(output.size),
  }
}

export function fromJob(job: JobStatusResponse, holder: RunHolder): Run {
  const kind = jobKind(job)
  const family = job.family
  let state = jobState(family?.logical_state ?? job.state)
  // As the node's TES view does: a requested cancel shows until the job ends.
  if ((family?.cancel_requested ?? job.cancel_requested) && !isFinishedState(state)) state = 'cancelling'
  if (kind === 'session' && state === 'completed') state = 'stopped'
  const executions = family?.execution_list ?? []
  const canonical = executions.find((execution) => execution.canonical)
  const runtime = knownText(job.session_runtime)
  const bucket = knownText(job.workspace_bucket)
  return {
    id: job.job_id,
    holder,
    kind,
    title: kind === 'session' ? (runtime && (sessionRuntimeById(runtime)?.label ?? runtime)) : kind === 'system' ? jobKindLabel(job.kind) : null,
    item: kind === 'session' && runtime ? { id: runtime, version: null } : null,
    groupId: knownText(job.group_id),
    state,
    created: knownTime(job.created_at),
    started: knownTime(job.started_at) ?? millisTime(canonical?.started_at_ms),
    ended: knownTime(job.finished_at),
    steps: [],
    inputs: null,
    results: {
      place: bucket ? { bucket, prefix: null, nodeId: null } : null,
      files: family && state === 'completed' ? family.outputs.map(outputFile) : null,
    },
    record: { status: kind === 'system' ? 'none' : 'unknown' },
    node: knownText(job.node_id),
    notice: null,
    protected: null,
    waitingFor: job.waiting_for === 'bucket_key' || job.state === 'awaiting_key' ? 'bucket-key' : null,
    actions: runActions(kind, state, job.writable),
  }
}

/**
 * A row of the jobs a node runs now; only a row the caller sees in detail has an id. The node
 * runs every row it lists, so an older node without `state` reads as running.
 */
export function fromNodeJob(row: NodeJob, holder: RunHolder): Run | null {
  if (!row.job_id) return null
  const kind: RunKind = row.session ? 'session' : row.kind === 'execution' ? 'tool' : 'system'
  const state = jobState(row.state ?? 'running')
  return {
    id: row.job_id,
    holder,
    kind,
    title: kind === 'system' ? jobKindLabel(row.kind) : null,
    item: null,
    groupId: null,
    state,
    created: null,
    started: knownTime(row.started_at),
    ended: null,
    steps: [],
    inputs: null,
    results: { place: null, files: null },
    record: { status: kind === 'system' ? 'none' : 'unknown' },
    node: holder.nodeId,
    notice: null,
    protected: null,
    waitingFor: null,
    actions: runActions(kind, state),
  }
}
