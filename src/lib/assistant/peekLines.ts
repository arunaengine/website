// The lines of a text a call writes or runs, as an approval shows them: numbered, or compared with what
// stands there now with only the changed places and one line around each.
import type { ApprovalContent } from './approvalCall'
import { lineDiff } from './lineDiff'

export type PeekLine =
  | { kind: 'same' | 'add' | 'remove'; text: string; number?: number }
  | { kind: 'fold'; count: number; of: 'same' | 'add' | 'remove' }

export interface Peek {
  lines: PeekLine[]
  /** Lines of the text, or changed lines of a comparison, that are not shown. */
  hidden: number
  compared: boolean
}

/** What the large view shows at most; a call may carry a megabyte. */
export const MOST_LINES = 2_000
const MOST_CHARS = 100_000
/** A comparison of more line pairs than this takes too long to work out. */
const MOST_PAIRS = 4_000_000

const linesOf = (text: string) => text.replace(/\n$/, '').split('\n')

function compared(before: string, after: string): PeekLine[] | null {
  if (linesOf(before).length * linesOf(after).length > MOST_PAIRS) return null
  const all = lineDiff(before.replace(/\n$/, ''), after.replace(/\n$/, ''))
  const near = all.map((_, at) => [-1, 0, 1].some((step) => all[at + step] !== undefined && all[at + step]!.op !== 'same'))
  const rows: PeekLine[] = []
  all.forEach((line, at) => {
    if (near[at]) {
      rows.push({ kind: line.op, text: line.text })
      return
    }
    const last = rows.at(-1)
    if (last?.kind === 'fold') last.count += 1
    else rows.push({ kind: 'fold', count: 1, of: 'same' })
  })
  return rows
}

/** Long runs of one kind cut to `most` lines each, so what comes shows beside what goes. */
function shortened(rows: PeekLine[], most: number): PeekLine[] {
  const short: PeekLine[] = []
  let run = 0
  rows.forEach((line, at) => {
    run = line.kind === rows[at - 1]?.kind ? run + 1 : 1
    if (line.kind === 'fold' || run <= most) {
      short.push(line)
      return
    }
    const last = short.at(-1)
    if (last?.kind === 'fold') last.count += 1
    else short.push({ kind: 'fold', count: 1, of: line.kind })
  })
  return short
}

const changedLines = (rows: PeekLine[]) => rows.filter((line) => line.kind === 'add' || line.kind === 'remove').length

/** The first `most` lines of the content, compared with what is stored where that is known. */
export function peekLines(content: Pick<ApprovalContent, 'text' | 'before'>, most = MOST_LINES): Peek {
  const { before, text } = content
  const rows = before === undefined ? null : compared(before, text)
  const all: PeekLine[] = rows
    ? (rows.length > most ? shortened(rows, Math.max(1, Math.floor(most / 2) - 1)) : rows)
    : linesOf(text).map((line, at) => ({ kind: 'same', text: line, number: at + 1 }))
  const lines: PeekLine[] = []
  let room = MOST_CHARS
  for (const line of all.slice(0, most)) {
    if (room <= 0) break
    lines.push(line.kind === 'fold' ? line : { ...line, text: line.text.slice(0, room) })
    room -= line.kind === 'fold' ? 0 : line.text.length
  }
  return { lines, hidden: rows ? changedLines(rows) - changedLines(lines) : all.length - lines.length, compared: rows !== null }
}
