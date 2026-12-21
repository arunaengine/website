// A small read-only SQL: one table, WHERE with AND and OR, GROUP BY, ORDER BY and LIMIT.
// It answers the example queries of the portal; anything else is refused in plain words.
export type Cell = string | number | boolean | null
export interface Column {
  name: string
  type: 'Int64' | 'Float64' | 'Utf8' | 'Boolean' | 'Date32'
}
export interface Relation {
  columns: Column[]
  rows: Array<Record<string, Cell>>
}

const TOKEN = /\s*(?:('(?:[^']|'')*')|("(?:[^"]|"")*")|(\d+(?:\.\d+)?)|([a-z_][\w]*)|(<=|>=|<>|!=|[=<>(),*.;-]))/iy
const AGGREGATES = ['count', 'sum', 'avg', 'min', 'max']

interface Term {
  column: string | null
  aggregate: string | null
  alias: string
}

/** Runs one SELECT over the named relations; throws with the reason when it cannot. */
export function runSelect(sql: string, tables: Record<string, Relation>): Relation {
  const parser = new Parser(sql)
  parser.expect('select')
  const star = parser.take('*')
  const terms: Term[] = []
  if (!star) do terms.push(parser.term())
  while (parser.take(','))
  parser.expect('from')
  const name = parser.name()
  const source = tables[name] ?? Object.entries(tables).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]
  if (!source) throw new Error(`table '${name}' not found`)
  const check = (column: string) => source.columns.find((entry) => entry.name.toLowerCase() === column.toLowerCase())?.name ?? fail(`No field named ${column}.`)
  const test = parser.take('where') ? parser.either(check) : () => true
  const groups: string[] = []
  if (parser.take('group')) {
    parser.expect('by')
    do groups.push(check(parser.name()))
    while (parser.take(','))
  }
  const order: Array<{ column: string; down: boolean }> = []
  if (parser.take('order')) {
    parser.expect('by')
    do order.push({ column: parser.orderKey(), down: parser.take('desc') || (parser.take('asc') && false) })
    while (parser.take(','))
  }
  const limit = parser.take('limit') ? parser.count() : Infinity
  parser.end()

  const kept = source.rows.filter(test)
  const wanted = star ? source.columns.map((column) => ({ column: column.name, aggregate: null, alias: column.name })) : terms.map((term) => ({ ...term, column: term.column && check(term.column) }))
  const plain = wanted.find((term) => !term.aggregate && !groups.includes(term.column!))
  const grouped = groups.length > 0 || wanted.some((term) => term.aggregate)
  if (grouped && plain) throw new Error(`Column ${plain.column} must be in GROUP BY or inside an aggregate.`)
  const parts = grouped ? partition(kept, groups) : kept.map((row) => [row])
  const rows = parts.map((part) => Object.fromEntries(wanted.map((term) => [term.alias, term.aggregate ? aggregate(term, part) : (part[0]?.[term.column!] ?? null)])))
  const columns = wanted.map((term): Column => ({ name: term.alias, type: typeOf(term, source.columns) }))
  for (const { column, down } of [...order].reverse()) {
    const key = columns.find((entry) => entry.name.toLowerCase() === column.toLowerCase())?.name ?? fail(`No field named ${column}.`)
    rows.sort((left, right) => compare(left[key]!, right[key]!) * (down ? -1 : 1))
  }
  return { columns, rows: rows.slice(0, limit) }
}

function fail(message: string): never {
  throw new Error(message)
}

function partition(rows: Relation['rows'], groups: string[]): Relation['rows'][] {
  if (!groups.length) return [rows]
  const parts = new Map<string, Relation['rows']>()
  for (const row of rows) {
    const key = JSON.stringify(groups.map((group) => row[group]))
    parts.set(key, [...(parts.get(key) ?? []), row])
  }
  return [...parts.values()]
}

function aggregate(term: { column: string | null; aggregate: string | null }, rows: Relation['rows']): Cell {
  if (!term.column) return rows.length
  const values = rows.map((row) => row[term.column!]!).filter((value) => value !== null)
  if (term.aggregate === 'count') return values.length
  if (!values.length) return null
  if (term.aggregate === 'min' || term.aggregate === 'max') return values.sort(compare).at(term.aggregate === 'min' ? 0 : -1)!
  const sum = values.reduce<number>((total, value) => total + Number(value), 0)
  return term.aggregate === 'sum' ? sum : sum / values.length
}

function typeOf(term: { column: string | null; aggregate: string | null }, columns: Column[]): Column['type'] {
  if (term.aggregate === 'count') return 'Int64'
  if (term.aggregate === 'avg') return 'Float64'
  return columns.find((column) => column.name === term.column)?.type ?? 'Utf8'
}

function compare(left: Cell, right: Cell): number {
  if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1
  return typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right))
}

type Test = (row: Record<string, Cell>) => boolean

class Parser {
  private readonly tokens: string[] = []
  private at = 0

  constructor(sql: string) {
    TOKEN.lastIndex = 0
    const text = sql.trim()
    while (TOKEN.lastIndex < text.length) {
      const from = TOKEN.lastIndex
      const match = TOKEN.exec(text) ?? fail(`The simulated node cannot read the query at "${text.slice(from, from + 12)}".`)
      this.tokens.push(match[0].trim())
    }
  }

  take(word: string): boolean {
    if (this.tokens[this.at]?.toLowerCase() !== word) return false
    this.at++
    return true
  }

  expect(word: string) {
    if (!this.take(word)) fail(`Expected ${word.toUpperCase()}, found ${this.tokens[this.at] ?? 'the end of the query'}. The simulated node answers one SELECT over one table.`)
  }

  end() {
    this.take(';')
    if (this.at < this.tokens.length) fail(`The simulated node does not answer ${this.tokens[this.at]!.toUpperCase()}.`)
  }

  name(): string {
    const token = this.tokens[this.at++] ?? fail('The query ends too early.')
    if (/^"/.test(token)) return token.slice(1, -1).replace(/""/g, '"')
    return /^[a-z_]/i.test(token) ? token : fail(`Expected a name, found ${token}.`)
  }

  count(): number {
    const token = this.tokens[this.at++] ?? ''
    return /^\d+$/.test(token) ? Number(token) : fail('LIMIT needs a number.')
  }

  /** `column`, `count(*)` or `avg(column)`, with an optional alias. */
  term(): Term {
    const word = this.name()
    const call = AGGREGATES.includes(word.toLowerCase()) && this.take('(')
    const column = call ? (this.take('*') ? null : this.name()) : word
    if (call) this.expect(')')
    const alias = this.take('as') ? this.name() : call ? `${word.toLowerCase()}(${column ?? '*'})` : word
    return { column, aggregate: call ? word.toLowerCase() : null, alias }
  }

  /** What ORDER BY names: an output column or an aggregate as it was written. */
  orderKey(): string {
    const { column, aggregate: call } = this.term()
    return call ? `${call}(${column ?? '*'})` : column!
  }

  either(check: (column: string) => string): Test {
    const parts = [this.all(check)]
    while (this.take('or')) parts.push(this.all(check))
    return (row) => parts.some((part) => part(row))
  }

  private all(check: (column: string) => string): Test {
    const parts = [this.comparison(check)]
    while (this.take('and')) parts.push(this.comparison(check))
    return (row) => parts.every((part) => part(row))
  }

  private comparison(check: (column: string) => string): Test {
    if (this.take('(')) {
      const inner = this.either(check)
      this.expect(')')
      return inner
    }
    const column = check(this.name())
    if (this.take('is')) {
      const not = this.take('not')
      this.expect('null')
      return (row) => (row[column] === null) !== not
    }
    const operator = this.tokens[this.at++] ?? ''
    if (!['=', '!=', '<>', '<', '<=', '>', '>='].includes(operator)) fail(`The simulated node does not answer ${operator.toUpperCase() || 'an unfinished WHERE'}.`)
    const value = this.literal()
    return (row) => {
      if (row[column] === null) return false
      const order = compare(row[column]!, value)
      if (operator === '=') return order === 0
      if (operator === '!=' || operator === '<>') return order !== 0
      return operator.startsWith('<') ? order < 0 || (operator === '<=' && order === 0) : order > 0 || (operator === '>=' && order === 0)
    }
  }

  private literal(): Cell {
    const negative = this.take('-')
    const token = this.tokens[this.at++] ?? fail('The query ends too early.')
    if (/^'/.test(token)) return token.slice(1, -1).replace(/''/g, "'")
    if (/^\d/.test(token)) return Number(token) * (negative ? -1 : 1)
    if (/^(true|false)$/i.test(token)) return token.toLowerCase() === 'true'
    return fail(`Expected a value, found ${token}.`)
  }
}
