// A GA4GH TES task as a run. The task id is the id of its execution job on the holder.
import { sessionRuntime } from '@/lib/notebook/submit'
import { TES_GROUP_TAG, TES_NODE_TAG, TES_WAITING_TAG, parseS3Url, type TesInput, type TesOutputFileLog, type TesState, type TesTask } from '@/lib/tes'
import { knownBytes, knownText, knownTime, runActions, type Run, type RunFile, type RunHolder, type RunState } from './run'

// PAUSED is what the node reports while a job waits for a locked bucket. PREEMPTED is
// terminal without success; the node never sends it today.
const STATES: Record<TesState, RunState> = {
  UNKNOWN: 'unknown',
  QUEUED: 'queued',
  INITIALIZING: 'starting',
  RUNNING: 'running',
  PAUSED: 'queued',
  COMPLETE: 'completed',
  EXECUTOR_ERROR: 'failed',
  SYSTEM_ERROR: 'failed',
  CANCELING: 'cancelling',
  CANCELED: 'cancelled',
  PREEMPTED: 'failed',
}

export function tesState(state: string | undefined): RunState {
  return STATES[(state ?? '').toUpperCase() as TesState] ?? 'unknown'
}

function inputFile(input: TesInput): RunFile {
  const place = input.url ? parseS3Url(input.url) : null
  return {
    name: knownText(input.name) ?? input.path,
    bucket: place?.bucket ?? null,
    key: place?.key ?? null,
    versionId: knownText(input.version_id),
    nodeId: knownText(input.source_node_id),
    url: knownText(input.url),
    size: null,
  }
}

function outputFile(output: TesOutputFileLog): RunFile {
  const place = parseS3Url(output.url)
  return {
    name: output.path,
    bucket: place?.bucket ?? null,
    key: place?.key ?? null,
    versionId: null,
    nodeId: null,
    url: knownText(output.url),
    size: knownBytes(output.size_bytes),
  }
}

/** The task as a run; a view without logs leaves the times and results unknown. */
export function fromTesTask(task: TesTask, holder: RunHolder): Run | null {
  if (!task.id) return null
  const kind = sessionRuntime(task.tags) === null ? 'tool' : 'session'
  let state = tesState(task.state)
  if (kind === 'session' && state === 'completed') state = 'stopped'
  const logs = task.logs ?? null
  return {
    id: task.id,
    holder,
    kind,
    title: knownText(task.name),
    item: null,
    groupId: knownText(task.tags?.[TES_GROUP_TAG]),
    state,
    created: knownTime(task.creation_time),
    started: knownTime(logs?.[0]?.start_time),
    ended: knownTime(logs?.at(-1)?.end_time),
    steps: [],
    inputs: task.inputs ? task.inputs.map(inputFile) : null,
    results: { place: null, files: logs ? logs.flatMap((log) => (log.outputs ?? []).map(outputFile)) : null },
    record: { status: 'unknown' },
    node: knownText(task.tags?.[TES_NODE_TAG]),
    notice: null,
    protected: null,
    waitingFor: task.tags?.[TES_WAITING_TAG] === 'bucket_key' ? 'bucket-key' : null,
    actions: runActions(kind, state),
  }
}
