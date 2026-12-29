import { describe, expect, it } from 'vitest'
import type { WorkflowRunSnapshot, WorkflowTask } from '@/lib/api/workflows'
import { compareRuns, diffInputs, diffOutputs, diffValues, filterPairs, pairTasks, reproducibility, runTotals } from './compare'

const D1 = 'a'.repeat(64)
const D2 = 'b'.repeat(64)
const D3 = 'c'.repeat(64)

const task = (id: string, step: string, extra: Partial<WorkflowTask> = {}): WorkflowTask => ({
  task_id: id,
  step,
  state: 'succeeded',
  started_at: '2026-11-24T10:00:00Z',
  finished_at: '2026-11-24T10:00:10Z',
  ...extra,
})

describe('value and input differences', () => {
  it('names each changed, added and removed value by its JSON pointer', () => {
    expect(diffValues({ threads: 4, mode: 'fast', nested: { a: 1, b: [1, 2] } }, { threads: 8, nested: { a: 1, b: [1, 3] }, extra: true })).toEqual([
      { path: '/extra', first: undefined, second: true, kind: 'added' },
      { path: '/mode', first: 'fast', second: undefined, kind: 'removed' },
      { path: '/nested/b', first: [1, 2], second: [1, 3], kind: 'changed' },
      { path: '/threads', first: 4, second: 8, kind: 'changed' },
    ])
    expect(diffValues({ 'a/b': 1 }, { 'a/b': 2 })[0].path).toBe('/a~1b')
    expect(diffValues({}, {})).toEqual([])
  })

  it('tells another version of the same input object apart', () => {
    const pin = (version: string) => ({ bucket: 'reads', key: 'a.fq', version_id: version, source_node_id: 'node-2' })
    expect(diffInputs({ '/reads': pin('v1') }, { '/reads': pin('v1') })).toEqual([])
    expect(diffInputs({ '/reads': pin('v1') }, { '/reads': pin('v2') })).toEqual([
      { path: '/reads', first: ['s3://reads/a.fq@v1'], second: ['s3://reads/a.fq@v2'], kind: 'changed' },
    ])
    expect(diffInputs(null, { '/reads': [pin('v1')] })[0].kind).toBe('added')
  })
})

describe('pairing tasks', () => {
  it('pairs tasks by step and scatter item and classifies each pair', () => {
    const first = [
      task('1', 'index', { outputs: [{ name: 'idx', digest: D1 }] }),
      task('2', 'align', { index: 0, cache_key: 'k1', outputs: [{ name: 'bam', digest: D1 }] }),
      task('3', 'align', { index: 1, outputs: [{ name: 'bam', digest: D1 }] }),
      task('4', 'qc'),
    ]
    const second = [
      task('11', 'index', { outputs: [{ name: 'idx', digest: D1.toUpperCase() }] }),
      task('12', 'align', { index: 0, cache_key: 'k2', outputs: [{ name: 'bam', digest: D1 }] }),
      task('13', 'align', { index: 1, outputs: [{ name: 'bam', digest: D2 }] }),
      task('15', 'report'),
    ]
    const pairs = pairTasks(first, second)
    expect(pairs.map((pair) => [pair.key, pair.pairing])).toEqual([
      ['index#', 'same'],
      ['align#0', 'changed'],
      ['align#1', 'outputs'],
      ['qc#', 'first'],
      ['report#', 'second'],
    ])
    expect(pairs[1].reasons).toEqual(['Another command, image or environment'])
    expect(filterPairs(pairs, 'outputs').map((pair) => pair.key)).toEqual(['align#1'])
    expect(filterPairs(pairs, 'all')).toHaveLength(5)
  })

  it('marks a task changed by an input of other content or an input only one run has', () => {
    const pairs = pairTasks(
      [task('1', 'align', { inputs: [{ name: 'ref', digest: D1 }, { name: 'reads', digest: D2 }] })],
      [task('2', 'align', { inputs: [{ name: 'ref', digest: D3 }] })],
    )
    expect(pairs[0].pairing).toBe('changed')
    expect(pairs[0].reasons).toEqual(['Input ref has other content', 'Input reads is only in the first run'])
  })

  it('never claims equal content without a digest on both sides', () => {
    expect(diffOutputs([{ name: 'bam', digest: D1 }], [{ name: 'bam' }])[0].verdict).toBe('unknown')
    const pairs = pairTasks([task('1', 'a', { outputs: [{ name: 'out' }] })], [task('2', 'a', { outputs: [{ name: 'out' }] })])
    expect(pairs[0].pairing).toBe('same')
    expect(reproducibility(pairs)).toEqual({ verdict: 'unknown', compared: 1, differing: 0, unknown: 1 })
  })

  it('pairs repeated tasks of one step in order and keeps the extra ones', () => {
    const pairs = pairTasks([task('1', 'a'), task('2', 'a')], [task('3', 'a')])
    expect(pairs.map((pair) => [pair.key, pair.pairing])).toEqual([['a#/0', 'same'], ['a#/1', 'first']])
  })

  it('gives the runtime and staged bytes delta of a pair, unknown where a side lacks it', () => {
    const [pair] = pairTasks(
      [task('1', 'a', { staged_bytes: 100 })],
      [task('2', 'a', { finished_at: '2026-11-24T10:00:25Z', staged_bytes: 40 })],
    )
    expect(pair.runtimeDelta).toBe(15_000)
    expect(pair.stagedDelta).toBe(-60)
    const [unknown] = pairTasks([task('1', 'a', { finished_at: null })], [task('2', 'a')])
    expect(unknown.runtimeDelta).toBeNull()
    expect(unknown.stagedDelta).toBeNull()
  })
})

describe('the verdict and totals of two runs', () => {
  const run = (id: string, extra: Partial<WorkflowRunSnapshot> = {}): WorkflowRunSnapshot => ({
    run_id: id,
    group_id: 'g1',
    workflow_id: 'wf',
    version: '1',
    state: 'succeeded',
    created_at: '2026-11-24T10:00:00Z',
    finished_at: '2026-11-24T10:01:00Z',
    ...extra,
  })

  it('calls outputs identical only when every digest is known and equal', () => {
    const outputs = [{ name: 'bam', digest: D1 }]
    const result = compareRuns(
      { run: run('A', { values: { threads: 4 } }), tasks: [task('1', 'align', { outputs })] },
      { run: run('B', { version: '2', values: { threads: 4 } }), tasks: [task('2', 'align', { outputs })] },
    )
    expect(result.sameWorkflow).toBe(true)
    expect(result.sameVersion).toBe(false)
    expect(result.values).toEqual([])
    expect(result.reproducibility.verdict).toBe('identical')
    expect(result.counts).toEqual({ changed: 0, outputs: 0, first: 0, second: 0, same: 1 })
    const differs = compareRuns({ run: run('A'), tasks: [task('1', 'a', { outputs })] }, { run: run('B'), tasks: [task('2', 'a', { outputs: [{ name: 'bam', digest: D2 }] })] })
    expect(differs.reproducibility.verdict).toBe('differs')
    expect(compareRuns({ run: run('A'), tasks: [] }, { run: run('B'), tasks: [] }).reproducibility.verdict).toBe('none')
    const partial = compareRuns({ run: run('A'), tasks: [task('1', 'a', { outputs }), task('2', 'b', { outputs })] }, { run: run('B'), tasks: [task('3', 'a', { outputs })] })
    expect(partial.reproducibility).toEqual({ verdict: 'differs', compared: 2, differing: 1, unknown: 0 })
  })

  it('adds up time and staged bytes, and keeps a total unknown when one task lacks it', () => {
    const totals = runTotals(run('A'), [task('1', 'a', { staged_bytes: 10, cpu_seconds: 2 }), task('2', 'b', { staged_bytes: 5, cpu_seconds: 1 }), task('3', 'c', { cached: true })])
    expect(totals).toEqual({ wallMs: 60_000, taskMs: 20_000, stagedBytes: 15, cpuSeconds: 3 })
    const partial = runTotals(run('A', { finished_at: null }), [task('1', 'a', { staged_bytes: 10 }), task('2', 'b')])
    expect(partial).toEqual({ wallMs: null, taskMs: 20_000, stagedBytes: null, cpuSeconds: null })
  })
})
