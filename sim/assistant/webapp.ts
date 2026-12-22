// The files the scripted assistant writes for a web app: the starter app under a name of its own, and
// one that draws a plot with a script of its own. Nothing in them leaves the page.
import { contentText, FIRST_PAGE, starterFiles } from '../../src/lib/applets/web'

export function starterPage(name: string): string {
  return contentText(starterFiles(name)[FIRST_PAGE]!)!
}

/** The starter app with a plot of the GC content per window below the result. */
export function gcPlot(): Array<{ path: string; content: string }> {
  const page = starterPage('GC content')
    .replace('Count a sequence', 'GC content along a sequence')
    .replace('      </dl>\n', '      </dl>\n      <svg id="plot" viewBox="0 0 600 160" role="img" aria-label="GC content per window"><path d="M0 80H600" stroke="#335dc6" fill="none" stroke-width="2"/></svg>\n')
    .replace('<script src="app.js" defer></script>', '<script src="app.js" defer></script>\n  <script src="plot.js" defer></script>')
  const script = `// Draws the share of G and C in each window of ten bases.
document.querySelector('form').addEventListener('submit', () => {
  const bases = document.querySelector('#sequence').value.toUpperCase().replace(/[^ACGTUN]/g, '')
  const shares = Array.from({ length: Math.max(1, bases.length - 9) }, (_, at) => bases.slice(at, at + 10).replace(/[^GC]/g, '').length / 10)
  const step = 600 / Math.max(1, shares.length - 1)
  document.querySelector('#plot path').setAttribute('d', shares.map((share, at) => (at ? 'L' : 'M') + at * step + ' ' + (150 - 140 * share)).join(' '))
})
`
  return [{ path: FIRST_PAGE, content: page }, { path: 'plot.js', content: script }]
}
