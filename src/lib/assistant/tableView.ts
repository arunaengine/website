// How a table card reads: what each column holds, how its cells are written and sorted, and which
// columns fit into a narrow card.
import { unitOf, valueText } from '@/lib/charts/units'
import { textWidth } from '@/lib/charts/words'
import { stateTone } from '@/lib/stateBadge'
import { formatDateTime, relativeTime, truncateMiddle } from '@/lib/utils'

export type ColumnKind = 'text' | 'number' | 'bytes' | 'date' | 'state'

export interface TableColumn {
  name: string
  kind: ColumnKind
  /** The unit of its numbers, such as "bytes"; empty for plain numbers. */
  unit: string
}

export interface TableCell {
  /** What the card writes. */
  text: string
  /** The exact value, for the tooltip and a copy. */
  exact: string
}

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/
const ID_LIKE = /^"?[A-Za-z0-9]{24,}(-[A-Za-z0-9]+)?"?$/
// A number people wrote, with separators and perhaps a unit: "1,204", "41.2 GiB", "12%", "3 min".
const FIGURE = /^([-+]?[\d,]*\.?\d+(?:e[-+]?\d+)?)[\s\u00a0]?(%|[a-zµ°/]{0,8})$/i
const SIZES: Record<string, number> = { b: 1, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4, pib: 1024 ** 5, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, s: 1, sec: 1, min: 60, h: 3600, d: 86_400 }

/** What people and tools write where there is no value, such as the NA of an R result. */
const NONE = /^(?:n\/?a|nan|null|none|[-–\u2014])?$/i

/** The exact text of a value, as it is copied. */
export function exactText(value: unknown): string {
  if (value === null || value === undefined) return ''
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

/** The number a cell stands for, in one unit for its column; null when it is no number. */
export function cellNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const match = typeof value === 'string' ? FIGURE.exec(value.trim()) : null
  if (!match) return null
  const number = Number(match[1]!.replace(/,/g, ''))
  return Number.isFinite(number) ? number * (SIZES[match[2]!.toLowerCase()] ?? 1) : null
}

/** What a column holds, from its name and all of its values. */
export function columnOf(name: string, values: readonly unknown[], unit = ''): TableColumn {
  const given = values.filter((value) => !NONE.test(exactText(value).trim()))
  const numbers = given.length > 0 && given.every((value) => cellNumber(value) !== null)
  const raw = given.every((value) => typeof value === 'number' || /^\d+$/.test(exactText(value)))
  if (numbers && raw && !unit && /\bbytes?\b|^size$/i.test(name) && given.every((value) => Number.isInteger(Number(value)) && Number(value) >= 0)) return { name: name.replace(/\s*\(?\bbytes\)?$/i, '') || name, kind: 'bytes', unit: 'bytes' }
  if (numbers) return { name, kind: unitOf(unit) === 'bytes' ? 'bytes' : 'number', unit: unit ? unitOf(unit) : '' }
  if (given.length && given.every((value) => INSTANT.test(exactText(value)))) return { name, kind: 'date', unit: '' }
  // Only a column that is named so holds states, and only words the portal knows become one.
  if (/^(state|status)$/i.test(name.trim())) return { name, kind: 'state', unit: '' }
  return { name, kind: 'text', unit: '' }
}

/** True when the portal knows the word as a state, so it may wear the pill of one. */
export const isState = (word: string) => stateTone(word) !== 'count' || word.trim().toLowerCase() === 'unknown'

/** A cell in the portal's words: sizes with their unit, dates as time ago, long ids shortened. */
export function cellText(value: unknown, column: TableColumn, linked = false): TableCell {
  const exact = exactText(value)
  if (!exact || linked) return { text: exact, exact }
  if (NONE.test(exact.trim())) return { text: exact, exact }
  if (column.unit) return { text: valueText(cellNumber(value), column.unit), exact }
  if (column.kind === 'date') return { text: relativeTime(exact), exact: formatDateTime(exact) }
  // A year or an id keeps its digits together; a count from ten thousand on gets its separators.
  if (typeof value === 'number') return { text: Math.abs(value) >= 10_000 || !Number.isInteger(value) ? valueText(value, 'count') : exact, exact }
  if (INSTANT.test(exact)) return { text: relativeTime(exact), exact: formatDateTime(exact) }
  return { text: ID_LIKE.test(exact) ? truncateMiddle(exact, 8, 5) : exact, exact }
}

/** Orders two cells of a column; a cell without a value stands last in both directions. */
export function compareCells(a: unknown, b: unknown, descending: boolean): number {
  const [left, right] = [exactText(a), exactText(b)]
  const [empty, blank] = [NONE.test(left.trim()), NONE.test(right.trim())]
  if (empty || blank) return Number(empty) - Number(blank)
  const [x, y] = [cellNumber(a), cellNumber(b)]
  const order = x !== null && y !== null ? x - y : left.localeCompare(right, 'en', { numeric: true })
  return descending ? -order : order
}

// The room beside a text in its cell, with a little to spare for a font that runs wider.
const PADDING = 28
const WIDEST = 260
const LEAST = 112

/**
 * How many columns, from the left, a card of this width shows without squeezing them. The first one
 * may shorten its text; every other one needs its whole width.
 */
export function columnsThatFit(columns: readonly string[], cells: readonly (readonly string[])[], width: number): number {
  const needs = columns.map((name, index) => Math.min(WIDEST, Math.max(textWidth(name) + 16, ...cells.map((row) => textWidth(row[index] ?? '', 13)))) + PADDING)
  let used = Math.min(needs[0] ?? 0, Math.max(LEAST, width * 0.4))
  let count = 1
  while (count < columns.length && used + needs[count]! <= width) used += needs[count++]!
  return count
}
