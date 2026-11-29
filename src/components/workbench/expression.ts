// The expression of the Desk's elements: one model read from text, printed back as text, checked
// against the columns of a source, worked out over its rows and said in one sentence. The text is
// read by hand, character by character; nothing in it ever runs as code.

/** What a column holds; a size counts bytes, a duration minutes, a date is an ISO text. */
export type FieldType = 'text' | 'number' | 'bytes' | 'minutes' | 'date'
/** The columns of a source in their order. */
export type Fields = Record<string, FieldType>
export type Summary = 'count' | 'sum' | 'mean' | 'median' | 'min' | 'max' | 'distinct'
export type Change = 'abs' | 'round' | 'sqrt' | 'log10' | 'log2'
export type Compare = '=' | '!=' | '<' | '<=' | '>' | '>=' | 'contains' | 'starts with' | 'ends with' | 'in' | 'not in' | 'is empty' | 'is not empty'
export type Unit = 'B' | 'KiB' | 'MiB' | 'GiB' | 'TiB'
export type Value = string | number
export type Row = Record<string, Value | null>

/** One condition; `value` is a list for `in` and `not in`, null for the two empty checks. */
export interface Condition {
  field: string
  abs: boolean
  op: Compare
  value: Value | Value[] | null
  unit: Unit | null
}

/** A column (perhaps changed, such as -log10(padj)), a summary such as count(), or a condition as a column. */
export type Item =
  | { kind: 'column'; field: string; change: Change | null; negate: boolean }
  | { kind: 'summary'; summary: Summary; field: string | null }
  | { kind: 'match'; conditions: Condition[] }

export interface Model {
  /** Null shows every column (`select *`). */
  items: Item[] | null
  /** Written without "select", as `count() from runs`. */
  short: boolean
  /** A source name such as `runs`, or the path of a bucket, folder or file. */
  from: string
  where: Condition[]
  group: string | null
  order: { item: Item; descending: boolean } | null
  limit: number | null
}

export const SUMMARIES: readonly Summary[] = ['count', 'sum', 'mean', 'median', 'min', 'max', 'distinct']
export const CHANGES: readonly Change[] = ['abs', 'round', 'sqrt', 'log10', 'log2']
export const UNITS: Record<Unit, number> = { B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4 }
export const TEXT_COMPARES: readonly Compare[] = ['=', '!=', 'contains', 'starts with', 'ends with', 'in', 'not in', 'is empty', 'is not empty']
export const NUMBER_COMPARES: readonly Compare[] = ['=', '!=', '<', '<=', '>', '>=', 'in', 'not in', 'is empty', 'is not empty']
/** The longest expression read; a stored layout holds far less anyway. */
export const MAX_LENGTH = 4000

const KEYWORDS = new Set(['select', 'from', 'where', 'and', 'or', 'group', 'by', 'order', 'asc', 'desc', 'limit', 'in', 'not', 'is', 'empty', 'contains', 'starts', 'ends', 'with'])
const MARKS = ['<=', '>=', '!=', '=', '<', '>', '(', ')', ',', '*', '-']
const isNumeric = (type: FieldType | undefined) => type === 'number' || type === 'bytes' || type === 'minutes'
export const isBare = (op: Compare) => op === 'is empty' || op === 'is not empty'
const isList = (op: Compare) => op === 'in' || op === 'not in'

/** A text the reader cannot read: the message says what was expected, `at` where (-1 when not known). */
export class ExpressionError extends Error {
  readonly at: number
  constructor(message: string, at = -1) {
    super(message)
    this.name = 'ExpressionError'
    this.at = at
  }
}

/** "Line 2, column 7: ..." for an error found in `text`; the message alone where no place is known. */
export function errorText(error: ExpressionError, text: string): string {
  if (error.at < 0) return error.message
  const before = text.slice(0, error.at)
  const line = before.split('\n').length
  const column = error.at - before.lastIndexOf('\n')
  return `Line ${line}, column ${column}: ${error.message}`
}

// ---- Reading the text ----

interface Token {
  type: 'word' | 'name' | 'text' | 'number' | 'mark'
  value: string
  number: number
  at: number
}

const isSpace = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r'
const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9'
const isLetter = (c: string | undefined) => c !== undefined && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_')
const isWordPart = (c: string | undefined) => isLetter(c) || isDigit(c) || c === '.' || c === '-'

function scan(text: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (isSpace(c)) {
      i++
      continue
    }
    const at = i
    if (c === "'" || c === '"') {
      // A quote inside is written twice, as in SQL.
      let value = ''
      i++
      for (;;) {
        if (i >= text.length) throw new ExpressionError(c === "'" ? 'This text has no closing quote.' : 'This column name has no closing quote.', at)
        if (text[i] === c) {
          if (text[i + 1] === c) {
            value += c
            i += 2
            continue
          }
          i++
          break
        }
        value += text[i]
        i++
      }
      tokens.push({ type: c === "'" ? 'text' : 'name', value, number: 0, at })
      continue
    }
    if (isDigit(c) || (c === '.' && isDigit(text[i + 1]))) {
      while (isDigit(text[i])) i++
      if (text[i] === '.' && isDigit(text[i + 1])) {
        i++
        while (isDigit(text[i])) i++
      }
      if ((text[i] === 'e' || text[i] === 'E') && (isDigit(text[i + 1]) || ((text[i + 1] === '+' || text[i + 1] === '-') && isDigit(text[i + 2])))) {
        i += 2
        while (isDigit(text[i])) i++
      }
      const value = text.slice(at, i)
      tokens.push({ type: 'number', value, number: Number(value), at })
      continue
    }
    if (isLetter(c)) {
      while (isWordPart(text[i])) i++
      tokens.push({ type: 'word', value: text.slice(at, i), number: 0, at })
      continue
    }
    const mark = MARKS.find((entry) => text.startsWith(entry, i))
    if (!mark) throw new ExpressionError(`I cannot read "${c}" here.`, at)
    tokens.push({ type: 'mark', value: mark, number: 0, at })
    i += mark.length
  }
  return tokens
}

// Where each part of a parsed model was written, so a later check can name the place.
const spots = new WeakMap<object, number>()

/** Where a part of a parsed model was written in its text; -1 for a part made by the form. */
export function writtenAt(part: object): number {
  return spots.get(part) ?? -1
}

/** Reads an expression; throws an `ExpressionError` that names the place and what was expected. */
export function parseExpression(text: string): Model {
  if (text.length > MAX_LENGTH) throw new ExpressionError(`An expression has at most ${MAX_LENGTH.toLocaleString('en-US')} characters.`)
  const tokens = scan(text)
  let i = 0
  const end = text.length
  const here = () => tokens[i]?.at ?? end
  const fail = (message: string): never => {
    throw new ExpressionError(message, here())
  }
  const isWord = (word: string) => tokens[i]?.type === 'word' && tokens[i]!.value.toLowerCase() === word
  const word = (w: string) => (isWord(w) ? (i++, true) : false)
  const mark = (m: string) => (tokens[i]?.type === 'mark' && tokens[i]!.value === m ? (i++, true) : false)
  const shown = (token: Token | undefined) => (token ? (token.type === 'text' ? `'${token.value}'` : token.value) : 'the end')

  // A column by its bare name or its name in double quotes.
  function column(after: string): string {
    const token = tokens[i]
    if (token?.type === 'name') return (i++, token.value)
    if (token?.type === 'word' && !KEYWORDS.has(token.value.toLowerCase())) return (i++, token.value)
    if (token?.type === 'text') fail(`A column name goes without single quotes, or in double quotes: "${token.value}".`)
    return fail(`${after} comes a column, not ${shown(token)}.`)
  }

  function operand(): Item {
    const at = here()
    const negate = mark('-')
    const token = tokens[i]
    if (token?.type === 'word' && tokens[i + 1]?.type === 'mark' && tokens[i + 1]!.value === '(') {
      const name = token.value.toLowerCase()
      const summary = SUMMARIES.find((entry) => entry === name)
      const change = CHANGES.find((entry) => entry === name)
      if (!summary && !change) fail(`There is no function "${token.value}". There are abs, round, sqrt, log10 and log2, and the summaries count, sum, mean, median, min, max and distinct.`)
      i += 2
      if (summary) {
        if (negate) throw new ExpressionError(`A minus sign does not go before ${summary}.`, at)
        const field = mark(')') ? null : column(`Inside ${summary}(...)`)
        if (field !== null && !mark(')')) fail(`Close the bracket: ${summary}(${field}).`)
        const item: Item = { kind: 'summary', summary, field }
        spots.set(item, at)
        return item
      }
      const field = column(`Inside ${name}(...)`)
      if (!mark(')')) fail(`Close the bracket: ${name}(${field}).`)
      const item: Item = { kind: 'column', field, change: change!, negate }
      spots.set(item, at)
      return item
    }
    if (negate) fail('A minus sign goes before a function, for example -log10(padj).')
    const item: Item = { kind: 'column', field: column('Here'), change: null, negate: false }
    spots.set(item, at)
    return item
  }

  const compareAhead = () => {
    const token = tokens[i]
    if (token?.type === 'mark') return ['=', '!=', '<', '<=', '>', '>='].includes(token.value)
    return ['contains', 'starts', 'ends', 'in', 'not', 'is'].some((entry) => isWord(entry))
  }

  function value(after: string): Value {
    const token = tokens[i]
    if (token?.type === 'mark' && token.value === '-' && tokens[i + 1]?.type === 'number') {
      i += 2
      return -tokens[i - 1]!.number
    }
    if (token?.type === 'number') return (i++, token.number)
    if (token?.type === 'text') return (i++, token.value)
    if (token?.type === 'word' || token?.type === 'name') fail(`Text goes in single quotes: '${token.value}'.`)
    return fail(`${after} comes a value, not ${shown(token)}.`)
  }

  function condition(left: Item): Condition {
    const at = spots.get(left) ?? here()
    if (left.kind !== 'column' || (left.change !== null && left.change !== 'abs') || left.negate) throw new ExpressionError('A condition compares a column, or abs of a column.', at)
    const found: Condition = { field: left.field, abs: left.change === 'abs', op: '=', value: null, unit: null }
    spots.set(found, at)
    const token = tokens[i]
    if (token?.type === 'mark' && ['=', '!=', '<', '<=', '>', '>='].includes(token.value)) {
      found.op = token.value as Compare
      i++
    } else if (word('contains')) found.op = 'contains'
    else if (word('starts')) {
      if (!word('with')) fail('Write "starts with".')
      found.op = 'starts with'
    } else if (word('ends')) {
      if (!word('with')) fail('Write "ends with".')
      found.op = 'ends with'
    } else if (word('not')) {
      if (!word('in')) fail('Write "not in".')
      found.op = 'not in'
    } else if (word('in')) found.op = 'in'
    else if (word('is')) {
      const not = word('not')
      if (!word('empty')) fail('Write "is empty" or "is not empty".')
      found.op = not ? 'is not empty' : 'is empty'
      return found
    } else fail(`After ${left.field} comes a comparison, for example =, <, contains or in.`)
    if (isList(found.op)) {
      if (!mark('(')) fail(`After "${found.op}" comes a list in brackets, for example ('Running', 'Queued').`)
      const list: Value[] = []
      do list.push(value('In the list'))
      while (mark(','))
      if (!mark(')')) fail('Close the list with ")".')
      found.value = list
      return found
    }
    found.value = value(`After "${found.op}"`)
    const next = tokens[i]
    if (typeof found.value === 'number' && next?.type === 'word' && !['and', 'or', 'from', 'group', 'order', 'limit'].includes(next.value.toLowerCase())) {
      const unit = (Object.keys(UNITS) as Unit[]).find((entry) => entry.toLowerCase() === next.value.toLowerCase())
      if (!unit) fail('A size is written as a number and a unit: B, KiB, MiB, GiB or TiB.')
      found.unit = unit!
      i++
    }
    return found
  }

  function conditions(first?: Item): Condition[] {
    const list = [condition(first ?? operand())]
    while (word('and')) list.push(condition(operand()))
    if (isWord('or')) fail('Use "and" between conditions, or "in (...)" for several values.')
    return list
  }

  const model: Model = { items: null, short: false, from: '', where: [], group: null, order: null, limit: null }
  if (word('select')) {
    if (!mark('*')) {
      model.items = []
      do {
        const first = operand()
        model.items.push(compareAhead() ? (() => {
          const item: Item = { kind: 'match', conditions: conditions(first) }
          spots.set(item, spots.get(first) ?? here())
          return item
        })() : first)
      } while (mark(','))
    }
  } else {
    const first = tokens[0]
    if (!(first?.type === 'word' && SUMMARIES.some((entry) => entry === first.value.toLowerCase()))) fail('Start with "select". For one value you can also start with count, sum, mean, median, min, max or distinct.')
    model.items = [operand()]
    model.short = true
  }
  if (!word('from')) fail('Say where the rows come from: from runs, or from a folder or file in single quotes.')
  const source = tokens[i]
  if (source?.type === 'text') model.from = (i++, source.value)
  else if (source?.type === 'word' && !KEYWORDS.has(source.value.toLowerCase())) model.from = (i++, source.value.toLowerCase())
  else fail('After "from" comes a source such as runs, or a folder or file in single quotes.')
  spots.set(model, source!.at)
  if (word('where')) model.where = conditions()
  if (word('group')) {
    if (!word('by')) fail('Write "group by".')
    model.group = column('After "group by"')
  }
  if (word('order')) {
    if (!word('by')) fail('Write "order by".')
    model.order = { item: operand(), descending: false }
    if (word('desc')) model.order.descending = true
    else word('asc')
  }
  if (word('limit')) {
    const token = tokens[i]
    if (token?.type !== 'number' || !Number.isSafeInteger(token.number) || token.number < 1) fail('After "limit" comes a whole number, for example limit 10.')
    model.limit = tokens[i++]!.number
  }
  if (i < tokens.length) fail(`I did not expect ${shown(tokens[i])} here.`)
  return model
}

// ---- Writing the text ----

/** A column name as it is typed: bare where it can be, else in double quotes. */
export function columnText(field: string): string {
  let bare = isLetter(field[0]) && !KEYWORDS.has(field.toLowerCase())
  for (const c of field) if (!isWordPart(c)) bare = false
  return bare ? field : `"${field.replaceAll('"', '""')}"`
}

const valueText = (value: Value) => (typeof value === 'number' ? String(value) : `'${value.replaceAll("'", "''")}'`)

export function conditionText(condition: Condition): string {
  const left = condition.abs ? `abs(${columnText(condition.field)})` : columnText(condition.field)
  if (isBare(condition.op)) return `${left} ${condition.op}`
  const right = Array.isArray(condition.value) ? `(${condition.value.map(valueText).join(', ')})` : valueText(condition.value ?? '')
  return `${left} ${condition.op} ${right}${condition.unit && typeof condition.value === 'number' ? ` ${condition.unit}` : ''}`
}

export function itemText(item: Item): string {
  if (item.kind === 'match') return item.conditions.map(conditionText).join(' and ')
  if (item.kind === 'summary') return `${item.summary}(${item.field === null ? '' : columnText(item.field)})`
  return item.change ? `${item.negate ? '-' : ''}${item.change}(${columnText(item.field)})` : columnText(item.field)
}

/** A source name as it is typed: a known name bare, a path in single quotes. */
export function sourceText(from: string): string {
  return isLetter(from[0]) && [...from].every(isWordPart) && !KEYWORDS.has(from) && from === from.toLowerCase() ? from : valueText(from)
}

export function printExpression(model: Model): string {
  const tail = [
    model.where.length ? `\nwhere ${model.where.map(conditionText).join('\n  and ')}` : '',
    model.group !== null ? `\ngroup by ${columnText(model.group)}` : '',
    model.order ? `\norder by ${itemText(model.order.item)}${model.order.descending ? ' desc' : ''}` : '',
    model.limit !== null ? `\nlimit ${model.limit}` : '',
  ].join('')
  if (model.short && model.items?.length === 1) return `${itemText(model.items[0]!)} from ${sourceText(model.from)}${tail}`
  return `select ${model.items ? model.items.map(itemText).join(', ') : '*'}\nfrom ${sourceText(model.from)}${tail}`
}

// ---- Checking against the columns of a source ----

const typeWord = (type: FieldType | undefined) => (isNumeric(type) ? 'numbers' : type === 'date' ? 'dates' : 'text')

/** The model with each value in the form its column holds; throws where a column or comparison does not fit. */
export function checkModel(model: Model, fields: Fields, sourceName: string): Model {
  const names = Object.keys(fields)
  const numbers = names.filter((name) => isNumeric(fields[name]))
  const place = (part: object) => spots.get(part) ?? -1
  const known = (field: string, part: object) => {
    if (!fields[field]) throw new ExpressionError(`"${field}" is not a column of ${sourceName}. It has: ${names.join(', ')}.`, place(part))
  }
  const fixCondition = (condition: Condition): Condition => {
    known(condition.field, condition)
    const type = fields[condition.field]
    const numeric = isNumeric(type)
    if (condition.abs && !numeric) throw new ExpressionError(`abs needs a column with numbers. "${condition.field}" holds ${typeWord(type)}.`, place(condition))
    const allowed = numeric || type === 'date' ? NUMBER_COMPARES : TEXT_COMPARES
    if (!allowed.includes(condition.op)) throw new ExpressionError(`"${condition.field}" holds ${typeWord(type)}. Use one of: ${allowed.join(', ')}.`, place(condition))
    if (isBare(condition.op)) return { ...condition, value: null, unit: null }
    if (Array.isArray(condition.value) && !condition.value.length) throw new ExpressionError('The list needs at least one value. Separate several with commas.', place(condition))
    if (condition.unit && type !== 'bytes') throw new ExpressionError(`Only a size takes a unit such as GiB. "${condition.field}" holds ${typeWord(type)}.`, place(condition))
    const fix = (value: Value): Value => {
      if (!numeric) return String(value)
      const number = typeof value === 'number' ? value : value.trim() === '' ? NaN : Number(value)
      if (!Number.isFinite(number)) throw new ExpressionError(`"${condition.field}" holds numbers. Compare it with a number.`, place(condition))
      return number
    }
    const fixed = Array.isArray(condition.value) ? condition.value.map(fix) : fix(condition.value ?? '')
    return { ...condition, value: fixed, unit: numeric && type === 'bytes' && condition.unit ? condition.unit : null }
  }
  const fixItem = (item: Item): Item => {
    if (item.kind === 'match') return { kind: 'match', conditions: item.conditions.map(fixCondition) }
    if (item.kind === 'summary') {
      if (item.summary === 'count') {
        if (item.field !== null) known(item.field, item)
        return item
      }
      if (item.field === null) {
        const example = item.summary === 'distinct' ? names[0] : numbers[0]
        throw new ExpressionError(example ? `${item.summary} needs a column, for example ${item.summary}(${columnText(example)}).` : `${item.summary} needs a column with numbers, and this source has none. Count its rows instead: count().`, place(item))
      }
      known(item.field, item)
      const type = fields[item.field]
      const fits = item.summary === 'distinct' || isNumeric(type) || ((item.summary === 'min' || item.summary === 'max') && type === 'date')
      if (!fits) throw new ExpressionError(`${item.summary} needs a column with numbers. "${item.field}" holds ${typeWord(type)}. Columns with numbers: ${numbers.join(', ') || 'none'}.`, place(item))
      return item
    }
    known(item.field, item)
    if (item.change && !isNumeric(fields[item.field])) throw new ExpressionError(`${item.change} needs a column with numbers. "${item.field}" holds ${typeWord(fields[item.field])}.`, place(item))
    return item
  }
  const items = model.items ? model.items.map(fixItem) : null
  const summaries = (items ?? []).filter((item) => item.kind === 'summary').length
  if (model.group !== null) {
    known(model.group, model)
    if (!items) throw new ExpressionError(`With "group by", name the columns: select ${columnText(model.group)}, count() from ${sourceText(model.from)} group by ${columnText(model.group)}.`)
    for (const item of items) {
      const plain = item.kind === 'column' && !item.change && item.field === model.group
      if (item.kind !== 'summary' && !plain) throw new ExpressionError(`With "group by ${model.group}", every column is ${model.group} itself or a summary such as count() or sum(column).`, place(item))
    }
  } else if (summaries && summaries !== items!.length) {
    throw new ExpressionError('A summary such as count() cannot stand next to a plain column. Add "group by" with that column.', place(items!.find((item) => item.kind !== 'summary')!))
  }
  let order = model.order
  if (order) {
    const text = itemText(order.item)
    const chosen = (items ?? []).find((item) => itemText(item) === text)
    if (model.group !== null || summaries) {
      if (!chosen) throw new ExpressionError('With summaries, "order by" takes one of the columns after "select".', place(order.item))
    } else if (order.item.kind !== 'column') {
      throw new ExpressionError('"order by" takes a column.', place(order.item))
    }
    order = { item: chosen ?? fixItem(order.item), descending: order.descending }
  }
  if (model.short && (items?.length !== 1 || summaries !== 1 || model.group !== null)) throw new ExpressionError('The short form is for one value, for example count() from runs. Otherwise start with "select".')
  return { ...model, items, where: model.where.map(fixCondition), order }
}

/** The columns of a result: the text of each item, and what it holds. */
export function resultColumns(model: Model, fields: Fields): Array<{ name: string; type: FieldType | 'yes' }> {
  if (!model.items) return Object.keys(fields).map((name) => ({ name, type: fields[name]! }))
  return model.items.map((item) => ({
    name: itemText(item),
    type: item.kind === 'match' ? 'yes' : item.kind === 'summary' ? (item.summary === 'count' || item.summary === 'distinct' ? 'number' : fields[item.field ?? '']!) : item.change ? 'number' : fields[item.field]!,
  }))
}

// ---- Working out a result ----

export interface Result {
  columns: Array<{ name: string; type: FieldType | 'yes' }>
  rows: Array<Array<Value | boolean | null>>
  /** The source row behind each result row, where there is one (no summary, no group). */
  sources: Row[] | null
  /** Result rows before the limit. */
  count: number
  /** Source rows that meet the conditions. */
  matched: number
  /** Source rows read. */
  total: number
}

const lower = (value: Value) => String(value).toLowerCase()

/** Whether a row meets one condition; text compares without regard to case, an empty value meets only "is empty". */
export function meets(row: Row, condition: Condition): boolean {
  let found = row[condition.field] ?? null
  if (isBare(condition.op)) return (found === null || found === '') === (condition.op === 'is empty')
  if (found === null || found === '') return false
  const list = Array.isArray(condition.value) ? condition.value : null
  const first = list ? list[0] : (condition.value as Value | null)
  if (typeof first === 'number' && typeof found === 'number') {
    const scale = condition.unit ? UNITS[condition.unit] : 1
    if (condition.abs) found = Math.abs(found)
    if (list) return list.some((entry) => found === (entry as number) * scale) === (condition.op === 'in')
    return compare(found, (first as number) * scale, condition.op)
  }
  if (typeof first === 'number') return false
  const text = lower(found)
  if (list) return list.some((entry) => lower(entry) === text) === (condition.op === 'in')
  const wanted = lower(first ?? '')
  if (condition.op === 'contains') return text.includes(wanted)
  if (condition.op === 'starts with') return text.startsWith(wanted)
  if (condition.op === 'ends with') return text.endsWith(wanted)
  return compare(text, wanted, condition.op)
}

function compare<T extends string | number>(left: T, right: T, op: Compare): boolean {
  if (op === '=') return left === right
  if (op === '!=') return left !== right
  if (op === '<') return left < right
  if (op === '<=') return left <= right
  if (op === '>') return left > right
  return left >= right
}

function columnValue(row: Row, item: Extract<Item, { kind: 'column' }>): Value | null {
  const found = row[item.field] ?? null
  if (!item.change || found === null) return found
  if (typeof found !== 'number') return null
  const changed = Math[item.change](found)
  if (!Number.isFinite(changed)) return null
  return item.negate ? -changed : changed
}

function itemValue(row: Row, item: Item): Value | boolean | null {
  if (item.kind === 'match') return item.conditions.every((condition) => meets(row, condition))
  if (item.kind === 'summary') return null
  return columnValue(row, item)
}

function summarize(rows: Row[], item: Extract<Item, { kind: 'summary' }>): Value | null {
  const field = item.field
  if (item.summary === 'count') return field === null ? rows.length : rows.filter((row) => row[field] !== null && row[field] !== undefined && row[field] !== '').length
  const values = rows.map((row) => row[field ?? ''] ?? null).filter((entry): entry is Value => entry !== null && entry !== '')
  if (item.summary === 'distinct') return new Set(values.map(String)).size
  if (item.summary === 'min' || item.summary === 'max') {
    if (!values.length) return null
    return values.reduce((best, entry) => ((item.summary === 'min' ? entry < best : entry > best) ? entry : best))
  }
  const numbers = values.filter((entry): entry is number => typeof entry === 'number')
  if (item.summary === 'sum') return numbers.reduce((total, entry) => total + entry, 0)
  if (!numbers.length) return null
  if (item.summary === 'mean') return numbers.reduce((total, entry) => total + entry, 0) / numbers.length
  const sorted = [...numbers].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/** Orders two values: numbers by size, text without regard to case; an empty value always last. */
export function orderValues(left: Value | boolean | null, right: Value | boolean | null, descending: boolean): number {
  if (left === null || right === null) return left === null ? (right === null ? 0 : 1) : -1
  const a = typeof left === 'string' ? left.toLowerCase() : Number(left)
  const b = typeof right === 'string' ? right.toLowerCase() : Number(right)
  if (a === b || typeof a !== typeof b) return 0
  return (a < b ? -1 : 1) * (descending ? -1 : 1)
}

/** Works out a checked model over the rows of its source. */
export function evaluate(model: Model, rows: Row[], fields: Fields): Result {
  const hit = model.where.length ? rows.filter((row) => model.where.every((condition) => meets(row, condition))) : rows
  const columns = resultColumns(model, fields)
  const items: Item[] = model.items ?? Object.keys(fields).map((field) => ({ kind: 'column', field, change: null, negate: false }))
  let out: Array<Array<Value | boolean | null>>
  let sources: Row[] | null = null
  if (model.group !== null) {
    const group = model.group
    const groups = new Map<string, Row[]>()
    for (const row of hit) {
      const key = row[group] === null || row[group] === undefined ? '\u0000' : `${typeof row[group]}:${row[group]}`
      groups.set(key, [...(groups.get(key) ?? []), row])
    }
    out = [...groups.values()].map((members) => items.map((item) => (item.kind === 'summary' ? summarize(members, item) : (members[0]![group] ?? null))))
  } else if (items.some((item) => item.kind === 'summary')) {
    out = [items.map((item) => summarize(hit, item as Extract<Item, { kind: 'summary' }>))]
  } else {
    sources = hit
    out = hit.map((row) => items.map((item) => itemValue(row, item)))
  }
  if (model.order) {
    const order = model.order
    const at = columns.findIndex((column) => column.name === itemText(order.item))
    const keys = out.map((row, index) => (at >= 0 ? row[at]! : itemValue(sources![index]!, order.item)))
    const places = out.map((_, index) => index)
    places.sort((a, b) => orderValues(keys[a]!, keys[b]!, order.descending) || a - b)
    out = places.map((index) => out[index]!)
    if (sources) sources = places.map((index) => sources![index]!)
  }
  const count = out.length
  if (model.limit !== null && count > model.limit) {
    out = out.slice(0, model.limit)
    if (sources) sources = sources.slice(0, model.limit)
  }
  return { columns, rows: out, sources, count, matched: hit.length, total: rows.length }
}

// ---- Saying what it shows ----

/** How a source is named to a person: its label, the word for each column, and its rows. */
export interface Naming {
  /** "Runs in Plant genomics", "Rows of results.tsv in plant-results/deseq2/". */
  label: string
  /** "duration" for minutes; a column of a file keeps its name with spaces for underscores. */
  word: (field: string) => string
  /** "run" and "runs". */
  unit: [string, string]
}

export const SUMMARY_WORDS: Record<Summary, string> = {
  count: 'How many',
  sum: 'Total',
  mean: 'Mean',
  median: 'Median',
  min: 'Smallest',
  max: 'Largest',
  distinct: 'How many different',
}

const OP_WORDS: Record<Compare, string> = {
  '=': 'is',
  '!=': 'is not',
  '<': 'is below',
  '<=': 'is at most',
  '>': 'is above',
  '>=': 'is at least',
  contains: 'contains',
  'starts with': 'starts with',
  'ends with': 'ends with',
  in: 'is',
  'not in': 'is neither',
  'is empty': 'is empty',
  'is not empty': 'is not empty',
}

const startCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const lowerStart = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

function valueWords(value: Value | Value[] | null, unit: Unit | null, joiner: string): string {
  const one = (entry: Value) => (typeof entry === 'number' ? `${entry}${unit ? ` ${unit}` : ''}` : entry)
  if (!Array.isArray(value)) return one(value ?? '')
  return value.length < 3 ? value.map(one).join(` ${joiner} `) : `${value.slice(0, -1).map(one).join(', ')} ${joiner} ${one(value.at(-1)!)}`
}

/** One condition in words: "whose state is Running or Queued", "whose padj is below 0.05". */
export function conditionWords(condition: Condition, naming: Naming): string {
  const field = condition.abs ? `absolute ${naming.word(condition.field)}` : naming.word(condition.field)
  const joiner = condition.op === 'not in' ? 'nor' : 'or'
  const tail = isBare(condition.op) ? '' : ` ${valueWords(condition.value, condition.unit, joiner)}`
  return `whose ${field} ${OP_WORDS[condition.op]}${tail}`
}

/** A column or summary in words: "duration", "-log10 of padj", "number of runs". */
export function itemWords(item: Item, naming: Naming): string {
  if (item.kind === 'match') return `whether ${item.conditions.map((condition) => conditionWords(condition, naming).replace(/^whose /, '')).join(' and ')}`
  if (item.kind === 'summary') {
    if (item.summary === 'count') return item.field === null ? `number of ${naming.unit[1]}` : `number of ${naming.unit[1]} with a ${naming.word(item.field)}`
    if (item.summary === 'distinct') return `number of different ${naming.word(item.field ?? '')} values`
    return `${SUMMARY_WORDS[item.summary].toLowerCase()} ${naming.word(item.field ?? '')}`
  }
  return item.change ? `${item.negate ? '-' : ''}${item.change} of ${naming.word(item.field)}` : naming.word(item.field)
}

/** The conditions after "where" in words, joined by "and". */
export function whereWords(model: Model, naming: Naming): string {
  return model.where.map((condition) => conditionWords(condition, naming)).join(' and ')
}

/** "by end time, newest first" and the like. */
export function orderWords(model: Model, naming: Naming, fields: Fields): string {
  if (!model.order) return ''
  const item = model.order.item
  const date = item.kind === 'column' && !item.change && fields[item.field] === 'date'
  const way = date ? (model.order.descending ? 'newest first' : 'oldest first') : model.order.descending ? 'largest first' : 'smallest first'
  return `by ${itemWords(item, naming)}, ${way}`
}

/** One plain sentence that says what a Number, Table or List shows; it is also the title of a window without one. */
export function describe(model: Model, kind: string, naming: Naming, fields: Fields): string {
  const source = lowerStart(naming.label)
  const where = whereWords(model, naming)
  const tail = where ? ` ${where}` : ''
  if (kind === 'number' && model.items?.length === 1 && model.items[0]!.kind === 'summary') {
    const item = model.items[0]!
    if (item.summary === 'count') return `${item.field === null ? 'Number' : `Number with a ${naming.word(item.field)}`} of ${source}${tail}`
    if (item.summary === 'distinct') return `Number of different ${naming.word(item.field ?? '')} values among ${source}${tail}`
    return `${SUMMARY_WORDS[item.summary]} ${naming.word(item.field ?? '')} of ${source}${tail}`
  }
  const parts = [
    model.items ? `${startCase(model.items.map((item) => itemWords(item, naming)).join(', '))} of ${source}` : startCase(source),
  ]
  if (model.group !== null) parts[0] += ` per ${naming.word(model.group)}`
  parts[0] += tail
  const order = orderWords(model, naming, fields)
  if (order) parts.push(order)
  if (model.limit !== null) parts.push(`at most ${model.limit.toLocaleString('en-US')}`)
  return parts.join(', ')
}
