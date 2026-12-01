import { describe, expect, it } from 'vitest'
import { acrossFor, chartFits, chartProposals, readTable, splitsFor, valuesFor, type FileTable } from './table'

function table(text: string, key = 'rows.csv'): FileTable {
  const read = readTable(text, key)
  if (typeof read === 'string') throw new Error(read)
  return read
}

const SAMPLES = 'site,day,count,depth\nreef,2026-01-01,3,1.5\nreef,2026-01-02,4,2.5\nbay,2026-01-01,7,0.5\n'

describe('applet file tables', () => {
  it('reads each column with its kind and count of values', () => {
    expect(table(SAMPLES).columns).toEqual([
      { name: 'site', kind: 'text', distinct: 2 },
      { name: 'day', kind: 'time', distinct: 2 },
      { name: 'count', kind: 'whole', distinct: 3 },
      { name: 'depth', kind: 'number', distinct: 3 },
    ])
  })

  it('reads a TSV file by its name and names an empty header cell', () => {
    expect(table('a\t\n1\t2\n', 'rows.tsv').columns.map((column) => column.name)).toEqual(['a', 'column 2'])
  })

  it('says why a file holds no table', () => {
    expect(readTable('', 'rows.csv')).toBe('The file has no header line with column names.')
    expect(readTable('a,b\n', 'rows.csv')).toBe('The file has column names but no rows.')
    expect(readTable('a,a\n1,2\n', 'rows.csv')).toBe('Two columns of the file have the same name.')
    expect(readTable('a,b\n1\n', 'rows.csv')).toBe('No row of the file has as many fields as its header.')
  })

  it('leaves out a cut last line that alone changes a column kind, and counts it', () => {
    const read = table('a,b\n1,2\n3,4\n5,x')
    expect(read.rows).toEqual([['1', '2'], ['3', '4']])
    expect(read.skipped).toBe(1)
    expect(read.columns[1]!.kind).toBe('whole')
    expect(table('day,n\n2026-01-01,1\n2026-01-02,2\n2026-0,3').rows).toHaveLength(2)
  })

  it('keeps a valid last line without its line end', () => {
    const read = table('site,depth\nreef,1\nbay,2.5')
    expect(read.rows).toEqual([['reef', '1'], ['bay', '2.5']])
    expect(read.skipped).toBe(0)
    expect(read.columns[1]!.kind).toBe('number')
    expect(table('a,b\n1,\n2,\n3,4').rows).toEqual([['1', ''], ['2', ''], ['3', '4']])
    expect(table('day,n\n2026-01-01,1\n2026-01-02,2').rows).toHaveLength(2)
  })

  it('offers only fitting columns across, as values and as splits', () => {
    const read = table(SAMPLES)
    expect(acrossFor(read, 'bar').map((column) => column.name)).toEqual(['site', 'count'])
    expect(acrossFor(read, 'line').map((column) => column.name)).toEqual(['day', 'count', 'depth'])
    expect(valuesFor(read, 'count').map((column) => column.name)).toEqual(['depth'])
    expect(splitsFor(read, 'site').map((column) => column.name)).toEqual(['count'])
  })

  it('proposes a bar, a line and a scatter chart, best first, each fitting the table', () => {
    const read = table(SAMPLES)
    const proposals = chartProposals(read)
    expect(proposals.map((entry) => entry.label)).toEqual([
      'Bar chart of depth per site',
      'Line chart of depth over day',
      'Scatter plot of depth against count',
    ])
    for (const { chart } of proposals) expect(chartFits(read, chart)).toBe(true)
    expect(chartFits(read, { type: 'bar', x: 'depth', y: 'count', split: null })).toBe(false)
    expect(chartFits(read, { type: 'line', x: 'day', y: 'missing', split: null })).toBe(false)
  })

  it('proposes nothing without a numeric column', () => {
    expect(chartProposals(table('a,b\nx,y\nz,w\n'))).toEqual([])
  })
})
