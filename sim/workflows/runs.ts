// A workflow run as a pure function of when it started and the clock: queued, planning, its steps one
// after the other with their tasks side by side, then succeeded, failed or cancelled. Nothing ticks.
import type { PinnedInput, WorkflowRun, WorkflowRunFile, WorkflowRunOutput, WorkflowRunState, WorkflowStepSummary, WorkflowTask } from '../../src/lib/api/workflows'
import { isoTime } from '../context'
import { hashParts } from '../random'
import type { SimState } from '../state'

export const QUEUED_MS = 1500
export const PLANNING_MS = 2500
export const CANCEL_MS = 2500
const LISTED_TASKS = 25

export interface StepPlan {
  step: string
  tool: string | null
  nodeSlug: string
  mode: string
  /** How long each task of the step runs; the tasks run side by side. */
  taskMs: number[]
  /** Reused from the run this one resumes, so it takes no time. */
  cached: boolean
}

export interface RunEntry {
  id: string
  groupId: string
  workflowId: string
  version: number
  workflowName: string
  /** The node that coordinates the run; `copies` are other nodes that hold its record. */
  nodeSlug: string
  copies: string[]
  createdAtMs: number
  createdBy: string
  values: Record<string, unknown>
  inputs: Record<string, PinnedInput | PinnedInput[]> | null
  output: WorkflowRunOutput | null
  crate: boolean
  steps: StepPlan[]
  /** The task that fails, by step and index, with what it writes to stderr. */
  fail: { step: string; task: number; message: string; exitCode: number } | null
  cancelAtMs: number | null
  protected: boolean
  /** The node cannot tell where the outputs went; they show without bucket and key. */
  unplaced: boolean
  lineage: string
  resumes: string | null
  repeats: string | null
  /** The files a finished run wrote, once the store holds them. */
  delivered: WorkflowRunFile[] | null
  outputNames: string[]
  automation: { automationId: string; firingId: string } | null
}

export interface TaskView {
  taskId: string
  step: string
  index: number
  state: WorkflowRunState
  startedAtMs: number | null
  finishedAtMs: number | null
  exitCode: number | null
  cached: boolean
}

interface Window {
  start: number
  end: number
}

export function runningAt(run: RunEntry): number {
  return run.createdAtMs + QUEUED_MS + PLANNING_MS
}

function windows(run: RunEntry): Window[] {
  let at = runningAt(run)
  return run.steps.map((step) => {
    const start = at
    at = step.cached ? start : start + Math.max(...step.taskMs)
    return { start, end: at }
  })
}

/** When the run ends on its own: after its last step, or after the step that fails. */
function naturalEnd(run: RunEntry): number {
  const all = windows(run)
  const failed = run.fail ? run.steps.findIndex((step) => step.step === run.fail!.step) : -1
  return failed >= 0 ? all[failed]!.end : all[all.length - 1]?.end ?? runningAt(run)
}

/** The moment the run ended or will end; a cancel before the start ends it at once. */
export function endMs(run: RunEntry): number {
  const natural = naturalEnd(run)
  if (run.cancelAtMs === null || run.cancelAtMs >= natural) return natural
  return run.cancelAtMs < runningAt(run) ? run.cancelAtMs : run.cancelAtMs + CANCEL_MS
}

export function outcome(run: RunEntry): 'succeeded' | 'failed' | 'cancelled' {
  if (run.cancelAtMs !== null && run.cancelAtMs < naturalEnd(run)) return 'cancelled'
  return run.fail ? 'failed' : 'succeeded'
}

export function runState(run: RunEntry, now: number): WorkflowRunState {
  if (now >= endMs(run)) return outcome(run)
  if (run.cancelAtMs !== null && now >= run.cancelAtMs) return 'cancelling'
  if (now < run.createdAtMs + QUEUED_MS) return 'queued'
  if (now < runningAt(run)) return 'planning'
  return 'running'
}

export function isActive(state: WorkflowRunState): boolean {
  return state === 'queued' || state === 'planning' || state === 'running' || state === 'cancelling'
}

export function tasksAt(run: RunEntry, now: number): TaskView[] {
  const all = windows(run)
  const failedStep = run.fail ? run.steps.findIndex((step) => step.step === run.fail!.step) : -1
  const views: TaskView[] = []
  let number = 0
  run.steps.forEach((step, at) => {
    const window = all[at]!
    step.taskMs.forEach((ms, index) => {
      number++
      const base = { taskId: String(number), step: step.step, index, cached: step.cached }
      if (step.cached) return views.push({ ...base, state: 'succeeded', startedAtMs: null, finishedAtMs: window.start, exitCode: 0 })
      const start = window.start
      const end = start + ms
      const cancel = run.cancelAtMs
      // Steps after a failure never start; the node cancels them with the run.
      if ((failedStep >= 0 && at > failedStep) || (cancel !== null && cancel <= start)) {
        const stop = failedStep >= 0 && at > failedStep ? naturalEnd(run) : endMs(run)
        return views.push({ ...base, state: now >= stop ? 'cancelled' : 'queued', startedAtMs: null, finishedAtMs: now >= stop ? stop : null, exitCode: null })
      }
      if (now < start) return views.push({ ...base, state: 'queued', startedAtMs: null, finishedAtMs: null, exitCode: null })
      if (cancel !== null && cancel < end) {
        const stop = cancel + CANCEL_MS
        if (now >= stop) return views.push({ ...base, state: 'cancelled', startedAtMs: start, finishedAtMs: stop, exitCode: 143 })
        return views.push({ ...base, state: 'running', startedAtMs: start, finishedAtMs: null, exitCode: null })
      }
      if (now < end) return views.push({ ...base, state: 'running', startedAtMs: start, finishedAtMs: null, exitCode: null })
      const fails = at === failedStep && index === run.fail!.task
      views.push({ ...base, state: fails ? 'failed' : 'succeeded', startedAtMs: start, finishedAtMs: end, exitCode: fails ? run.fail!.exitCode : 0 })
    })
  })
  return views
}

const TERMINAL = new Set<WorkflowRunState>(['succeeded', 'failed', 'cancelled'])

export function stepSummaries(state: SimState, run: RunEntry, now: number): WorkflowStepSummary[] {
  const tasks = tasksAt(run, now)
  return run.steps.map((step) => {
    const own = tasks.filter((task) => task.step === step.step)
    const count = (wanted: WorkflowRunState) => own.filter((task) => task.state === wanted).length
    const counts = { queued: count('queued'), running: count('running'), succeeded: count('succeeded'), failed: count('failed'), cancelled: count('cancelled'), cached: own.filter((task) => task.cached).length }
    const summary: WorkflowStepSummary['state'] = counts.running ? 'running' : counts.failed ? 'failed' : counts.cancelled && !counts.queued ? 'cancelled' : counts.queued ? 'queued' : 'succeeded'
    const starts = own.map((task) => task.startedAtMs).filter((value): value is number => value !== null)
    const ends = own.map((task) => task.finishedAtMs).filter((value): value is number => value !== null)
    return {
      step: step.step,
      state: summary,
      total: own.length,
      counts,
      node_id: state.node(step.nodeSlug).id,
      mode: step.mode,
      ...(starts.length ? { started_at: isoTime(Math.min(...starts)) } : {}),
      ...(TERMINAL.has(summary) && ends.length ? { finished_at: isoTime(Math.max(...ends)) } : {}),
      ...(own.length <= LISTED_TASKS ? { tasks: own.map((task) => ({ task_id: task.taskId, state: task.state, index: own.length > 1 ? task.index : null, cached: task.cached })) } : {}),
    }
  })
}

/** The run as lists show it; `here` is the answering node, which may hold only a copy. */
export function runBody(state: SimState, run: RunEntry, now: number, here: string, writable: boolean | undefined): WorkflowRun & Record<string, unknown> {
  const current = runState(run, now)
  const ended = TERMINAL.has(current)
  return {
    run_id: run.id,
    group_id: run.groupId,
    workflow_id: run.workflowId,
    version: String(run.version),
    state: current,
    node_id: state.node(run.nodeSlug).id,
    created_at: isoTime(run.createdAtMs),
    started_at: now >= runningAt(run) && !(run.cancelAtMs !== null && run.cancelAtMs < runningAt(run)) ? isoTime(runningAt(run)) : null,
    finished_at: ended ? isoTime(endMs(run)) : null,
    created_by: run.createdBy,
    error: current === 'failed' ? `step ${run.fail!.step} failed: task ${failedTask(run)} exited with ${run.fail!.exitCode}` : null,
    ...(run.nodeSlug !== here && isActive(current) ? { notice: 'coordinator node unreachable' } : {}),
    lineage: run.lineage,
    workflow_name: run.workflowName,
    local_only: false,
    protected: run.protected,
    ...(writable === undefined ? {} : { writable }),
    ...(run.automation ? { automation_id: run.automation.automationId, firing_id: run.automation.firingId } : {}),
  }
}

function failedTask(run: RunEntry): string {
  let number = 0
  for (const step of run.steps) {
    if (step.step === run.fail!.step) return String(number + run.fail!.task + 1)
    number += step.taskMs.length
  }
  return '1'
}

export function taskBody(state: SimState, run: RunEntry, task: TaskView): WorkflowTask {
  const step = run.steps.find((entry) => entry.step === task.step)!
  const prefix = `${run.output?.prefix ?? ''}.uwe/runs/${run.id}/tasks/${task.taskId}/work/`
  const ended = task.state === 'succeeded'
  const last = run.steps[run.steps.length - 1]!.step === task.step
  // The same work on the same inputs gives the same content, so the digest follows the cache key.
  const digest = (name: string) => (ended ? Array.from({ length: 8 }, (_, index) => hashParts(index, cacheKey(run, task), name).toString(16).padStart(8, '0')).join('') : null)
  const outputs = last && run.delivered
    ? run.delivered.map((file) => ({ ...file, digest: digest(file.name) }))
    : [{ name: `${task.step}.out`, bucket: run.unplaced ? null : run.output?.bucket ?? null, key: run.unplaced ? null : `${prefix}${task.step}.out`, version_id: null, node_id: state.node(step.nodeSlug).id, size: ended ? 4096 + (hashParts(cacheKey(run, task)) % 60_000) : null, digest: digest(`${task.step}.out`) }]
  const first = run.steps[0]!.step === task.step
  const pins = first ? Object.entries(run.inputs ?? {}).flatMap(([name, pin]) => (Array.isArray(pin) ? pin : [pin]).map((entry) => ({ name, bucket: entry.bucket, key: entry.key, version_id: entry.version_id, node_id: entry.source_node_id ?? null, size: null, digest: null }))) : []
  return {
    task_id: task.taskId,
    step: task.step,
    state: task.state,
    attempt: 1,
    node_id: state.node(step.nodeSlug).id,
    cached: task.cached,
    started_at: task.startedAtMs === null ? null : isoTime(task.startedAtMs),
    finished_at: task.finishedAtMs === null ? null : isoTime(task.finishedAtMs),
    exit_code: task.exitCode,
    index: step.taskMs.length > 1 ? task.index : null,
    mode: step.mode,
    staged_bytes: step.mode === 'data_to_compute' && task.startedAtMs !== null ? 1_048_576 * (1 + (hashParts(run.id, task.taskId) % 300)) : null,
    cpu_seconds: task.finishedAtMs !== null && task.startedAtMs !== null ? Math.round((task.finishedAtMs - task.startedAtMs) / 100) / 10 : null,
    max_rss_bytes: task.finishedAtMs !== null ? 67_108_864 * (1 + (hashParts(run.id, task.taskId, 'rss') % 24)) : null,
    cache_key: cacheKey(run, task),
    inputs: pins,
    outputs: task.state === 'cancelled' || task.state === 'queued' ? [] : outputs,
  }
}

/** What the task does and reads; a repeat uses a cache of its own, so its keys differ. */
export function cacheKey(run: RunEntry, task: TaskView): string {
  const parts = [run.workflowId, run.version, task.step, task.index, JSON.stringify(run.values), run.repeats ? run.id : '']
  return Array.from({ length: 8 }, (_, index) => hashParts(index, ...parts).toString(16).padStart(8, '0')).join('')
}
