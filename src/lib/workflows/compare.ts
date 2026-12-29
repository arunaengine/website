// Two runs of a workflow side by side, after uwe's run comparison (MIT or Apache-2.0): what
// differs between the runs, and task by task whether a task does something else, made other
// outputs, or is only in one run. Content is compared by BLAKE3 digest only where both are known.
import type { PinnedInput, WorkflowRunSnapshot, WorkflowTask, WorkflowTaskFile } from '@/lib/api/workflows'

export type Pairing = 'changed' | 'outputs' | 'first' | 'second' | 'same'

export type OutputVerdict = 'same' | 'differs' | 'unknown' | 'only-first' | 'only-second'

export interface OutputDiff {
  name: string
  first: string | null
  second: string | null
  verdict: OutputVerdict
}

export interface TaskPair {
  key: string
  step: string
  index: number | null
  first: WorkflowTask | null
  second: WorkflowTask | null
  pairing: Pairing
  /** Why the task does something else, one short line each. */
  reasons: string[]
  outputs: OutputDiff[]
  /** Second minus first; null when a side has no figure. */
  runtimeDelta: number | null
  stagedDelta: number | null
}

export interface ValueChange {
  path: string
  first: unknown
  second: unknown
  kind: 'added' | 'removed' | 'changed'
}

export type Reproducibility = 'identical' | 'differs' | 'unknown' | 'none'

export interface RunTotals {
  /** From the run's start to its end. */
  wallMs: number | null
  /** The time of all tasks that ran, together. */
  taskMs: number | null
  stagedBytes: number | null
  cpuSeconds: number | null
}

export interface RunComparison {
  sameWorkflow: boolean
  sameVersion: boolean
  values: ValueChange[]
  inputs: ValueChange[]
  pairs: TaskPair[]
  counts: Record<Pairing, number>
  reproducibility: { verdict: Reproducibility; compared: number; differing: number; unknown: number }
  totals: { first: RunTotals; second: RunTotals }
}

// ── Values and inputs ───────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const escape = (token: string) => token.replace(/~/g, '~0').replace(/\//g, '~1')

function flatten(value: unknown, pointer: string, into: Map<string, unknown>) {
  if (isRecord(value) && Object.keys(value).length) {
    for (const [key, child] of Object.entries(value)) flatten(child, `${pointer}/${escape(key)}`, into)
  } else if (value !== undefined) into.set(pointer, value)
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)

/** The values that differ, by JSON pointer; lists compare whole. */
export function diffValues(first: unknown, second: unknown): ValueChange[] {
  const left = new Map<string, unknown>()
  const right = new Map<string, unknown>()
  flatten(first ?? {}, '', left)
  flatten(second ?? {}, '', right)
  const changes: ValueChange[] = []
  for (const [path, value] of left) {
    if (!right.has(path)) changes.push({ path, first: value, second: undefined, kind: 'removed' })
    else if (!same(value, right.get(path))) changes.push({ path, first: value, second: right.get(path), kind: 'changed' })
  }
  for (const [path, value] of right) if (!left.has(path)) changes.push({ path, first: undefined, second: value, kind: 'added' })
  return changes.sort((a, b) => a.path.localeCompare(b.path))
}

/** A pinned object as one line: its address and exact version. */
export function pinText(pin: PinnedInput): string {
  return `s3://${pin.bucket}/${pin.key}${pin.version_id ? `@${pin.version_id}` : ''}`
}

/** The data inputs that differ, by field: another object or another version of it. */
export function diffInputs(
  first: Record<string, PinnedInput | PinnedInput[]> | null | undefined,
  second: Record<string, PinnedInput | PinnedInput[]> | null | undefined,
): ValueChange[] {
  const lines = (pins: Record<string, PinnedInput | PinnedInput[]> | null | undefined) =>
    Object.fromEntries(Object.entries(pins ?? {}).map(([field, pin]) => [field, (Array.isArray(pin) ? pin : [pin]).map(pinText)]))
  const left = lines(first)
  const right = lines(second)
  const changes: ValueChange[] = []
  for (const field of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (!(field in right)) changes.push({ path: field, first: left[field], second: undefined, kind: 'removed' })
    else if (!(field in left)) changes.push({ path: field, first: undefined, second: right[field], kind: 'added' })
    else if (!same(left[field], right[field])) changes.push({ path: field, first: left[field], second: right[field], kind: 'changed' })
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path))
}

// ── Tasks ────────────────────────────────────────────────────────────────────

const pairKey = (task: WorkflowTask) => `${task.step}#${task.index ?? ''}`

/** The tasks grouped by step and scatter item, in the order they came. */
function groups(tasks: readonly WorkflowTask[]): Map<string, WorkflowTask[]> {
  const found = new Map<string, WorkflowTask[]>()
  for (const task of tasks) {
    const key = pairKey(task)
    const list = found.get(key) ?? []
    list.push(task)
    found.set(key, list)
  }
  return found
}

/** How long a task ran; a task from the cache ran for no time. */
function duration(task: WorkflowTask | null): number | null {
  if (!task) return null
  if (task.cached) return 0
  const start = task.started_at ? Date.parse(task.started_at) : NaN
  const end = task.finished_at ? Date.parse(task.finished_at) : NaN
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null
}

/** Second minus first; null when a side has no figure. */
export function figureDelta(first: number | null | undefined, second: number | null | undefined): number | null {
  return first === null || first === undefined || second === null || second === undefined ? null : second - first
}

const digestOf = (file: WorkflowTaskFile | undefined) => (file?.digest ? file.digest.toLowerCase() : null)

/** The outputs of a task in both runs, by name. */
export function diffOutputs(first: readonly WorkflowTaskFile[], second: readonly WorkflowTaskFile[]): OutputDiff[] {
  const left = new Map(first.map((file) => [file.name, file]))
  const right = new Map(second.map((file) => [file.name, file]))
  const diffs: OutputDiff[] = []
  for (const name of new Set([...left.keys(), ...right.keys()])) {
    const a = left.get(name)
    const b = right.get(name)
    const verdict: OutputVerdict = !b ? 'only-first' : !a ? 'only-second' : digestOf(a) && digestOf(b) ? (digestOf(a) === digestOf(b) ? 'same' : 'differs') : 'unknown'
    diffs.push({ name, first: digestOf(a), second: digestOf(b), verdict })
  }
  return diffs
}

/** Why the second task does something else than the first; empty when nothing shows it. */
function changeReasons(first: WorkflowTask, second: WorkflowTask): string[] {
  const reasons: string[] = []
  if (first.cache_key && second.cache_key && first.cache_key !== second.cache_key) reasons.push('Another command, image or environment')
  const left = new Map((first.inputs ?? []).map((file) => [file.name, file]))
  const right = new Map((second.inputs ?? []).map((file) => [file.name, file]))
  for (const name of new Set([...left.keys(), ...right.keys()])) {
    const a = left.get(name)
    const b = right.get(name)
    if (!a || !b) reasons.push(`Input ${name} is only in the ${a ? 'first' : 'second'} run`)
    else if (digestOf(a) && digestOf(b) && digestOf(a) !== digestOf(b)) reasons.push(`Input ${name} has other content`)
  }
  return reasons
}

function pairOf(key: string, first: WorkflowTask | null, second: WorkflowTask | null): TaskPair {
  const named = (first ?? second)!
  const base = {
    key,
    step: named.step,
    index: named.index ?? null,
    first,
    second,
    runtimeDelta: figureDelta(duration(first), duration(second)),
    stagedDelta: figureDelta(first?.staged_bytes, second?.staged_bytes),
  }
  if (!first || !second) return { ...base, pairing: first ? 'first' : 'second', reasons: [], outputs: [] }
  const reasons = changeReasons(first, second)
  const outputs = diffOutputs(first.outputs ?? [], second.outputs ?? [])
  const pairing: Pairing = reasons.length
    ? 'changed'
    : outputs.some((output) => output.verdict === 'differs' || output.verdict === 'only-first' || output.verdict === 'only-second')
      ? 'outputs'
      : 'same'
  return { ...base, pairing, reasons, outputs }
}

/** Every task of both runs: the pairs in the order of the first run, then the second run's own. */
export function pairTasks(first: readonly WorkflowTask[], second: readonly WorkflowTask[]): TaskPair[] {
  const left = groups(first)
  const right = groups(second)
  const pairs: TaskPair[] = []
  for (const [key, list] of left) {
    const other = right.get(key) ?? []
    const width = Math.max(list.length, other.length)
    for (let at = 0; at < width; at++) pairs.push(pairOf(width > 1 ? `${key}/${at}` : key, list[at] ?? null, other[at] ?? null))
  }
  for (const [key, list] of right) {
    if (left.has(key)) continue
    list.forEach((task, at) => pairs.push(pairOf(list.length > 1 ? `${key}/${at}` : key, null, task)))
  }
  return pairs
}

export function pairCounts(pairs: readonly TaskPair[]): Record<Pairing, number> {
  const counts: Record<Pairing, number> = { changed: 0, outputs: 0, first: 0, second: 0, same: 0 }
  for (const pair of pairs) counts[pair.pairing]++
  return counts
}

export type CompareFilter = 'all' | Pairing

export function filterPairs(pairs: readonly TaskPair[], filter: CompareFilter): TaskPair[] {
  return filter === 'all' ? [...pairs] : pairs.filter((pair) => pair.pairing === filter)
}

/**
 * Whether both runs made the same outputs: identical only when every output has a digest on both
 * sides and they match; one differing digest, or a task with outputs in one run only, makes them differ.
 */
export function reproducibility(pairs: readonly TaskPair[]): RunComparison['reproducibility'] {
  let compared = 0
  let differing = 0
  let unknown = 0
  for (const pair of pairs) {
    if (!pair.first || !pair.second) {
      const alone = (pair.first ?? pair.second)?.outputs?.length ?? 0
      compared += alone
      differing += alone
    }
    for (const output of pair.outputs) {
      compared++
      if (output.verdict === 'unknown') unknown++
      else if (output.verdict !== 'same') differing++
    }
  }
  const verdict: Reproducibility = !compared ? 'none' : differing ? 'differs' : unknown ? 'unknown' : 'identical'
  return { verdict, compared, differing, unknown }
}

/** What a run took and moved; a figure stays null while any task that ran lacks it. */
export function runTotals(run: Pick<WorkflowRunSnapshot, 'created_at' | 'finished_at'>, tasks: readonly WorkflowTask[]): RunTotals {
  const start = run.created_at ? Date.parse(run.created_at) : NaN
  const end = run.finished_at ? Date.parse(run.finished_at) : NaN
  let taskMs: number | null = 0
  let staged: number | null = 0
  let cpu: number | null = 0
  for (const task of tasks) {
    if (task.cached) continue
    const ran = duration(task)
    taskMs = taskMs === null || ran === null ? null : taskMs + ran
    staged = staged === null || task.staged_bytes === null || task.staged_bytes === undefined ? null : staged + task.staged_bytes
    cpu = cpu === null || task.cpu_seconds === null || task.cpu_seconds === undefined ? null : cpu + task.cpu_seconds
  }
  return {
    wallMs: Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null,
    taskMs,
    stagedBytes: staged,
    cpuSeconds: cpu,
  }
}

export function compareRuns(
  first: { run: WorkflowRunSnapshot; tasks: readonly WorkflowTask[] },
  second: { run: WorkflowRunSnapshot; tasks: readonly WorkflowTask[] },
): RunComparison {
  const pairs = pairTasks(first.tasks, second.tasks)
  return {
    sameWorkflow: first.run.workflow_id === second.run.workflow_id,
    sameVersion: first.run.workflow_id === second.run.workflow_id && first.run.version === second.run.version,
    values: diffValues(first.run.values ?? {}, second.run.values ?? {}),
    inputs: diffInputs(first.run.inputs, second.run.inputs),
    pairs,
    counts: pairCounts(pairs),
    reproducibility: reproducibility(pairs),
    totals: { first: runTotals(first.run, first.tasks), second: runTotals(second.run, second.tasks) },
  }
}
