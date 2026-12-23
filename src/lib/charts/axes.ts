// The round steps of a chart's axes, for numbers and for time.
import { formatClock, formatDate } from '@/lib/utils'

/** Round steps from the lowest to the highest value, about `count` of them; with `zero` the axis holds 0 too, with `whole` no step is below 1. */
export function ticksOf(low: number, high: number, zero = false, whole = false, count = 5): { min: number; max: number; ticks: number[] } {
  let lo = zero ? Math.min(low, 0) : low
  let hi = zero ? Math.max(high, 0) : high
  // Values without a real difference get room around them; huge ones that lie close together have no
  // step a number could still take, so the ticks would never reach the end.
  const least = Math.max(Math.abs(lo), Math.abs(hi)) * 1e-9
  if (hi - lo <= least) {
    lo -= Math.max(least, lo === hi ? 1 : 0)
    hi += Math.max(least, lo === hi ? 1 : 0)
  }
  const raw = (hi - lo) / count
  const size = 10 ** Math.floor(Math.log10(raw))
  const ratio = raw / size
  const step = Math.max((ratio < 1.5 ? 1 : ratio < 3.5 ? 2 : ratio < 7.5 ? 5 : 10) * size, whole ? 1 : 0)
  lo = Math.floor(lo / step + 1e-9) * step
  hi = Math.ceil(hi / step - 1e-9) * step
  const ticks: number[] = []
  for (let at = lo; at <= hi + step / 2; at += step) ticks.push(Number(at.toPrecision(10)))
  return { min: lo, max: hi, ticks }
}

const HOUR = 3_600_000
const DATE_STEPS = [HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, 24 * HOUR, 2 * 24 * HOUR, 7 * 24 * HOUR, 14 * 24 * HOUR, 30 * 24 * HOUR, 91 * 24 * HOUR, 365 * 24 * HOUR]

/** Ticks of a time axis in whole hours or days, written as a clock time or a short date. */
export function dateTicks(low: number, high: number): { min: number; max: number; ticks: number[]; text: (at: number) => string } {
  const span = Math.max(high - low, HOUR)
  const step = DATE_STEPS.find((entry) => span / entry <= 6) ?? DATE_STEPS.at(-1)!
  const min = Math.floor(low / step) * step
  const max = Math.max(Math.ceil(high / step) * step, min + step)
  const ticks: number[] = []
  for (let at = min; at <= max; at += step) ticks.push(at)
  const text = step < 24 * HOUR ? (at: number) => formatClock(at) : (at: number) => formatDate(at).replace(/ \d{4}$/, '')
  return { min, max, ticks, text }
}

/** A tick of a number axis, without the noise of floating point. */
export const tickText = (value: number) => String(Number(value.toPrecision(6)))
