import { describe, expect, it } from 'vitest'
import { diffRows, foldRows } from './diffRows'
import { jobSteps } from './jobLive'
import { thingRoute } from './thingLinks'
import { openAtFirst, treeRows } from './treeRows'
import type { TreeEntry } from './types'

describe('comparison rows', () => {
  const before = 'tool: cutadapt\nversion: 4.9\nquality: 20\nthreads: 4\nin: raw\nout: done\nreport: true\nlog: true\n'
  const after = 'tool: cutadapt\nversion: 4.9\nquality: 28\nthreads: 4\nin: raw\nout: done\nreport: true\nlog: true\nmail: no\n'

  it('numbers the lines of both texts and marks the whole changed word', () => {
    const rows = diffRows(before, after)
    const changed = rows.filter((row) => row.kind !== 'same')
    expect(changed.map((row) => [row.kind, row.before, row.after])).toEqual([['remove', 3, null], ['add', null, 3], ['add', null, 9]])
    expect(changed[0]!.pieces).toEqual([{ text: 'quality: ', changed: false }, { text: '20', changed: true }])
    expect(changed[1]!.pieces.at(-1)).toEqual({ text: '28', changed: true })
  })

  it('folds long equal stretches and says how many lines they hold', () => {
    const folded = foldRows(diffRows(before, after))
    expect(folded.map((row) => row.kind)).toEqual(['same', 'same', 'remove', 'add', 'same', 'same', 'same', 'same', 'same', 'add'])
    const long = Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n')
    const rows = foldRows(diffRows(long, `${long}\nlast`))
    expect(rows[0]).toMatchObject({ kind: 'fold', count: 38 })
    expect(foldRows(diffRows('a', 'a')).every((row) => row.kind === 'same')).toBe(true)
  })

  it('shows a new or an emptied file without a line that never was', () => {
    expect(diffRows('', 'a\n\nb').map((row) => [row.kind, row.after])).toEqual([['add', 1], ['add', 2], ['add', 3]])
    expect(diffRows('a\nb\n', '').map((row) => [row.kind, row.before])).toEqual([['remove', 1], ['remove', 2]])
  })

  it('leaves two unlike lines unmarked', () => {
    const rows = diffRows('alpha beta', 'something else entirely')
    expect(rows.every((row) => row.pieces.length === 1)).toBe(true)
  })
})

describe('listing rows', () => {
  const entries: TreeEntry[] = [
    { path: 'README.txt', kind: 'file', size: 10 },
    { path: 'raw/S10.fastq', kind: 'file', size: 5 },
    { path: 'raw/S2.fastq', kind: 'file', size: 7 },
    { path: 'raw/deep/x.bam', kind: 'file' },
    { path: 'empty', kind: 'folder' },
  ]

  it('nests folders before files and counts what is below them', () => {
    const rows = treeRows(entries, new Set(['raw', 'raw/deep']))
    expect(rows.map((row) => [row.path, row.depth, row.folder])).toEqual([
      ['empty', 0, true], ['raw', 0, true], ['raw/deep', 1, true], ['raw/deep/x.bam', 2, false], ['raw/S2.fastq', 1, false], ['raw/S10.fastq', 1, false], ['README.txt', 0, false],
    ])
    // One file below names no size, so the folder does not invent a sum.
    expect(rows[1]).toMatchObject({ files: 3 })
    expect(rows[1]).not.toHaveProperty('size')
  })

  it('opens folders from the top as long as the rows stay few', () => {
    expect([...openAtFirst(entries, 20)]).toEqual(['raw', 'raw/deep'])
    expect([...openAtFirst(entries, 4)]).toEqual([])
  })
})

describe('steps of a run', () => {
  it('tells how far it came, also when it ended early', () => {
    const states = (job: Parameters<typeof jobSteps>[0]) => jobSteps(job).map((step) => `${step.label} ${step.state}`)
    expect(states({ state: 'queued' })).toEqual(['Queued active', 'Running pending', 'Finished pending'])
    expect(states({ state: 'preparing' })).toEqual(['Queued done', 'Preparing active', 'Finished pending'])
    expect(states({ state: 'succeeded' })).toEqual(['Queued done', 'Running done', 'Finished done'])
    expect(states({ state: 'cancelled' })).toEqual(['Queued done', 'Running pending', 'Finished failed'])
    expect(jobSteps({ state: 'failed', startedAt: '2026-12-01T10:00:00Z', finishedAt: 'never' })[2]).not.toHaveProperty('at')
  })
})

describe('pages of things', () => {
  it('knows its own kinds only and takes plain ids', () => {
    expect(thingRoute('run', ' 01RUN ')).toMatchObject({ name: 'compute', query: { tab: 'monitor', run: '01RUN' } })
    expect([thingRoute('javascript:', 'x'), thingRoute('run', ''), thingRoute('run', 'a\nb'), thingRoute('run', { id: 1 })]).toEqual([null, null, null, null])
  })
})
