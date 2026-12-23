// The words of a chart's labels: how wide they are, how they shorten in the middle, and how months
// and days read in the portal's own words.
import { formatClock, formatDate } from '@/lib/utils'

export const LABEL_SIZE = 12
// Inter at 12 px, for places without a canvas such as tests.
const LETTER = 6.4

let pen: CanvasRenderingContext2D | null | undefined

/** The width of a text in px at the size of the labels. */
export function textWidth(text: string, size = LABEL_SIZE, bold = false): number {
  if (pen === undefined) pen = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  if (!pen) return text.length * LETTER * (size / LABEL_SIZE)
  pen.font = `${bold ? 600 : 400} ${size}px Inter, ui-sans-serif, system-ui, sans-serif`
  // Digits and dashes stand in columns of one width, which a canvas does not measure on its own.
  return pen.measureText(text.replace(/[\d-]/g, '0')).width
}

/** The text at no more than `room` px, cut in the middle so its start and its end stay readable. */
export function fitText(text: string, room: number, size = LABEL_SIZE): string {
  if (textWidth(text, size) <= room) return text
  let low = 1
  let high = text.length - 1
  while (low < high) {
    const keep = Math.ceil((low + high) / 2)
    if (textWidth(cut(text, keep), size) <= room) low = keep
    else high = keep - 1
  }
  return cut(text, low)
}

function cut(text: string, keep: number): string {
  const tail = Math.floor(keep / 2)
  return `${text.slice(0, keep - tail)}…${tail ? text.slice(-tail) : ''}`
}

export type LabelKind = 'month' | 'day' | 'time' | 'text'

const MONTH = /^\d{4}-\d{2}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/

/** What all labels are: months, days or instants written as ISO text, or plain words. */
export function labelKind(labels: readonly string[]): LabelKind {
  const all = (pattern: RegExp) => labels.length > 0 && labels.every((label) => pattern.test(label.trim()) && !Number.isNaN(Date.parse(label)))
  if (all(MONTH)) return 'month'
  if (all(DAY)) return 'day'
  if (!all(TIME)) return 'text'
  return labels.every((label) => /[T ]00:00(:00(\.0+)?)?(Z|\+00:00)?$/.test(label.trim())) ? 'day' : 'time'
}

/** A label in full, as the values name it: "March 2026" is "Mar 2026", a day "12 Mar 2026". */
export function fullLabel(label: string, kind: LabelKind): string {
  if (kind === 'text') return label
  if (kind === 'time') return `${formatDate(label)}, ${formatClock(label)}`
  const day = formatDate(label.trim().slice(0, 10), true)
  return kind === 'month' ? day.replace(/^\d+ /, '') : day
}

/** The labels under an axis: the year only where it starts or changes, among the labels shown. */
export function axisLabels(labels: readonly string[], kind: LabelKind): string[] {
  if (kind === 'text') return [...labels]
  const spread = new Set(labels.map((label) => formatDate(label))).size
  let year = ''
  return labels.map((label) => {
    if (kind === 'time' && spread === 1) return formatClock(label)
    const full = kind === 'time' ? formatDate(label) : fullLabel(label, kind)
    const own = full.slice(-4)
    const text = own === year ? full.slice(0, -5) : full
    year = own
    return text
  })
}

/** Every how many-th label fits under an axis whose labels stand `slot` px apart. */
export function labelStep(widths: readonly number[], slot: number, gap = 10): number {
  const widest = Math.max(0, ...widths)
  return Math.max(1, Math.ceil((widest + gap) / Math.max(slot, 0.01)))
}
