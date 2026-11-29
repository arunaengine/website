// The changes the settings form makes to an element's model. Each returns a new model; the form then
// checks it, prints it as the expression and shows it, so the form and the text never disagree.
import { NUMBER_COMPARES, TEXT_COMPARES, isBare, itemText, type Compare, type Condition, type FieldType, type Fields, type Item, type Model, type Summary, type Unit } from './expression'

const numeric = (type: FieldType | undefined) => type === 'number' || type === 'bytes' || type === 'minutes'
const clone = <T>(value: T): T => structuredClone(value)

// A condition the source can still meet: its column is there, and every value it asks for is one the
// column can have where the source names them. A "not" condition is never left out for its values.
function meetable(condition: Condition, fields: Fields, values: Record<string, readonly string[]>): boolean {
  if (fields[condition.field] === undefined) return false
  const known = values[condition.field]
  if (!known || (condition.op !== '=' && condition.op !== 'in')) return true
  const asked = (Array.isArray(condition.value) ? condition.value : [condition.value]).map((value) => String(value ?? '').toLowerCase())
  return asked.every((value) => known.some((entry) => entry.toLowerCase() === value))
}

/**
 * A new source: conditions it cannot meet go, and a summary falls back to a count where it no longer
 * fits. `values` names what a column of the new source can hold, where that is known.
 */
export function withSource(model: Model, from: string, fields: Fields | null, values: Record<string, readonly string[]> = {}): Model {
  const next = clone(model)
  next.from = from
  if (!fields) return next
  next.where = next.where.filter((condition) => meetable(condition, fields, values))
  next.group = null
  next.order = null
  if (next.items?.length === 1 && next.items[0]!.kind === 'summary') {
    const item = next.items[0]!
    const fits = item.field === null ? item.summary === 'count' : fields[item.field] !== undefined && (item.summary === 'distinct' || item.summary === 'count' || numeric(fields[item.field]))
    if (!fits) next.items = [{ kind: 'summary', summary: 'count', field: null }]
    return next
  }
  next.items = next.items?.every((entry) => entry.kind === 'column' && fields[entry.field] !== undefined) ? next.items : null
  return next
}

/** "How many", "Total of" and the rest; a summary that needs a column takes the first that fits. */
export function withSummary(model: Model, summary: Summary, field: string | null, fields: Fields): Model {
  const names = Object.keys(fields)
  const fitting = names.filter((name) => (summary === 'distinct' ? true : summary === 'min' || summary === 'max' ? numeric(fields[name]) || fields[name] === 'date' : numeric(fields[name])))
  const chosen = summary === 'count' ? null : field !== null && fitting.includes(field) ? field : (fitting[0] ?? null)
  return { ...clone(model), items: [{ kind: 'summary', summary, field: chosen }], short: true, group: null, order: null, limit: null }
}

/** A condition that starts on the first column of a source. */
export function newCondition(fields: Fields): Condition {
  const field = Object.keys(fields)[0] ?? 'name'
  return retarget({ field, abs: false, op: '=', value: '', unit: null }, field, fields)
}

/** The same condition on another column: the comparison and the value start again where they do not fit. */
export function retarget(condition: Condition, field: string, fields: Fields, abs = false): Condition {
  const type = fields[field]
  const allowed = numeric(type) || type === 'date' ? NUMBER_COMPARES : TEXT_COMPARES
  const op: Compare = allowed.includes(condition.op) ? condition.op : numeric(type) ? '>=' : 'contains'
  const value = isBare(op) ? null : op === 'in' || op === 'not in' ? [] : numeric(type) ? 0 : ''
  return { field, abs: abs && numeric(type), op, value, unit: type === 'bytes' && !isBare(op) ? 'MiB' : null }
}

/** Another comparison: a list starts from the value there was, a single value from the first of a list. */
export function withCompare(condition: Condition, op: Compare, fields: Fields): Condition {
  const type = fields[condition.field]
  if (isBare(op)) return { ...condition, op, value: null, unit: null }
  const list = op === 'in' || op === 'not in'
  const before = condition.value
  const empty = numeric(type) ? 0 : ''
  const value = list ? (Array.isArray(before) ? before : before === null ? [] : [before]) : Array.isArray(before) ? (before[0] ?? empty) : (before ?? empty)
  return { ...condition, op, value, unit: type === 'bytes' && !list ? (condition.unit ?? 'MiB') : null }
}

/** A typed value: a list is split at commas, a number column reads a number. */
export function withValue(condition: Condition, text: string, fields: Fields, unit?: Unit | null): Condition {
  const type = fields[condition.field]
  const read = (part: string) => (numeric(type) && part.trim() !== '' && Number.isFinite(Number(part)) ? Number(part) : part.trim())
  const value = Array.isArray(condition.value) ? text.split(',').map((part) => part.trim()).filter(Boolean).map(read) : read(text)
  return { ...condition, value, unit: unit === undefined ? condition.unit : unit }
}

/** Puts a condition at `index` (one past the end adds it), or removes it with null. */
export function withCondition(model: Model, index: number, condition: Condition | null): Model {
  const where = [...clone(model.where)]
  if (condition === null) where.splice(index, 1)
  else where[index] = clone(condition)
  return { ...clone(model), where }
}

/** The columns a Table shows, in the order of the source; every column is `select *`. */
export function withColumns(model: Model, chosen: string[], fields: Fields): Model {
  const names = Object.keys(fields).filter((name) => chosen.includes(name))
  if (!names.length) return clone(model)
  const items: Item[] | null = names.length === Object.keys(fields).length ? null : names.map((field) => ({ kind: 'column', field, change: null, negate: false }))
  const next: Model = { ...clone(model), items, group: null }
  // An order by a column that left stays: a Table may be ordered by a column it does not show.
  return next
}

/** Orders by one item, or by nothing. */
export function withOrder(model: Model, item: Item | null, descending: boolean): Model {
  return { ...clone(model), order: item ? { item: clone(item), descending } : null }
}

export function withLimit(model: Model, limit: number | null): Model {
  return { ...clone(model), limit: limit !== null && Number.isSafeInteger(limit) && limit > 0 ? limit : null }
}

/** The items a Table or List can be ordered by: the chosen columns, or every column of the source. */
export function orderChoices(model: Model, fields: Fields): Item[] {
  const items: Item[] = model.items ?? Object.keys(fields).map((field) => ({ kind: 'column', field, change: null, negate: false }))
  const plain = !model.group && items.every((item) => item.kind === 'column')
  const base = plain ? Object.keys(fields).map((field): Item => ({ kind: 'column', field, change: null, negate: false })) : items.filter((item) => item.kind !== 'match')
  if (model.order && !base.some((item) => itemText(item) === itemText(model.order!.item))) base.push(model.order.item)
  return base
}
