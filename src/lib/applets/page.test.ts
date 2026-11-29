import { describe, expect, it } from 'vitest'
import { appletFiles, chartSvg, commitBytes, encodedFiles, MAX_BODY, previewHtml, shippedData } from './page'
import { newForm, newSpec, readSpec, type AppletSpec } from './spec'
import { chartFits, chartProposals, readTable, type FileTable } from './table'

const CSV = 'sample_id,condition,replicate,yield_g,collected\nS01,control,1,12.5,2026-01-10\nS02,drought,2,8.25,2026-02-11\nS03,control,3,14,2026-03-12\nS04,heat,1,<b>9</b>,2026-04-13\n'

function table(): FileTable {
  const read = readTable(CSV, 'metadata/samples.csv')
  if (typeof read === 'string') throw new Error(read)
  return read
}

describe('the rows of a file', () => {
  it('reads columns with their kind and proposes the charts that fit', () => {
    const read = readTable(CSV.replace('<b>9</b>', '9'), 'samples.csv') as FileTable
    expect(read.columns.map((column) => `${column.name}:${column.kind}`)).toEqual(['sample_id:text', 'condition:text', 'replicate:whole', 'yield_g:number', 'collected:time'])
    const [bar, line] = chartProposals(read)
    expect(bar!.chart).toEqual({ type: 'bar', x: 'condition', y: 'yield_g', split: null })
    expect(line!.chart).toMatchObject({ type: 'line', x: 'collected', y: 'yield_g' })
    expect(chartFits(read, { type: 'line', x: 'condition', y: 'yield_g', split: null })).toBe(false)
  })

  it('reads a TSV by its name and says why a file holds no table', () => {
    expect((readTable('gene\tcount\nA\t3\n', 'x/counts.tsv') as FileTable).columns.map((column) => column.kind)).toEqual(['text', 'whole'])
    expect(readTable('a,b\n', 'x.csv')).toBe('The file has column names but no rows.')
    expect(readTable('a,a\n1,2\n', 'x.csv')).toBe('Two columns of the file have the same name.')
    // A file cut in the middle of its last line keeps its whole rows.
    expect(readTable('a,b\n1,2\n3\n', 'x.csv')).toMatchObject({ rows: [['1', '2']], skipped: 1 })
    expect(readTable('a,b\n1,2026-01-10\n2,2026-0', 'x.csv')).toMatchObject({ columns: [{ kind: 'whole' }, { kind: 'time' }], skipped: 1 })
    expect(readTable('a,b\n1,x\n2,y', 'x.csv')).toMatchObject({ rows: [['1', 'x'], ['2', 'y']], skipped: 0 })
  })
})

describe('the files of an applet built by hand', () => {
  const chart: AppletSpec = { ...newSpec(), kind: 'chart', source: { type: 'file', bucket: 'b', key: 'metadata/samples.csv', node: null }, chart: { type: 'bar', x: 'condition', y: 'yield_g', split: null }, filters: ['replicate'] }

  it('ships only the columns the page uses, and reads its spec back', () => {
    const data = shippedData(chart, table())
    expect(data.columns.map((column) => column.name)).toEqual(['condition', 'replicate', 'yield_g'])
    expect(data.rows).toHaveLength(4)
    const files = appletFiles(chart, 'Yield per condition', table())
    expect(Object.keys(files).sort()).toEqual(['app.js', 'applet.json', 'data.json', 'index.html', 'style.css'])
    expect(readSpec(files['applet.json']!)).toEqual(chart)
    expect(files['index.html']).toContain('<script src="app.js" defer></script>')
    expect(files['index.html']).not.toMatch(/<script>/)
  })

  it('escapes values of the file in the page and draws one chart per filter value', () => {
    const html = appletFiles(chart, 'Yield <per> condition', table())['index.html']!
    expect(html).not.toContain('<b>9</b>')
    expect(html).toContain('Yield &#60;per&#62; condition')
    expect(html.match(/<figure data-option=/g)).toHaveLength(4)
    expect(chartSvg(chart.chart!, shippedData(chart, table()))).toContain('<rect')
  })

  it('shows the preview without scripts and an upload form with its fields and files', () => {
    expect(previewHtml(chart, 'Yield', table())).not.toContain('<script')
    const form = { ...newSpec(), kind: 'form' as const, form: { ...newForm(), bucket: 'reads', fields: ['Sample name', 'Notes'], files: 2 } }
    const html = appletFiles(form, 'Submit reads', null)['index.html']!
    expect(html.match(/type="file"/g)).toHaveLength(2)
    expect(html).toContain('data-label="Notes"')
    expect(appletFiles(form, 'Submit reads', null)['data.json']).toBeUndefined()
  })

  it('measures the commit the node takes against its limit', () => {
    const files = appletFiles(chart, 'Yield', table())
    expect(commitBytes(files, 'm')).toBeLessThan(MAX_BODY)
    expect(atob(encodedFiles({ 'a.txt': 'Größe' })['a.txt']!)).toBe(String.fromCharCode(...new TextEncoder().encode('Größe')))
    const big = { ...table(), skipped: 0, rows: Array.from({ length: 40_000 }, (_, index) => [`S${index}`, 'control', '1', '12.5', '2026-01-10']) }
    expect(commitBytes(appletFiles(chart, 'Yield', big), 'm')).toBeGreaterThan(MAX_BODY)
  })
})
