// The run log a run would have written by now: its events, task output streams and delivered files.
// All follow from the run's timeline, so a reader sees the same events in the same order every time.
import type { TaskLogChunk, WorkflowRunEvent } from '../../src/lib/api/workflows'
import { contentType, textContent } from '../content'
import { createRandom } from '../random'
import type { SimState } from '../state'
import { endMs, outcome, runBody, runningAt, runState, stepSummaries, taskBody, tasksAt, QUEUED_MS, type RunEntry, type TaskView } from './runs'

const LOG_LIMIT = 64 * 1024

/** Every moment the run changes, in order: the stream sends what changed at each one. */
function moments(run: RunEntry): number[] {
  const times = new Set<number>([run.createdAtMs, run.createdAtMs + QUEUED_MS, runningAt(run), endMs(run)])
  if (run.cancelAtMs !== null) times.add(run.cancelAtMs)
  for (const task of tasksAt(run, Number.MAX_SAFE_INTEGER)) {
    if (task.startedAtMs !== null) times.add(task.startedAtMs)
    if (task.finishedAtMs !== null) times.add(task.finishedAtMs)
  }
  return [...times].filter((time) => time <= endMs(run)).sort((left, right) => left - right)
}

export function runEvents(state: SimState, run: RunEntry, now: number, here: string): WorkflowRunEvent[] {
  const events: Array<{ type: string; data: unknown }> = []
  let shown = ''
  let steps = new Map<string, string>()
  let tasks = new Map<string, string>()
  for (const at of moments(run).filter((time) => time <= now)) {
    const body = runBody(state, run, at, here, undefined)
    const ended = at >= endMs(run)
    if (!shown) events.push({ type: 'run', data: body })
    else if (body.state !== shown && !ended) events.push({ type: 'state', data: stateData(body) })
    shown = body.state
    const nextTasks = new Map<string, string>()
    for (const task of tasksAt(run, at)) {
      const key = `${task.state}`
      nextTasks.set(task.taskId, key)
      if (tasks.get(task.taskId) !== key && (task.state !== 'queued' || tasks.has(task.taskId))) events.push({ type: 'task', data: { run_id: run.id, ...taskBody(state, run, task) } })
    }
    tasks = nextTasks
    const nextSteps = new Map<string, string>()
    for (const summary of stepSummaries(state, run, at)) {
      const { tasks: _listed, ...counted } = summary
      const key = JSON.stringify(counted)
      nextSteps.set(summary.step, key)
      if (steps.get(summary.step) !== key) events.push({ type: 'step', data: { run_id: run.id, ...counted } })
    }
    steps = nextSteps
    if (ended && events.length > 1) {
      if (outcome(run) === 'succeeded' && run.delivered) events.push({ type: 'state', data: { run_id: run.id, outputs: run.delivered.map((file) => ({ ...file, bucket: file.bucket ?? '', key: file.key ?? '' })) } })
      events.push({ type: 'state', data: stateData(body) })
    }
  }
  return events.map((event, index) => ({ id: index + 1, ...event }))
}

function stateData(body: ReturnType<typeof runBody>) {
  return { run_id: body.run_id, state: body.state, error: body.error, finished_at: body.finished_at, node_id: body.node_id }
}

/** The next moment after `now` at which the run changes, or null once it ended. */
export function nextChange(run: RunEntry, now: number): number | null {
  return moments(run).find((time) => time > now) ?? null
}

const TOOL_LINES: Record<string, string[]> = {
  fastp: ['Read1 before filtering: total reads 2412083', 'Read2 before filtering: total reads 2412083', 'Filtering result: reads passed filter 2301870', 'Duplication rate: 4.21%', 'Insert size peak: 187'],
  fastqc: ['Started analysis of reads.fastq', 'Approx 25% complete', 'Approx 50% complete', 'Approx 75% complete', 'Analysis complete'],
  multiqc: ['Search path: reports/', 'fastqc: Found 2 reports', 'fastp: Found 1 report', 'Report written to multiqc_report.html'],
  default: ['Staging inputs', 'Reading the input files', 'Working', 'Writing results', 'Done'],
}

function logLines(run: RunEntry, task: TaskView): { stdout: string[]; stderr: string[] } {
  const step = run.steps.find((entry) => entry.step === task.step)!
  const random = createRandom('log', run.id, task.taskId)
  const lines = TOOL_LINES[step.tool ?? ''] ?? TOOL_LINES.default!
  const stdout = [`[${task.step}] task ${task.taskId} on ${step.nodeSlug}`, ...lines.map((line) => `${line} (${(random.next() * 3).toFixed(2)} s)`)]
  const stderr = ['INFO  container image pulled', 'INFO  network off, results can be reused']
  if (task.state === 'failed') stderr.push(`ERROR ${run.fail!.message}`, `ERROR exit code ${run.fail!.exitCode}`)
  if (task.state === 'cancelled') stderr.push('WARN  stopped: the run was cancelled')
  return { stdout, stderr }
}

/** One piece of a task's output stream from a byte offset; a running task has written part of it. */
export function taskLog(run: RunEntry, task: TaskView, stream: 'stdout' | 'stderr', offset: number, now: number): TaskLogChunk {
  const lines = logLines(run, task)[stream]
  const ended = task.finishedAtMs !== null
  const ms = run.steps.find((entry) => entry.step === task.step)!.taskMs[task.index]!
  const shown = task.startedAtMs === null ? (ended ? lines.length : 0) : ended ? lines.length : Math.floor(lines.length * Math.min(1, (now - task.startedAtMs) / ms))
  const text = lines.slice(0, shown).map((line) => `${line}\n`).join('')
  const piece = text.slice(offset, offset + LOG_LIMIT)
  const next = Math.min(text.length, offset + piece.length)
  return { stream, offset, text: piece, next_offset: next, complete: ended && next >= text.length }
}

/** Writes the outputs of a run that succeeded into its output bucket once, with the run as origin. */
export function deliver(state: SimState, run: RunEntry, now: number) {
  if (run.delivered || runState(run, now) !== 'succeeded') return
  const nodeId = run.output?.node_id ?? state.node(run.nodeSlug).id
  if (run.unplaced || !run.output) {
    run.delivered = run.outputNames.map((name) => ({ name, bucket: null, key: null, version_id: null, node_id: null, size: null }))
    return
  }
  const bucket = state.world.buckets.find((entry) => entry.name === run.output!.bucket)
  if (!bucket) {
    run.delivered = []
    return
  }
  run.delivered = run.outputNames.map((name) => {
    const key = `${run.output!.prefix ?? ''}${name}`
    const body = textContent(`${run.id}/${key}`, 3000 + (name.length * 977) % 20_000)
    const version = state.store.put(bucket, key, body, contentType(key), run.createdBy)
    return { name, bucket: bucket.name, key, version_id: version.versionId, node_id: nodeId, size: version.size }
  })
}
