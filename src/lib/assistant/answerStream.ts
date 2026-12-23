// The part of a half-written answer whose look is certain. A table, a link, bold words or a label that
// still misses its end would show its marks for a moment and then change, so it waits for that end.
const LABELS = ['note:', 'tip:', 'hint:', 'info:', 'important:', 'warning:', 'caution:', 'attention:']
const FENCE = /^\s*(?:>\s?)*(?:(?:[-*+]|\d{1,9}[.)])\s+)*(`{3,}|~{3,})(.*)$/
const ROW = /^\s*\|/
// Only the mark of a list, a heading, a quote, a line or a number that may become one.
const MARK = /^\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+)?(?:[-*+]|\d{1,9}[.)]?|#{1,6}|=+|[-*_]{2,}|`{1,2})?\s*$/
// A word beside the link to a run that is, or may still become, its state, which is drawn as a pill.
const BESIDE_RUN = /(\]\(\/app\/[^)]*\b(?:runs|jobs|workflow-runs|compute)\/[^)]*\)(?:\*\*)?)[\s:(–\u2014-]*([a-z]+)$/i
const STATES = ['queued', 'preparing', 'running', 'succeeded', 'completed', 'failed', 'cancelled', 'canceled', 'cancelling', 'canceling']
// A name at the start of a line, before what follows it says whether it is a label, a heading or a word.
const NAME = /^\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+)?(?:\*\*[^*]+\*\*|`[^`]+`)\s*[-–\u2014]?$/

export function settledPart(text: string): string {
  const lines = text.split('\n')
  const last = lines.length - 1
  const fence = openFence(lines)
  if (fence >= 0) return fence === last || /^\s*[`~]+$/.test(lines[last]!) ? joined(lines, last) : text
  if (FENCE.test(lines[last]!)) return text
  // A header row is a table only once the line below it is whole, and a row stands once it is whole.
  const end = lines[last] ? last : last - 1
  let first = end + 1
  while (first > 0 && ROW.test(lines[first - 1]!)) first--
  const whole = last - first
  if (first <= end && whole < 2) return joined(lines, first)
  if (first <= last && ROW.test(lines[last]!)) return joined(lines, last)
  return joined(lines, last, certain(lines[last]!))
}

const joined = (lines: string[], count: number, tail = '') => [...lines.slice(0, count), tail].join('\n')

/** The line that opened a code block which is not closed yet, or -1. */
function openFence(lines: string[]): number {
  let [at, mark] = [-1, '']
  lines.forEach((line, index) => {
    const [, ticks, rest] = FENCE.exec(line) ?? []
    if (!ticks) return
    if (at < 0) {
      if (!(ticks.startsWith('`') && rest!.includes('`'))) [at, mark] = [index, ticks]
    } else if (ticks[0] === mark[0] && ticks.length >= mark.length && !rest!.trim()) at = -1
  })
  return at
}

function certain(line: string): string {
  const written = line.slice(0, unfinished(line))
  const beside = BESIDE_RUN.exec(written)
  const kept = beside && STATES.some((state) => state.startsWith(beside[2]!.toLowerCase())) ? written.slice(0, beside.index + beside[1]!.length) : written
  const word = kept.replace(/^[\s>]+/, '').trim().toLowerCase()
  if (MARK.test(kept) || NAME.test(kept) || (word && LABELS.some((label) => label.startsWith(word)))) return ''
  return kept
}

/** Where the first mark without its end begins, or the end of the line. */
function unfinished(line: string): number {
  const code = line.lastIndexOf('`')
  const ticks = line.split('`').length - 1
  if (ticks % 2) return Math.min(code, unfinished(line.slice(0, code)))
  // What stands in code or in the address of a whole link is no mark of its own.
  const hidden = (found: string) => 'x'.repeat(found.length)
  const uncoded = line.replace(/`[^`]*`/g, hidden)
  const text = uncoded.replace(/\]\([^()\s]*\)/g, hidden)
  const ends = [text.length]
  if (text.split('**').length % 2 === 0) ends.push(text.lastIndexOf('**'))
  const slanted = /(?:^|[\s(])\*(?=\S|$)[^*]*$/.exec(text.replaceAll('**', 'xx'))
  if (slanted) ends.push(slanted.index)
  const link = /!?\[[^\]]*(?:\](?:\([^)]*)?)?$/.exec(uncoded)
  if (link) ends.push(link.index)
  // An address grows letter by letter, and with it the page it leads to.
  const address = /(?:https?:\/|s3:\/|www\.)\S*$/.exec(text)
  if (address) ends.push(address.index)
  return Math.min(...ends)
}
