// The points of a chart: a number or a date across, a value upward, one color per series.
import { dateTicks, ticksOf } from './axes'
import { placeLabels, plotBox, wholeValues } from './bars'
import { shownSeries, valueAt, type ChartData, type Frame, type Scene } from './scene'
import { numberText, unitOf, valueText } from './units'
import { fullLabel, labelKind, textWidth } from './words'
import { formatDate } from '@/lib/utils'

const YEAR = 365 * 86_400_000

export function pointScene(data: ChartData, frame: Frame): Scene {
  const series = shownSeries(data, frame.hidden)
  const unit = unitOf(data.unit)
  const across = placesOf(data.labels)
  const ys = series.flatMap((entry) => data.labels.map((_, index) => valueAt(entry, index)).filter((value) => value !== null))
  const [low, high] = ys.length ? [Math.min(...ys), Math.max(...ys)] : [0, 1]
  const box = plotBox(data, frame, { low, high, zero: low >= 0 && low <= high * 0.4, whole: wholeValues(data), right: 8 })
  const [from, to] = [box.left + 8, box.right - 8]
  const x = (value: number) => from + ((value - across.min) / (across.max - across.min || 1)) * (to - from)
  let end = -Infinity
  for (const tick of across.ticks) {
    const text = across.text(tick)
    const width = textWidth(text)
    const at = Math.min(Math.max(x(tick), width / 2), frame.width - width / 2)
    if (at - width / 2 < end + 8) continue
    end = at + width / 2
    box.scene.texts.push({ x: at, y: box.bottom + 18, text, anchor: 'middle', look: 'tick' })
  }
  if (!across.ticks.length) placeLabels(data, box.scene, (index) => x(across.at[index]!), (to - from) / Math.max(data.labels.length - 1, 1), box.bottom)
  const kind = labelKind(data.labels)
  const marks = data.labels.flatMap((label, index) => series.flatMap((entry) => {
    const value = valueAt(entry, index)
    return value === null || Number.isNaN(across.at[index]!) ? [] : [{ x: x(across.at[index]!), y: box.y(value), tone: entry.tone, name: entry.name, text: valueText(value, unit), label: fullLabel(label, kind) }]
  })).sort((a, b) => a.x - b.x)
  marks.forEach((mark, slot) => {
    box.scene.dots.push({ x: mark.x, y: mark.y, tone: mark.tone, slot })
    box.scene.slots.push({ x: mark.x - 12, y: mark.y - 12, width: 24, height: 24, tipX: mark.x, tipY: mark.y, title: data.xLabel ? `${data.xLabel}: ${mark.label}` : mark.label, rows: [{ name: mark.name, text: mark.text, tone: mark.tone }] })
  })
  return { ...box.scene, find: 'nearest' }
}

interface Across { at: number[]; min: number; max: number; ticks: number[]; text: (tick: number) => string }

/** Where the labels stand: on a number axis, on a time axis, or one after another as words. */
function placesOf(labels: string[]): Across {
  const numbers = labels.map((label) => (label.trim() ? Number(label.replace(/,(?=\d{3}\b)/g, '')) : NaN))
  if (labels.length && numbers.every(Number.isFinite)) {
    const axis = ticksOf(Math.min(...numbers), Math.max(...numbers), false, numbers.every(Number.isInteger))
    return { at: numbers, ...axis, text: (tick) => numberText(tick) }
  }
  if (labelKind(labels) !== 'text') {
    const times = labels.map((label) => Date.parse(label))
    const [first, last] = [Math.min(...times), Math.max(...times)]
    // Over most of a year or longer a tick names its month and year, as "12 Mar" could be any year.
    const long = last - first > YEAR * 0.8 ? { text: (at: number) => formatDate(at, true).replace(/^\d+ /, '') } : {}
    return { at: times, ...dateTicks(first, last), ...long }
  }
  return { at: labels.map((_, index) => index), min: 0, max: Math.max(labels.length - 1, 1), ticks: [], text: String }
}
