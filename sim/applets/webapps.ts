// Two whole web apps as their nodes serve them: built pages, a style and a script of their own, with
// example values inside. They show what an applet can be; nothing in them asks for data.
import { encodeText } from '../../src/lib/applets/source'

const STYLE = `:root { --line: #e2e8f0; --quiet: #64748b; --blue: #335dc6; --navy: #08216c; }
* { box-sizing: border-box; }
body { margin: 0; font: 15px/1.5 system-ui, sans-serif; color: #1f2937; background: #f5f7fb; }
header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 28px; padding: 14px 28px; background: #fff; border-bottom: 1px solid var(--line); }
header strong { color: var(--navy); font-size: 17px; font-weight: 600; }
nav { display: flex; gap: 20px; }
nav a { padding: 4px 0; color: var(--quiet); text-decoration: none; }
nav a[aria-current] { color: var(--blue); font-weight: 600; box-shadow: 0 2px 0 var(--blue); }
main { max-width: 980px; margin: 0 auto; padding: 28px; }
h1 { margin: 0 0 18px; color: var(--navy); font-size: 26px; font-weight: 400; }
.card { padding: 20px; border: 1px solid var(--line); border-radius: 12px; background: #fff; }
.card + .card { margin-top: 16px; }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 16px; margin: 0; }
.facts dt { color: var(--quiet); font-size: 13px; }
.facts dd { margin: 0; color: var(--navy); font-size: 24px; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 10px 8px; border-bottom: 1px solid var(--line); text-align: left; }
th { color: var(--quiet); font-size: 13px; font-weight: 500; }
label { display: block; margin-bottom: 14px; font-weight: 500; }
input, select { display: block; width: 100%; margin-top: 6px; padding: 9px 10px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; font: inherit; }
button { padding: 9px 18px; border: 0; border-radius: 8px; background: var(--blue); color: #fff; font: inherit; cursor: pointer; }
svg { display: block; width: 100%; height: auto; }
svg .site { fill: var(--blue); cursor: pointer; }
svg .site[aria-pressed="true"] { fill: var(--navy); }
[role="status"] { margin: 14px 0 0; color: var(--quiet); }
`

/** Shows the page the address names; both apps share it. */
const PAGES = `const pages = [...document.querySelectorAll('main > section')]
function show() {
  const open = pages.find((page) => '#' + page.id === location.hash) ?? pages[0]
  for (const page of pages) page.hidden = page !== open
  for (const link of document.querySelectorAll('nav a')) link.toggleAttribute('aria-current', link.hash === '#' + open.id)
}
addEventListener('hashchange', show)
show()
`

const page = (name: string, sections: Array<[string, string, string]>) => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${name}</title><link rel="stylesheet" href="style.css"><script src="app.js" defer></script></head>
<body>
<header><strong>${name}</strong><nav>${sections.map(([id, title]) => `<a href="#${id}">${title}</a>`).join('')}</nav></header>
<main>
${sections.map(([id, title, body], index) => `<section id="${id}"${index ? ' hidden' : ''}><h1>${title}</h1>${body}</section>`).join('\n')}
</main>
</body>
</html>
`

const table = (head: string[], rows: string[][]) => `<div class="card"><table><thead><tr>${head.map((cell) => `<th>${cell}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`

const site = (html: string, script: string): Record<string, string> => ({ 'index.html': encodeText(html), 'style.css': encodeText(STYLE), 'app.js': encodeText(PAGES + script) })

const SITES = [['Lahn meadow', 210, 150, '3.1', '0.27'], ['Forest edge', 420, 90, '4.6', '0.31'], ['Trial field A', 560, 220, '1.8', '0.16'], ['Trial field B', 660, 260, '1.7', '0.15'], ['Upland pasture', 330, 270, '2.9', '0.24']] as const

/** Soil atlas: a map whose sites open their values, the samples and a comparison. */
export function soilAtlas(): Record<string, string> {
  const marks = SITES.map(([name, x, y, carbon, nitrogen]) => `<circle class="site" cx="${x}" cy="${y}" r="11" tabindex="0" role="button" aria-label="${name}" data-carbon="${carbon}" data-nitrogen="${nitrogen}"/>`).join('')
  const map = `<div class="card"><svg viewBox="0 0 860 340" role="img" aria-label="Map of the sampling sites"><rect width="860" height="340" rx="10" fill="#edf2fb"/><path d="M0 210C160 120 260 250 430 180S700 90 860 160" fill="none" stroke="#a9bfec" stroke-width="12" stroke-linecap="round"/><path d="M60 40C220 90 380 20 520 60S760 30 820 80M40 300C240 250 420 330 800 290" fill="none" stroke="#cbd5e1"/>${marks}</svg></div>`
    + '<div class="card"><dl class="facts"><div><dt>Site</dt><dd id="site">Lahn meadow</dd></div><div><dt>Organic carbon</dt><dd id="carbon">3.1%</dd></div><div><dt>Nitrogen</dt><dd id="nitrogen">0.27%</dd></div></dl></div>'
  const bars = `<div class="card"><svg viewBox="0 0 860 300" role="img" aria-label="Organic carbon per site">${SITES.map(([name, , , carbon], index) => `<rect x="${40 + index * 165}" y="${250 - Number(carbon) * 48}" width="90" height="${Number(carbon) * 48}" rx="4" fill="#335dc6"/><text x="${85 + index * 165}" y="278" text-anchor="middle" font-size="14" fill="#64748b">${name}</text>`).join('')}<path d="M20 250H840" stroke="#cbd5e1"/></svg></div>`
  const html = page('Soil atlas', [['map', 'Map', map], ['samples', 'Samples', table(['Site', 'Organic carbon', 'Nitrogen'], SITES.map(([name, , , carbon, nitrogen]) => [name, `${carbon}%`, `${nitrogen}%`]))], ['compare', 'Compare', bars]])
  return site(html, `
const marks = [...document.querySelectorAll('.site')]
function pick(mark) {
  for (const other of marks) other.setAttribute('aria-pressed', String(other === mark))
  document.querySelector('#site').textContent = mark.getAttribute('aria-label')
  document.querySelector('#carbon').textContent = mark.dataset.carbon + '%'
  document.querySelector('#nitrogen').textContent = mark.dataset.nitrogen + '%'
}
for (const mark of marks) {
  mark.addEventListener('click', () => pick(mark))
  mark.addEventListener('keydown', (event) => { if (event.key === 'Enter') pick(mark) })
}
pick(marks[0])
`)
}

/** Genome annotation: a form that starts an analysis, its runs and a result. */
export function genomeAnnotation(): Record<string, string> {
  const form = '<form class="card"><label>Genome <input type="file" accept=".fa,.fasta,.fna"></label><label>Organism <input name="organism" value="Pseudomonas fluorescens"></label><label>Translation table <select><option>11, bacteria</option><option>4, Mycoplasma</option></select></label><button>Annotate</button><p role="status"></p></form>'
  const runs = table(['Genome', 'State', 'Genes'], [['isolate-07.fasta', 'Completed', '5,914'], ['isolate-03.fasta', 'Completed', '6,102'], ['isolate-11.fasta', 'Running', '']])
  const ring = (radius: number, color: string, dash: string) => `<circle cx="170" cy="170" r="${radius}" fill="none" stroke="${color}" stroke-width="16" stroke-dasharray="${dash}"/>`
  const result = `<div class="card"><svg viewBox="0 0 860 340" role="img" aria-label="Genome map of isolate-07">${ring(140, '#335dc6', '38 5 21 4 64 6')}${ring(112, '#8fa9e6', '17 6 45 5 28 7')}${ring(86, '#cbd5e1', '9 4')}<text x="170" y="166" text-anchor="middle" font-size="20" fill="#08216c">isolate-07</text><text x="170" y="190" text-anchor="middle" font-size="14" fill="#64748b">6.4 Mbp</text>${[['Genes', '5,914'], ['tRNA', '68'], ['rRNA', '16'], ['Hypothetical', '1,204']].map(([name, value], index) => `<text x="${400 + (index % 2) * 220}" y="${120 + Math.floor(index / 2) * 100}" font-size="14" fill="#64748b">${name}</text><text x="${400 + (index % 2) * 220}" y="${152 + Math.floor(index / 2) * 100}" font-size="28" fill="#08216c">${value}</text>`).join('')}</svg></div>`
  return site(page('Genome annotation', [['annotate', 'Annotate', form], ['runs', 'Runs', runs], ['result', 'Result', result]]), `
document.querySelector('form').addEventListener('submit', (event) => {
  event.preventDefault()
  document.querySelector('[role="status"]').textContent = 'Example only: the simulated node starts no analysis from here.'
})
`)
}
