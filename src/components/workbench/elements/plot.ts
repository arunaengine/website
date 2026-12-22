// What a Chart draws from the result of its expression: the marks, their colors and legend, the axes
// in words with their units, and the round steps of the axes.
import { formatClock, formatDate } from '@/lib/utils'
import { formatCount } from '@/lib/formatCount'
import { columnWriter } from '../element'
import { conditionWords, itemWords, type FieldType, type Fields, type Item, type Model, type Naming, type Result, type Value } from '../expression'
import { shapeOf, type ChartType } from './chart'

/** The most points one chart draws; above it, rows are thinned evenly and the chart says how many it drew. */
export const POINT_LIMIT = 4000
/** The colors of the marks: the site's chart palette, then gray for every other row. */
export const TONES = ['var(--mark-royal)', 'var(--mark-aqua)', 'var(--mark-navy)'] as const
export const GRAY = 'hsl(var(--foreground) / 0.2)'

const numeric = (type: FieldType | 'yes' | undefined) => type === 'number' || type === 'bytes' || type === 'minutes'
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
// A column of a file keeps its name as written, such as log2FoldChange; a named source's words start a sentence.
const asWritten = (item: Item, naming: Naming) => naming.unit[0] === 'row' && (item.kind === 'match' || (item.kind === 'column' && !item.change))

// ---- Axes ----

/** An axis: its name in words with its unit, and how its values are drawn. */
export interface Axis {
  name: string
  kind: 'number' | 'date' | 'label'
  /** Values are divided by this before they are drawn, such as 1,024³ for an axis in GiB. */
  divide: number
}

const UNIT_STEPS = ['B', 'KiB', 'MiB', 'GiB', 'TiB']

/** The words of an axis: "Number of runs", "Duration, min", "Size, GiB", "-log10 of padj". */
export function axisOf(item: Item, type: FieldType | 'yes', naming: Naming, values: number[]): Axis {
  const words = asWritten(item, naming) ? itemWords(item, naming) : upper(itemWords(item, naming))
  if (type === 'date') return { name: words, kind: 'date', divide: 1 }
  if (!numeric(type)) return { name: words, kind: 'label', divide: 1 }
  if (type === 'minutes') return { name: `${words}, min`, kind: 'number', divide: 1 }
  if (type !== 'bytes') return { name: words, kind: 'number', divide: 1 }
  let top = Math.max(0, ...values.map(Math.abs))
  let step = 0
  while (top >= 1024 && step < 4) {
    top /= 1024
    step++
  }
  return { name: `${words}, ${UNIT_STEPS[step]}`, kind: 'number', divide: 1024 ** step }
}

/** Round steps from the lowest to the highest value; with `zero` the axis holds 0 too, with `whole` no step is below 1. */
export function ticksOf(low: number, high: number, zero = false, whole = false): { min: number; max: number; ticks: number[] } {
  let lo = zero ? Math.min(low, 0) : low
  let hi = zero ? Math.max(high, 0) : high
  if (lo === hi) {
    lo -= 1
    hi += 1
  }
  const raw = (hi - lo) / 5
  const size = 10 ** Math.floor(Math.log10(raw))
  const ratio = raw / size
  const step = Math.max((ratio < 1.5 ? 1 : ratio < 3.5 ? 2 : ratio < 7.5 ? 5 : 10) * size, whole ? 1 : 0)
  lo = Math.floor(lo / step + 1e-9) * step
  hi = Math.ceil(hi / step - 1e-9) * step
  const ticks: number[] = []
  for (let at = lo; at <= hi + step / 2; at += step) ticks.push(Number(at.toPrecision(10)))
  return { min: lo, max: hi, ticks }
}

const HOUR = 3_600_000
const DATE_STEPS = [HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, 24 * HOUR, 2 * 24 * HOUR, 7 * 24 * HOUR, 14 * 24 * HOUR, 30 * 24 * HOUR, 91 * 24 * HOUR, 365 * 24 * HOUR]

/** Ticks of a time axis in whole hours or days, written as a clock time or a short date. */
export function dateTicks(low: number, high: number): { min: number; max: number; ticks: number[]; text: (at: number) => string } {
  const span = Math.max(high - low, HOUR)
  const step = DATE_STEPS.find((entry) => span / entry <= 6) ?? DATE_STEPS.at(-1)!
  const min = Math.floor(low / step) * step
  const max = Math.max(Math.ceil(high / step) * step, min + step)
  const ticks: number[] = []
  for (let at = min; at <= max; at += step) ticks.push(at)
  const text = step < 24 * HOUR ? (at: number) => formatClock(at) : (at: number) => formatDate(at).replace(/ \d{4}$/, '')
  return { min, max, ticks, text }
}

/** A tick of a number axis, without the noise of floating point. */
export const tickText = (value: number) => String(Number(value.toPrecision(6)))

// ---- What the chart draws ----

/** One mark: a bar or a point. `tone` indexes TONES; null is gray. */
export interface Mark {
  /** The label of a bar, or the value across of a point (milliseconds for a date). */
  x: number | string
  y: number
  tone: number | null
  /** The value upward in the words of its column, such as "1.2 GiB". */
  text: string
  /** The first text of the row, written beside a point when there are only a few. */
  name: string
}

export interface Plot {
  type: ChartType
  marks: Mark[]
  /** Rows with values for both axes; more than `marks` when points were thinned. */
  plotted: number
  /** Rows left out because a value for an axis is empty. */
  left: number
  legend: Array<{ tone: number | null; name: string }>
  x: Axis
  y: Axis
}

/** What a chart draws from a result, or why the result does not fit its type. */
export function plotOf(model: Model, result: Result, fields: Fields, naming: Naming, type: ChartType): Plot | { error: string } {
  const shape = shapeOf(model)
  if (!shape) return { error: 'A Chart reads two or three columns.' }
  const [xType, yType, colorType] = result.columns.map((column) => column.type)
  const items = model.items!
  if (!numeric(yType)) return { error: type === 'bars' ? 'Bars need a number for their length. Choose a column with numbers, or count the rows per group.' : 'Points need a number upward. Choose a column with numbers.' }
  if (type === 'points' && !numeric(xType) && xType !== 'date') return { error: 'Points need a number or a date across. Choose Bars to draw one bar per label.' }
  if (colorType !== undefined && colorType !== 'text' && colorType !== 'yes') return { error: 'The third column colors the marks. It holds text, or it is a condition such as padj < 0.05.' }

  const tones = toneOf(result, naming, items[2] ?? null)
  const xValue = (cell: Value | boolean | null): number | null => {
    if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null
    if (xType === 'date' && typeof cell === 'string') {
      const at = Date.parse(cell)
      return Number.isFinite(at) ? at : null
    }
    return null
  }
  const nameField = Object.keys(fields).find((field) => fields[field] === 'text')
  const writeY = columnWriter(yType!, result.rows.map((row) => row[1] ?? null))
  const writeX = columnWriter(xType!, result.rows.map((row) => row[0] ?? null))
  const usable = result.rows.flatMap((row, index) => {
    const y = typeof row[1] === 'number' && Number.isFinite(row[1]) ? row[1] : null
    if (y === null) return []
    const x = type === 'bars' ? (row[0] === null ? '' : writeX(row[0] ?? null)) : xValue(row[0] ?? null)
    if (x === null) return []
    const source = result.sources?.[index]
    return [{ x, y, tone: tones.of(row[2] ?? null), text: writeY(y), name: nameField && source ? String(source[nameField] ?? '') : '' }]
  })
  const marks = type === 'points' ? thin(usable) : usable
  return {
    type,
    marks,
    plotted: usable.length,
    left: result.rows.length - usable.length,
    legend: tones.legend,
    x: axisOf(items[0]!, xType!, naming, type === 'points' ? usable.map((mark) => mark.x as number) : []),
    y: axisOf(items[1]!, yType!, naming, usable.map((mark) => mark.y)),
  }
}

// Above the limit every k-th row is drawn, and the colored rows before the gray ones, so a rare match stays.
function thin(marks: Mark[]): Mark[] {
  if (marks.length <= POINT_LIMIT) return marks
  const colored = marks.filter((mark) => mark.tone !== null)
  const gray = marks.filter((mark) => mark.tone === null)
  const keep = (list: Mark[], room: number) => (list.length <= room ? list : list.filter((_, index) => index % Math.ceil(list.length / room) === 0))
  const first = keep(colored, POINT_LIMIT)
  return [...keep(gray, POINT_LIMIT - first.length), ...first]
}

/** The tone of each row by its third column, and the legend that names the tones. */
function toneOf(result: Result, naming: Naming, color: Item | null): { of: (cell: Value | boolean | null) => number | null; legend: Plot['legend'] } {
  if (!color) return { of: () => 0, legend: [] }
  if (color.kind === 'match') {
    const words = color.conditions.map((condition) => conditionWords(condition, naming).replace(/^whose /, '')).join(' and ')
    const said = asWritten(color, naming) ? words : upper(words)
    return { of: (cell) => (cell === true ? 0 : null), legend: [{ tone: 0, name: said.length <= 48 ? said : 'Rows that match' }, { tone: null, name: 'Other rows' }] }
  }
  const names = [...new Set(result.rows.map((row) => (row[2] === null || row[2] === undefined ? '' : String(row[2]))))].sort((a, b) => a.localeCompare(b))
  const legend: Plot['legend'] = names.slice(0, TONES.length).map((name, tone) => ({ tone, name: name || 'No value' }))
  if (names.length > TONES.length) legend.push({ tone: null, name: 'Other values' })
  return {
    of: (cell) => {
      const at = names.indexOf(cell === null ? '' : String(cell))
      return at >= 0 && at < TONES.length ? at : null
    },
    legend,
  }
}

/** "12 rows without a value are left out." and "4,000 of 27,655 rows drawn, evenly spread." */
export function plotNotes(plot: Plot): string[] {
  const rows = (n: number) => `${formatCount(n)} ${n === 1 ? 'row' : 'rows'}`
  return [
    plot.left ? `${rows(plot.left)} without a value ${plot.left === 1 ? 'is' : 'are'} left out.` : '',
    plot.marks.length < plot.plotted ? `${formatCount(plot.marks.length)} of ${rows(plot.plotted)} drawn, evenly spread.` : '',
  ].filter(Boolean)
}

/** The least height of a chart of points with its tick labels, and without them. */
export const POINTS_LEAST = 120
export const POINTS_BARE = 56

/**
 * What a chart of points keeps in a window of this height, so nothing overlaps: the note goes first,
 * then the legend, then the tick labels. Heights are in px; the legend and the note share one band.
 */
export function chartParts(room: number, legend: number, note: number): { legend: boolean; note: boolean; ticks: boolean } {
  const band = (withLegend: boolean, withNote: boolean) => (withLegend && legend ? legend : 0) + (withNote && note ? note : 0) + (withLegend && legend && withNote && note ? 4 : 0) + ((withLegend && legend) || (withNote && note) ? 16 : 0)
  if (room - band(true, true) >= POINTS_LEAST) return { legend: true, note: true, ticks: true }
  if (room - band(true, false) >= POINTS_LEAST) return { legend: true, note: false, ticks: true }
  return { legend: false, note: false, ticks: room >= POINTS_LEAST }
}
