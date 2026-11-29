// What a Number or a Table shows in the room its window has. Content is dropped whole, in a fixed
// order, never cut in the middle of a line; scrolling inside the window is the last resort.

/** The measured heights of a Number's parts, in px; null for a part it does not have. */
export interface NumberParts {
  value: number
  /** The line under the value, its short form and its least form (each the same where it cannot be shorter). */
  line: number | null
  shortLine: number | null
  leastLine: number | null
  /** The line guards against a wrong reading, such as the node that did not answer: it never goes. */
  guard: boolean
  /** The sentence that says what the Number counts. */
  sentence: number | null
  /** The space between two parts, and the padding above and below them. */
  gap: number
  padding: number
}

export interface NumberFit {
  line: 'full' | 'short' | 'least' | null
  sentence: boolean
  /** Even the least it may show is taller than the room. */
  scroll: boolean
}

/** The sentence goes first, then the line under the value shortens twice, then a line that guards nothing goes. */
export function fitNumber(room: number, parts: NumberParts): NumberFit {
  const line = parts.line === null ? null : 'full'
  const steps: Array<Omit<NumberFit, 'scroll'>> = [
    { line, sentence: parts.sentence !== null },
    { line, sentence: false },
    { line: line && 'short', sentence: false },
    { line: line && 'least', sentence: false },
    { line: parts.guard ? line && 'least' : null, sentence: false },
  ]
  const height = (step: Omit<NumberFit, 'scroll'>) => {
    const lines = { full: parts.line, short: parts.shortLine, least: parts.leastLine }
    const shown = [parts.value, step.line ? lines[step.line] : null, step.sentence ? parts.sentence : null]
      .filter((entry): entry is number => entry !== null)
    return parts.padding + shown.reduce((total, entry) => total + entry, 0) + parts.gap * (shown.length - 1)
  }
  const fitting = steps.find((step) => height(step) <= room)
  return fitting ? { ...fitting, scroll: false } : { ...steps.at(-1)!, scroll: true }
}

/**
 * How many rows of a Table fit: `room` is the height left for the rows after the head, notices and
 * foot; `bottoms` is the lower edge of each row, measured from the top of the first. At least one row
 * shows; when even that one does not fit, the window scrolls.
 */
export function rowsThatFit(room: number, bottoms: readonly number[]): { rows: number; scroll: boolean } {
  if (!bottoms.length) return { rows: 0, scroll: false }
  let rows = 0
  while (rows < bottoms.length && bottoms[rows]! <= room) rows++
  return rows ? { rows, scroll: false } : { rows: 1, scroll: true }
}

/**
 * How many cards of `total` fit a window of this size, in px, with `gap` between them; when not all
 * fit, a line of `more` px says how many are left out.
 */
export function cardsThatFit(width: number, height: number, card: { width: number; height: number }, gap: number, more: number, total: number): number {
  const columns = Math.max(1, Math.floor((width + gap) / (card.width + gap)))
  const rows = (room: number) => Math.max(0, Math.floor((room + gap) / (card.height + gap)))
  if (rows(height) * columns >= total) return total
  return Math.min(total, Math.max(1, rows(height - more) * columns))
}

/** The rows that fit when a cut list also needs `foot` px for the line that says how many show. */
export function rowsWithFoot(room: number, bottoms: readonly number[], foot: number): { rows: number; scroll: boolean } {
  const all = rowsThatFit(room, bottoms)
  return all.rows < bottoms.length && foot > 0 ? rowsThatFit(room - foot, bottoms) : all
}

/** "Marburg storage did not answer.", a short form, and the least form under "Not known": the names alone. */
export function missingLines(missing: readonly string[]): { full: string; short: string; least: string } {
  if (!missing.length) return { full: '', short: '', least: '' }
  const full = missing.length === 1 ? `${missing[0]} did not answer.` : `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)} did not answer.`
  const short = missing.length === 1 ? full : `${missing[0]} and ${missing.length - 1} more did not answer.`
  const least = missing.length === 1 ? missing[0]! : `${missing[0]} and ${missing.length - 1} more`
  return { full, short, least }
}
