// A workflow run as a run. A list entry carries no steps, files or record; the snapshot of
// one run does, so those parts stay unknown until the snapshot is read.
import type { PinnedInput, WorkflowRun, WorkflowRunFile, WorkflowRunSnapshot, WorkflowStepSummary } from '@/lib/api/workflows'
import { knownBytes, knownText, knownTime, runActions, type Run, type RunFile, type RunHolder, type RunRecord, type RunState, type RunStep } from './run'

const STATES = new Map<string, RunState>([
  ['queued', 'queued'],
  ['planning', 'starting'],
  ['running', 'running'],
  ['succeeded', 'completed'],
  ['failed', 'failed'],
  ['cancelling', 'cancelling'],
  ['canceling', 'cancelling'],
  ['cancelled', 'cancelled'],
  ['canceled', 'cancelled'],
  ['unknown', 'unknown'],
])

export function workflowState(state: string | null | undefined): RunState {
  return STATES.get(state ?? '') ?? 'unknown'
}

// The node counts a cached task in its state as well, so a step came wholly from the cache
// when both counts agree.
function stepCached(step: WorkflowStepSummary): boolean | null {
  const total = step.total
  const cached = step.counts?.cached
  if (typeof total !== 'number' || typeof cached !== 'number' || total <= 0) return null
  return cached === total
}

function runStep(step: WorkflowStepSummary): RunStep {
  return {
    id: step.step,
    title: null,
    state: workflowState(step.state),
    started: knownTime(step.started_at),
    ended: knownTime(step.finished_at),
    cached: stepCached(step),
  }
}

function pinnedFile(name: string, input: PinnedInput): RunFile {
  return {
    name,
    bucket: knownText(input.bucket),
    key: knownText(input.key),
    versionId: knownText(input.version_id),
    nodeId: knownText(input.source_node_id),
    url: null,
    size: null,
  }
}

function resultFile(file: WorkflowRunFile): RunFile {
  return {
    name: file.name,
    bucket: knownText(file.bucket),
    key: knownText(file.key),
    versionId: knownText(file.version_id),
    nodeId: knownText(file.node_id),
    url: null,
    size: knownBytes(file.size),
  }
}

// `local` is a crate kept on the holder until the run reaches the realm.
function runRecord(provenance: WorkflowRunSnapshot['provenance']): RunRecord {
  if (!provenance) return { status: 'none' }
  const id = knownText(provenance.document_id)
  if (provenance.status === 'written' && id) return { status: 'written', datasetId: id }
  if (provenance.status === 'failed' || provenance.status === 'denied') return { status: 'failed' }
  if (!provenance.status || provenance.status === 'local') return { status: 'pending' }
  return { status: 'unknown' }
}

/** The run as a list or a snapshot shows it. */
export function fromWorkflowRun(run: WorkflowRun | WorkflowRunSnapshot, holder: RunHolder): Run {
  const snapshot = 'steps' in run && Array.isArray(run.steps) ? (run as WorkflowRunSnapshot) : null
  const state = workflowState(run.state)
  const output = snapshot?.output ?? null
  return {
    id: run.run_id,
    holder,
    kind: 'workflow',
    title: knownText(run.workflow_name),
    item: { id: run.workflow_id, version: knownText(run.version) },
    groupId: knownText(run.group_id),
    state,
    created: knownTime(run.created_at),
    started: knownTime(run.started_at),
    ended: knownTime(run.finished_at),
    steps: snapshot ? snapshot.steps!.map(runStep) : null,
    inputs: snapshot
      ? Object.entries(snapshot.inputs ?? {}).flatMap(([name, value]) => (Array.isArray(value) ? value : [value]).map((input) => pinnedFile(name, input)))
      : null,
    results: {
      place: output ? { bucket: output.bucket, prefix: knownText(output.prefix), nodeId: knownText(output.node_id) } : null,
      files: snapshot ? (snapshot.outputs ?? []).map(resultFile) : null,
    },
    record: snapshot ? runRecord(snapshot.provenance) : { status: 'unknown' },
    node: knownText(run.node_id),
    notice: knownText(run.notice),
    protected: typeof run.protected === 'boolean' ? run.protected : null,
    waitingFor: null,
    actions: runActions('workflow', state, run.writable),
  }
}
