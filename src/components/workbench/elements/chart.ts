// The Chart element: bars or points over two or three columns of a source. Its shape, its sentence and
// the changes of its form come from the one model of its expression; plot.ts draws from the same model.
import type { ElementKind, ElementSettings } from '../element'
import {
  SUMMARY_WORDS,
  checkModel,
  itemText,
  itemWords,
  orderWords,
  whereWords,
  type Change,
  type Condition,
  type FieldType,
  type Fields,
  type Item,
  type Model,
  type Naming,
} from '../expression'
import ChartFields from './ChartFields.vue'

export type ChartType = 'bars' | 'points'
type Column = Extract<Item, { kind: 'column' }>
type Summary = Extract<Item, { kind: 'summary' }>
type Coloring = Column | Extract<Item, { kind: 'match' }>

/** What a chart's expression holds: bars per group with one summary, two or three plain columns, or neither. */
export type ChartShape =
  | { shape: 'grouped'; group: string; value: Summary }
  | { shape: 'plain'; x: Column; y: Column; color: Coloring | null }

export function shapeOf(model: Model): ChartShape | null {
  const [x, y, color, ...rest] = model.items ?? []
  if (!x || !y || rest.length) return null
  if (model.group !== null) {
    if (color || x.kind !== 'column' || x.change || x.field !== model.group || y.kind !== 'summary') return null
    return { shape: 'grouped', group: model.group, value: y }
  }
  if (x.kind !== 'column' || y.kind !== 'column') return null
  if (color && !(color.kind === 'match' || (color.kind === 'column' && !color.change))) return null
  return { shape: 'plain', x, y, color: (color as Coloring | undefined) ?? null }
}

export const chartType = (settings: ElementSettings): ChartType => (settings.type === 'points' ? 'points' : 'bars')

const numeric = (type: FieldType | 'yes' | undefined) => type === 'number' || type === 'bytes' || type === 'minutes'
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

export const ELEMENT: ElementKind = {
  kind: 'chart',
  start: 'select state, count()\nfrom runs\ngroup by state',
  fits: (model) =>
    shapeOf(model)
      ? null
      : 'A Chart reads two or three columns: select across, upward from a source, or select a column, count() with "group by" that column. A third column colors the marks.',
  fields: ChartFields,
  heading: ['What it draws', 'What goes across and upward, how the marks are colored, and their order.'],
  sentence: (model, naming, fields, settings) => chartSentence(model, naming, chartType(settings), fields),
  // A new source keeps what still draws, else starts from its type's first model.
  reseat: (model, fields, settings) => (fields ? (switchType(chartType(settings), model, fields, '') ?? model) : model),
}

/** "Number of runs ... by state", "-log10 of padj against log2FoldChange for ..., colored by whether ...". */
export function chartSentence(model: Model, naming: Naming, type: ChartType, fields: Fields = {}): string {
  const shape = shapeOf(model)
  const source = lower(naming.label)
  const where = whereWords(model, naming)
  const conditions = where ? ` ${where}` : ''
  const tail = [model.order ? `, ${orderWords(model, naming, fields)}` : '', model.limit !== null ? `, at most ${model.limit.toLocaleString('en-US')}` : ''].join('')
  if (!shape) return `${upper(source)}${conditions}${tail}`
  if (shape.shape === 'grouped') {
    const value = shape.value
    const what = value.summary === 'count' ? `Number of ${source}` : value.summary === 'distinct' ? `Number of different ${naming.word(value.field ?? '')} values among ${source}` : `${SUMMARY_WORDS[value.summary]} ${naming.word(value.field ?? '')} of ${source}`
    return `${what} by ${naming.word(shape.group)}${conditions}${tail}`
  }
  const color = shape.color ? `, colored by ${shape.color.kind === 'match' ? itemWords(shape.color, naming) : naming.word(shape.color.field)}` : ''
  return `${upper(itemWords(shape.y, naming))} ${type === 'bars' ? 'by' : 'against'} ${itemWords(shape.x, naming)} for ${source}${conditions}${color}${tail}`
}

// ---- Changes the chart's form makes ----

export const FUNCTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'As it is' },
  { value: 'abs', label: 'abs' },
  { value: 'round', label: 'round' },
  { value: 'sqrt', label: 'sqrt' },
  { value: 'log10', label: 'log10' },
  { value: '-log10', label: '-log10' },
  { value: 'log2', label: 'log2' },
]

/** A column with a function written as "-log10", "abs" or "" for none. */
export function columnItem(field: string, written: string): Column {
  const negate = written.startsWith('-')
  const change = (written.replace(/^-/, '') || null) as Change | null
  return { kind: 'column', field, change, negate: negate && change !== null }
}

export const functionOf = (item: Item) => (item.kind === 'column' && item.change ? `${item.negate ? '-' : ''}${item.change}` : '')

/** The first model of a chart type over a source: a label and a number, a count per group, or two numbers. */
export function starter(type: ChartType, model: Model, fields: Fields): Model | null {
  const names = Object.keys(fields)
  const numbers = names.filter((name) => numeric(fields[name]))
  const texts = names.filter((name) => fields[name] === 'text')
  const dates = names.filter((name) => fields[name] === 'date')
  const base: Model = { ...structuredClone(model), short: false, group: null, order: null, limit: null }
  if (type === 'bars') {
    // A source with states counts them; the most asked chart of runs, workflows and applets.
    if (!numbers.length || fields.state === 'text') {
      const group = fields.state === 'text' ? 'state' : (texts[0] ?? names[0])
      if (!group) return null
      return { ...base, items: [{ kind: 'column', field: group, change: null, negate: false }, { kind: 'summary', summary: 'count', field: null }], group }
    }
    return { ...base, items: [columnItem(texts[0] ?? names[0]!, ''), columnItem(numbers[0]!, '')] }
  }
  const across = numbers.length >= 2 ? numbers[0] : dates[0]
  const upward = numbers.length >= 2 ? numbers[1] : numbers[0]
  if (!across || !upward) return null
  return { ...base, items: [columnItem(across, ''), columnItem(upward, '')] }
}

/** Whether a model already draws as the type, so a switch keeps it. */
export function holdsAs(type: ChartType, model: Model, fields: Fields): boolean {
  const shape = shapeOf(model)
  if (!shape) return false
  if (shape.shape === 'grouped') return type === 'bars'
  const typeOf = (item: Column) => (item.change ? 'number' : fields[item.field])
  const across = typeOf(shape.x)
  if (!numeric(typeOf(shape.y))) return false
  // A bar is labeled by text; bars over numbers or dates start again from a label and a number.
  if (type === 'bars') return across === 'text'
  return numeric(across) || across === 'date'
}

/** The model after a switch of the type: kept where it draws as the new type, else that type's first model. */
export function switchType(type: ChartType, model: Model, fields: Fields, label: string): Model | null {
  const next = holdsAs(type, model, fields) ? model : starter(type, model, fields)
  if (!next) return null
  try {
    return checkModel(next, fields, label)
  } catch {
    return null
  }
}

/** Bars per another group column; an order on the old group follows the new one. */
export function withGroup(model: Model, group: string): Model {
  const next = structuredClone(model)
  const before = next.group
  next.group = group
  next.items![0] = { kind: 'column', field: group, change: null, negate: false }
  if (next.order?.item.kind === 'column' && next.order.item.field === before) next.order.item = next.items![0]!
  return next
}

/** The columns a summary can work on in a source. */
export function summaryFields(summary: Summary['summary'], fields: Fields): string[] {
  return Object.keys(fields).filter((name) => summary === 'distinct' || numeric(fields[name]) || ((summary === 'min' || summary === 'max') && fields[name] === 'date'))
}

/** What each bar of a group shows: a count, or a summary of the first column that fits; an order on it follows. */
export function withValue(model: Model, summary: Summary['summary'], field: string | null, fields: Fields): Model {
  const next = structuredClone(model)
  const before = itemText(next.items![1]!)
  const fitting = summaryFields(summary, fields)
  const chosen = summary === 'count' ? null : field !== null && fitting.includes(field) ? field : (fitting[0] ?? null)
  next.items![1] = { kind: 'summary', summary, field: chosen }
  if (next.order && itemText(next.order.item) === before) next.order.item = next.items![1]!
  return next
}

/** A column across (0) or upward (1) with its function; a bar's label and a date take none. */
export function withAxis(model: Model, at: 0 | 1, field: string, written: string, type: ChartType, fields: Fields): Model {
  const next = structuredClone(model)
  next.items![at] = columnItem(field, numeric(fields[field]) && !(type === 'bars' && at === 0) ? written : '')
  return next
}

/** The color of the marks: '' for one color, `column:<name>` by a text column, '?' by a condition to start from. */
export function withColor(model: Model, value: string, fields: Fields): Model {
  const next = structuredClone(model)
  next.items = next.items!.slice(0, 2)
  const names = Object.keys(fields)
  if (value === '?') {
    const field = names.find((name) => numeric(fields[name])) ?? names[0]!
    next.items.push({ kind: 'match', conditions: [{ field, abs: false, op: numeric(fields[field]) ? '<' : 'contains', value: numeric(fields[field]) ? 0.05 : '', unit: null }] })
  } else if (value) next.items.push({ kind: 'column', field: value.slice('column:'.length), change: null, negate: false })
  return next
}

/** The conditions that color the marks; none left gives one color again. */
export function withColorWhen(model: Model, conditions: Condition[]): Model {
  const next = structuredClone(model)
  next.items = conditions.length ? [...next.items!.slice(0, 2), { kind: 'match', conditions: structuredClone(conditions) }] : next.items!.slice(0, 2)
  return next
}

/** Whether a source offers points: two columns with numbers, or a date and a number. */
export function offersPoints(fields: Fields): boolean {
  const numbers = Object.values(fields).filter(numeric).length
  return numbers >= 2 || (numbers >= 1 && Object.values(fields).includes('date'))
}
