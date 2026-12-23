// The numbers behind a chart: as rows for the table view and a screen reader, and as CSV.
import Papa from 'papaparse'
import { valueAt, type ChartData, type ChartKind } from './scene'
import { unitOf, valueText } from './units'
import { fullLabel, labelKind } from './words'

export interface NumberCell {
  text: string
  value: string | number | null
}

const KIND_WORDS: Record<ChartKind, string> = { bar: 'Bar chart', line: 'Line chart', area: 'Area chart', points: 'Chart of points', pie: 'Shares of a whole' }

/** The table of a chart: one row per label, one column per series. */
export function chartRows(data: ChartData): { columns: string[]; rows: NumberCell[][] } {
  const unit = unitOf(data.unit)
  const kind = labelKind(data.labels)
  return {
    columns: [data.xLabel || (kind === 'text' ? 'Name' : 'Time'), ...data.series.map((entry) => entry.name)],
    rows: data.labels.map((label, index) => [
      { text: fullLabel(label, kind), value: label },
      ...data.series.map((entry) => ({ text: valueText(valueAt(entry, index), unit), value: valueAt(entry, index) })),
    ]),
  }
}

/** The numbers as CSV, exact and with the unit in the heading, such as "Stored (bytes)". */
export function chartCsv(data: ChartData): string {
  const unit = unitOf(data.unit)
  const { columns, rows } = chartRows(data)
  const named = columns.map((name, index) => (index > 0 && unit !== 'count' ? `${name} (${unit})` : name))
  return Papa.unparse([named, ...rows.map((row) => row.map((cell) => cell.value ?? ''))])
}

/** One sentence for a screen reader: what it is, and the highest and the lowest value. */
export function chartSummary(data: ChartData): string {
  const unit = unitOf(data.unit)
  const kind = labelKind(data.labels)
  const all = data.series.flatMap((entry) => data.labels.flatMap((label, index) => {
    const value = valueAt(entry, index)
    return value === null ? [] : [{ value, name: `${data.series.length > 1 ? `${entry.name}, ` : ''}${fullLabel(label, kind)}` }]
  }))
  const head = `${KIND_WORDS[data.chart]}: ${data.title}.`
  if (!all.length) return `${head} No values.`
  const [low, high] = all.reduce(([low, high], entry) => [entry.value < low.value ? entry : low, entry.value > high.value ? entry : high], [all[0]!, all[0]!])
  return `${head} Highest ${high.name} with ${valueText(high.value, unit)}, lowest ${low.name} with ${valueText(low.value, unit)}.`
}
