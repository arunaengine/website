import { describe, expect, it } from 'vitest'
import type { WorkflowTask } from '@/lib/api/workflows'
import { pathSegments, readTimeSpent, reportedResources, scaleSegments, sortSteps, stepsFromTasks, stepValue, taskBars, timeTiles } from './timeline'

const FACET = {
  run: 'R1',
  started: 1_000,
  ended: 11_000,
  tasks: 3,
  reused: 1,
  ran: 12_000,
  waited: 1_500,
  busy: 8_000,
  before: 500,
  after: 300,
  critical_path: [
    { task: 1, name: 'index', step: 'index', gap: 0, waited: 200, ran: 3_000, attempts: 1, reused: null },
    { task: 2, name: 'align #1', step: 'align', gap: 100, waited: 0, ran: 4_000, attempts: 2, reused: null },
    { task: 3, name: 'report', step: 'report', gap: 50, waited: 0, ran: 0, attempts: 1, reused: 'cache' },
  ],
  steps: [
    { step: 'index', tasks: 1, ran: 3_000, waited: 200, cpu_usec: 2_500_000, memory_peak: 2 * 1024 ** 3, read_bytes: 100, write_bytes: 50 },
    { step: 'align', tasks: 2, ran: 9_000, waited: 1_300, cpu_usec: null, memory_peak: null, read_bytes: null, write_bytes: null },
  ],
}

describe('the time facet of a run', () => {
  it('reads the facet and keeps unmeasured figures unknown', () => {
    const data = readTimeSpent(FACET)!
    expect(data.criticalPath.map((task) => task.task)).toEqual(['1', '2', '3'])
    expect(data.steps[0].cpuMs).toBe(2_500)
    expect(data.steps[1].cpuMs).toBeNull()
    expect(data.steps[1].memoryPeak).toBeNull()
    expect(readTimeSpent({ steps: [] })).toBeNull()
    expect(readTimeSpent(null)).toBeNull()
  })

  it('reads ISO times and clamps a run that ended before it started', () => {
    const data = readTimeSpent({ started: '2026-11-24T10:00:00Z', ended: '2026-11-24T09:00:00Z' })!
    expect(data.ended).toBe(data.started)
  })

  it('splits the critical path into its parts in order and leaves empty parts out', () => {
    const segments = pathSegments(readTimeSpent(FACET)!)
    expect(segments.map((segment) => [segment.kind, segment.time])).toEqual([
      ['between', 500],
      ['waited', 200],
      ['ran', 3_000],
      ['between', 100],
      ['ran', 4_000],
      ['between', 50],
      ['between', 300],
    ])
  })

  it('names a reused task as from elsewhere and a run without a path has only its start', () => {
    const data = readTimeSpent({ ...FACET, critical_path: [{ task: 9, name: 'x', step: 'x', gap: 0, waited: 0, ran: 10, reused: 'cache' }] })!
    expect(pathSegments(data).find((segment) => segment.kind === 'ran')?.what).toBe('Came from elsewhere')
    const empty = readTimeSpent({ ...FACET, critical_path: [] })!
    expect(pathSegments(empty).map((segment) => segment.what)).toEqual(['Before the first task'])
  })

  it('places the parts on a bar of the run length, or of their sum when that is longer', () => {
    const segments = pathSegments(readTimeSpent(FACET)!)
    const scaled = scaleSegments(segments, 10_000)
    expect(scaled[0]).toMatchObject({ offset: 0, width: 0.05 })
    expect(scaled[1].offset).toBeCloseTo(0.05)
    const last = scaled[scaled.length - 1]
    expect(last.offset + last.width).toBeCloseTo(0.815)
    const crowded = scaleSegments(segments, 1_000)
    const end = crowded[crowded.length - 1]
    expect(end.offset + end.width).toBeCloseTo(1)
    expect(scaleSegments([], 0)).toEqual([])
  })

  it('counts tasks at a time and the time no task ran', () => {
    expect(timeTiles(readTimeSpent(FACET)!)).toEqual({ length: 10_000, ran: 12_000, parallel: 1.2, waited: 1_500, idle: 2_000 })
    // A node once named a span of 6 ms for a task of 2.3 s, and no time at all for shorter ones.
    const short = { ...readTimeSpent(FACET)!, started: 1_000, ended: 1_006, ran: 2_268, busy: 2_268 }
    expect(timeTiles(short)).toMatchObject({ length: 2_268, parallel: 1, idle: 0 })
    expect(timeTiles({ ...short, ran: 0, busy: 0 }).parallel).toBeNull()
  })
})

const task = (id: string, step: string, start: number, end: number | null, extra: Partial<WorkflowTask> = {}): WorkflowTask => ({
  task_id: id,
  step,
  state: 'succeeded',
  started_at: new Date(start).toISOString(),
  finished_at: end === null ? null : new Date(end).toISOString(),
  ...extra,
})

describe('steps and bars from a task list', () => {
  const tasks = [
    task('a', 'align', 2_000, 5_000, { cpu_seconds: 2, max_rss_bytes: 100, staged_bytes: 1024 }),
    task('b', 'align', 2_500, 4_500, { cpu_seconds: 1, max_rss_bytes: 300, staged_bytes: null }),
    task('c', 'index', 1_000, 2_000),
    task('d', 'report', 6_000, null),
    task('e', 'index', 1_000, 1_500, { cached: true }),
  ]

  it('adds up each step and keeps a figure no task measured unknown', () => {
    const steps = stepsFromTasks(tasks)
    expect(steps.map((step) => step.step)).toEqual(['index', 'align', 'report'])
    const align = steps.find((step) => step.step === 'align')!
    expect(align).toMatchObject({ tasks: 2, ran: 5_000, cpuMs: 3_000, memoryPeak: 300, stagedBytes: 1024 })
    const index = steps.find((step) => step.step === 'index')!
    expect(index).toMatchObject({ tasks: 2, ran: 1_000, cpuMs: null, memoryPeak: null, stagedBytes: null })
  })

  it('sorts steps by the chosen figure and drops the unmeasured ones', () => {
    const steps = stepsFromTasks(tasks)
    expect(sortSteps(steps, 'ran').map((step) => step.step)).toEqual(['align', 'index'])
    expect(sortSteps(steps, 'memory').map((step) => step.step)).toEqual(['align'])
    expect(stepValue(steps[0], 'io')).toBeNull()
    expect(stepValue(steps[1], 'io')).toBe(1024)
  })

  it('places a bar per timed task between the first start and the last end', () => {
    const placed = taskBars(tasks)!
    expect(placed.started).toBe(1_000)
    expect(placed.ended).toBe(5_000)
    expect(placed.bars.map((bar) => bar.task.task_id)).toEqual(['c', 'e', 'a', 'b'])
    expect(placed.bars[2]).toMatchObject({ offset: 0.25, width: 0.75 })
    expect(taskBars([task('x', 'x', 1, null)])).toBeNull()
  })
})

describe('the resources a step reports', () => {
  const step = (extra: Partial<ReturnType<typeof stepsFromTasks>[number]> = {}) => ({ step: 'align', tasks: 1, ran: 1_000, waited: 0, cpuMs: null, memoryPeak: null, readBytes: null, writeBytes: null, stagedBytes: null, ...extra })

  it('says once that none is reported', () => {
    expect(reportedResources([step(), step()])).toEqual({ shown: [], missing: 'Resource use not reported' })
  })

  it('keeps a column that one step fills and names the others', () => {
    const found = reportedResources([step({ cpuMs: 5 }), step({ memoryPeak: 0, readBytes: 1, writeBytes: 2 })])
    expect(found.shown.map((entry) => entry.label)).toEqual(['CPU time', 'Peak memory', 'Read', 'Written'])
    expect(found.missing).toBe('Staged not reported')
  })
})
