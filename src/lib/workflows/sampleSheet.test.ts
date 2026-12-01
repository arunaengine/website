import { describe, expect, it } from 'vitest'
import type { PinnedInput } from '@/lib/api/workflows'
import { cellText, checkSheet, delimiterOf, pairReads, quoteCell, readName, sheetColumns, sheetFiles, sheetText, DEFAULT_COLUMNS } from './sampleSheet'

const file = (key: string, bucket = 'reads'): PinnedInput => ({ bucket, key, version_id: `v-${key}`, source_node_id: 'node-2' })

describe('reading FASTQ names', () => {
  it('finds the sample and mate in the usual forms', () => {
    expect(readName('run/S1_L001_R1_001.fastq.gz')).toEqual({ base: 'S1_L001', sample: 'S1', mate: 1 })
    expect(readName('SRR42_2.fq.gz')).toEqual({ base: 'SRR42', sample: 'SRR42', mate: 2 })
    expect(readName('ctrl_rep1_R2.fastq')).toEqual({ base: 'ctrl_rep1', sample: 'ctrl_rep1', mate: 2 })
    expect(readName('single.fq')).toEqual({ base: 'single', sample: 'single', mate: null })
    expect(readName('my sample_1.fq.gz').sample).toBe('my_sample')
  })
})

describe('pairing reads into rows', () => {
  it('pairs mates of the same folder and name, keeps single-end files and skips other files', () => {
    const picked = [
      file('a/S1_R2.fastq.gz'),
      file('a/S1_R1.fastq.gz'),
      file('a/S2_1.fq.gz'),
      file('b/S1_R1.fastq.gz'),
      file('a/notes.txt'),
      file('a/S3.fq'),
    ]
    const { rows, skipped } = pairReads(picked)
    expect(skipped.map((entry) => entry.key)).toEqual(['a/notes.txt'])
    expect(rows.map((row) => [row.sample, row.first.key, row.second?.key ?? null])).toEqual([
      ['S1', 'a/S1_R1.fastq.gz', 'a/S1_R2.fastq.gz'],
      ['S1', 'b/S1_R1.fastq.gz', null],
      ['S2', 'a/S2_1.fq.gz', null],
      ['S3', 'a/S3.fq', null],
    ])
    expect(rows[0].first.version_id).toBe('v-a/S1_R1.fastq.gz')
    expect(rows[0].first.source_node_id).toBe('node-2')
  })

  it('keeps lanes of one sample as rows of the same sample', () => {
    const { rows } = pairReads([file('S1_L001_R1_001.fastq.gz'), file('S1_L001_R2_001.fastq.gz'), file('S1_L002_R1_001.fastq.gz'), file('S1_L002_R2_001.fastq.gz')])
    expect(rows.map((row) => [row.sample, row.second !== null])).toEqual([['S1', true], ['S1', true]])
  })

  it('does not pair mates from different buckets', () => {
    const { rows } = pairReads([file('S1_R1.fq', 'one'), file('S1_R2.fq', 'two')])
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.second === null)).toBe(true)
  })
})

const SHEET_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    required: ['sample', 'fastq_1', 'strandedness'],
    properties: {
      sample: { type: 'string', pattern: '^\\S+$', meta: ['id'] },
      fastq_1: { type: 'string', format: 'file-path', exists: true },
      fastq_2: { type: 'string', format: 'file-path', exists: true },
      strandedness: { type: 'string', enum: ['auto', 'forward', 'reverse', 'unstranded'], default: 'auto' },
    },
  },
}

describe('columns and text of a sheet', () => {
  it('reads the columns from the row schema and falls back to the usual three', () => {
    const columns = sheetColumns(SHEET_SCHEMA)
    expect(columns.map((column) => [column.name, column.role, column.required])).toEqual([
      ['sample', 'sample', true],
      ['fastq_1', 'first', true],
      ['fastq_2', 'second', false],
      ['strandedness', 'text', true],
    ])
    expect(columns[3]).toMatchObject({ choices: ['auto', 'forward', 'reverse', 'unstranded'], default: 'auto' })
    expect(sheetColumns('assets/schema_input.json')).toEqual(DEFAULT_COLUMNS)
  })

  it('writes CSV and TSV with quoting where a cell needs it', () => {
    const { rows } = pairReads([file('S1_R1.fq.gz'), file('S1_R2.fq.gz')])
    rows[0].cells.strandedness = 'reverse'
    const columns = sheetColumns(SHEET_SCHEMA)
    expect(sheetText(rows, columns, ',', 'node-2')).toBe('sample,fastq_1,fastq_2,strandedness\nS1,aruna://reads/S1_R1.fq.gz?version=v-S1_R1.fq.gz,aruna://reads/S1_R2.fq.gz?version=v-S1_R2.fq.gz,reverse\n')
    expect(sheetText(rows, columns, '\t', 'node-2').split('\n')[1]).toBe('S1\taruna://reads/S1_R1.fq.gz?version=v-S1_R1.fq.gz\taruna://reads/S1_R2.fq.gz?version=v-S1_R2.fq.gz\treverse')
    expect(quoteCell('a,b', ',')).toBe('"a,b"')
    expect(quoteCell('say "hi"', '\t')).toBe('"say ""hi"""')
    expect(quoteCell('a,b', '\t')).toBe('a,b')
    expect(delimiterOf('sheet.tsv')).toBe('\t')
    expect(delimiterOf('sheet.csv')).toBe(',')
  })

  it('finds missing values, values outside the pattern or choices, and repeated rows', () => {
    const { rows } = pairReads([file('S1_R1.fq.gz'), file('S2_R1.fq.gz')])
    rows[0].sample = 'has space'
    rows[1].cells.strandedness = 'sideways'
    const columns = sheetColumns(SHEET_SCHEMA)
    expect(checkSheet(rows, columns).map((problem) => [problem.row, problem.column])).toEqual([[0, 'sample'], [1, 'strandedness']])
    const twice = [rows[1], { ...rows[1] }]
    expect(checkSheet(twice, columns).some((problem) => problem.message.includes('twice'))).toBe(true)
    expect(checkSheet([], columns)[0].message).toBe('The sheet has no samples.')
  })

  it('lists every file the sheet names once, with its pinned version', () => {
    const { rows } = pairReads([file('S1_R1.fq.gz'), file('S1_R2.fq.gz')])
    expect(sheetFiles([...rows, ...rows]).map((pin) => pin.version_id)).toEqual(['v-S1_R1.fq.gz', 'v-S1_R2.fq.gz'])
  })

  it('names the exact version of each read, and its holder unless the run reads it there', () => {
    const { rows } = pairReads([file('in run/S1_R1.fq.gz'), { ...file('S1_R2.fq.gz', 'raw'), source_node_id: 'node-3' }, { ...file('S2.fq.gz'), source_node_id: null }])
    const [first, second] = DEFAULT_COLUMNS.slice(1)
    expect(cellText(rows[0], first!, 'node-2')).toBe('aruna://reads/in%20run/S1_R1.fq.gz?version=v-in%20run%2FS1_R1.fq.gz')
    expect(cellText(rows[0], first!, 'node-3')).toBe('aruna://reads/in%20run/S1_R1.fq.gz?version=v-in%20run%2FS1_R1.fq.gz&node=node-2')
    // A run whose node is not known yet reads each read at its holder.
    expect(cellText(rows[1], first!)).toBe('aruna://raw/S1_R2.fq.gz?version=v-S1_R2.fq.gz&node=node-3')
    expect(cellText(rows[2], first!, 'node-2')).toBe('aruna://reads/S2.fq.gz?version=v-S2.fq.gz')
    expect(cellText(rows[0], second!, 'node-2')).toBe('')
  })

  it('keeps the version a read was picked at after the head of its key changed', () => {
    const picked = { ...file('S1_R1.fq.gz'), version_id: 'v-old' }
    const { rows } = pairReads([picked])
    const later = { ...picked, version_id: 'v-new' }
    const text = sheetText(rows, DEFAULT_COLUMNS, ',', 'node-2')
    expect(text).toContain('?version=v-old')
    expect(text).not.toContain('v-new')
    // A changed head is another file, so both versions count once each.
    expect(sheetFiles([...rows, ...pairReads([later]).rows]).map((pin) => pin.version_id)).toEqual(['v-old', 'v-new'])
  })

  it('keeps reads of two nodes apart when their buckets share a name', () => {
    const here = file('S1_R1.fq.gz')
    const there = { ...file('S1_R2.fq.gz'), source_node_id: 'node-3' }
    const { rows } = pairReads([here, there])
    expect(rows.map((row) => [row.first.source_node_id, row.second])).toEqual([['node-2', null], ['node-3', null]])

    const twin = { ...here, source_node_id: 'node-3' }
    const both = pairReads([here, twin]).rows
    expect(checkSheet(both, DEFAULT_COLUMNS)).toEqual([])
    expect(sheetFiles(both).map((pin) => pin.source_node_id)).toEqual(['node-2', 'node-3'])
    expect(checkSheet([{ sample: 'S1', first: here, second: twin, cells: {} }], DEFAULT_COLUMNS)).toEqual([])
    expect(checkSheet([{ sample: 'S1', first: here, second: { ...here }, cells: {} }], DEFAULT_COLUMNS).map((problem) => problem.message)).toEqual(['Both reads are the same file.'])
  })

  it('checks a file name pattern against the address without its version', () => {
    const columns = sheetColumns({ items: { required: ['sample', 'fastq_1'], properties: { sample: { type: 'string', pattern: '^\\S+$' }, fastq_1: { type: 'string', format: 'file-path', pattern: '^\\S+\\.f(ast)?q\\.gz$' }, fastq_2: { type: 'string', format: 'file-path', pattern: '^\\S+\\.f(ast)?q\\.gz$' } } } })
    const { rows } = pairReads([file('S1_R1.fastq.gz'), file('S1_R2.fastq.gz'), file('S2.fq')])
    expect(checkSheet(rows, columns).map((problem) => [problem.row, problem.column])).toEqual([[1, 'fastq_1']])
    // The sample name is no address, so its query part is never cut off.
    rows[0].sample = 'S1?x y'
    expect(checkSheet(rows, columns).map((problem) => [problem.row, problem.column])).toEqual([[0, 'sample'], [1, 'fastq_1']])
  })
})
