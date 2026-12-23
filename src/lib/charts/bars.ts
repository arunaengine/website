// The bars of a chart: standing where the labels fit under them, lying where they are long. A lying
// bar ends at the slope of the logo, as every bar of the portal does.
import { ticksOf } from './axes'
import { emptyScene, shownSeries, valueAt, type ChartData, type Frame, type Scene, type Slot } from './scene'
import { scaleOf, tickTexts, unitOf, valueText } from './units'
import { axisLabels, fitText, fullLabel, labelKind, labelStep, textWidth } from './words'

type Series = ReturnType<typeof shownSeries>
interface Bar { from: number; to: number; tone: number; line: number }

/** The most lying bars of the card and of the large view; more of them stand side by side instead. */
const LYING = 12
const LYING_LARGE = 60
/** A label wider than this is a name to read, not a tick, so its bar lies beside it. */
const LONG = 84
/** How far the end of a bar leans, per px of its height: the slope of the logo. */
const SLOPE = Math.tan((35 * Math.PI) / 180)
const GAP = 2
/** The least length of a bar that is not zero, so it still shows. */
const LEAST = 4
const round = (value: number) => Number(value.toFixed(2))

export function barScene(data: ChartData, frame: Frame): Scene {
  const series = shownSeries(data, frame.hidden)
  const kind = labelKind(data.labels)
  const widest = Math.max(0, ...data.labels.map((label) => textWidth(label)))
  const fits = widest <= LONG && widest + 8 <= (frame.width - 48) / Math.max(data.labels.length, 1)
  const lying = kind === 'text' && !fits && data.labels.length <= (frame.large ? LYING_LARGE : LYING)
  return lying ? lyingBars(data, frame, series) : standingBars(data, frame, series)
}

/** The bars of one label: side by side, or on top of each other with the negative ones below zero. */
function barsAt(series: Series, index: number, stacked: boolean): Bar[] {
  let up = 0
  let down = 0
  return series.flatMap((entry, line) => {
    const value = valueAt(entry, index)
    if (!value) return []
    if (!stacked) return [{ from: 0, to: value, tone: entry.tone, line }]
    const from = value > 0 ? up : down
    if (value > 0) up += value
    else down += value
    return [{ from, to: from + value, tone: entry.tone, line: 0 }]
  })
}

const totalAt = (series: Series, index: number) => {
  const values = series.map((entry) => valueAt(entry, index)).filter((value) => value !== null)
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null
}

/** Where a stack ends on the side of its sum, so the sum stands outside of the bars. */
const endOf = (bars: Bar[], total: number) => (total < 0 ? Math.min(0, ...bars.map((bar) => bar.to)) : Math.max(0, ...bars.map((bar) => bar.to)))

/** What a slot tells: every series, and their sum where they stand on each other. */
export function slotRows(series: Series, index: number, unit: string, total: boolean): Slot['rows'] {
  const rows: Slot['rows'] = series.map((entry) => ({ name: entry.name, text: valueText(valueAt(entry, index), unit), tone: entry.tone }))
  if (total && series.length > 1) rows.push({ name: 'Total', text: valueText(totalAt(series, index), unit), tone: null })
  return rows
}

function extent(rows: Bar[][]): { low: number; high: number } {
  const ends = rows.flatMap((bars) => bars.map((bar) => bar.to))
  return { low: Math.min(0, ...ends), high: Math.max(0, ...ends) }
}

// ---- Lying ----

function lyingBars(data: ChartData, frame: Frame, series: Series): Scene {
  const unit = unitOf(data.unit)
  const stacked = Boolean(data.stacked) && series.length > 1
  const lines = stacked ? 1 : Math.max(series.length, 1)
  const rows = data.labels.map((_, index) => barsAt(series, index, stacked))
  const { low, high } = extent(rows)
  // In a narrow card the name and the value stand above the bar, which then has the whole width.
  const above = frame.width < 480 && low === 0
  const beside = above && lines === 1
  const values = data.labels.map((_, index) => (stacked ? [valueText(totalAt(series, index), unit)] : series.map((entry) => valueText(valueAt(entry, index), unit))))
  const textRoom = (negative: boolean) => Math.max(0, ...rows.flatMap((_, index) => values[index]!.map((text, line) => ((((stacked ? totalAt(series, index) : valueAt(series[line]!, index)) ?? 0) < 0) === negative ? textWidth(text) + 8 : 0))))
  const names = above ? 0 : Math.min(frame.width * 0.38, Math.max(...data.labels.map((label) => textWidth(label))) + 12)
  const left = names + (low < 0 ? textRoom(true) : 0)
  const right = frame.width - (beside ? 6 : textRoom(false) + 4)
  const thick = above ? 8 : lines > 1 ? 10 : 14
  const pitch = lines > 1 ? 14 : thick
  const head = above ? 20 : 0
  const gap = above ? 12 : lines > 1 ? 12 : 13
  const row = head + lines * pitch + gap
  const top = data.xLabel || data.yLabel ? 22 : 0
  const scene = emptyScene(frame.width, Math.ceil(top + rows.length * row - (above ? 6 : 0)), 'row')
  const x = (value: number) => left + ((value - low) / (high - low || 1)) * (right - left)
  if (data.xLabel) scene.texts.push({ x: 0, y: 11, text: data.xLabel, anchor: 'start', look: 'caption' })
  if (data.yLabel) scene.texts.push({ x: frame.width, y: 11, text: data.yLabel, anchor: 'end', look: 'caption' })
  if (!above) scene.grid.push({ x1: round(x(0)), x2: round(x(0)), y1: top, y2: top + rows.length * row - gap / 2, base: true })
  data.labels.forEach((label, index) => {
    const y = top + index * row
    const first = y + head + (above ? 0 : gap / 2)
    const room = beside ? frame.width - textWidth(values[index]![0] ?? '') - 14 : above ? frame.width : names - 12
    const name = fitText(label, room)
    scene.texts.push({ x: above ? 0 : names - 12, y: above ? y + 13 : first + (lines * pitch) / 2 + 4, text: name, anchor: above ? 'start' : 'end', look: 'label', ...(name === label ? {} : { full: label }) })
    for (const bar of rows[index]!) {
      const at = first + bar.line * pitch
      const [from, to] = [x(Math.min(bar.from, bar.to)), x(Math.max(bar.from, bar.to))]
      const path = leaning(bar.from === 0 ? from : from + GAP / 2, Math.max(to, from + LEAST), at, thick, bar.from !== 0, bar.to > 0)
      scene.bars.push({ path, tone: bar.tone, slot: index })
    }
    values[index]!.forEach((text, line) => {
      const value = (stacked ? totalAt(series, index) : valueAt(series[line]!, index)) ?? 0
      const end = stacked ? endOf(rows[index]!, value) : value
      if (beside) scene.texts.push({ x: frame.width, y: y + 13, text, anchor: 'end', look: 'value' })
      else scene.texts.push({ x: round(x(end) + (value < 0 ? -8 : 10)), y: first + line * pitch + thick / 2 + 4, text, anchor: value < 0 ? 'end' : 'start', look: 'value' })
    })
    scene.slots.push({ x: 0, y, width: frame.width, height: row, tipX: frame.width / 2, tipY: y + row + 8, title: label, rows: slotRows(series, index, unit, stacked) })
  })
  return scene
}

/** A lying bar whose end leans like the logo; its start stands on the zero line, or leans in a stack. */
function leaning(from: number, to: number, y: number, height: number, leanStart: boolean, rightward: boolean): string {
  const lean = Math.min((height * SLOPE) / 2, Math.max(to - from, 0) / 2)
  const [startLean, endLean] = rightward ? [leanStart ? lean : 0, lean] : [lean, leanStart ? lean : 0]
  return `M${round(from + startLean)} ${round(y)}H${round(to + endLean)}L${round(to - endLean)} ${round(y + height)}H${round(from - startLean)}Z`
}

// ---- Standing ----

function standingBars(data: ChartData, frame: Frame, series: Series): Scene {
  const unit = unitOf(data.unit)
  const stacked = Boolean(data.stacked) && series.length > 1
  const lines = stacked ? 1 : Math.max(series.length, 1)
  const rows = data.labels.map((_, index) => barsAt(series, index, stacked))
  const { low, high } = extent(rows)
  // The value of a bar below zero stands between its end and the labels.
  const foot = low < 0 ? 14 : 0
  const box = plotBox(data, frame, { low, high, zero: true, whole: wholeValues(data), foot })
  const slot = (box.right - box.left) / Math.max(data.labels.length, 1)
  const thick = Math.max(1, Math.min(lines > 1 ? 28 : 40, (Math.min(slot * 0.74, slot - 1) - (lines - 1) * GAP) / lines))
  const group = lines * thick + (lines - 1) * GAP
  const scene = box.scene
  const values = data.labels.map((_, index) => (stacked ? [totalAt(series, index)] : series.map((entry) => valueAt(entry, index))))
  const roomy = values.every((list) => list.every((value) => value === null || textWidth(valueText(value, unit)) <= (lines > 1 ? thick + GAP : slot - 4)))
  data.labels.forEach((label, index) => {
    const start = box.left + slot * index + (slot - group) / 2
    const bars = rows[index]!
    for (const bar of bars) {
      const at = start + bar.line * (thick + GAP)
      const last = !stacked || bar.to === (bar.to > 0 ? Math.max(...bars.map((entry) => entry.to)) : Math.min(...bars.map((entry) => entry.to)))
      const base = bar.from === 0 ? box.y(0) : box.y(bar.from) + (bar.to > 0 ? -GAP : GAP)
      scene.bars.push({ path: upright(at, thick, base, box.y(bar.to), last ? 3 : 0), tone: bar.tone, slot: index })
    }
    if (roomy) values[index]!.forEach((value, line) => {
      if (value === null) return
      const end = stacked ? endOf(bars, value) : value
      scene.texts.push({ x: round(start + (stacked ? 0 : line * (thick + GAP)) + thick / 2), y: round(box.y(end) + (value < 0 ? 14 : -6)), text: valueText(value, unit), anchor: 'middle', look: 'value' })
    })
    scene.slots.push({ x: box.left + slot * index, y: 0, width: slot, height: frame.height, tipX: box.left + slot * (index + 0.5), tipY: box.y(Math.max(0, ...bars.map((bar) => bar.to))), half: group / 2, title: fullLabel(label, labelKind(data.labels)), rows: slotRows(series, index, unit, stacked) })
  })
  placeLabels(data, scene, (index) => box.left + slot * (index + 0.5), slot, box.bottom + foot)
  return scene
}

/** A standing bar from its base to its end, round at the end only. */
function upright(x: number, width: number, base: number, end: number, corner: number): string {
  const up = end <= base
  const height = Math.max(Math.abs(base - end), 1)
  const top = up ? base - height : base + height
  const r = Math.min(corner, width / 2, height)
  const inner = up ? top + r : top - r
  return `M${round(x)} ${round(base)}V${round(inner)}Q${round(x)} ${round(top)} ${round(x + r)} ${round(top)}H${round(x + width - r)}Q${round(x + width)} ${round(top)} ${round(x + width)} ${round(inner)}V${round(base)}Z`
}

// ---- The axes a standing chart and a line share ----

export const wholeValues = (data: ChartData) => unitOf(data.unit) !== 'bytes' && data.series.every((entry) => entry.values.every((value) => value === null || Number.isInteger(value)))

export interface PlotBox { scene: Scene; left: number; right: number; top: number; bottom: number; y: (value: number) => number }

/** The room inside the axes: round ticks upward with quiet lines, the name of the values above them. */
export function plotBox(data: ChartData, frame: Frame, range: { low: number; high: number; zero: boolean; whole: boolean; right?: number; foot?: number }): PlotBox {
  // Values that are all zero stand on an axis that rises from it.
  const high = range.low === 0 && range.high === 0 ? 1 : range.high
  const scale = scaleOf(unitOf(data.unit), Math.max(Math.abs(range.low), Math.abs(high)))
  const axis = ticksOf(range.low / scale.divide, high / scale.divide, range.zero, range.whole && scale.divide === 1, frame.height > 300 ? 5 : 3.4)
  const texts = tickTexts(axis.ticks, scale.suffix)
  const left = Math.max(...texts.map((text) => textWidth(text))) + 10
  const right = frame.width - (range.right ?? 2)
  const top = data.yLabel ? 32 : 14
  const bottom = frame.height - 22 - (data.xLabel ? 20 : 0) - (range.foot ?? 0)
  const scene = emptyScene(frame.width, frame.height, 'column')
  const at = (tick: number) => bottom - ((tick - axis.min) / (axis.max - axis.min || 1)) * (bottom - top)
  axis.ticks.forEach((tick, index) => {
    const y = round(at(tick))
    scene.grid.push({ x1: left, x2: right, y1: y, y2: y, ...(tick === 0 ? { base: true } : {}) })
    scene.texts.push({ x: left - 8, y: y + 4, text: texts[index]!, anchor: 'end', look: 'tick' })
  })
  if (data.yLabel) scene.texts.push({ x: 0, y: 11, text: data.yLabel, anchor: 'start', look: 'caption' })
  if (data.xLabel) scene.texts.push({ x: (left + right) / 2, y: frame.height - 4, text: data.xLabel, anchor: 'middle', look: 'caption' })
  return { scene, left, right, top, bottom, y: (value) => at(value / scale.divide) }
}

/** The labels under the axis: all where they fit, else every second, third and so on. */
export function placeLabels(data: ChartData, scene: Scene, x: (index: number) => number, slot: number, bottom: number) {
  const kind = labelKind(data.labels)
  const long = kind === 'text' ? data.labels.map((label) => fitText(label, Math.max(slot - 8, scene.width * 0.45))) : data.labels.map((label) => fullLabel(label, kind).slice(0, 6))
  const step = labelStep(long.map((label) => textWidth(label)), slot)
  const picked = data.labels.map((_, index) => index).filter((index) => index % step === 0)
  const words = axisLabels(picked.map((index) => data.labels[index]!), kind)
  let end = -Infinity
  picked.forEach((index, place) => {
    const text = kind === 'text' ? long[index]! : words[place]!
    const width = textWidth(text)
    const at = Math.min(Math.max(x(index), width / 2), scene.width - width / 2)
    if (at - width / 2 < end + 6) return
    end = at + width / 2
    scene.texts.push({ x: round(at), y: bottom + 18, text, anchor: 'middle', look: 'tick', ...(text === data.labels[index] || kind !== 'text' ? {} : { full: data.labels[index]! }) })
  })
}
