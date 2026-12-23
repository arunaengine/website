import { describe, expect, it } from 'vitest'
import { ticksOf } from './axes'
import { chartCsv, chartRows, chartSummary } from './numbers'
import { sceneOf } from './draw'
import { framePicture } from './picture'
import { ringParts, shareText } from './ring'
import { hasValues, type ChartData, type Frame, type Scene } from './scene'
import { toneOf } from './tones'
import { scaleOf, tickTexts, unitOf, valueText } from './units'
import { axisLabels, fitText, fullLabel, labelKind, labelStep, textWidth } from './words'

const GIB = 1024 ** 3
const none: ReadonlySet<number> = new Set()
const frame = (width = 328, more: Partial<Frame> = {}): Frame => ({ width, height: 196, large: false, hidden: none, ...more })
const chart = (more: Partial<ChartData>): ChartData => ({ title: 'Runs', chart: 'bar', labels: ['Mon', 'Tue', 'Wed'], series: [{ name: 'Runs', values: [12, 19, 8] }], ...more })
const texts = (scene: Scene, look: string) => scene.texts.filter((text) => text.look === look).map((text) => text.text)

/** Nothing a scene draws may leave its own box, whatever the values are. */
function inside(scene: Scene) {
  for (const text of scene.texts) {
    const width = textWidth(text.text)
    const left = text.anchor === 'start' ? text.x : text.anchor === 'end' ? text.x - width : text.x - width / 2
    expect(left, text.text).toBeGreaterThanOrEqual(-1)
    expect(left + width, text.text).toBeLessThanOrEqual(scene.width + 1)
    expect(text.y).toBeLessThanOrEqual(scene.height)
  }
  for (const path of [...scene.bars, ...scene.lines, ...scene.areas, ...scene.arcs]) expect(path.path).not.toMatch(/NaN|Infinity|undefined/)
  for (const dot of scene.dots) expect([dot.x >= 0, dot.x <= scene.width, dot.y >= 0, dot.y <= scene.height]).toEqual([true, true, true, true])
}

describe('units', () => {
  it('writes values in words people use', () => {
    expect(valueText(14.2 * GIB, 'bytes')).toBe('14.2\u00a0GiB')
    expect(valueText(120_345, 'count')).toBe('120,345')
    expect(valueText(45.23, 'percent')).toBe('45.2%')
    expect(valueText(14, 'minutes')).toBe('14\u00a0min')
    expect(valueText(150, 'minutes')).toBe('2.5\u00a0h')
    expect(valueText(-3.05, 'count')).toBe('-3.05')
    expect(valueText(82.4, 'g')).toBe('82.4\u00a0g')
    expect(valueText(null, 'count')).toBe('No value')
  })

  it('knows the common names of a unit and keeps any other as written', () => {
    expect([unitOf('Bytes'), unitOf('%'), unitOf('min'), unitOf(undefined), unitOf('mg/L')]).toEqual(['bytes', 'percent', 'minutes', 'count', 'mg/L'])
  })

  it('steps an axis in one unit and names it on the last tick only', () => {
    expect(scaleOf('bytes', 14.2 * GIB)).toEqual({ divide: GIB, suffix: 'GiB' })
    expect(scaleOf('minutes', 600)).toEqual({ divide: 60, suffix: 'h' })
    expect(tickTexts([0, 5, 10], 'GiB')).toEqual(['0', '5', '10\u00a0GiB'])
  })

  it('tells close numbers, tiny ones and huge ones apart', () => {
    const ticks = (low: number, high: number) => tickTexts(ticksOf(low, high).ticks, '')
    expect(ticks(1.001, 1.003)).toEqual(['1.001', '1.0015', '1.002', '1.0025', '1.003'])
    expect(ticks(0, 2e-5)).toEqual(['0', '5e-6', '1e-5', '1.5e-5', '2e-5'])
    expect([1.0024, 12.3456, 3.4e18].map((value) => valueText(value, 'count'))).toEqual(['1.002', '12.35', '3.4e18'])
  })

  it('ends an axis of huge numbers that lie closer together than a step', () => {
    for (const [low, high] of [[1e17, 1e17], [1e17, 1e17 + 32]]) {
      const { min, max, ticks } = ticksOf(low!, high!)
      expect(ticks.length).toBeGreaterThan(2)
      expect(ticks.length).toBeLessThan(12)
      expect([min < low!, max > high!]).toEqual([true, true])
    }
  })
})

describe('labels', () => {
  it('shortens in the middle, so start and end stay readable', () => {
    const short = fitText('plant-genomics-annotations-2026-reprocessed', 120)
    expect(short).toMatch(/^plant.*….*essed$/)
    expect(textWidth(short)).toBeLessThanOrEqual(120)
    expect(fitText('short', 120)).toBe('short')
  })

  it('reads months and days in the words of the portal and names a year once', () => {
    const months = ['2026-11', '2026-12', '2027-01', '2027-02']
    expect(labelKind(months)).toBe('month')
    expect(axisLabels(months, 'month')).toEqual(['Nov 2026', 'Dec', 'Jan 2027', 'Feb'])
    expect(fullLabel('2026-12-03', 'day')).toBe('3 Dec 2026')
    expect(labelKind(['2026-12', 'later'])).toBe('text')
    expect(labelKind(['2026-13'])).toBe('text')
  })

  it('leaves labels out evenly where they do not fit', () => {
    expect(labelStep([40, 60], 80)).toBe(1)
    expect(labelStep([40, 60], 25)).toBe(3)
  })
})

describe('bars', () => {
  it('stand with round ticks and their values where the labels fit', () => {
    const scene = sceneOf(chart({}), frame())
    expect(scene.find).toBe('column')
    expect(texts(scene, 'tick')).toEqual(['0', '5', '10', '15', '20', 'Mon', 'Tue', 'Wed'])
    expect(texts(scene, 'value')).toEqual(['12', '19', '8'])
    inside(scene)
  })

  it('lie where the labels are long, each with its value and no axis', () => {
    const data = chart({ unit: 'bytes', labels: ['plant-genomics-raw', 'plant-genomics-annotations-2026-reprocessed'], series: [{ name: 'Stored', values: [14.2 * GIB, 0.02 * GIB] }] })
    for (const width of [328, 760]) {
      const scene = sceneOf(data, frame(width))
      expect(scene.find).toBe('row')
      expect(texts(scene, 'value')).toEqual(['14.2\u00a0GiB', '20.5\u00a0MiB'])
      expect(texts(scene, 'tick')).toEqual([])
      expect(scene.slots.map((slot) => slot.title)).toEqual(data.labels)
      inside(scene)
    }
  })

  it('keep a stack in the order of its series and add it up', () => {
    const data = chart({ stacked: true, series: [{ name: 'A', values: [1, 2, 3] }, { name: 'B', values: [4, 0, 6] }] })
    const scene = sceneOf(data, frame())
    expect(scene.bars.map((bar) => [bar.slot, bar.tone])).toEqual([[0, 0], [0, 1], [1, 0], [2, 0], [2, 1]])
    expect(texts(scene, 'value')).toEqual(['5', '2', '9'])
    expect(scene.slots[0]!.rows).toEqual([{ name: 'A', text: '1', tone: 0 }, { name: 'B', text: '4', tone: 1 }, { name: 'Total', text: '5', tone: null }])
  })

  it('draw negative values below zero, standing and lying', () => {
    const values = [2.41, -1.2, 0.3, -3.05]
    const standing = sceneOf(chart({ labels: ['A', 'B', 'C', 'D'], series: [{ name: 'Change', values }] }), frame())
    const lying = sceneOf(chart({ labels: ['AT1G01010.1 like', 'AT1G01020.2 like', 'AT2G01050.1 like', 'AT3G05120.1 like'], series: [{ name: 'Change', values }] }), frame())
    expect([standing.find, lying.find]).toEqual(['column', 'row'])
    for (const scene of [standing, lying]) {
      expect(scene.grid.filter((line) => line.base)).toHaveLength(1)
      expect(texts(scene, 'value')).toContain('-3.05')
      inside(scene)
    }
  })

  it('name the sum of a stack outside of its bars, also below zero', () => {
    const data = chart({ stacked: true, labels: ['Mon'], series: [{ name: 'Added', values: [3] }, { name: 'Removed', values: [-6] }] })
    const standing = sceneOf(data, frame())
    const ends = standing.bars.flatMap((bar) => [...bar.path.matchAll(/[MV][\d.]+ ?([\d.]*)/g)].map((match) => Number(match[1] || match[0].slice(1))))
    expect(texts(standing, 'value')).toEqual(['-3'])
    expect(standing.texts.find((text) => text.look === 'value')!.y).toBeGreaterThan(Math.max(...ends))
    // The value keeps clear of the label below it.
    expect(standing.texts.find((text) => text.text === 'Mon')!.y - standing.texts.find((text) => text.look === 'value')!.y).toBeGreaterThanOrEqual(14)
    const lying = sceneOf({ ...data, labels: ['plant-genomics-annotations-2026'] }, frame(760))
    expect(lying.texts.find((text) => text.look === 'value')!.x).toBeLessThan(Math.min(...lying.bars.map((bar) => Number(/^M([\d.]+)/.exec(bar.path)![1]))))
  })

  it('keep the color of a series when another one is switched off', () => {
    const data = chart({ series: [{ name: 'A', values: [1, 2, 3] }, { name: 'B', values: [4, 5, 6] }] })
    const scene = sceneOf(data, frame(328, { hidden: new Set([0]) }))
    expect([...new Set(scene.bars.map((bar) => bar.tone))]).toEqual([1])
    expect(scene.slots[0]!.rows).toHaveLength(1)
  })

  it('stand close together when there are many, and lie in the large view', () => {
    const labels = Array.from({ length: 48 }, (_, index) => `sample-${index + 1}-leaf-tissue`)
    const data = chart({ labels, series: [{ name: 'Reads', values: labels.map((_, index) => index * 1000) }] })
    const small = sceneOf(data, frame())
    expect(small.find).toBe('column')
    expect(small.bars).toHaveLength(47)
    inside(small)
    expect(sceneOf(data, frame(900, { large: true })).find).toBe('row')
  })
})

describe('lines', () => {
  const months = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']

  it('break where a value is missing', () => {
    const scene = sceneOf(chart({ chart: 'line', labels: months, series: [{ name: 'Files', values: [1, 2, null, 4, 5, null] }] }), frame())
    expect(scene.lines).toHaveLength(2)
    expect(scene.slots[2]!.rows[0]!.text).toBe('No value')
    inside(scene)
  })

  it('leave a gap in a stacked area too, and let the next series stand on what is there', () => {
    const scene = sceneOf(chart({ chart: 'area', stacked: true, labels: months, series: [{ name: 'A', values: [1, 2, null, 4, 5, 6] }, { name: 'B', values: [1, 1, 1, 1, 1, 1] }] }), frame())
    expect(scene.areas.map((area) => area.tone)).toEqual([0, 0, 1])
    expect(scene.dots.filter((dot) => dot.tone === 0).map((dot) => dot.slot)).not.toContain(2)
    expect(scene.slots[2]!.rows.map((row) => row.text)).toEqual(['No value', '1', '1'])
    inside(scene)
  })

  it('stand on zero when every value is zero', () => {
    expect(texts(sceneOf(chart({ chart: 'line', series: [{ name: 'Runs', values: [0, 0, 0] }] }), frame()), 'tick').slice(0, 2)).toEqual(['0', '1'])
  })

  it('carry their names at the end where there is room and they lie apart', () => {
    const series = [{ name: 'Written', values: [1, 2, 3, 4, 5, 90] }, { name: 'Deleted', values: [1, 1, 1, 1, 1, 2] }]
    expect(texts(sceneOf(chart({ chart: 'line', labels: months, series }), frame(760)), 'label')).toEqual(['Written', 'Deleted'])
    expect(texts(sceneOf(chart({ chart: 'line', labels: months, series }), frame(328)), 'label')).toEqual([])
    const close = [{ name: 'Written', values: [1, 2, 3, 4, 5, 90] }, { name: 'Deleted', values: [1, 1, 1, 1, 1, 89] }]
    expect(texts(sceneOf(chart({ chart: 'line', labels: months, series: close }), frame(760)), 'label')).toEqual([])
  })

  it('show one single value as a named point', () => {
    const scene = sceneOf(chart({ chart: 'line', labels: ['Dec 2026'], series: [{ name: 'Runs', values: [42] }] }), frame())
    expect(scene.dots).toHaveLength(1)
    expect(texts(scene, 'value')).toEqual(['42'])
    inside(scene)
  })

  it('stand on each other as stacked areas', () => {
    const scene = sceneOf(chart({ chart: 'area', stacked: true, labels: months, series: [{ name: 'A', values: [1, 2, 3, 4, 5, 6] }, { name: 'B', values: [1, 1, 1, 1, 1, 1] }] }), frame())
    expect(scene.areas.every((area) => area.solid)).toBe(true)
    expect(scene.slots[5]!.rows.at(-1)).toEqual({ name: 'Total', text: '7', tone: null })
    inside(scene)
  })
})

describe('points and shares', () => {
  it('place points by their number across and find each of them', () => {
    const scene = sceneOf(chart({ chart: 'points', labels: ['1', '2', '10'], series: [{ name: 'Control', values: [5, null, 7] }, { name: 'Drought', values: [null, 3, 1] }] }), frame())
    expect(scene.find).toBe('nearest')
    expect(scene.slots.map((slot) => [slot.title, slot.rows[0]!.name])).toEqual([['1', 'Control'], ['2', 'Drought'], ['10', 'Control'], ['10', 'Drought']])
    const [first, second, third] = scene.dots
    expect(second!.x - first!.x).toBeLessThan((third!.x - second!.x) / 4)
    inside(scene)
  })

  it('name the year of points that lie years apart', () => {
    const scene = sceneOf(chart({ chart: 'points', labels: ['2024-03-01', '2025-06-14', '2026-04-20'], series: [{ name: 'Runs', values: [8, 4, 5] }] }), frame())
    const across = scene.texts.filter((text) => text.look === 'tick' && text.anchor === 'middle').map((text) => text.text)
    expect(across.length).toBeGreaterThan(1)
    for (const text of across) expect(text).toMatch(/^[A-Z][a-z]{2} 20\d\d$/)
  })

  it('order the shares by size, fold the small rest and leave empty parts out', () => {
    const data = chart({ chart: 'pie', labels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], series: [{ name: 'Stored', values: [3, 30, 14, 11, 9, 7, 0, 4] }] })
    const parts = ringParts(data)
    expect(parts.map((part) => part.name)).toEqual(['B', 'C', 'D', 'E', 'F', '2 others'])
    expect(parts.at(-1)).toMatchObject({ id: -1, value: 7, tone: 5 })
    expect(sceneOf(data, frame()).arcs).toHaveLength(6)
    expect([shareText(1, 3), shareText(1, 1000), shareText(0, 0)]).toEqual(['33%', '< 1%', '0%'])
  })

  it('draw one part as a whole ring', () => {
    const scene = sceneOf(chart({ chart: 'pie', labels: ['A'], series: [{ name: 'Stored', values: [3] }] }), frame())
    expect(scene.arcs).toHaveLength(1)
    inside(scene)
  })
})

describe('numbers of a chart', () => {
  it('draw a chart an older portal kept, with its four fields and any value', () => {
    for (const kind of ['bar', 'line', 'pie'] as const) inside(sceneOf({ title: 'Old', chart: kind, labels: ['A', 'B'], series: [{ name: 'Series 1', values: [3, 0] }] }, frame()))
    expect(hasValues(chart({ series: [] }))).toBe(false)
    expect(hasValues(chart({ series: [{ name: 'A', values: [null, null] }] }))).toBe(false)
    expect(hasValues(chart({ series: [{ name: 'A', values: [0, 0, 0] }] }))).toBe(true)
  })

  it('stay readable as a table, as CSV and as a sentence', () => {
    const data = chart({ unit: 'bytes', xLabel: 'Bucket', labels: ['raw', 'a,b'], series: [{ name: 'Stored', values: [2 * GIB, null] }] })
    expect(chartRows(data).rows[0]!.map((cell) => cell.text)).toEqual(['raw', '2\u00a0GiB'])
    expect(chartCsv(data).split('\r\n')).toEqual(['Bucket,Stored (bytes)', 'raw,2147483648', '"a,b",'])
    expect(chartSummary(data)).toBe('Bar chart: Runs. Highest raw with 2\u00a0GiB, lowest raw with 2\u00a0GiB.')
  })

  it('escape names in a picture and give every series its own look', () => {
    const svg = framePicture('<g/>', { width: 300, height: 100 }, { title: 'A <b> & "c"', legend: [{ name: '<script>', color: 'red' }, { name: 'B', color: 'red', dash: '7 4' }, { name: 'C', color: 'red', striped: true }] }, { ground: '#fff', ink: '#000' })
    expect(svg).toContain('A &lt;b&gt; &amp; &quot;c&quot;')
    expect(svg).not.toContain('<script>')
    // The legend of a picture tells its marks apart as the one on the page does.
    expect(svg).toContain('stroke-dasharray="7 4"')
    expect(svg).toContain('fill-opacity="0.35"')
    const looks = Array.from({ length: 12 }, (_, index) => JSON.stringify(toneOf(index)))
    expect(new Set(looks).size).toBe(12)
    // A line has no stripes, so its color and its dash alone tell it from the others.
    expect(new Set(Array.from({ length: 12 }, (_, index) => `${toneOf(index).color} ${toneOf(index).dash}`)).size).toBe(12)
  })
})
