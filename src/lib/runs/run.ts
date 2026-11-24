// One shape for every run the portal shows: tool runs, workflow runs, notebook sessions and
// system jobs. Only the adapters beside this file know protocol words. Null always means
// "not known", never zero, empty or finished.
import { STATE_WORDS } from '@/lib/terms'

export type RunKind = 'tool' | 'script' | 'workflow' | 'session' | 'system'

export type RunState =
  | 'queued'
  | 'starting'
  | 'running'
  | 'cancelling'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'unknown'
  | 'stopped'

export type RunAction = 'cancel' | 'run-again' | 'delete' | 'open-notebook' | 'stop-session'

/** What a queued run waits for: a locked bucket to be unlocked. */
export type RunWait = 'bucket-key'

/** The node that holds the run; every read, log, cancel and rerun goes there. */
export interface RunHolder {
  nodeId: string
  apiBase: string
}

export interface CatalogueItem {
  id: string
  version: string | null
}

export interface RunStep {
  id: string
  title: string | null
  state: RunState
  started: string | null
  ended: string | null
  /** True when every task of the step came from the cache. */
  cached: boolean | null
}

export interface RunFile {
  /** What the run calls the file: a port, a container path or a key. */
  name: string
  bucket: string | null
  key: string | null
  versionId: string | null
  nodeId: string | null
  /** The location as the protocol gave it, such as an s3:// URL. */
  url: string | null
  /** Bytes. */
  size: number | null
}

export interface RunResults {
  /** Where the run writes its results. */
  place: { bucket: string; prefix: string | null; nodeId: string | null } | null
  /** The files the holder says the run delivered; null until it lists them. */
  files: RunFile[] | null
}

/** The run record is the dataset a run writes. */
export type RunRecord =
  | { status: 'written'; datasetId: string }
  | { status: 'pending' | 'failed' | 'none' | 'unknown' }

export interface Run {
  id: string
  holder: RunHolder
  kind: RunKind
  title: string | null
  item: CatalogueItem | null
  groupId: string | null
  state: RunState
  created: string | null
  started: string | null
  ended: string | null
  /** Empty for a kind without steps; null for a workflow whose steps are not loaded. */
  steps: RunStep[] | null
  inputs: RunFile[] | null
  results: RunResults
  record: RunRecord
  /** The node the response names as running the work; it may differ from the holder. */
  node: string | null
  /** A note of the holder about the run, never a failure. */
  notice: string | null
  /** Whether an input or the output bucket encrypts; null when the node did not say. */
  protected: boolean | null
  waitingFor: RunWait | null
  actions: RunAction[]
}

const ACTIVE: ReadonlySet<RunState> = new Set(['queued', 'starting', 'running', 'cancelling'])
const FINISHED: ReadonlySet<RunState> = new Set(['completed', 'failed', 'cancelled', 'stopped'])

export const RUN_STATE_WORDS: Record<RunState, string> = {
  queued: STATE_WORDS.queued,
  starting: STATE_WORDS.starting,
  running: STATE_WORDS.running,
  cancelling: STATE_WORDS.cancelling,
  completed: STATE_WORDS.completed,
  failed: STATE_WORDS.failed,
  cancelled: STATE_WORDS.cancelled,
  unknown: STATE_WORDS.unknown,
  stopped: STATE_WORDS.stopped,
}

/** Whether the run still works; unknown is not active. */
export function isActiveState(state: RunState): boolean {
  return ACTIVE.has(state)
}

/** Whether the run ended in a known state; unknown is not finished. */
export function isFinishedState(state: RunState): boolean {
  return FINISHED.has(state)
}

/**
 * The actions a state allows. Unknown allows nothing, so nothing destructive is offered.
 * `writable` false leaves only opening; a node that did not say keeps every action.
 */
export function runActions(kind: RunKind, state: RunState, writable?: boolean | null): RunAction[] {
  const actions: RunAction[] = []
  if (kind === 'session') {
    if (state === 'starting' || state === 'running') actions.push('open-notebook', 'stop-session')
  } else if (state === 'queued' || state === 'starting' || state === 'running') {
    actions.push('cancel')
  }
  if (isFinishedState(state)) {
    if (kind !== 'session' && kind !== 'system') actions.push('run-again')
    actions.push('delete')
  }
  return writable === false ? actions.filter((action) => action === 'open-notebook') : actions
}

/** A key for a run in a list that mixes nodes and kinds. */
export function runKey(run: Pick<Run, 'holder' | 'kind' | 'id'>): string {
  return `${run.holder.nodeId}/${run.kind}/${run.id}`
}

/** A time stamp the protocol sent, or null when it is missing or cannot be read. */
export function knownTime(value: string | null | undefined): string | null {
  const text = value?.trim() ?? ''
  return text && Number.isFinite(Date.parse(text)) ? text : null
}

/** A time in milliseconds as an RFC 3339 text; zero and below say nothing. */
export function millisTime(value: number | null | undefined): string | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? new Date(value).toISOString() : null
}

/** A byte count from a number or a decimal text, or null when it is missing or malformed. */
export function knownBytes(value: number | string | null | undefined): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null
  const text = value?.trim() ?? ''
  if (!/^\d+$/.test(text)) return null
  const bytes = Number(text)
  return Number.isSafeInteger(bytes) ? bytes : null
}

/** A text the protocol sent, or null when it is missing or blank. */
export function knownText(value: string | null | undefined): string | null {
  return value?.trim() ? value : null
}
