// The files an applet built by hand becomes: applet.json holds the spec, data.json the rows it ships,
// index.html the page with its chart or first rows drawn already, style.css and app.js. The node
// serves no inline script, so app.js is a file and reads its settings from the page's attributes.
import type { AppletSpec, ChartSpec } from './spec'
import { specText } from './spec'
import { formatBinary } from '@/lib/utils'
import { appFiles, type BuilderState } from './steps'
import { COLUMN_WORDS, type Column, type FileTable } from './table'

/** The rows a version ships: only the columns the page uses. */
export interface ShippedData {
  columns: Column[]
  rows: string[][]
}

// The portal's chart colors (MiniChart.vue), so an applet looks like the portal it comes from.
const PALETTE = ['#335DC6', '#2B97B4', '#08216C', '#1D95D3', '#363EC9', '#8B95A7']
const WIDTH = 640
const HEIGHT = 300
const LEFT = 56
const BOTTOM = 44
const TOP = 12
const RIGHT = 16
/** A table shows this many rows a page; the page draws the first before app.js takes over. */
export const FIRST_ROWS = 10
/** The folder of the repository the applet's files go to and its versions serve; the Dataset's own
 * metadata files stay at the top and are never served. */
export const APPLET_ROOT = 'applet'

const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/** The columns the page uses, in the order of the file. */
export function usedColumns(spec: AppletSpec, table: FileTable): Column[] {
  const names = new Set<string>(spec.kind === 'chart' && spec.chart ? [spec.chart.x, spec.chart.y, spec.chart.split ?? '', ...spec.filters] : [...spec.columns, ...spec.filters])
  return table.columns.filter((column) => names.has(column.name))
}

export function shippedData(spec: AppletSpec, table: FileTable): ShippedData {
  const columns = usedColumns(spec, table)
  const indexes = columns.map((column) => table.columns.indexOf(column))
  return { columns, rows: table.rows.map((row) => indexes.map((index) => row[index] ?? '')) }
}

const at = (data: ShippedData, name: string | null | undefined) => (name ? data.columns.findIndex((column) => column.name === name) : -1)
const asNumber = (column: Column | undefined, value: string) => (column?.kind === 'time' ? Date.parse(value) : Number(value))
const shortNumber = (value: number) => (Math.abs(value) >= 1000 || Number.isInteger(value) ? Math.round(value).toLocaleString('en-US') : value.toFixed(2))

function niceTicks(low: number, high: number): number[] {
  if (!Number.isFinite(low) || !Number.isFinite(high)) return [0, 1]
  if (low === high) high = low + 1
  const raw = (high - low) / 4
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= raw) ?? raw
  const start = Math.floor(low / step) * step
  return Array.from({ length: Math.ceil((high - start) / step) + 1 }, (_, index) => start + index * step)
}

interface Series {
  label: string
  points: Array<[number, number]>
}

/** One chart as SVG, from the rows whose filter column holds `only` (all rows when null). */
export function chartSvg(chart: ChartSpec, data: ShippedData, filter: { column: string; value: string } | null = null): string {
  const xi = at(data, chart.x)
  const yi = at(data, chart.y)
  const si = at(data, chart.split)
  const fi = filter ? at(data, filter.column) : -1
  const xColumn = data.columns[xi]
  const rows = data.rows.filter((row) => (fi < 0 || row[fi] === filter!.value) && row[yi] !== '' && Number.isFinite(Number(row[yi])))
  const splits = si < 0 ? [''] : [...new Set(rows.map((row) => row[si]!))].sort()
  const categories = chart.type === 'bar' ? [...new Set(rows.map((row) => row[xi]!))].sort((left, right) => left.localeCompare(right, 'en', { numeric: true })) : []
  const series: Series[] = splits.map((split) => {
    const mine = rows.filter((row) => si < 0 || row[si] === split)
    if (chart.type === 'scatter') return { label: split, points: mine.map((row) => [asNumber(xColumn, row[xi]!), Number(row[yi])] as [number, number]).filter(([x]) => Number.isFinite(x)) }
    const groups = new Map<string, number[]>()
    for (const row of mine) {
      const list = groups.get(row[xi]!) ?? []
      list.push(Number(row[yi]))
      groups.set(row[xi]!, list)
    }
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
    const points = [...groups].map(([key, values]) => [chart.type === 'bar' ? categories.indexOf(key) : asNumber(xColumn, key), mean(values)] as [number, number])
    return { label: split, points: points.filter(([x]) => Number.isFinite(x)).sort((left, right) => left[0] - right[0]) }
  })
  const ys = series.flatMap((entry) => entry.points.map(([, y]) => y))
  if (!ys.length) return '<p class="empty">No rows to draw.</p>'
  const yTicks = niceTicks(Math.min(0, ...ys), Math.max(...ys))
  const yLow = yTicks[0]!
  const yHigh = yTicks[yTicks.length - 1]!
  const plotWidth = WIDTH - LEFT - RIGHT
  const plotHeight = HEIGHT - TOP - BOTTOM
  const yPos = (value: number) => TOP + plotHeight - ((value - yLow) / (yHigh - yLow)) * plotHeight
  const xs = series.flatMap((entry) => entry.points.map(([x]) => x))
  const xTicks = chart.type === 'bar' ? [] : niceTicks(Math.min(...xs), Math.max(...xs))
  const xLow = chart.type === 'bar' ? 0 : xTicks[0]!
  const xHigh = chart.type === 'bar' ? categories.length : xTicks[xTicks.length - 1]!
  const xPos = (value: number) => LEFT + ((value - xLow) / (xHigh - xLow || 1)) * plotWidth
  const xLabel = (value: number) => (xColumn?.kind === 'time' ? new Date(value).toISOString().slice(0, 10) : shortNumber(value))
  const parts: string[] = []
  for (const tick of yTicks) parts.push(`<line x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${yPos(tick)}" y2="${yPos(tick)}" class="grid"/><text x="${LEFT - 6}" y="${yPos(tick) + 4}" text-anchor="end">${shortNumber(tick)}</text>`)
  if (chart.type === 'bar') {
    const band = plotWidth / Math.max(1, categories.length)
    const width = (band * 0.7) / series.length
    categories.forEach((category, index) => parts.push(`<text x="${LEFT + band * (index + 0.5)}" y="${HEIGHT - BOTTOM + 16}" text-anchor="middle">${escapeHtml(category)}</text>`))
    series.forEach((entry, sIndex) => entry.points.forEach(([x, y]) => {
      const left = LEFT + band * x + band * 0.15 + width * sIndex
      parts.push(`<rect x="${left}" y="${yPos(Math.max(0, y))}" width="${width}" height="${Math.abs(yPos(y) - yPos(0))}" fill="${PALETTE[sIndex % PALETTE.length]}"><title>${escapeHtml(categories[x])}: ${shortNumber(y)}</title></rect>`)
    }))
  } else {
    for (const tick of xTicks) parts.push(`<text x="${xPos(tick)}" y="${HEIGHT - BOTTOM + 16}" text-anchor="middle">${escapeHtml(xLabel(tick))}</text>`)
    series.forEach((entry, sIndex) => {
      const color = PALETTE[sIndex % PALETTE.length]
      if (chart.type === 'line') parts.push(`<polyline fill="none" stroke="${color}" stroke-width="2" points="${entry.points.map(([x, y]) => `${xPos(x).toFixed(1)},${yPos(y).toFixed(1)}`).join(' ')}"/>`)
      else for (const [x, y] of entry.points) parts.push(`<circle cx="${xPos(x).toFixed(1)}" cy="${yPos(y).toFixed(1)}" r="3" fill="${color}" fill-opacity="0.75"/>`)
    })
  }
  parts.push(`<text x="${LEFT + plotWidth / 2}" y="${HEIGHT - 6}" text-anchor="middle" class="axis">${escapeHtml(chart.x)}</text>`)
  parts.push(`<text x="14" y="${TOP + plotHeight / 2}" text-anchor="middle" class="axis" transform="rotate(-90 14 ${TOP + plotHeight / 2})">${chart.type === 'scatter' ? '' : 'Mean '}${escapeHtml(chart.y)}</text>`)
  const legend = si < 0 ? '' : `<p class="legend">${series.map((entry, index) => `<span style="color:${PALETTE[index % PALETTE.length]}">${escapeHtml(entry.label || 'No value')}</span>`).join('')}</p>`
  return `<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeHtml(`${chart.y} by ${chart.x}`)}">${parts.join('')}</svg>${legend}`
}

function chartBody(spec: AppletSpec, data: ShippedData): string {
  const chart = spec.chart!
  const filter = spec.filters[0]
  const fi = at(data, filter)
  if (fi < 0) return `<figure>${chartSvg(chart, data)}</figure>`
  const values = [...new Set(data.rows.map((row) => row[fi]!))].sort()
  const select = `<label class="field">${escapeHtml(filter)} <select data-chart-filter><option value="">All</option>${values.map((value) => `<option>${escapeHtml(value)}</option>`).join('')}</select></label>`
  const figures = [`<figure data-option="">${chartSvg(chart, data)}</figure>`, ...values.map((value) => `<figure data-option="${escapeHtml(value)}" hidden>${chartSvg(chart, data, { column: filter!, value })}</figure>`)]
  return select + figures.join('')
}

function tableBody(spec: AppletSpec, data: ShippedData): string {
  const shown = data.columns.filter((column) => spec.columns.includes(column.name))
  const filters = spec.filters.map((name) => {
    const index = at(data, name)
    const values = [...new Set(data.rows.map((row) => row[index]!))].sort()
    return `<label class="field">${escapeHtml(name)} <select data-table-filter="${escapeHtml(name)}"><option value="">All</option>${values.map((value) => `<option>${escapeHtml(value)}</option>`).join('')}</select></label>`
  })
  const head = shown.map((column) => `<th class="${column.kind === 'text' ? '' : 'num'}">${escapeHtml(column.name)}</th>`).join('')
  const body = data.rows.slice(0, FIRST_ROWS).map((row) => `<tr>${shown.map((column) => `<td class="${column.kind === 'text' ? '' : 'num'}">${escapeHtml(row[at(data, column.name)])}</td>`).join('')}</tr>`).join('')
  return `<div class="tools"><label class="field">Search <input type="search" data-table-search></label>${filters.join('')}</div>`
    + `<table data-table-columns="${escapeHtml(JSON.stringify(shown.map((column) => column.name)))}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
    + `<div class="pager"><p class="count" data-table-count>${firstWords(data.rows.length)}</p><button type="button" data-page="-1" hidden>Previous</button><button type="button" data-page="1" hidden>Next</button></div>`
}

const firstWords = (rows: number) => (rows > FIRST_ROWS ? `The first ${FIRST_ROWS} of ${rows.toLocaleString('en-US')} rows` : `${rows.toLocaleString('en-US')} ${rows === 1 ? 'row' : 'rows'}`)

function formBody(spec: AppletSpec): string {
  const form = spec.form!
  const fields = form.fields.map((label, index) => `<label class="field">${escapeHtml(label)} <input name="field-${index}" data-label="${escapeHtml(label)}" required></label>`)
  const files = Array.from({ length: form.files }, (_, index) => `<label class="field">${form.files > 1 ? `File ${index + 1}` : 'File'} <input type="file" name="file-${index}" required></label>`)
  return `<form data-upload-form>${[...fields, ...files].join('')}<button type="submit">Send</button><p class="status" data-upload-status role="status"></p></form>`
}

function lead(spec: AppletSpec, data: ShippedData | null, source: string): string {
  if (spec.kind === 'form') return 'Send your files here. Each upload goes to its own folder.'
  return `From ${escapeHtml(source)}, ${(data?.rows.length ?? 0).toLocaleString('en-US')} rows as they were when this version was made.`
}

/** The page: its chart, its first rows or its form drawn, so it shows also before app.js runs. */
export function pageHtml(spec: AppletSpec, name: string, data: ShippedData | null, style: 'linked' | string = 'linked'): string {
  const source = spec.source?.type === 'file' ? spec.source.key.split('/').pop() ?? '' : ''
  const body = spec.kind === 'form' ? formBody(spec) : !data ? '' : spec.kind === 'chart' && spec.chart ? chartBody(spec, data) : tableBody(spec, data)
  const head = style === 'linked' ? '<link rel="stylesheet" href="style.css"><script src="app.js" defer></script>' : `<style>${style}</style>`
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(name)}</title>${head}</head>`
    + `<body><main><h1>${escapeHtml(name)}</h1><p class="lead">${lead(spec, data, source)}</p>${body}</main></body></html>\n`
}

export const STYLE = `body{margin:0;font:15px/1.5 system-ui,sans-serif;color:#1f2937;background:#f5f7fb}
main{max-width:960px;margin:0 auto;padding:24px 16px}h1{font-size:24px;margin:0 0 4px}.lead,.count,.status{color:#64748b;font-size:13px}
figure{margin:16px 0;background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:12px}svg{width:100%;height:auto;font-size:11px;fill:#64748b}
.grid{stroke:#e2e8f0}.axis{font-size:12px}.legend{display:flex;flex-wrap:wrap;gap:12px;font-size:13px;margin:8px 0 0}
.pager{display:flex;align-items:center;gap:8px}.pager button{align-self:auto;padding:4px 10px;background:#fff;color:#1f2937;border:1px solid #cbd5e1}
.tools{display:flex;flex-wrap:wrap;gap:12px;margin:16px 0}.field{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:600}
input,select{font:inherit;font-weight:400;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#fff}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e2e8f0;font-size:13px}th,td{text-align:left;padding:6px 10px;border-bottom:1px solid #e2e8f0}
th{background:#f1f5f9}.num{text-align:right;font-variant-numeric:tabular-nums}form{display:flex;flex-direction:column;gap:12px;max-width:480px;margin-top:16px}
button{align-self:flex-start;font:inherit;padding:8px 16px;border:0;border-radius:6px;background:#335dc6;color:#fff;cursor:pointer}
`

// Search and filters of a table, the filter of a chart and the sending of a form; no data is read
// but the version's own data.json, and every Aruna call goes to /_aruna/ on the applet's origin.
export const SCRIPT = `'use strict'
const $ = (s) => document.querySelector(s)
const chartFilter = $('[data-chart-filter]')
if (chartFilter) chartFilter.addEventListener('change', () => document.querySelectorAll('figure[data-option]').forEach((f) => { f.hidden = f.dataset.option !== chartFilter.value }))
const table = $('table[data-table-columns]')
if (table) fetch('data.json').then((r) => r.json()).then((data) => {
  const names = data.columns.map((c) => c.name), shown = JSON.parse(table.dataset.tableColumns)
  const search = $('[data-table-search]'), filters = [...document.querySelectorAll('[data-table-filter]')], count = $('[data-table-count]'), turns = [...document.querySelectorAll('[data-page]')]
  const size = ${FIRST_ROWS}
  let page = 0
  const draw = () => {
    const words = search.value.trim().toLowerCase()
    const rows = data.rows.filter((row) => filters.every((f) => !f.value || row[names.indexOf(f.dataset.tableFilter)] === f.value) && (!words || row.join(' ').toLowerCase().includes(words)))
    const pages = Math.max(1, Math.ceil(rows.length / size))
    page = Math.min(page, pages - 1)
    const body = table.tBodies[0]; body.replaceChildren()
    for (const row of rows.slice(page * size, page * size + size)) { const tr = body.insertRow(); for (const name of shown) { const cell = tr.insertCell(); cell.textContent = row[names.indexOf(name)]; if (data.columns[names.indexOf(name)].kind !== 'text') cell.className = 'num' } }
    const from = rows.length ? page * size + 1 : 0, to = Math.min(rows.length, page * size + size)
    count.textContent = from.toLocaleString('en-US') + ' to ' + to.toLocaleString('en-US') + ' of ' + rows.length.toLocaleString('en-US') + ' rows'
    turns[0].hidden = page === 0; turns[1].hidden = page >= pages - 1
  }
  turns.forEach((turn) => turn.addEventListener('click', () => { page += Number(turn.dataset.page); draw() }))
  draw()
  search.addEventListener('input', () => { page = 0; draw() }); filters.forEach((f) => f.addEventListener('change', () => { page = 0; draw() }))
})
const form = $('[data-upload-form]')
let sending = false
if (form) form.addEventListener('submit', async (event) => {
  event.preventDefault()
  // A second click while one sending runs starts nothing.
  if (sending) return
  sending = true
  const button = form.querySelector('button[type=submit]'); button.disabled = true
  const status = $('[data-upload-status]'), say = (text) => { status.textContent = text }
  const send = async (route, init) => { const r = await fetch('/_aruna/' + route, { credentials: 'same-origin', ...init }); if (r.status === 401) { location.assign('/_aruna/auth/start?return=' + encodeURIComponent(location.pathname)); throw new Error('Sign in first.') } if (!r.ok) throw new Error('The upload was not taken (' + r.status + ').'); return r.json() }
  try {
    say('Sending...')
    const files = []
    for (const input of form.querySelectorAll('input[type=file]')) { const file = input.files[0]; const stored = await send('uploads?name=' + encodeURIComponent(file.name), { method: 'POST', body: file }); files.push({ name: file.name, key: stored.key, version_id: stored.version_id, bucket: stored.bucket }) }
    const values = {}
    for (const input of form.querySelectorAll('input[data-label]')) values[input.dataset.label] = input.value
    await send('submissions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...values, files }) })
    form.reset(); say('Sent. Thank you.')
  } catch (error) { say(error.message) } finally { sending = false; button.disabled = false }
})
`

/** Every file of the applet as text, by path. */
export function appletFiles(spec: AppletSpec, name: string, table: FileTable | null): Record<string, string> {
  const data = spec.kind === 'form' || !table ? null : shippedData(spec, table)
  const files: Record<string, string> = { 'applet.json': specText(spec), 'index.html': pageHtml(spec, name, data), 'style.css': STYLE, 'app.js': SCRIPT }
  if (data) files['data.json'] = `${JSON.stringify(data)}\n`
  return files
}

/** The page as the preview shows it: the same markup with the style inside and no script. */
export function previewHtml(spec: AppletSpec, name: string, table: FileTable | null): string {
  return pageHtml(spec, name, spec.kind === 'form' || !table ? null : shippedData(spec, table), STYLE)
}

function base64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  return btoa(binary)
}

/** The files as a source commit carries them: base64 by path. */
export function encodedFiles(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([path, text]) => [path, base64(text)]))
}

/** What Save commits below APPLET_ROOT, as base64: a web app's own files, or the page made from the spec. */
export function savedFiles(state: Pick<BuilderState, 'spec' | 'files'>, name: string, table: FileTable | null): Record<string, string> {
  if (state.spec.kind !== 'app') return encodedFiles(appletFiles(state.spec, name, table))
  return { ...appFiles({ files: state.files, name }), ...encodedFiles({ 'applet.json': specText(state.spec) }) }
}

/** The bytes of the commit request that carries these files as base64; the node takes at most MAX_BODY. */
export function commitBytes(files: Record<string, string>, message: string): number {
  const body = { base: '0'.repeat(40), message, files }
  return new TextEncoder().encode(JSON.stringify(body)).length
}

/** The node's limit for one request body (aruna_core::listener::MAX_BODY_SIZE). */
export const MAX_BODY = 1024 * 1024

/** Why the applet's files, as base64, cannot be saved in one commit; null when they fit. */
export function sizeProblem(files: Record<string, string>, message: string, file: { key: string; bytes: number } | null): string | null {
  const bytes = commitBytes(files, message)
  if (bytes <= MAX_BODY) return null
  const what = file ? `${file.key} holds ${formatBinary(file.bytes)}. ` : ''
  const exact = (value: number) => `${formatBinary(value)} (${value.toLocaleString('en-US')}\u00a0bytes)`
  if (!file) return `The files take ${exact(bytes)} to save, and the node takes at most ${exact(MAX_BODY)} at once. Save the starter app, then push the larger files with Git.`
  return `${what}With the rows it ships, the applet's files take ${exact(bytes)} to save, and the node takes at most ${exact(MAX_BODY)} at once. Choose a smaller file, or fewer columns.`
}

export const columnWords = (column: Column) => `${column.name} (${COLUMN_WORDS[column.kind]})`
