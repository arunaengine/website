// The rows of a CSV or TSV file as an applet ships them: its columns with their kind, and the charts
// that fit them. The applet's page reads no group data when it opens, so these rows are all it shows.
import Papa from 'papaparse'
import type { ChartSpec, ChartType } from './spec'

export type ColumnKind = 'number' | 'whole' | 'time' | 'text'

export interface Column {
  name: string
  kind: ColumnKind
  /** How many different values the column holds. */
  distinct: number
}

export interface FileTable {
  columns: Column[]
  /** Every row after the header, one string per column. */
  rows: string[][]
  /** Rows left out because they hold another number of fields than the header, such as a cut last line. */
  skipped: number
  /** The size of the file read, in bytes. */
  bytes: number
}

export const COLUMN_WORDS: Record<ColumnKind, string> = { number: 'number', whole: 'whole number', time: 'time', text: 'text' }
export const CHART_WORDS: Record<ChartType, string> = { line: 'Line chart', bar: 'Bar chart', scatter: 'Scatter plot' }

/** The builder reads files up to this size; the rows it ships must fit one request besides. */
export const MAX_FILE_BYTES = 8 * 1024 * 1024
/** At most this many groups a filter or a split offers. */
export const MAX_GROUPS = 12

const WHOLE = /^-?\d+$/
const NUMBER = /^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/
const TIME = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/

function kindOf(values: string[]): ColumnKind {
  const filled = values.filter((value) => value !== '')
  if (!filled.length) return 'text'
  if (filled.every((value) => WHOLE.test(value))) return 'whole'
  if (filled.every((value) => NUMBER.test(value))) return 'number'
  if (filled.every((value) => TIME.test(value))) return 'time'
  return 'text'
}

/** The table of a file's text; a string says why it holds no table. */
export function readTable(text: string, key: string): FileTable | string {
  const parsed = Papa.parse<string[]>(text, { delimiter: /\.tsv$/i.test(key) ? '\t' : '', skipEmptyLines: 'greedy' })
  const [header, ...body] = parsed.data
  if (!header?.length || header.every((cell) => !cell.trim())) return 'The file has no header line with column names.'
  if (!body.length) return 'The file has column names but no rows.'
  const names = header.map((cell, index) => cell.trim() || `column ${index + 1}`)
  if (new Set(names).size !== names.length) return 'Two columns of the file have the same name.'
  const whole = body.filter((row) => row.length === header.length)
  if (!whole.length) return 'No row of the file has as many fields as its header.'
  let rows = whole.map((row) => names.map((_, index) => (row[index] ?? '').trim()))
  const kinds = (list: string[][]) => names.map((_, index) => kindOf(list.map((row) => row[index]!)))
  // A last line without its line end may be cut. A cut value is the start of the real one, so the
  // line is left out only when it alone turns a column into text; a valid line such as 2.5 stays.
  if (!/\n\s*$/.test(text) && rows.length > 1) {
    const before = kinds(rows.slice(0, -1))
    if (kinds(rows).some((kind, index) => kind === 'text' && before[index] !== 'text')) rows = rows.slice(0, -1)
  }
  const columns = names.map((name, index) => {
    const values = rows.map((row) => row[index]!)
    return { name, kind: kindOf(values), distinct: new Set(values).size }
  })
  return { columns, rows, skipped: body.length - rows.length, bytes: new TextEncoder().encode(text).length }
}

export const numeric = (column: Column) => column.kind === 'number' || column.kind === 'whole'
/** A column whose few values group the rows: text, or whole numbers with few values. */
export const grouping = (column: Column) => (column.kind === 'text' || column.kind === 'whole') && column.distinct > 1 && column.distinct <= MAX_GROUPS

/** The columns that fit across a chart: a bar chart groups by few values, the others need an order. */
export function acrossFor(table: FileTable, type: ChartType): Column[] {
  return table.columns.filter((column) => (type === 'bar' ? grouping(column) : numeric(column) || column.kind === 'time'))
}

export function valuesFor(table: FileTable, x: string | null): Column[] {
  return table.columns.filter((column) => numeric(column) && column.name !== x)
}

export function splitsFor(table: FileTable, x: string | null): Column[] {
  return table.columns.filter((column) => grouping(column) && column.name !== x)
}

/** The charts that fit the columns, best first: over time, per group, then one value against another. */
export function chartProposals(table: FileTable): Array<{ chart: ChartSpec; label: string }> {
  const out: Array<{ chart: ChartSpec; label: string }> = []
  const time = table.columns.find((column) => column.kind === 'time')
  const fewest = (list: Column[]) => [...list].sort((left, right) => left.distinct - right.distinct)[0]
  const group = fewest(table.columns.filter((column) => grouping(column) && column.kind === 'text')) ?? fewest(table.columns.filter(grouping))
  const values = valuesFor(table, null).filter((column) => column.name !== group?.name)
  const value = values.find((column) => column.kind === 'number') ?? values[0]
  if (!value) return out
  if (group) out.push({ chart: { type: 'bar', x: group.name, y: value.name, split: null }, label: `Bar chart of ${value.name} per ${group.name}` })
  if (time) out.push({ chart: { type: 'line', x: time.name, y: value.name, split: null }, label: `Line chart of ${value.name} over ${time.name}` })
  const other = values.find((column) => column.name !== value.name)
  if (other) out.push({ chart: { type: 'scatter', x: other.name, y: value.name, split: group?.name ?? null }, label: `Scatter plot of ${value.name} against ${other.name}` })
  return out
}

/** Whether a chart's columns exist in the table and fit its type. */
export function chartFits(table: FileTable, chart: ChartSpec): boolean {
  const across = acrossFor(table, chart.type).some((column) => column.name === chart.x)
  const value = valuesFor(table, chart.x).some((column) => column.name === chart.y)
  const split = !chart.split || splitsFor(table, chart.x).some((column) => column.name === chart.split)
  return across && value && split
}
