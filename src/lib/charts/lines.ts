// The lines and areas of a chart over one row of labels, with a gap where a value is missing.
import { areaPath, linePath, type ChartPoint } from '@/lib/chartPaths'
import { placeLabels, plotBox, slotRows, wholeValues } from './bars'
import { shownSeries, valueAt, type ChartData, type Frame, type Scene } from './scene'
import { unitOf, valueText } from './units'
import { fitText, fullLabel, labelKind, textWidth } from './words'

/** From this width on, lines carry their name at their end. */
const NAMED_FROM = 560
/** The least room between two names at the ends of lines. */
const APART = 15

export function lineScene(data: ChartData, frame: Frame): Scene {
  const series = shownSeries(data, frame.hidden)
  const unit = unitOf(data.unit)
  const area = data.chart === 'area'
  const stacked = area && Boolean(data.stacked) && series.length > 1
  const floors = data.labels.map(() => 0)
  // Stacked areas carry the sum so far; anything else stands on its own value.
  const levels = series.map((entry) => data.labels.map((_, index) => {
    const value = valueAt(entry, index)
    if (!stacked || value === null) return { from: 0, to: value }
    const from = floors[index]!
    floors[index] = from + value
    return { from, to: floors[index]! }
  }))
  const all = levels.flatMap((level) => level.map((point) => point.to)).filter((value) => value !== null)
  const [low, high] = [Math.min(...all, Infinity), Math.max(...all, -Infinity)]
  // A line far above zero keeps its own range; an area and a line near zero start at zero.
  const zero = area || data.labels.length === 1 || !(low > 0 && low > high * 0.6)
  const names = series.length > 1 && !stacked && frame.width >= NAMED_FROM
  const right = names ? Math.min(160, Math.max(...series.map((entry) => textWidth(entry.name)))) + 14 : 8
  const box = plotBox(data, frame, { low: all.length ? low : 0, high: all.length ? high : 1, zero, whole: wholeValues(data), right })
  const count = data.labels.length
  const inset = 6
  const [from, to] = [box.left + inset, box.right - inset]
  const step = count > 1 ? (to - from) / (count - 1) : 0
  const x = (index: number) => (count > 1 ? from + step * index : (from + to) / 2)
  const floor = zero && low < 0 ? box.y(0) : box.bottom
  const ends: Array<{ y: number; name: string }> = []

  levels.forEach((level, place) => {
    const tone = series[place]!.tone
    const points = level.map((point, index) => (point.to === null ? null : { x: x(index), y: box.y(point.to), base: box.y(point.from) }))
    for (const run of runsOf(points)) {
      if (stacked) box.scene.areas.push({ path: between(run), tone, solid: true })
      else if (area || series.length === 1) box.scene.areas.push({ path: areaPath(run, floor), tone })
      if (run.length > 1) box.scene.lines.push({ path: linePath(run), tone })
    }
    points.forEach((point, index) => {
      if (!point) return
      const alone = !points[index - 1] && !points[index + 1]
      const last = !points.slice(index + 1).some(Boolean)
      box.scene.dots.push({ x: point.x, y: point.y, tone, slot: index, ...(alone || last || count <= 8 ? {} : { quiet: true }) })
      if (last) ends.push({ y: point.y, name: series[place]!.name })
    })
  })
  if (names) nameEnds(box.scene, ends, box.right + 4, right - 8)
  if (count === 1 || (series.length === 1 && frame.width >= 420)) nameValues(data, box.scene, unit)
  data.labels.forEach((label, index) => {
    const width = Math.max(step, 24)
    const tops = levels.map((level) => level[index]!.to).filter((value) => value !== null)
    box.scene.slots.push({ x: x(index) - width / 2, y: 0, width, height: frame.height, tipX: x(index), tipY: tops.length ? box.y(Math.max(...tops)) : box.top, title: fullLabel(label, labelKind(data.labels)), rows: slotRows(series, index, unit, stacked) })
  })
  placeLabels(data, box.scene, x, count > 1 ? step : to - from, box.bottom)
  return box.scene
}

/** A point of a line and the height it stands on. */
interface Level extends ChartPoint { base: number }

/** The stretches without a gap. */
function runsOf(points: Array<Level | null>): Level[][] {
  const runs: Level[][] = []
  points.forEach((point, index) => {
    if (!point) return
    if (index === 0 || !points[index - 1]) runs.push([])
    runs.at(-1)!.push(point)
  })
  return runs
}

/** The area from a line down to what it stands on. */
const between = (run: Level[]) => `${linePath(run)} ${linePath(run.map(({ x, base }) => ({ x, y: base })).reverse()).replace('M', 'L')} Z`

/** The name of each line at its end, only where the ends lie far enough apart to tell them. */
function nameEnds(scene: Scene, ends: Array<{ y: number; name: string }>, x: number, room: number) {
  const sorted = [...ends].sort((a, b) => a.y - b.y)
  if (sorted.some((end, index) => index > 0 && end.y - sorted[index - 1]!.y < APART)) return
  for (const end of ends) {
    const name = fitText(end.name, room)
    scene.texts.push({ x, y: end.y + 4, text: name, anchor: 'start', look: 'label', ...(name === end.name ? {} : { full: end.name }) })
  }
}

/** A single line names its last value, and a single point each value there is. */
function nameValues(data: ChartData, scene: Scene, unit: string) {
  const last = scene.dots.filter((dot) => !dot.quiet).slice(data.labels.length === 1 ? 0 : -1)
  for (const dot of last) {
    const text = valueText(valueAt(data.series[dot.tone]!, dot.slot), unit)
    scene.texts.push({ x: Math.min(dot.x, scene.width - textWidth(text) / 2 - 2), y: dot.y - 10, text, anchor: 'middle', look: 'value' })
  }
}
