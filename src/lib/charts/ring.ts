// The shares of a whole as a ring, largest first, with the small rest folded into one part.
import { emptyScene, valueAt, type ChartData, type Frame, type Scene } from './scene'
import { unitOf, valueText } from './units'

/** One part of the ring: its place among the labels, or -1 for the folded rest. */
export interface RingPart {
  id: number
  name: string
  value: number
  /** The color of the part, by its size among all parts, so switching one off moves none. */
  tone: number
}

const PARTS = 6

/** The parts of the first series, largest first; a part at zero or below draws nothing. */
export function ringParts(data: ChartData): RingPart[] {
  const first = data.series[0]
  if (!first) return []
  const parts = data.labels.map((name, id) => ({ id, name, value: valueAt(first, id) ?? 0 })).filter((part) => part.value > 0).sort((a, b) => b.value - a.value)
  const kept = parts.length > PARTS ? parts.slice(0, PARTS - 1) : parts
  const rest = parts.slice(kept.length)
  if (rest.length) kept.push({ id: -1, name: `${rest.length} others`, value: rest.reduce((sum, part) => sum + part.value, 0) })
  return kept.map((part, tone) => ({ ...part, tone }))
}

/** A share in whole percent; what rounds to nothing says so. */
export function shareText(value: number, total: number): string {
  const share = total > 0 ? (value / total) * 100 : 0
  return share > 0 && share < 1 ? '< 1%' : `${Math.round(share)}%`
}

export function ringScene(data: ChartData, frame: Frame): Scene {
  const size = Math.min(frame.width, frame.height)
  const scene = emptyScene(size, size, 'arc')
  const unit = unitOf(data.unit)
  const parts = ringParts(data).filter((part) => !frame.hidden.has(part.id))
  const total = parts.reduce((sum, part) => sum + part.value, 0)
  const radius = size / 2 - 1
  const inner = radius * 0.66
  let turn = 0
  parts.forEach((part, slot) => {
    const sweep = (part.value / total) * 2 * Math.PI
    scene.arcs.push({ path: arcPath(size / 2, radius, inner, turn, turn + sweep, parts.length > 1 ? 1 : 0), tone: part.tone, slot })
    const middle = turn + sweep / 2
    scene.slots.push({ x: 0, y: 0, width: size, height: size, tipX: size / 2 + Math.sin(middle) * radius, tipY: size / 2 - Math.cos(middle) * radius, title: part.name, rows: [{ name: shareText(part.value, total), text: valueText(part.value, unit), tone: part.tone }] })
    turn += sweep
  })
  return scene
}

/** One part between two angles, clockwise from the top, with `gap` px kept free at each side. */
function arcPath(center: number, outer: number, inner: number, from: number, to: number, gap: number): string {
  const at = (radius: number, angle: number) => `${(center + Math.sin(angle) * radius).toFixed(2)} ${(center - Math.cos(angle) * radius).toFixed(2)}`
  // A full circle has no two different ends, so it is drawn as two halves.
  if (to - from > 2 * Math.PI - 1e-6) {
    const half = from + Math.PI
    return `M${at(outer, from)}A${outer} ${outer} 0 1 1 ${at(outer, half)}A${outer} ${outer} 0 1 1 ${at(outer, from)}ZM${at(inner, from)}A${inner} ${inner} 0 1 0 ${at(inner, half)}A${inner} ${inner} 0 1 0 ${at(inner, from)}Z`
  }
  const [far, near] = [gap / outer, gap / inner]
  const thin = to - from <= 2 * near
  const [a, b, c, d] = thin ? [from + (to - from) * 0.2, to - (to - from) * 0.2, to - (to - from) * 0.2, from + (to - from) * 0.2] : [from + far, to - far, to - near, from + near]
  const large = (start: number, end: number) => (end - start > Math.PI ? 1 : 0)
  return `M${at(outer, a!)}A${outer.toFixed(2)} ${outer.toFixed(2)} 0 ${large(a!, b!)} 1 ${at(outer, b!)}L${at(inner, c!)}A${inner.toFixed(2)} ${inner.toFixed(2)} 0 ${large(d!, c!)} 0 ${at(inner, d!)}Z`
}
