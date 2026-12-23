// The rows of a comparison: the changed lines with a little around them, the rest folded, and inside
// a changed line the part that differs.
import { lineDiff, type DiffOp } from './lineDiff'

export interface DiffPiece {
  text: string
  changed: boolean
}

export interface DiffRow {
  kind: DiffOp | 'fold'
  /** The number of the line in the old and in the new text. */
  before: number | null
  after: number | null
  pieces: DiffPiece[]
  /** How many equal lines a fold stands for. */
  count?: number
}

/** Equal lines kept on each side of a change. */
const AROUND = 2

const WORD = /[\p{L}\p{N}_.]/u
const whole = (text: string): DiffPiece[] => [{ text, changed: false }]

/** Every line with its numbers; lines changed in place carry what differs in them. */
export function diffRows(before: string, after: string): DiffRow[] {
  let left = 0
  let right = 0
  const [old, next] = [before.replace(/\n$/, ''), after.replace(/\n$/, '')]
  const all = (text: string, op: DiffOp) => text.split('\n').map((line) => ({ op, text: line }))
  // A side without any text has no line that was removed or added.
  const lines = before && after ? lineDiff(old, next) : before ? all(old, 'remove') : after ? all(next, 'add') : []
  const rows = lines.map((line): DiffRow => ({
    kind: line.op,
    before: line.op === 'add' ? null : ++left,
    after: line.op === 'remove' ? null : ++right,
    pieces: whole(line.text),
  }))
  for (let at = 0; at < rows.length; at++) {
    if (rows[at]!.kind === 'same') continue
    const start = at
    while (rows[at] && rows[at]!.kind !== 'same') at++
    const block = rows.slice(start, at)
    const removed = block.filter((row) => row.kind === 'remove')
    const added = block.filter((row) => row.kind === 'add')
    removed.forEach((row, index) => added[index] && markDifference(row, added[index]!))
  }
  return rows
}

// Two lines that share enough of their start and end differ only in between.
function markDifference(old: DiffRow, next: DiffRow) {
  const [a, b] = [old.pieces[0]!.text, next.pieces[0]!.text]
  const least = Math.min(a.length, b.length)
  let head = 0
  while (head < least && a[head] === b[head]) head++
  let tail = 0
  while (tail < least - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  if (head + tail < least * 0.4) return
  // A changed number or word is marked whole, not only the letters that differ.
  while (head > 0 && WORD.test(a[head - 1]!)) head--
  while (tail > 0 && WORD.test(a[a.length - tail]!)) tail--
  const split = (text: string) => [
    { text: text.slice(0, head), changed: false },
    { text: text.slice(head, text.length - tail), changed: true },
    { text: text.slice(text.length - tail), changed: false },
  ].filter((piece) => piece.text)
  old.pieces = split(a)
  next.pieces = split(b)
}

/** The rows a card shows: every change with the lines around it, longer equal stretches as one fold. */
export function foldRows(rows: DiffRow[]): DiffRow[] {
  const kept = rows.map((_, index) => rows.slice(Math.max(0, index - AROUND), index + AROUND + 1).some((row) => row.kind !== 'same'))
  const out: DiffRow[] = []
  for (let at = 0; at < rows.length; at++) {
    if (kept[at]) {
      out.push(rows[at]!)
      continue
    }
    const start = at
    while (at + 1 < rows.length && !kept[at + 1]) at++
    const count = at - start + 1
    // A single hidden line would take as much room as its fold.
    if (count === 1) out.push(rows[start]!)
    else out.push({ kind: 'fold', before: null, after: null, pieces: [], count })
  }
  return out
}
