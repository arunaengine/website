// The words, tones and figures of workflow runs and their plans. Unknown stays unknown: a byte
// count the planner could not estimate is never shown as zero, and a plan with branches or
// scatters it cannot see yet is partial.
import type { PlacementMode, WorkflowRun, WorkflowRunPlan, WorkflowRunState } from '@/lib/api/workflows'
import { STATE_WORDS } from '@/lib/terms'
import { formatBytes } from '@/lib/utils'

const LABELS: Record<WorkflowRunState, string> = {
  queued: STATE_WORDS.queued,
  planning: 'Planning',
  running: STATE_WORDS.running,
  succeeded: STATE_WORDS.completed,
  failed: STATE_WORDS.failed,
  cancelling: STATE_WORDS.cancelling,
  cancelled: STATE_WORDS.cancelled,
  unknown: STATE_WORDS.unknown,
}

export function runStateLabel(state: string | null | undefined): string {
  return LABELS[(state ?? 'unknown') as WorkflowRunState] ?? STATE_WORDS.unknown
}

const ACTIVE: ReadonlySet<string> = new Set(['queued', 'planning', 'running', 'cancelling'])

/** Whether the run or task still works; an unknown state is not active. */
export function isActiveRun(state: string | null | undefined): boolean {
  return ACTIVE.has(state ?? '')
}

const FINISHED: ReadonlySet<string> = new Set(['succeeded', 'failed', 'cancelled'])

/** Whether the run ended in a known state; an unknown state is not finished. */
export function isFinishedRun(state: string | null | undefined): boolean {
  return FINISHED.has(state ?? '')
}

/** Whether the run ended at all: the node also resumes, repeats and deletes a run it ended as unknown. */
export function isEndedRun(state: string | null | undefined): boolean {
  return state === 'unknown' || isFinishedRun(state)
}

/** Whether the node shows its copy of a run whose own node does not answer (replica/mod.rs `UNREACHABLE`). */
export function isCutOff(run: Pick<WorkflowRun, 'notice' | 'state'> | null | undefined): boolean {
  return run?.notice === 'coordinator node unreachable' && isActiveRun(run.state)
}

/** A size in binary units with a no-break space; "Unknown" when the figure is missing. */
export function bytesText(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return 'Unknown'
  return formatBytes(bytes)
}

export const MODE_LABEL: Record<PlacementMode, string> = {
  compute_to_data: 'Compute to data',
  data_to_compute: 'Data to compute',
  placed_at_runtime: 'Placed at run time',
}

export function modeLabel(mode: string | null | undefined): string {
  return MODE_LABEL[mode as PlacementMode] ?? 'Unknown'
}

export type PlanVerdict = 'compute_to_data' | 'data_to_compute' | 'mixed' | 'cached' | 'unknown'

export interface PlanSummary {
  verdict: PlanVerdict
  /** Some steps are known only at run time. */
  partial: boolean
  steps: number
  cachedSteps: number
  /** The nodes the plan places steps on, in plan order. */
  nodes: string[]
  /** Bytes staged between nodes; null when a staging step has no estimate. */
  stagedBytes: number | null
}

/** One verdict for a plan: where the work goes, what moves and how sure the plan is. */
export function planSummary(plan: WorkflowRunPlan): PlanSummary {
  const tasks = plan.tasks ?? []
  const running = tasks.filter((task) => !task.cached)
  const modes = new Set(running.map((task) => task.mode).filter((mode) => mode === 'compute_to_data' || mode === 'data_to_compute'))
  const atRuntime = running.some((task) => task.mode !== 'compute_to_data' && task.mode !== 'data_to_compute')
  let verdict: PlanVerdict
  if (tasks.length && !running.length) verdict = 'cached'
  else if (!modes.size) verdict = 'unknown'
  else if (modes.size === 1) verdict = [...modes][0] as PlanVerdict
  else verdict = 'mixed'
  let stagedBytes: number | null = 0
  for (const task of running) {
    if (task.bytes === null || task.bytes === undefined || !Number.isFinite(task.bytes)) {
      stagedBytes = null
      break
    }
    stagedBytes += task.bytes
  }
  const nodes: string[] = []
  for (const task of tasks) if (task.node_id && !nodes.includes(task.node_id)) nodes.push(task.node_id)
  return {
    verdict,
    partial: plan.complete === false || atRuntime,
    steps: tasks.length,
    cachedSteps: tasks.length - running.length,
    nodes,
    stagedBytes,
  }
}

export const VERDICT_LABEL: Record<PlanVerdict, string> = {
  compute_to_data: 'Compute to data',
  data_to_compute: 'Data to compute',
  mixed: 'Mixed placement',
  cached: 'All steps from the cache',
  unknown: 'Placement unknown',
}
