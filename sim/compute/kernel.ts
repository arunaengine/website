// An imitated notebook kernel: cells run one after another on the clock and answer prepared outputs.
// Everything follows from the submits, interrupts and the end, so the events are the same on every read.
import type { NotebookOutput } from '../../src/lib/notebook/nbformat'
import type { SessionCell, SessionEndReason, SessionRunState, SessionSummary } from '../../src/lib/notebook/session'
import { CANCEL_DELAY_MS, phaseAt, type SimJob } from './model'

export interface CellRun {
  cellId: string
  code: string
  submittedMs: number
  /** Order of the action that made it, so events at the same time keep their order. */
  seq: number
}

export interface SessionRecord {
  jobId: string
  idleAfterMs: number
  mount: { prefix: string; path: string }
  cells: CellRun[]
  interrupts: Array<{ atMs: number; seq: number }>
  endReason: SessionEndReason | null
  seq: number
}

export interface CellTimes {
  cell: CellRun
  startMs: number
  endMs: number
  /** How the cell ends: done, error, or interrupted at `endMs`. */
  outcome: 'done' | 'error' | 'interrupted'
  outputs: NotebookOutput[]
  count: number | null
}

export interface KernelEvent {
  atMs: number
  order: [number, number]
  type: 'session' | 'cell' | 'output' | 'kernel' | 'ended'
  data: (id: number) => unknown
}

export function openSession(job: SimJob, idleAfterMs: number, mount = { prefix: 'data/', path: '/work/data' }): SessionRecord {
  return { jobId: job.id, idleAfterMs, mount, cells: [], interrupts: [], endReason: null, seq: 0 }
}

/** When the kernel came up and when the session ends, from the job's own phases. */
export function sessionSpan(job: SimJob): { readyMs: number; endMs: number } {
  const readyMs = job.submittedMs + job.plan.queueMs + job.plan.prepareMs
  const endMs = job.cancelMs !== null && job.cancelMs < readyMs + job.plan.runMs ? job.cancelMs + CANCEL_DELAY_MS : readyMs + job.plan.runMs
  return { readyMs, endMs }
}

export function endReason(job: SimJob, record: SessionRecord): SessionEndReason {
  if (job.cancelMs !== null && job.cancelMs < sessionSpan(job).endMs) return 'cancelled'
  return record.endReason ?? 'idle'
}

/** Each cell's run: it starts once the kernel is free, and an interrupt or the end stops it. */
export function cellTimes(job: SimJob, record: SessionRecord): CellTimes[] {
  const { readyMs, endMs } = sessionSpan(job)
  const stops = [...record.interrupts.map((entry) => entry.atMs), endMs].sort((left, right) => left - right)
  const times: CellTimes[] = []
  let free = readyMs
  let count = 0
  for (const cell of record.cells) {
    const startMs = Math.max(cell.submittedMs, free)
    const answer = cellAnswer(cell.code, job.runtime ?? '')
    const stop = stops.find((at) => at > cell.submittedMs && at < startMs + answer.ms)
    if (stop !== undefined) {
      times.push({ cell, startMs: Math.min(startMs, stop), endMs: stop, outcome: 'interrupted', outputs: [], count: null })
      free = stop
      continue
    }
    count++
    const outputs = answer.outputs.map((output) => (output.output_type === 'execute_result' ? { ...output, execution_count: count } : output))
    times.push({ cell, startMs, endMs: startMs + answer.ms, outcome: answer.error ? 'error' : 'done', outputs, count })
    free = startMs + answer.ms
  }
  return times
}

export function cellAt(times: CellTimes, now: number): SessionCell {
  const { cell } = times
  if (now < times.startMs) return { cell_id: cell.cellId, state: 'queued' }
  if (now < times.endMs) return { cell_id: cell.cellId, state: 'running', started_at_ms: times.startMs }
  if (times.outcome === 'interrupted') return { cell_id: cell.cellId, state: 'interrupted', finished_at_ms: times.endMs, ...(times.startMs < times.endMs ? { started_at_ms: times.startMs } : {}) }
  return { cell_id: cell.cellId, state: times.outcome, execution_count: times.count!, started_at_ms: times.startMs, finished_at_ms: times.endMs }
}

export function sessionState(job: SimJob, record: SessionRecord, now: number): SessionRunState {
  const phase = phaseAt(job, now)
  if (phase.state === 'queued' || phase.state === 'preparing' || phase.state === 'awaiting_key') return 'starting'
  if (phase.state !== 'running' && phase.state !== 'cancelling') return 'ended'
  return cellTimes(job, record).some((entry) => entry.startMs <= now && now < entry.endMs) ? 'busy' : 'ready'
}

/** Every event of the session in stream order; a reader shows those at or before now. */
export function kernelEvents(job: SimJob, record: SessionRecord, summary: (atMs: number, id: number) => SessionSummary): KernelEvent[] {
  const { readyMs, endMs } = sessionSpan(job)
  const events: KernelEvent[] = []
  const add = (atMs: number, order: [number, number], type: KernelEvent['type'], data: KernelEvent['data']) => {
    if (atMs <= endMs) events.push({ atMs, order, type, data })
  }
  add(readyMs, [0, 0], 'kernel', () => ({ state: 'idle' }))
  add(readyMs, [0, 1], 'session', (id) => summary(readyMs, id))
  for (const times of cellTimes(job, record)) {
    const seq = times.cell.seq
    add(times.cell.submittedMs, [seq, 0], 'cell', () => ({ cell_id: times.cell.cellId, state: 'queued' }))
    if (times.startMs < times.endMs) {
      add(times.startMs, [seq, 1], 'cell', () => cellAt(times, times.startMs))
      add(times.startMs, [seq, 2], 'kernel', () => ({ state: 'busy' }))
      add(times.startMs, [seq, 3], 'session', (id) => summary(times.startMs, id))
    }
    times.outputs.forEach((output, index) => add(times.endMs, [seq, 4 + index], 'output', () => ({ cell_id: times.cell.cellId, seq: index, output })))
    add(times.endMs, [seq, 900], 'cell', () => cellAt(times, times.endMs))
    if (times.startMs < times.endMs && times.endMs < endMs) {
      add(times.endMs, [seq, 901], 'kernel', () => ({ state: 'idle' }))
      add(times.endMs, [seq, 902], 'session', (id) => summary(times.endMs, id))
    }
  }
  add(endMs, [Number.MAX_SAFE_INTEGER, 0], 'ended', () => ({ reason: endReason(job, record) }))
  return events.sort((left, right) => left.atMs - right.atMs || left.order[0] - right.order[0] || left.order[1] - right.order[1])
}

interface Answer {
  ms: number
  outputs: NotebookOutput[]
  error: boolean
}

const UNRUN = 'The simulated kernel did not run this code. It answers print calls, small tables and arithmetic only.\n'

/** The prepared answer for a cell: printed text, a small table, a number, an error, or the note. */
export function cellAnswer(code: string, runtime: string): Answer {
  const sleep = /(?:time\.)?sleep\(\s*(\d+(?:\.\d+)?)\s*\)/.exec(code)
  const ms = sleep ? Math.min(120, Number(sleep[1])) * 1_000 : 700 + (code.length % 7) * 150
  const deno = runtime.startsWith('deno')
  if (/\braise\b|\b1\s*\/\s*0\b|\bthrow\b/.test(code)) {
    const [ename, evalue] = deno ? ['Error', 'Uncaught error in the cell'] : ['ZeroDivisionError', 'division by zero']
    return { ms, error: true, outputs: [{ output_type: 'error', ename, evalue, traceback: [`${ename}: ${evalue}`] }] }
  }
  const outputs: NotebookOutput[] = []
  const printed = printedText(code, deno)
  if (printed.length) outputs.push({ output_type: 'stream', name: 'stdout', text: printed.join('\n') + '\n' })
  const last = code.trim().split('\n').pop()?.trim() ?? ''
  if (/read_csv|DataFrame|\.head\(\)|\.describe\(\)/.test(code)) outputs.push(table())
  else if (/^[\d\s+\-*/().]+$/.test(last) && /\d/.test(last)) {
    const value = arithmetic(last)
    if (value !== null) outputs.push({ output_type: 'execute_result', execution_count: null, data: { 'text/plain': String(value) }, metadata: {} })
  }
  const quiet = code.split('\n').every((line) => !line.trim() || /^\s*(import |from \S+ import |#|\/\/|[A-Za-z_]\w*\s*=[^=]|(const|let) )/.test(line))
  if (!outputs.length && !quiet) outputs.push({ output_type: 'stream', name: 'stdout', text: UNRUN })
  return { ms, error: false, outputs }
}

/** The string literals a cell or script prints with `print` or `console.log`. */
export function printedText(code: string, deno: boolean): string[] {
  const pattern = deno ? /console\.log\(\s*(["'`])((?:(?!\1).)*)\1\s*\)/g : /print\(\s*(["'])((?:(?!\1).)*)\1\s*\)/g
  return [...code.matchAll(pattern)].map((found) => found[2]!)
}

function table(): NotebookOutput {
  const rows = [['S01', 'control', '1', '48.20'], ['S02', 'drought', '1', '31.75'], ['S03', 'heat', '1', '27.90'], ['S04', 'control', '2', '51.05'], ['S05', 'drought', '2', '29.40']]
  const header = ['sample_id', 'condition', 'replicate', 'yield_g']
  const plain = [header, ...rows].map((row, index) => [index ? String(index - 1) : '', ...row].map((cell) => cell.padEnd(10)).join(' ').trimEnd()).join('\n')
  const html = `<table><thead><tr><th></th>${header.map((cell) => `<th>${cell}</th>`).join('')}</tr></thead><tbody>${rows.map((row, index) => `<tr><th>${index}</th>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  return { output_type: 'execute_result', execution_count: null, data: { 'text/plain': plain, 'text/html': html }, metadata: {} }
}

/** Evaluates digits, operators and parentheses only; anything else answers null. */
function arithmetic(text: string): number | null {
  const tokens = text.match(/\d+(?:\.\d+)?|[-+*/()]/g) ?? []
  let at = 0
  const factor = (): number => {
    const token = tokens[at++]
    if (token === '-') return -factor()
    if (token === '(') {
      const value = sum()
      at++
      return value
    }
    return Number(token)
  }
  const product = (): number => {
    let value = factor()
    while (tokens[at] === '*' || tokens[at] === '/') value = tokens[at++] === '*' ? value * factor() : value / factor()
    return value
  }
  const sum = (): number => {
    let value = product()
    while (tokens[at] === '+' || tokens[at] === '-') value = tokens[at++] === '+' ? value + product() : value - product()
    return value
  }
  const value = sum()
  return Number.isFinite(value) && at === tokens.length ? Math.round(value * 1e9) / 1e9 : null
}
