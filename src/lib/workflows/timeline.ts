// Where the time of a workflow run went, ported from uwe's run page (MIT or Apache-2.0): the
// critical path as parts of one bar, the steps by the time, CPU, memory and I/O they used, and a
// bar per task from the task list when the node has no time facet. Unknown stays unknown.
import type { WorkflowTask } from '@/lib/api/workflows'

export type SegmentKind = 'ran' | 'waited' | 'between'

/** A task on the critical path; times are milliseconds. */
export interface PathTask {
  task: string
  name: string
  step: string
  /** From the end of the task before it until the workflow asked for this one. */
  gap: number
  waited: number
  ran: number
  attempts: number
  /** Where its result came from when it did not run: `cache` or an earlier run. */
  reused: string | null
}

/** The tasks of a step and what they used; null where nothing was measured. */
export interface StepTime {
  step: string
  tasks: number
  ran: number
  waited: number | null
  cpuMs: number | null
  memoryPeak: number | null
  readBytes: number | null
  writeBytes: number | null
  stagedBytes: number | null
}

export interface TimeSpent {
  /** Start and end of the run in epoch milliseconds. */
  started: number
  ended: number
  tasks: number
  reused: number
  ran: number
  waited: number
  /** How long at least one task ran. */
  busy: number
  before: number
  after: number
  criticalPath: PathTask[]
  steps: StepTime[]
}

export interface PathSegment {
  kind: SegmentKind
  time: number
  what: string
  task: PathTask | null
}

export interface ScaledSegment extends PathSegment {
  /** Start and width as fractions of the run, 0 to 1. */
  offset: number
  width: number
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function count(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) && number >= 0 ? number : null
}

function instant(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : ''
}

function pathTask(raw: Record<string, unknown>): PathTask {
  return {
    task: text(raw.task ?? raw.task_id),
    name: text(raw.name) || text(raw.step),
    step: text(raw.step),
    gap: count(raw.gap) ?? 0,
    waited: count(raw.waited) ?? 0,
    ran: count(raw.ran) ?? 0,
    attempts: count(raw.attempts) ?? 1,
    reused: text(raw.reused) || null,
  }
}

function stepTime(raw: Record<string, unknown>): StepTime {
  const cpuUsec = count(raw.cpu_usec)
  const cpuSeconds = count(raw.cpu_seconds)
  return {
    step: text(raw.step),
    tasks: count(raw.tasks) ?? 0,
    ran: count(raw.ran) ?? 0,
    waited: count(raw.waited),
    cpuMs: cpuUsec !== null ? cpuUsec / 1000 : cpuSeconds !== null ? cpuSeconds * 1000 : null,
    memoryPeak: count(raw.memory_peak ?? raw.max_rss_bytes),
    readBytes: count(raw.read_bytes),
    writeBytes: count(raw.write_bytes),
    stagedBytes: count(raw.staged_bytes),
  }
}

/** The node's time facet in one shape, or null when it is not one. */
export function readTimeSpent(raw: unknown): TimeSpent | null {
  if (!isRecord(raw)) return null
  const started = instant(raw.started)
  const ended = instant(raw.ended)
  if (started === null || ended === null) return null
  const path = Array.isArray(raw.critical_path) ? raw.critical_path.filter(isRecord).map(pathTask) : []
  const steps = Array.isArray(raw.steps) ? raw.steps.filter(isRecord).map(stepTime) : []
  return {
    started,
    ended: Math.max(started, ended),
    tasks: count(raw.tasks) ?? 0,
    reused: count(raw.reused) ?? 0,
    ran: count(raw.ran) ?? 0,
    waited: count(raw.waited) ?? 0,
    busy: count(raw.busy) ?? 0,
    before: count(raw.before) ?? 0,
    after: count(raw.after) ?? 0,
    criticalPath: path,
    steps,
  }
}

/** The length of the run in milliseconds; the node may name a span shorter than its tasks took. */
export function runLength(data: TimeSpent): number {
  return Math.max(0, data.ended - data.started, data.busy)
}

/**
 * The parts of the path in order: before the first task, then per task the time between it and
 * the task before, its wait and its run, then after the last task. Empty parts are left out.
 */
export function pathSegments(data: TimeSpent): PathSegment[] {
  const segments: PathSegment[] = [{ kind: 'between', time: data.before, what: 'Before the first task', task: null }]
  for (const task of data.criticalPath) {
    segments.push({ kind: 'between', time: task.gap, what: 'Between the task before and this one', task })
    segments.push({ kind: 'waited', time: task.waited, what: 'Waited to start', task })
    segments.push({ kind: 'ran', time: task.ran, what: task.reused ? 'Came from elsewhere' : 'Ran', task })
  }
  if (data.criticalPath.length) segments.push({ kind: 'between', time: data.after, what: 'After the last task', task: null })
  return segments.filter((segment) => segment.time > 0)
}

/** Each part placed on one bar; the bar is the run, or the parts when they add up to more. */
export function scaleSegments(segments: readonly PathSegment[], length: number): ScaledSegment[] {
  const sum = segments.reduce((total, segment) => total + segment.time, 0)
  const scale = Math.max(length, sum)
  if (scale <= 0) return []
  let at = 0
  return segments.map((segment) => {
    const scaled = { ...segment, offset: at / scale, width: segment.time / scale }
    at += segment.time
    return scaled
  })
}

/** The numbers of the run: its length, all task time, tasks at a time, waits and idle time. */
export function timeTiles(data: TimeSpent): { length: number; ran: number; parallel: number | null; waited: number; idle: number } {
  const length = runLength(data)
  return {
    length,
    ran: data.ran,
    // Tasks shorter than the node measures leave nothing to divide.
    parallel: length > 0 && data.ran > 0 ? data.ran / length : null,
    waited: data.waited,
    idle: Math.max(0, length - data.busy),
  }
}

// ── Steps ────────────────────────────────────────────────────────────────────

export type StepOrder = 'ran' | 'cpu' | 'memory' | 'io'

export const STEP_ORDERS: ReadonlyArray<{ value: StepOrder; label: string }> = [
  { value: 'ran', label: 'Longest first' },
  { value: 'cpu', label: 'Most CPU time' },
  { value: 'memory', label: 'Most memory' },
  { value: 'io', label: 'Most read and written' },
]

/** The figure a step sorts by; null when nothing was measured. */
export function stepValue(step: StepTime, order: StepOrder): number | null {
  if (order === 'ran') return step.ran
  if (order === 'cpu') return step.cpuMs
  if (order === 'memory') return step.memoryPeak
  if (step.readBytes === null && step.writeBytes === null && step.stagedBytes === null) return null
  return (step.readBytes ?? 0) + (step.writeBytes ?? 0) + (step.stagedBytes ?? 0)
}

/** What a step may report besides its time, in the order of the table. */
export const RESOURCES = [
  { key: 'cpuMs', label: 'CPU time' },
  { key: 'memoryPeak', label: 'Peak memory' },
  { key: 'readBytes', label: 'Read' },
  { key: 'writeBytes', label: 'Written' },
  { key: 'stagedBytes', label: 'Staged' },
] as const satisfies ReadonlyArray<{ key: keyof StepTime; label: string }>

/** The resources at least one step reports, and the line that names what no step does; null when all are there. */
export function reportedResources(steps: readonly StepTime[]): { shown: Array<(typeof RESOURCES)[number]>; missing: string | null } {
  const shown = RESOURCES.filter((entry) => steps.some((step) => step[entry.key] !== null))
  const rest = RESOURCES.filter((entry) => !shown.includes(entry)).map((entry) => entry.label)
  if (!rest.length) return { shown, missing: null }
  if (!shown.length) return { shown, missing: 'Resource use not reported' }
  return { shown, missing: `${rest.length > 1 ? `${rest.slice(0, -1).join(', ')} and ${rest.at(-1)}` : rest[0]} not reported` }
}

/** The steps with a figure above zero, the largest first. */
export function sortSteps(steps: readonly StepTime[], order: StepOrder): StepTime[] {
  return steps
    .filter((step) => (stepValue(step, order) ?? 0) > 0)
    .sort((left, right) => (stepValue(right, order) ?? 0) - (stepValue(left, order) ?? 0))
}

function span(task: WorkflowTask): { start: number; end: number } | null {
  const start = instant(task.started_at)
  const end = instant(task.finished_at)
  return start !== null && end !== null && end >= start ? { start, end } : null
}

const add = (sum: number | null, value: number | null | undefined) => (value === null || value === undefined || !Number.isFinite(value) ? sum : (sum ?? 0) + value)

/** The steps of a task list in the order of their first start; waits are not in a task list. */
export function stepsFromTasks(tasks: readonly WorkflowTask[]): StepTime[] {
  const steps = new Map<string, StepTime & { first: number }>()
  for (const task of tasks) {
    let step = steps.get(task.step)
    if (!step) {
      step = { step: task.step, tasks: 0, ran: 0, waited: null, cpuMs: null, memoryPeak: null, readBytes: null, writeBytes: null, stagedBytes: null, first: Infinity }
      steps.set(task.step, step)
    }
    step.tasks++
    const ran = span(task)
    if (ran && !task.cached) {
      step.ran += ran.end - ran.start
      step.first = Math.min(step.first, ran.start)
    }
    step.cpuMs = add(step.cpuMs, task.cpu_seconds === null || task.cpu_seconds === undefined ? null : task.cpu_seconds * 1000)
    if (task.max_rss_bytes !== null && task.max_rss_bytes !== undefined && Number.isFinite(task.max_rss_bytes)) {
      step.memoryPeak = Math.max(step.memoryPeak ?? 0, task.max_rss_bytes)
    }
    step.stagedBytes = add(step.stagedBytes, task.staged_bytes)
  }
  return [...steps.values()]
    .sort((left, right) => left.first - right.first)
    .map(({ first: _first, ...step }) => step)
}

export interface TaskBar {
  task: WorkflowTask
  offset: number
  width: number
}

/** One bar per task that has a start and an end, placed between the first start and last end. */
export function taskBars(tasks: readonly WorkflowTask[]): { started: number; ended: number; bars: TaskBar[] } | null {
  const timed = tasks.map((task) => ({ task, at: span(task) })).filter((entry): entry is { task: WorkflowTask; at: { start: number; end: number } } => entry.at !== null)
  if (!timed.length) return null
  const started = Math.min(...timed.map((entry) => entry.at.start))
  const ended = Math.max(...timed.map((entry) => entry.at.end))
  const length = ended - started
  return {
    started,
    ended,
    bars: timed
      .sort((left, right) => left.at.start - right.at.start)
      .map(({ task, at }) => ({
        task,
        offset: length > 0 ? (at.start - started) / length : 0,
        width: length > 0 ? (at.end - at.start) / length : 1,
      })),
  }
}
