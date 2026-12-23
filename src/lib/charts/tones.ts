// The colors of the series of a chart: the steps of the one blue and slate, light beside dark so
// neighbors stay apart, then the same again with a pattern.

const COLORS = ['var(--mark-royal)', 'var(--mark-aqua)', 'var(--tone-quiet)', 'var(--mark-idle)', 'var(--mark-indigo)', 'var(--mark-navy)']
const DASHES = ['', '', '7 4', '2 4', '10 4 2 4', '7 4']

export interface Tone {
  color: string
  /** The dash of a line, so two lines differ in more than their color. */
  dash: string
  /** Set from the seventh series on, whose bars and stacked areas are striped. */
  striped: boolean
}

/** The look of the series at this place; it never changes when another one is switched off. */
export function toneOf(index: number): Tone {
  const round = Math.floor(index / COLORS.length)
  return { color: COLORS[index % COLORS.length]!, dash: DASHES[(index + 2 * round) % DASHES.length]!, striped: round % 2 === 1 }
}
