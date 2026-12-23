import { describe, expect, it } from 'vitest'
import { cellNumber, cellText, columnOf, columnsThatFit, compareCells } from './tableView'

describe('table columns', () => {
  it('reads sizes, numbers, dates and states from the name and the values', () => {
    const kinds = (name: string, values: unknown[]) => { const { kind, unit } = columnOf(name, values); return [kind, unit] }
    expect(kinds('Size', [20480, 0])).toEqual(['bytes', 'bytes'])
    expect(kinds('Size', ['20 KiB', '3.1 GiB'])).toEqual(['number', ''])
    expect(kinds('Files', ['1,204', 7])).toEqual(['number', ''])
    expect(kinds('Changed', ['2026-12-01T10:00:00Z'])).toEqual(['date', ''])
    expect(kinds('State', ['failed'])).toEqual(['state', ''])
    expect(kinds('Name', ['S01', 12])).toEqual(['text', ''])
    expect(kinds('Name', [null, ''])).toEqual(['text', ''])
    // A missing value written out leaves a column of numbers a column of numbers.
    expect(kinds('padj', [0.04, 'NA', '1e-5', '-'])).toEqual(['number', ''])
    expect(cellText('NA', columnOf('Size', [20480, 'NA']))).toEqual({ text: 'NA', exact: 'NA' })
  })

  it('writes cells in the words of the portal and keeps the exact value', () => {
    expect(cellText(20480, columnOf('Size', [20480]))).toEqual({ text: '20\u00a0KiB', exact: '20480' })
    expect(cellText(120_345, columnOf('Reads', [120_345])).text).toBe('120,345')
    expect(cellText(2026, columnOf('Year', [2026])).text).toBe('2026')
    expect(cellText('01M1NXNBGEHRPH8JFV7F40WE1M', columnOf('Id', ['01M1NXNBGEHRPH8JFV7F40WE1M'])).text).toBe('01M1NXNB…0WE1M')
    expect(cellText({ a: 1 }, columnOf('Raw', [{ a: 1 }])).text).toBe('{"a":1}')
  })

  it('sorts numbers with their units, words naturally and empty cells last', () => {
    expect(cellNumber('1.5 GiB')).toBe(1.5 * 1024 ** 3)
    expect(cellNumber('S01')).toBeNull()
    const order = (values: unknown[], descending = false) => [...values].sort((a, b) => compareCells(a, b, descending))
    expect(order(['1 GiB', '900 MiB', '', '2 KiB'])).toEqual(['2 KiB', '900 MiB', '1 GiB', ''])
    expect(order(['1 GiB', '900 MiB', '', '2 KiB'], true)).toEqual(['1 GiB', '900 MiB', '2 KiB', ''])
    expect(order(['S10', 'S2'])).toEqual(['S2', 'S10'])
    expect([order([3, 'NA', 1]), order([3, 'NA', 1], true)]).toEqual([[1, 3, 'NA'], [3, 1, 'NA']])
  })

  it('shows the columns that fit and always the first one', () => {
    const columns = ['File', 'Size', 'Changed', 'State']
    const rows = [['raw/S01_R1.fastq', '20 KiB', '3 hours ago', 'Completed']]
    expect(columnsThatFit(columns, rows, 900)).toBe(4)
    expect(columnsThatFit(columns, rows, 300)).toBe(3)
    expect(columnsThatFit(columns, rows, 40)).toBe(1)
  })
})
