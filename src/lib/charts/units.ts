// The units of a chart: how a value reads in full, and the one step all ticks of an axis share.
import { formatBytes, formatNumber } from '@/lib/utils'

/** What an axis divides its values by, and the unit its last tick carries. */
export interface AxisScale {
  divide: number
  suffix: string
}

const SPACE = '\u00a0'
const BYTES = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
const NAMES: Record<string, string> = {
  b: 'bytes', byte: 'bytes', bytes: 'bytes',
  '%': 'percent', percent: 'percent', percentage: 'percent', pct: 'percent',
  ms: 'milliseconds', millisecond: 'milliseconds', milliseconds: 'milliseconds',
  s: 'seconds', sec: 'seconds', second: 'seconds', seconds: 'seconds',
  min: 'minutes', mins: 'minutes', minute: 'minutes', minutes: 'minutes',
  h: 'hours', hr: 'hours', hour: 'hours', hours: 'hours',
  '': 'count', count: 'count', counts: 'count', number: 'count', none: 'count',
}
/** Seconds in one of each time unit; a time is drawn in the largest step that keeps it readable. */
const TIMES: Record<string, number> = { milliseconds: 0.001, seconds: 1, minutes: 60, hours: 3600 }
const TIME_STEPS: Array<[from: number, seconds: number, suffix: string]> = [[172_800, 86_400, 'd'], [7200, 3600, 'h'], [120, 60, 'min'], [1, 1, 's'], [0, 0.001, 'ms']]

/** The unit by its one name; a unit the portal does not know stays as it is written, such as "g". */
export function unitOf(raw: string | undefined): string {
  const word = (raw ?? '').replace(/\s+/g, ' ').trim()
  return NAMES[word.toLowerCase()] ?? word.slice(0, 16)
}

/** The step an axis up to `top` is written in: 1,024³ for GiB, 60 for hours of a value in minutes. */
export function scaleOf(unit: string, top: number): AxisScale {
  const size = Math.abs(top)
  if (unit === 'bytes') {
    const step = size >= 1 ? Math.min(BYTES.length - 1, Math.floor(Math.log2(size) / 10)) : 0
    return { divide: 1024 ** step, suffix: BYTES[step]! }
  }
  if (unit in TIMES) {
    const [, seconds, suffix] = TIME_STEPS.find(([from]) => size * TIMES[unit]! >= from) ?? TIME_STEPS.at(-1)!
    return { divide: seconds / TIMES[unit]!, suffix }
  }
  return { divide: 1, suffix: unit === 'count' ? '' : unit === 'percent' ? '%' : unit }
}

const joined = (text: string, suffix: string) => (suffix === '%' ? `${text}%` : suffix ? `${text}${SPACE}${suffix}` : text)

/** A number in full, with thousands separators and no noise of floating point. */
export function numberText(value: number, digits = 2): string {
  const size = Math.abs(value)
  if (size > 0 && (size < 0.0001 || size >= 1e15)) return value.toExponential(2).replace('e+', 'e')
  if (size >= 1 || size === 0) return formatNumber(Number(value.toFixed(digits)))
  return String(Number(value.toPrecision(3)))
}

/** A value as people read it: "14.2 GiB", "1.5 h", "45.2%", "120,345" or "82.4 g". */
export function valueText(value: number | null | undefined, unit: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'No value'
  if (unit === 'bytes') return value < 0 ? `-${formatBytes(-value)}` : formatBytes(value)
  const { divide, suffix } = scaleOf(unit, value)
  return joined(numberText(value / divide, unit === 'count' ? 2 : unit in TIMES || unit === 'percent' ? 1 : 2), suffix)
}

/** The ticks of an axis; only the last one carries the unit, so the others stay short. */
export function tickTexts(ticks: number[], suffix: string): string[] {
  return ticks.map((tick, index) => (index === ticks.length - 1 ? joined(numberText(tick), suffix) : numberText(tick)))
}
