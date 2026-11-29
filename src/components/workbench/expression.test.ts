import { describe, expect, it } from 'vitest'
import {
  CHANGES,
  ExpressionError,
  MAX_LENGTH,
  SUMMARIES,
  UNITS,
  checkModel,
  describe as sentence,
  errorText,
  evaluate,
  parseExpression,
  printExpression,
  type Compare,
  type Condition,
  type Fields,
  type Item,
  type Model,
  type Row,
  type Unit,
  type Value,
} from './expression'
import { newCondition, retarget, withColumns, withCompare, withCondition, withLimit, withOrder, withSource, withSummary, withValue } from './edits'

// A small seeded generator, so every run checks the same cases.
function seeded(seed: number) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (n: number) => Math.floor(next() * n)
  const pick = <T>(list: readonly T[]): T => list[int(list.length)]!
  return { next, int, pick, chance: (p: number) => next() < p }
}
type Random = ReturnType<typeof seeded>

const caught = (run: () => unknown): ExpressionError => {
  try {
    run()
  } catch (error) {
    if (error instanceof ExpressionError) return error
    throw error
  }
  throw new Error('expected an ExpressionError')
}

describe('reading an expression', () => {
  it('reads the short form, conditions, order and limit', () => {
    const model = parseExpression("count() from runs\nwhere state = 'Failed'")
    expect(model).toEqual({ items: [{ kind: 'summary', summary: 'count', field: null }], short: true, from: 'runs', where: [{ field: 'state', abs: false, op: '=', value: 'Failed', unit: null }], group: null, order: null, limit: null })
    const table = parseExpression("select gene_id, -log10(padj)\nfrom 'plant-results/deseq2/results.tsv'\nwhere abs(log2FoldChange) >= 1 and size > 1.5 GiB\norder by padj desc\nlimit 10")
    expect(table.from).toBe('plant-results/deseq2/results.tsv')
    expect(table.items![1]).toEqual({ kind: 'column', field: 'padj', change: 'log10', negate: true })
    expect(table.where[1]).toEqual({ field: 'size', abs: false, op: '>', value: 1.5, unit: 'GiB' })
    expect(table.order).toEqual({ item: { kind: 'column', field: 'padj', change: null, negate: false }, descending: true })
    expect(table.limit).toBe(10)
  })

  it('reads the default layout of the Desk as it is stored', () => {
    expect(parseExpression("select *\nfrom runs\nwhere state in ('Running', 'Queued')").where[0]!.value).toEqual(['Running', 'Queued'])
    expect(parseExpression("select *\nfrom runs\nwhere state = 'Completed'\norder by ended desc\nlimit 5").limit).toBe(5)
  })

  it('names the line, the column and what was expected', () => {
    const text = "count() from runs\nwhere state ="
    expect(errorText(caught(() => parseExpression(text)), text)).toBe('Line 2, column 14: After "=" comes a value, not the end.')
    const quoted = "select * from runs where state = Failed"
    expect(errorText(caught(() => parseExpression(quoted)), quoted)).toBe("Line 1, column 34: Text goes in single quotes: 'Failed'.")
    expect(caught(() => parseExpression("select * from runs where a = 'x' or b = 'y'")).message).toContain('Use "and"')
    expect(caught(() => parseExpression('select * from runs limit 0')).message).toContain('whole number')
    expect(caught(() => parseExpression("count() from runs where state = 'open")).message).toBe('This text has no closing quote.')
    expect(caught(() => parseExpression('select median(x) from runs where x >')).message).toContain('comes a value')
  })

  it('names the place of a column the source does not have', () => {
    const text = "select gene_id from 'b/r.tsv'\nwhere pdj < 0.05"
    const error = caught(() => checkModel(parseExpression(text), { gene_id: 'text', padj: 'number' }, 'r.tsv'))
    expect(errorText(error, text)).toBe('Line 2, column 7: "pdj" is not a column of r.tsv. It has: gene_id, padj.')
  })

  it('refuses a comparison or summary that does not fit the column', () => {
    const fields: Fields = { state: 'text', size: 'bytes' }
    expect(caught(() => checkModel(parseExpression("select * from b where state > 'x'"), fields, 'b')).message).toContain('holds text')
    expect(caught(() => checkModel(parseExpression('sum(state) from b'), fields, 'b')).message).toContain('needs a column with numbers')
    expect(caught(() => checkModel(parseExpression('select state, count() from b'), fields, 'b')).message).toContain('group by')
    expect(checkModel(parseExpression("select * from b where size > '5'"), fields, 'b').where[0]!.value).toBe(5)
    expect(caught(() => checkModel({ ...parseExpression("select * from b where state in ('x')"), where: [{ field: 'state', abs: false, op: 'in', value: [], unit: null }] }, fields, 'b')).message).toContain('at least one value')
  })

  it('reads long and odd input in one pass and refuses what is too long', () => {
    const odd = "select * from runs where name = '" + "''".repeat(1500) + "'"
    expect(parseExpression(odd).where[0]!.value).toBe("'".repeat(1500))
    expect(caught(() => parseExpression('x'.repeat(MAX_LENGTH + 1))).message).toContain('at most')
    expect(caught(() => parseExpression('(((((((((('.repeat(300))).message).toContain('Start with "select"')
  })
})

// ---- Random models ----

const NAMES = ['state', 'name', 'log2FoldChange', 'gene id', 'from', 'Count', 'count', 'abs', 'a"b', "it's", 'x-1', 'a.b', '1st', 'Größe', 'GiB', '']
const SOURCE_NAMES = ['runs', 'workflow_runs', 'applets', 'bucket/', 'bucket/reads/', 'b/x/results.tsv', "o'neil/x.csv", 'Select', 'select', '']
const OPS: Compare[] = ['=', '!=', '<', '<=', '>', '>=', 'contains', 'starts with', 'ends with', 'in', 'not in', 'is empty', 'is not empty']
const TEXTS = ['Failed', '', "it's", 'two words', 'line\nbreak', '"quoted"', 'Ünïcode', '0.5', 'and']

function randomNumber(random: Random): number {
  const shape = random.int(5)
  const sign = random.chance(0.3) ? -1 : 1
  if (shape === 0) return sign * (random.int(1000) + 1)
  if (shape === 1) return sign * Number((random.next() * 100 + 0.001).toFixed(3))
  if (shape === 2) return sign * Number(`${random.int(9) + 1}e-${random.int(30) + 1}`)
  if (shape === 3) return sign * Number(`${random.int(9) + 1}e${random.int(25) + 1}`)
  return random.int(50) + 1
}
const randomValue = (random: Random): Value => (random.chance(0.5) ? randomNumber(random) : random.pick(TEXTS))

function randomCondition(random: Random, field: string = random.pick(NAMES)): Condition {
  const op = random.pick(OPS)
  if (op === 'is empty' || op === 'is not empty') return { field, abs: random.chance(0.2), op, value: null, unit: null }
  if (op === 'in' || op === 'not in') return { field, abs: random.chance(0.2), op, value: Array.from({ length: random.int(3) + 1 }, () => randomValue(random)), unit: null }
  const value = randomValue(random)
  return { field, abs: random.chance(0.2), op, value, unit: typeof value === 'number' && random.chance(0.3) ? random.pick(Object.keys(UNITS) as Unit[]) : null }
}

function randomItem(random: Random, match = true): Item {
  const shape = random.int(match ? 4 : 3)
  if (shape === 0) return { kind: 'summary', summary: random.pick(SUMMARIES), field: random.chance(0.3) ? null : random.pick(NAMES) }
  if (shape === 1) return { kind: 'column', field: random.pick(NAMES), change: random.pick(CHANGES), negate: random.chance(0.3) }
  if (shape === 2) return { kind: 'column', field: random.pick(NAMES), change: null, negate: false }
  return { kind: 'match', conditions: Array.from({ length: random.int(2) + 1 }, () => randomCondition(random)) }
}

function randomModel(random: Random): Model {
  const short = random.chance(0.25)
  const items = short ? [{ kind: 'summary', summary: random.pick(SUMMARIES), field: random.chance(0.5) ? null : random.pick(NAMES) } as Item] : random.chance(0.3) ? null : Array.from({ length: random.int(4) + 1 }, () => randomItem(random))
  return {
    items,
    short,
    from: random.pick(SOURCE_NAMES),
    where: Array.from({ length: random.int(4) }, () => randomCondition(random)),
    group: random.chance(0.2) ? random.pick(NAMES) : null,
    order: random.chance(0.4) ? { item: randomItem(random, false), descending: random.chance(0.5) } : null,
    limit: random.chance(0.4) ? random.int(500) + 1 : null,
  }
}

describe('the form and the expression are one model', () => {
  it('prints any model as text that reads back as the same model (4,000 seeded models)', () => {
    const random = seeded(7)
    for (let n = 0; n < 4000; n++) {
      const model = randomModel(random)
      const text = printExpression(model)
      expect(parseExpression(text), text).toEqual(model)
    }
  })

  // Fixed columns of every kind, so every form change has something to work on.
  const FIELDS: Fields = { name: 'text', state: 'text', 'run size': 'bytes', minutes: 'minutes', score: 'number', ended: 'date' }

  function formChange(random: Random, model: Model, kind: 'number' | 'table'): Model {
    const names = Object.keys(FIELDS)
    const step = random.int(kind === 'number' ? 6 : 9)
    if (step === 0) return withSource(model, random.pick(['runs', 'bucket/folder/', 'b/x.tsv']), FIELDS)
    if (step === 1) return withCondition(model, model.where.length, newCondition(FIELDS))
    if (step === 2 && model.where.length) {
      const at = random.int(model.where.length)
      const field = random.pick(names)
      return withCondition(model, at, retarget(model.where[at]!, field, FIELDS, random.chance(0.3)))
    }
    if (step === 3 && model.where.length) {
      const at = random.int(model.where.length)
      const type = FIELDS[model.where[at]!.field]
      const ops = type === 'text' ? OPS.filter((op) => !['<', '<=', '>', '>='].includes(op)) : OPS.filter((op) => !['contains', 'starts with', 'ends with'].includes(op))
      return withCondition(model, at, withCompare(model.where[at]!, random.pick(ops), FIELDS))
    }
    if (step === 4 && model.where.length) {
      const at = random.int(model.where.length)
      const typed = random.pick(['Failed', '12', '0.5, 7', ' x , y', '-3', 'it\'s'])
      return withCondition(model, at, withValue(model.where[at]!, typed, FIELDS, FIELDS[model.where[at]!.field] === 'bytes' ? random.pick(['KiB', 'GiB'] as Unit[]) : undefined))
    }
    if (step === 5 && model.where.length) return withCondition(model, random.int(model.where.length), null)
    if (kind === 'number') return withSummary(model, random.pick(SUMMARIES), random.pick([...names, null]), FIELDS)
    if (step === 6) return withColumns(model, names.filter(() => random.chance(0.6)), FIELDS)
    if (step === 7) return withOrder(model, random.chance(0.2) ? null : { kind: 'column', field: random.pick(names), change: null, negate: false }, random.chance(0.5))
    return withLimit(model, random.chance(0.3) ? null : random.int(30) + 1)
  }

  it('changes the expression to what reading it back gives, for random changes in the form (2,000 x 8 changes)', () => {
    const random = seeded(11)
    let checked = 0
    for (let n = 0; n < 2000; n++) {
      const kind = random.chance(0.5) ? 'number' : 'table'
      let model = checkModel(parseExpression(kind === 'number' ? 'count() from runs' : 'select * from runs'), FIELDS, 'runs')
      for (let k = 0; k < 8; k++) {
        const next = formChange(random, model, kind)
        let fixed: Model
        try {
          fixed = checkModel(next, FIELDS, 'runs')
        } catch {
          continue
        }
        const text = printExpression(fixed)
        expect(checkModel(parseExpression(text), FIELDS, 'runs'), text).toEqual(fixed)
        model = fixed
        checked++
      }
    }
    expect(checked).toBeGreaterThan(10_000)
  })
})

// ---- What a window shows, against a plain second calculation ----

const DATA_FIELDS: Fields = { name: 'text', state: 'text', size: 'bytes', minutes: 'minutes', score: 'number', ended: 'date' }

function dataRows(random: Random): Row[] {
  return Array.from({ length: 40 }, (_, index) => ({
    name: random.chance(0.1) ? null : random.pick(['alpha', 'Beta', 'gamma', 'ALPHA', 'delta x', '']),
    state: random.pick(['Failed', 'Running', 'Queued', 'Completed', 'failed', null]),
    size: random.chance(0.1) ? null : random.int(5) * 1024 ** random.int(4),
    minutes: random.chance(0.1) ? null : random.int(300) / 4,
    score: random.chance(0.1) ? null : (random.int(200) - 100) / 8,
    ended: random.chance(0.1) ? null : `2026-11-${String(10 + (index % 18)).padStart(2, '0')}T0${random.int(9)}:00:00Z`,
  }))
}

function dataCondition(random: Random): Condition {
  const field = random.pick(Object.keys(DATA_FIELDS))
  const type = DATA_FIELDS[field]!
  const ops = type === 'text' ? OPS.filter((op) => !['<', '<=', '>', '>='].includes(op)) : OPS.filter((op) => !['contains', 'starts with', 'ends with'].includes(op))
  const op = random.pick(ops)
  const one = (): Value => (type === 'text' ? random.pick(['failed', 'Running', 'al', 'x', '']) : type === 'date' ? `2026-11-${10 + random.int(18)}` : type === 'bytes' ? random.int(4) : (random.int(200) - 100) / 8)
  const value = op === 'is empty' || op === 'is not empty' ? null : op === 'in' || op === 'not in' ? [one(), one()] : one()
  return { field, abs: type === 'number' && random.chance(0.3), op, value, unit: type === 'bytes' && value !== null && !Array.isArray(value) ? random.pick(['B', 'KiB', 'MiB'] as Unit[]) : null }
}

// The plain second calculation: loops, written apart from the engine.
function plainMeets(row: Row, c: Condition): boolean {
  const raw = row[c.field]
  const empty = raw === null || raw === undefined || raw === ''
  if (c.op === 'is empty') return empty
  if (c.op === 'is not empty') return !empty
  if (empty) return false
  const values = Array.isArray(c.value) ? c.value : [c.value!]
  if (typeof raw === 'number') {
    const v = c.abs ? Math.abs(raw) : raw
    const factor = c.unit ? { B: 1, KiB: 1024, MiB: 1048576, GiB: 1073741824, TiB: 1099511627776 }[c.unit] : 1
    const targets = values.map((x) => (x as number) * factor)
    if (c.op === 'in') return targets.includes(v)
    if (c.op === 'not in') return !targets.includes(v)
    const t = targets[0]!
    return c.op === '=' ? v === t : c.op === '!=' ? v !== t : c.op === '<' ? v < t : c.op === '<=' ? v <= t : c.op === '>' ? v > t : v >= t
  }
  const v = String(raw).toLowerCase()
  const targets = values.map((x) => String(x).toLowerCase())
  if (c.op === 'in') return targets.includes(v)
  if (c.op === 'not in') return !targets.includes(v)
  const t = targets[0]!
  if (c.op === 'contains') return v.indexOf(t) >= 0
  if (c.op === 'starts with') return v.slice(0, t.length) === t
  if (c.op === 'ends with') return t.length === 0 || v.slice(-t.length) === t
  return c.op === '=' ? v === t : c.op === '!=' ? v !== t : c.op === '<' ? v < t : c.op === '<=' ? v <= t : c.op === '>' ? v > t : v >= t
}

function plainSummary(rows: Row[], item: Extract<Item, { kind: 'summary' }>): Value | null {
  if (item.summary === 'count' && item.field === null) return rows.length
  const values: Value[] = []
  for (const row of rows) {
    const v = row[item.field!]
    if (v !== null && v !== undefined && v !== '') values.push(v)
  }
  if (item.summary === 'count') return values.length
  if (item.summary === 'distinct') return new Set(values.map((v) => String(v))).size
  if (item.summary === 'sum') {
    let total = 0
    for (const v of values) total += v as number
    return total
  }
  if (!values.length) return null
  if (item.summary === 'min' || item.summary === 'max') {
    let best = values[0]!
    for (const v of values) if (item.summary === 'min' ? v < best : v > best) best = v
    return best
  }
  if (item.summary === 'mean') {
    let total = 0
    for (const v of values) total += v as number
    return total / values.length
  }
  const sorted = (values as number[]).slice().sort((a, b) => a - b)
  const half = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2
}

function plainValue(row: Row, item: Extract<Item, { kind: 'column' }>): Value | null {
  const v = row[item.field]
  if (v === null || v === undefined) return null
  if (!item.change) return v
  const out = { abs: Math.abs, round: Math.round, sqrt: Math.sqrt, log10: Math.log10, log2: Math.log2 }[item.change](v as number)
  if (!Number.isFinite(out)) return null
  return item.negate ? -out : out
}

function plainResult(model: Model, rows: Row[]): Array<Array<Value | boolean | null>> {
  const hit: Row[] = []
  for (const row of rows) if (model.where.every((c) => plainMeets(row, c))) hit.push(row)
  const items = model.items ?? Object.keys(DATA_FIELDS).map((field): Item => ({ kind: 'column', field, change: null, negate: false }))
  let out: Array<{ cells: Array<Value | boolean | null>; key: Value | boolean | null }>
  const keyOf = (cells: Array<Value | boolean | null>, row: Row | null) => {
    if (!model.order) return null
    const at = items.findIndex((item) => JSON.stringify(item) === JSON.stringify(model.order!.item))
    if (at >= 0) return cells[at]!
    return plainValue(row!, model.order.item as Extract<Item, { kind: 'column' }>)
  }
  if (model.group !== null) {
    const keys: string[] = []
    const members: Record<string, Row[]> = {}
    for (const row of hit) {
      const v: Value | null | undefined = row[model.group!]
      const key = v === null || v === undefined ? 'none' : `${typeof v}:${v}`
      if (!members[key]) {
        members[key] = []
        keys.push(key)
      }
      members[key]!.push(row)
    }
    out = keys.map((key) => {
      const cells = items.map((item) => (item.kind === 'summary' ? plainSummary(members[key]!, item) : (members[key]![0]![model.group!] ?? null)))
      return { cells, key: keyOf(cells, null) }
    })
  } else if (items.some((item) => item.kind === 'summary')) {
    const cells = items.map((item) => plainSummary(hit, item as Extract<Item, { kind: 'summary' }>))
    out = [{ cells, key: keyOf(cells, null) }]
  } else {
    out = hit.map((row) => {
      const cells = items.map((item) => plainValue(row, item as Extract<Item, { kind: 'column' }>))
      return { cells, key: keyOf(cells, row) }
    })
  }
  if (model.order) {
    const down = model.order.descending
    const indexed = out.map((entry, index) => ({ entry, index }))
    indexed.sort((a, b) => {
      const x = a.entry.key
      const y = b.entry.key
      if (x === null && y === null) return a.index - b.index
      if (x === null) return 1
      if (y === null) return -1
      const p = typeof x === 'string' ? x.toLowerCase() : Number(x)
      const q = typeof y === 'string' ? y.toLowerCase() : Number(y)
      if (p === q || typeof p !== typeof q) return a.index - b.index
      return (p < q ? -1 : 1) * (down ? -1 : 1)
    })
    out = indexed.map(({ entry }) => entry)
  }
  if (model.limit !== null) out = out.slice(0, model.limit)
  return out.map((entry) => entry.cells)
}

describe('what a window shows', () => {
  it('equals a plain second calculation for random Numbers and Tables over fixed rows (3,000 cases)', () => {
    const random = seeded(23)
    const rows = dataRows(random)
    const names = Object.keys(DATA_FIELDS)
    let worked = 0
    for (let n = 0; n < 3000; n++) {
      const kind = random.pick(['number', 'table', 'grouped'])
      const draft: Model = {
        items: null,
        short: kind === 'number',
        from: 'runs',
        where: Array.from({ length: random.int(3) }, () => dataCondition(random)),
        group: null,
        order: null,
        limit: random.chance(0.4) ? random.int(15) + 1 : null,
      }
      if (kind === 'number') {
        const summary = random.pick(SUMMARIES)
        draft.items = [{ kind: 'summary', summary, field: summary === 'count' && random.chance(0.5) ? null : random.pick(names) }]
        draft.limit = null
      } else if (kind === 'grouped') {
        draft.group = random.pick(['state', 'name'])
        draft.items = [{ kind: 'column', field: draft.group, change: null, negate: false }, { kind: 'summary', summary: random.pick(SUMMARIES), field: random.pick(['score', 'minutes', 'size']) }]
        draft.order = random.chance(0.6) ? { item: draft.items[random.int(2)]!, descending: random.chance(0.5) } : null
      } else {
        draft.items = random.chance(0.3) ? null : names.filter(() => random.chance(0.5)).map((field): Item => ({ kind: 'column', field, change: random.chance(0.2) ? random.pick(CHANGES) : null, negate: false }))
        if (draft.items?.length === 0) draft.items = null
        draft.order = random.chance(0.7) ? { item: { kind: 'column', field: random.pick(names), change: null, negate: false }, descending: random.chance(0.5) } : null
      }
      let model: Model
      try {
        model = checkModel(parseExpression(printExpression(draft)), DATA_FIELDS, 'runs')
      } catch {
        continue
      }
      const result = evaluate(model, rows, DATA_FIELDS)
      expect(result.rows, printExpression(model)).toEqual(plainResult(model, rows))
      worked++
    }
    expect(worked).toBeGreaterThan(2000)
  })
})

describe('the sentence "It shows"', () => {
  const naming = { label: 'Your runs and workflow runs in Plant genomics', word: (field: string) => ({ ended: 'end time', minutes: 'duration' })[field] ?? field, unit: ['run', 'runs'] as [string, string] }

  it('says a Number in words, with people words for its columns', () => {
    const model = checkModel(parseExpression("count() from runs where state = 'Failed'"), DATA_FIELDS, 'runs')
    expect(sentence(model, 'number', naming, DATA_FIELDS)).toBe('Number of your runs and workflow runs in Plant genomics whose state is Failed')
    const mean = checkModel(parseExpression("mean(minutes) from runs where state in ('Running', 'Queued')"), DATA_FIELDS, 'runs')
    expect(sentence(mean, 'number', naming, DATA_FIELDS)).toBe('Mean duration of your runs and workflow runs in Plant genomics whose state is Running or Queued')
  })

  it('says a Table with its order and limit', () => {
    const model = checkModel(parseExpression('select name, ended from runs order by ended desc limit 5'), DATA_FIELDS, 'runs')
    expect(sentence(model, 'table', naming, DATA_FIELDS)).toBe('Name, end time of your runs and workflow runs in Plant genomics, by end time, newest first, at most 5')
  })
})
