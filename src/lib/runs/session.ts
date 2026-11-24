// A notebook session, as the node that runs it reports it, as a run.
import type { SessionSummary } from '@/lib/notebook/session'
import { sessionRuntimeById } from '@/lib/notebook/runtimes'
import { knownText, millisTime, runActions, type Run, type RunHolder, type RunState } from './run'

const PHASES = new Map<string, RunState>([
  ['starting', 'starting'],
  ['ready', 'running'],
  ['busy', 'running'],
])

// An ended session stopped, unless it was cancelled or its kernel or node went away.
const ENDINGS = new Map<string, RunState>([
  ['cancelled', 'cancelled'],
  ['canceled', 'cancelled'],
  ['kernel_exit', 'failed'],
  ['node_restart', 'failed'],
])

export function sessionState(state: string | null | undefined, reason?: string | null): RunState {
  if (state === 'ended') return ENDINGS.get(reason ?? '') ?? 'stopped'
  return PHASES.get(state ?? '') ?? 'unknown'
}

export function fromSession(session: SessionSummary, holder: RunHolder): Run {
  const state = sessionState(session.state, session.ended?.reason)
  const runtime = knownText(session.runtime)
  const bucket = knownText(session.workspace_bucket)
  return {
    id: session.job_id,
    holder,
    kind: 'session',
    title: runtime ? (sessionRuntimeById(runtime)?.label ?? runtime) : null,
    item: runtime ? { id: runtime, version: null } : null,
    groupId: knownText(session.group_id),
    state,
    created: null,
    started: millisTime(session.started_at_ms),
    ended: millisTime(session.ended?.ended_at_ms),
    steps: [],
    inputs: null,
    results: { place: bucket ? { bucket, prefix: null, nodeId: knownText(session.executor_node_id) } : null, files: null },
    record: { status: 'unknown' },
    node: knownText(session.executor_node_id),
    notice: null,
    protected: null,
    waitingFor: null,
    actions: runActions('session', state),
  }
}
