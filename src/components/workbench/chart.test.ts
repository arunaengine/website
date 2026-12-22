import { describe, expect, it } from 'vitest'
// The engine first: it reads every element kind, the Chart among them.
import { ELEMENTS } from './element'
import { checkModel, evaluate, parseExpression, printExpression, type Condition, type Fields, type Item, type Model, type Naming, type Row, type Value } from './expression'
import { withLimit, withOrder } from './edits'
import { chartSentence, shapeOf, switchType, withAxis, withColor, withColorWhen, withGroup, withValue, type ChartType } from './elements/chart'
import { POINTS_BARE, POINTS_LEAST, POINT_LIMIT, chartParts, dateTicks, plotNotes, plotOf, ticksOf, type Plot } from './elements/plot'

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

const FIELDS: Fields = { name: 'text', state: 'text', size: 'bytes', minutes: 'minutes', score: 'number', ended: 'date' }
const NUMBERS = ['size', 'minutes', 'score']
const TEXTS = ['name', 'state']
const STATES = ['Running', 'Failed', 'Completed', 'Queued', 'Canceled']
const naming: Naming = { label: 'Runs in Plant genomics', word: (field) => ({ minutes: 'duration', ended: 'end time' })[field] ?? field, unit: ['run', 'runs'] }

function fixedRows(random: Random, count: number): Row[] {
  return Array.from({ length: count }, (_, index) => ({
    name: random.chance(0.05) ? null : `run ${random.int(12)}`,
    state: random.pick(STATES),
    size: random.chance(0.1) ? null : random.int(5 * 1024 ** 3),
    minutes: random.chance(0.1) ? null : Number((random.next() * 300).toFixed(2)),
    score: random.chance(0.1) ? null : Number(((random.next() - 0.3) * 50).toFixed(3)),
    ended: random.chance(0.1) ? null : new Date(Date.UTC(2026, 10, 1 + (index % 28), random.int(24))).toISOString(),
  }))
}

const column = (field: string, change = ''): Item => ({ kind: 'column', field, change: (change.replace('-', '') || null) as never, negate: change.startsWith('-') })
const CHANGES = ['', 'abs', 'round', 'sqrt', 'log10', '-log10', 'log2']

function randomCondition(random: Random): Condition {
  if (random.chance(0.5)) return { field: 'state', abs: false, op: random.chance(0.5) ? '=' : '!=', value: random.pick(STATES), unit: null }
  return { field: random.pick(['minutes', 'score']), abs: false, op: random.pick(['<', '>'] as const), value: Number((random.next() * 100 - 10).toFixed(1)), unit: null }
}

function randomChart(random: Random): { model: Model; type: ChartType } {
  const where = Array.from({ length: random.int(3) }, () => randomCondition(random))
  const limit = random.chance(0.3) ? random.int(15) + 1 : null
  if (random.chance(0.4)) {
    const group = random.pick(TEXTS)
    const summary = random.pick(['count', 'sum', 'mean', 'min', 'max', 'distinct'] as const)
    const field = summary === 'count' ? null : summary === 'distinct' ? random.pick(Object.keys(FIELDS)) : random.pick(NUMBERS)
    const items: Item[] = [{ kind: 'column', field: group, change: null, negate: false }, { kind: 'summary', summary, field }]
    const order = random.chance(0.6) ? { item: items[random.int(2)]!, descending: random.chance(0.5) } : null
    return { model: { items, short: false, from: 'runs', where, group, order, limit }, type: 'bars' }
  }
  const type: ChartType = random.chance(0.5) ? 'bars' : 'points'
  const x = type === 'bars' ? column(random.pick(TEXTS)) : random.chance(0.3) ? column('ended') : column(random.pick(NUMBERS), random.pick(CHANGES))
  const y = column(random.pick(NUMBERS), random.pick(CHANGES))
  const color: Item | null = random.chance(0.3) ? column('state') : random.chance(0.3) ? { kind: 'match', conditions: [randomCondition(random)] } : null
  const order = random.chance(0.5) ? { item: column(random.pick(Object.keys(FIELDS))), descending: random.chance(0.5) } : null
  return { model: { items: [x, y, ...(color ? [color] : [])], short: false, from: 'runs', where, group: null, order, limit }, type }
}

// ---- The plain second calculation: what each chart must draw, worked out without the engine ----

const passes = (row: Row, condition: Condition): boolean => {
  const value = row[condition.field] ?? null
  if (value === null) return false
  if (typeof condition.value === 'number') return condition.op === '<' ? (value as number) < condition.value : (value as number) > condition.value
  const same = String(value).toLowerCase() === String(condition.value).toLowerCase()
  return condition.op === '=' ? same : !same
}
function changed(value: Value | null, item: Item): number | null {
  if (item.kind !== 'column' || typeof value !== 'number') return null
  if (!item.change) return value
  const out = Math[item.change](value)
  return Number.isFinite(out) ? (item.negate ? -out : out) : null
}
function sortKey(value: Value | boolean | null): string | number | null {
  return value === null ? null : typeof value === 'string' ? value.toLowerCase() : Number(value)
}
function ordered<T>(list: T[], key: (entry: T) => Value | boolean | null, descending: boolean): T[] {
  return list.map((entry, index) => ({ entry, index, key: sortKey(key(entry)) })).sort((a, b) => {
    if (a.key === null || b.key === null) return a.key === b.key ? a.index - b.index : a.key === null ? 1 : -1
    if (a.key === b.key || typeof a.key !== typeof b.key) return a.index - b.index
    return (a.key < b.key ? -1 : 1) * (descending ? -1 : 1)
  }).map((entry) => entry.entry)
}

interface Expected {
  x: Array<number | string>
  y: number[]
  tone: Array<number | null>
  left: number
}

function expected(model: Model, type: ChartType, rows: Row[]): Expected {
  const hit = rows.filter((row) => model.where.every((condition) => passes(row, condition)))
  const items = model.items!
  let table: Array<Array<Value | boolean | null>>
  if (model.group !== null) {
    const groups = new Map<string, Row[]>()
    for (const row of hit) {
      const key = row[model.group] === null ? '\u0000' : `${typeof row[model.group]}:${row[model.group]}`
      groups.set(key, [...(groups.get(key) ?? []), row])
    }
    const summary = items[1] as Extract<Item, { kind: 'summary' }>
    table = [...groups.values()].map((members) => {
      const values = members.map((row) => row[summary.field ?? ''] ?? null).filter((value): value is Value => value !== null)
      const numbers = values.filter((value): value is number => typeof value === 'number')
      let value: Value | null
      if (summary.summary === 'count') value = members.length
      else if (summary.summary === 'distinct') value = new Set(values.map(String)).size
      else if (summary.summary === 'sum') value = numbers.reduce((total, entry) => total + entry, 0)
      else if (summary.summary === 'mean') value = numbers.length ? numbers.reduce((total, entry) => total + entry, 0) / numbers.length : null
      else if (!numbers.length) value = null
      else value = summary.summary === 'min' ? Math.min(...numbers) : Math.max(...numbers)
      return [members[0]![model.group!] ?? null, value]
    })
    if (model.order) {
      const at = items.findIndex((item) => JSON.stringify(item) === JSON.stringify(model.order!.item))
      table = ordered(table, (row) => row[at]!, model.order.descending)
    }
  } else {
    let source = hit
    if (model.order) source = ordered(source, (row) => changed(row[(model.order!.item as { field: string }).field] ?? null, model.order!.item) ?? row[(model.order!.item as { field: string }).field] ?? null, model.order.descending)
    table = source.map((row) => items.map((item) => {
      if (item.kind === 'match') return item.conditions.every((condition) => passes(row, condition))
      const raw = row[(item as { field: string }).field] ?? null
      return (item as { change: string | null }).change ? changed(raw, item) : raw
    }))
  }
  if (model.limit !== null) table = table.slice(0, model.limit)
  const colorItem = items[2] ?? null
  const names = colorItem?.kind === 'column' ? [...new Set(table.map((row) => (row[2] === null ? '' : String(row[2]))))].sort((a, b) => a.localeCompare(b)) : []
  const toneOf = (cell: Value | boolean | null): number | null => {
    if (!colorItem) return 0
    if (colorItem.kind === 'match') return cell === true ? 0 : null
    const at = names.indexOf(cell === null ? '' : String(cell))
    return at < 3 ? at : null
  }
  const out: Expected = { x: [], y: [], tone: [], left: 0 }
  for (const row of table) {
    const y = typeof row[1] === 'number' && Number.isFinite(row[1]) ? row[1] : null
    const x = type === 'bars' ? 'label' : typeof row[0] === 'number' ? row[0] : typeof row[0] === 'string' && Number.isFinite(Date.parse(row[0])) ? Date.parse(row[0]) : null
    if (y === null || x === null) {
      out.left++
      continue
    }
    out.x.push(x)
    out.y.push(y)
    out.tone.push(toneOf(row[2] ?? null))
  }
  return out
}

function drawn(model: Model, type: ChartType, rows: Row[]): Plot {
  const checked = checkModel(model, FIELDS, 'runs')
  const plot = plotOf(checked, evaluate(checked, rows, FIELDS), FIELDS, naming, type)
  if ('error' in plot) throw new Error(`${plot.error}\n${printExpression(model)}`)
  return plot
}

describe('what a chart draws', () => {
  it('draws the values of a plain second calculation, for seeded random charts (3,000 charts over 120 rows)', () => {
    const random = seeded(5)
    const rows = fixedRows(random, 120)
    for (let n = 0; n < 3000; n++) {
      const { model, type } = randomChart(random)
      const text = printExpression(model)
      const plot = drawn(model, type, rows)
      const want = expected(model, type, rows)
      expect(plot.marks.map((mark) => mark.y), text).toEqual(want.y)
      if (type === 'points') expect(plot.marks.map((mark) => mark.x), text).toEqual(want.x)
      expect(plot.marks.map((mark) => mark.tone), text).toEqual(want.tone)
      expect(plot.left, text).toBe(want.left)
      expect(plot.plotted, text).toBe(want.y.length)
    }
  }, 60_000)

  it('leaves out rows without a value and says how many, as a volcano plot of padj does', () => {
    const fields: Fields = { gene_id: 'text', log2FoldChange: 'number', padj: 'number' }
    const rows: Row[] = [
      { gene_id: 'a', log2FoldChange: 2, padj: 0.001 },
      { gene_id: 'b', log2FoldChange: -1, padj: 0.5 },
      { gene_id: 'c', log2FoldChange: 0.5, padj: null },
      { gene_id: 'd', log2FoldChange: 3, padj: 0.04 },
    ]
    const model = checkModel(parseExpression("select log2FoldChange, -log10(padj), padj < 0.05\nfrom 'b/runs/deseq2/results.tsv'"), fields, 'results')
    const plot = plotOf(model, evaluate(model, rows, fields), fields, { label: 'Rows of results.tsv', word: (field) => field, unit: ['row', 'rows'] }, 'points') as Plot
    expect(plot.marks.map((mark) => [mark.x, Number(mark.y.toFixed(3)), mark.tone])).toEqual([[2, 3, 0], [-1, 0.301, null], [3, 1.398, 0]])
    expect(plot.left).toBe(1)
    expect(plot.legend).toEqual([{ tone: 0, name: 'padj is below 0.05' }, { tone: null, name: 'Other rows' }])
    expect(plot.x.name).toBe('log2FoldChange')
    expect(plotNotes(plot)).toEqual(['1 row without a value is left out.'])
    expect(plot.y.name).toBe('-log10 of padj')
  })

  it('thins points above the limit evenly, keeps the colored ones and says how many it drew', () => {
    const fields: Fields = { x: 'number', y: 'number' }
    const rows: Row[] = Array.from({ length: POINT_LIMIT * 3 }, (_, index) => ({ x: index, y: index % 97 }))
    const model = checkModel(parseExpression("select x, y, y > 95 from 't/a.tsv'"), fields, 'a')
    const plot = plotOf(model, evaluate(model, rows, fields), fields, naming, 'points') as Plot
    expect(plot.marks.length).toBeLessThanOrEqual(POINT_LIMIT)
    expect(plot.marks.filter((mark) => mark.tone === 0)).toHaveLength(rows.filter((row) => (row.y as number) > 95).length)
    expect(plotNotes(plot)).toEqual([`${plot.marks.length.toLocaleString('en-US')} of 12,000 rows drawn, evenly spread.`])
  })

  it('refuses what does not fit its type, never draws it as empty', () => {
    const model = checkModel(parseExpression('select name, state from runs'), FIELDS, 'runs')
    expect(plotOf(model, evaluate(model, [], FIELDS), FIELDS, naming, 'bars')).toEqual({ error: expect.stringContaining('Bars need a number') })
    const text = checkModel(parseExpression('select name, minutes from runs'), FIELDS, 'runs')
    expect(plotOf(text, evaluate(text, [], FIELDS), FIELDS, naming, 'points')).toEqual({ error: expect.stringContaining('Points need a number or a date across') })
    expect(ELEMENTS.chart!.fits(checkModel(parseExpression('select * from runs'), FIELDS, 'runs'))).toMatch(/two or three columns/)
    expect(ELEMENTS.chart!.fits(checkModel(parseExpression('select count() from runs'), FIELDS, 'runs'))).toMatch(/two or three columns/)
  })
})

describe('a chart in a small window', () => {
  it('leaves out the note, then the legend, then the tick labels, before anything overlaps', () => {
    expect(chartParts(300, 16, 16)).toEqual({ legend: true, note: true, ticks: true })
    expect(chartParts(POINTS_LEAST + 16 + 16 + 4 + 16, 16, 16)).toEqual({ legend: true, note: true, ticks: true })
    expect(chartParts(POINTS_LEAST + 16 + 16, 16, 32)).toEqual({ legend: true, note: false, ticks: true })
    expect(chartParts(POINTS_LEAST + 10, 16, 16)).toEqual({ legend: false, note: false, ticks: true })
    expect(chartParts(POINTS_LEAST - 1, 16, 16)).toEqual({ legend: false, note: false, ticks: false })
    expect(POINTS_BARE).toBeLessThan(POINTS_LEAST)
  })

  it('needs no band for a chart without a legend or a note', () => {
    expect(chartParts(POINTS_LEAST, 0, 0)).toEqual({ legend: true, note: true, ticks: true })
  })
})

describe('the words of a chart', () => {
  it('names the axes and the sentence in words, with units, and only bars say "by"', () => {
    const grouped = checkModel(parseExpression('select state, sum(size)\nfrom runs\ngroup by state'), FIELDS, 'runs')
    const rows: Row[] = [{ ...fixedRows(seeded(1), 1)[0]!, state: 'Failed', size: 3 * 1024 ** 3 }]
    const plot = plotOf(grouped, evaluate(grouped, rows, FIELDS), FIELDS, naming, 'bars') as Plot
    expect(plot.y.name).toBe('Total size, GiB')
    expect(plot.marks[0]!.text).toBe('3\u00a0GiB')
    expect(chartSentence(grouped, naming, 'bars')).toBe('Total size of runs in Plant genomics by state')
    const counted = checkModel(parseExpression('select state, count()\nfrom runs\ngroup by state'), FIELDS, 'runs')
    expect(chartSentence(counted, naming, 'bars')).toBe('Number of runs in Plant genomics by state')
    const points = checkModel(parseExpression("select ended, minutes, state = 'Failed'\nfrom runs\norder by ended desc"), FIELDS, 'runs')
    expect(chartSentence(points, naming, 'points', FIELDS)).toBe('Duration against end time for runs in Plant genomics, colored by whether state is Failed, by end time, newest first')
    const duration = plotOf(points, evaluate(points, rows, FIELDS), FIELDS, naming, 'points') as Plot
    expect([duration.x.name, duration.x.kind, duration.y.name]).toEqual(['End time', 'date', 'Duration, min'])
  })

  it('steps axes in round numbers, whole numbers for counts, and dates in hours or days', () => {
    expect(ticksOf(0, 3, true, true).ticks).toEqual([0, 1, 2, 3])
    expect(ticksOf(0.2, 9.7)).toEqual({ min: 0, max: 10, ticks: [0, 2, 4, 6, 8, 10] })
    const days = dateTicks(Date.UTC(2026, 10, 20), Date.UTC(2026, 10, 29))
    expect(days.ticks.length).toBeLessThanOrEqual(7)
    expect(days.min).toBeLessThanOrEqual(Date.UTC(2026, 10, 20))
    expect(days.max).toBeGreaterThanOrEqual(Date.UTC(2026, 10, 29))
  })
})

describe('the chart form and its expression are one model', () => {
  function formChange(random: Random, model: Model, type: ChartType): { model: Model; type: ChartType } | null {
    const shape = shapeOf(model)
    const step = random.int(8)
    if (step === 0) {
      const next: ChartType = random.chance(0.5) ? 'bars' : 'points'
      const switched = switchType(next, model, FIELDS, 'runs')
      return switched && { model: switched, type: next }
    }
    if (step === 1) return { model: withOrder(model, random.chance(0.2) ? null : random.pick(model.items!.filter((item) => item.kind !== 'match')), random.chance(0.5)), type }
    if (step === 2) return { model: withLimit(model, random.chance(0.3) ? null : random.int(30) + 1), type }
    if (shape?.shape === 'grouped') {
      if (step < 5) return { model: withGroup(model, random.pick(Object.keys(FIELDS))), type }
      return { model: withValue(model, random.pick(['count', 'sum', 'mean', 'median', 'min', 'max', 'distinct'] as const), random.pick([...Object.keys(FIELDS), null]), FIELDS), type }
    }
    if (step < 5) {
      const at = random.int(2) as 0 | 1
      const field = at === 1 ? random.pick(NUMBERS) : type === 'bars' ? random.pick(Object.keys(FIELDS)) : random.pick([...NUMBERS, 'ended'])
      return { model: withAxis(model, at, field, random.pick(CHANGES), type, FIELDS), type }
    }
    if (step === 5) return { model: withColor(model, random.pick(['', 'column:state', 'column:name', '?']), FIELDS), type }
    const color = model.items![2]
    if (color?.kind === 'match') return { model: withColorWhen(model, random.chance(0.3) ? [] : [...color.conditions, randomCondition(random)].slice(-3)), type }
    return null
  }

  it('changes the expression to what reading it back gives, for random changes in the form (1,500 x 10 changes)', () => {
    const random = seeded(23)
    let checked = 0
    for (let n = 0; n < 1500; n++) {
      let { model, type } = randomChart(random)
      model = checkModel(model, FIELDS, 'runs')
      for (let k = 0; k < 10; k++) {
        const next = formChange(random, model, type)
        if (!next) continue
        let fixed: Model
        try {
          fixed = checkModel(next.model, FIELDS, 'runs')
        } catch {
          continue
        }
        expect(ELEMENTS.chart!.fits(fixed), printExpression(fixed)).toBeNull()
        const text = printExpression(fixed)
        expect(checkModel(parseExpression(text), FIELDS, 'runs'), text).toEqual(fixed)
        model = fixed
        type = next.type
        checked++
      }
    }
    expect(checked).toBeGreaterThan(8_000)
  })

  it('turns a grouped bar chart into a clean chart of points, and back into bars', () => {
    const grouped = checkModel(parseExpression('select state, count()\nfrom runs\ngroup by state'), FIELDS, 'runs')
    const points = switchType('points', grouped, FIELDS, 'runs')!
    expect(shapeOf(points)).toMatchObject({ shape: 'plain' })
    expect(points.group).toBeNull()
    expect(printExpression(points)).toBe('select size, minutes\nfrom runs')
    const bars = switchType('bars', points, FIELDS, 'runs')!
    expect(printExpression(bars)).toBe('select state, count()\nfrom runs\ngroup by state')
    const runs: Fields = { name: 'text', state: 'text', started: 'date', minutes: 'minutes' }
    expect(printExpression(switchType('points', checkModel(grouped, runs, 'runs'), runs, 'runs')!)).toBe('select started, minutes\nfrom runs')
  })
})
