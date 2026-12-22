// Walks the Number and Table elements of the Workbench against `npm run sim` in headless Chrome: the
// second step of Add to Desk, the form and the expression, a Number against the runs list, a Table of a
// TSV file, a reload, a node offline, another group's person, and a phone.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workbench/elements-walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const control = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action, value }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
// Fresh example data, so no layout of an earlier walk is stored.
await control('reset')

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person, viewport = { width: 1440, height: 1200 }, scheme = 'light') {
  const context = await browser.newContext({ viewport })
  await context.addInitScript((mode) => window.localStorage.setItem('aruna.theme', mode), scheme)
  const page = await context.newPage()
  const settle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    if (response.status() >= 500) problems.push(`${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`)
  })
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await settle()
  return { context, page, problems, settle, label: `${person.split(' ')[0].toLowerCase()}-${viewport.width}-${scheme}` }
}

// An open panel closes when the Desk lays out again, which a full-page picture does; its picture keeps the viewport.
async function shot(session, name, fullPage = true) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage })
}

async function openDesk(session) {
  await session.page.goto(`${base}/app/workbench`)
  await session.settle()
  await session.page.locator('[data-desk] [data-window]').first().waitFor()
}

// Waits until no element shows "Loading" any more and every request answered.
async function calm(session) {
  await session.settle()
  await session.page.waitForFunction(() => !document.querySelector('[data-number] [role="status"], [data-table] [role="status"], [data-preview] [role="status"]'), null, { timeout: 20_000 }).catch(() => {})
  await session.settle()
}

async function choose(page, label, option) {
  await page.getByRole('combobox', { name: label }).click()
  await page.getByRole('option', { name: option, exact: typeof option === 'string' }).first().click()
}

async function expression(page, text) {
  const field = page.locator('[data-field="expression"]')
  if (!(await field.isVisible())) await page.locator('[data-more] summary').click()
  await field.fill(text)
}

const windowOf = (page, kind, title) => page.locator(`[data-desk] [data-window][data-kind="${kind}"]`).filter({ has: page.locator('h2', { hasText: title }) })
async function menu(page, win, title, item) {
  await win.getByRole('button', { name: `Menu of ${title}` }).click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}
// The window's content area holds all it shows: nothing is cut and it does not scroll.
const fits = (win) => win.evaluate((node) => {
  const area = node.querySelector(':scope > div.overflow-auto')
  return Boolean(area) && area.scrollHeight <= area.clientHeight + 1 && area.scrollWidth <= area.clientWidth + 1
})
// The least size of the kind: the lower right corner pulled to the top left, where the Desk stops it.
async function shrink(page, win) {
  await win.locator('[data-edge="se"]').scrollIntoViewIfNeeded()
  const corner = await win.locator('[data-edge="se"]').boundingBox()
  const box = await win.boundingBox()
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 20, box.y + 20, { steps: 12 })
  await page.mouse.up()
}
const focusedName = (page) => page.evaluate(() => {
  const node = document.activeElement
  return node?.getAttribute('aria-label') || node?.textContent?.trim() || ''
})
const numberOf = (page, title) => page.locator(`[data-desk] [data-window][data-kind="number"]`).filter({ has: page.locator('h2', { hasText: title }) }).locator('[data-value]')
const wideRows = (page) => page.evaluate(() => [...document.querySelectorAll('[data-desk] *')].filter((node) => {
  const style = getComputedStyle(node)
  return node.scrollWidth > node.clientWidth + 1 && (style.overflowX === 'auto' || style.overflowX === 'scroll')
}).length)

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable' })
try {
  // ---- Lena Fischer adds a Number ----
  const lena = await signIn(browser, 'Lena Fischer')
  const { page } = lena
  await openDesk(lena)
  await page.getByRole('button', { name: 'Add to Desk' }).first().click()
  const offered = await page.locator('[data-add="kind:number"]').isVisible()
  await page.getByRole('button', { name: 'Add a Number' }).click()
  await page.locator('[data-add-step="2"]').waitFor()
  await calm(lena)
  const firstField = await page.locator('[data-element-settings] [aria-label]').first().getAttribute('aria-label')
  step('Add to Desk offers Number; its second step asks for the source first and shows a preview', offered && firstField === 'Source' && (await page.locator('[data-preview]').isVisible()), `first field ${firstField}`)
  await shot(lena, 'add-number')

  const said = await page.locator('[data-say]').innerText()
  step('the sentence under the form says what it shows', said === 'Number of your runs and workflow runs in Plant genomics whose state is Failed', said)

  await expression(page, "count() from runs\nwhere state in ('Failed', 'Canceled')")
  const compare = await page.getByRole('combobox', { name: 'Comparison' }).innerText()
  const value = await page.locator('[data-field="condition-value"]').inputValue()
  step('the expression typed by hand changes the form', compare.trim() === 'is one of' && value === 'Failed, Canceled', `${compare.trim()} ${value}`)
  await expression(page, "count() from runs\nwhere state =")
  const message = await page.locator('[data-expression-message]').innerText()
  step('a mistake in the expression says where', message.startsWith('Line 2, column 14:'), message)
  await shot(lena, 'expression-mistake')
  await expression(page, "count() from runs\nwhere state = 'Failed'")
  await page.locator('[data-field="title"]').fill('Failed runs')
  await calm(lena)
  await page.locator('[data-add-go]').click()
  await calm(lena)
  const number = (await numberOf(page, 'Failed runs').innerText()).trim()

  // The runs list of the Compute page, filtered to failed, counts the same runs of the group.
  await page.goto(`${base}/app/compute?tab=monitor`)
  await lena.settle()
  await page.getByRole('button', { name: /^State:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /^Failed/ }).click()
  await page.keyboard.press('Escape')
  await lena.settle()
  const listed = await page.locator('#monitor-runs tbody tr').count()
  step('a Number of failed runs shows the count of the runs list filtered to failed', number === String(listed), `Number ${number}, runs list ${listed}`)

  // ---- A Table of a TSV file of a bucket ----
  await openDesk(lena)
  await page.getByRole('button', { name: 'Add to Desk' }).first().click()
  await page.getByRole('button', { name: 'Add a Table' }).click()
  await page.locator('[data-add-step="2"]').waitFor()
  await choose(page, 'Source', 'Files in bucket')
  await calm(lena)
  await choose(page, 'Bucket', 'plant-genomics-results')
  await calm(lena)
  await choose(page, 'Folder or file', 'processed/')
  await calm(lena)
  await choose(page, 'Folder or file', /^Rows of S\d+_counts\.tsv$/)
  await calm(lena)
  const from = (await page.locator('[data-field="expression"]').inputValue().catch(() => '')) || ''
  await expression(page, (await page.locator('[data-field="expression"]').inputValue()).replace(/^select[\s\S]*?\nfrom/, 'select gene_id, count\nfrom').replace(/\n(order by|limit)[\s\S]*$/, '') + '\norder by count desc\nlimit 5')
  await calm(lena)
  const readLine = await page.locator('[data-read-line]').innerText()
  const readRows = Number((/^([\d,]+) rows? read/.exec(readLine)?.[1] ?? '0').replaceAll(',', ''))
  step('the settings say how many rows of the file were read and the size limit', readRows > 0 && readLine.includes('Files up to 16 MiB are read.'), readLine)
  await page.locator('[data-field="title"]').fill('Top counts')
  await shot(lena, 'add-table')
  await page.locator('[data-add-go]').click()
  await calm(lena)
  const table = page.locator('[data-desk] [data-window][data-kind="table"]').filter({ has: page.locator('h2', { hasText: 'Top counts' }) })
  const counts = (await table.locator('tbody tr td:nth-child(2)').allInnerTexts()).map((text) => Number(text.replaceAll(',', '')))
  const foot = await table.locator('[data-foot]').innerText()
  const sorted = counts.every((entry, index) => index === 0 || counts[index - 1] >= entry)
  const tableDefault = await fits(table)
  step('a Table of a TSV file ordered by a column with a limit shows those rows, all of them at its default size', counts.length === 5 && sorted && tableDefault && foot === `5 of ${readRows.toLocaleString('en-US')} rows`, `${counts.join(' ')} | ${foot} | ${from.split('\n')[1] ?? ''}`)
  await shot(lena, 'desk')

  // ---- A reload keeps both windows and their settings ----
  await page.reload()
  await lena.settle()
  await calm(lena)
  const again = (await numberOf(page, 'Failed runs').innerText().catch(() => '')).trim()
  const rowsAgain = await table.locator('tbody tr').count().catch(() => 0)
  step('a reload keeps both windows and their settings', again === number && rowsAgain === 5, `Number ${again}, table rows ${rowsAgain}`)

  // ---- Settings from the window's own menu, with a preview; Save changes the window ----
  const failedWindow = page.locator('[data-desk] [data-window][data-kind="number"]').filter({ has: page.locator('h2', { hasText: 'Failed runs' }) })
  await failedWindow.getByRole('button', { name: 'Menu of Failed runs' }).click()
  await page.getByRole('menuitem', { name: 'All settings' }).click()
  await page.locator('[data-save]').waitFor()
  await calm(lena)
  const previewShown = await page.locator('[role="dialog"] [data-preview] [data-value]').innerText()
  await page.locator('[role="dialog"] [data-more] summary').click()
  await page.locator('[role="dialog"] [data-field="caption"]').check()
  const previewWhole = await page.locator('[role="dialog"] [data-preview] [data-caption]').count()
  await shot(lena, 'number-settings')
  await page.locator('[data-save]').click()
  await lena.settle()
  const caption = await failedWindow.locator('[data-caption]').innerText().catch(() => '')
  step('Settings open from the window with a preview, and Save changes the window', previewShown.trim() === number && previewWhole === 1 && caption === said, `preview ${previewShown.trim()}, caption ${caption}`)

  // ---- Configure: a small panel at the window; the window itself is the preview ----
  await menu(page, failedWindow, 'Failed runs', 'Configure')
  const panel = page.locator('[data-configure]')
  await panel.waitFor()
  await calm(lena)
  const placed = await page.evaluate(() => {
    const box = document.querySelector('[data-configure]').getBoundingClientRect()
    const owner = [...document.querySelectorAll('[data-desk] [data-window]')].find((node) => node.querySelector('h2')?.textContent === 'Failed runs').getBoundingClientRect()
    return { atWindow: box.top >= owner.bottom - 1 || box.bottom <= owner.top + 1, inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, sideways: document.documentElement.scrollWidth > innerWidth }
  })
  const order = await panel.evaluate((node) => [...node.querySelectorAll('button, input, select, textarea')].filter((entry) => !entry.disabled && entry.tabIndex >= 0 && !entry.closest('[aria-hidden="true"]') && entry.getClientRects().length).map((entry) => entry.getAttribute('aria-label') || entry.textContent.trim()))
  await panel.locator('button, input').first().focus()
  const reached = [await focusedName(page)]
  for (let n = 1; n < order.length; n++) {
    await page.keyboard.press('Tab')
    reached.push(await focusedName(page))
  }
  await shot(lena, 'configure', false)
  step('Configure opens a panel at the window, inside the page, and the keyboard reaches every field in order', placed.atWindow && placed.inside && !placed.sideways && JSON.stringify(reached) === JSON.stringify(order), `${JSON.stringify(placed)} | ${reached.join(' > ')}`)

  await panel.locator('[data-field="condition-value"]').fill('Completed')
  await calm(lena)
  const sentenceOf = () => failedWindow.locator('[data-caption]').innerText().catch(() => '')
  const live = await sentenceOf()
  await panel.locator('[data-revert]').click()
  await calm(lena)
  const back = await sentenceOf()
  await panel.locator('[data-field="condition-value"]').fill('Completed')
  await calm(lena)
  await page.locator('h1').first().click()
  await lena.settle()
  const closed = (await panel.count()) === 0
  await page.reload()
  await calm(lena)
  const kept = await sentenceOf()
  step('the window shows each choice of the panel at once, Undo changes takes it back, closing keeps and saves it', live.endsWith('whose state is Completed') && back === said && closed && kept === live, `"${live}", back "${back}", closed ${closed}, after a reload "${kept}"`)

  await menu(page, failedWindow, 'Failed runs', 'Configure')
  await panel.locator('[data-field="condition-value"]').fill('Failed')
  await calm(lena)
  await panel.locator('[data-done]').click()
  await menu(page, failedWindow, 'Failed runs', 'Configure')
  await page.keyboard.press('Escape')
  const escaped = (await panel.count()) === 0
  await menu(page, failedWindow, 'Failed runs', 'Configure')
  await menu(page, table, 'Top counts', 'Configure')
  const panels = await panel.count()
  const which = await panel.getAttribute('aria-label').catch(() => '')
  const head = await table.locator('header').boundingBox()
  await page.mouse.move(head.x + 120, head.y + head.height / 2)
  await page.mouse.down()
  await page.mouse.move(head.x + 120, head.y + head.height / 2 + 80, { steps: 6 })
  await page.mouse.up()
  await lena.settle()
  const dragged = (await panel.count()) === 0
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  if (await undo.isVisible()) await undo.click()
  await lena.settle()
  step('Escape closes the panel, one panel is open at a time, and moving the window closes it', escaped && panels === 1 && which === 'Configure Top counts' && dragged && (await numberOf(page, 'Failed runs').innerText()).trim() === number, `Escape ${escaped}, panels ${panels} (${which}), after a move ${dragged}`)

  // ---- Content fits: a Table shows the rows that fit and says so; its full screen shows all ----
  await shrink(page, table)
  await calm(lena)
  const tableSize = await table.evaluate((node) => `${node.style.width} by ${node.style.height}`)
  // Beside the title where the title row has room, else in the foot.
  const note = (await table.locator('header span.text-xs').innerText().catch(() => '')) || (await table.locator('[data-foot]').innerText())
  const fitRows = await table.locator('tbody tr').count()
  const tableFits = await fits(table)
  await shot(lena, 'least-table')
  await table.getByRole('button', { name: 'Show on the full screen' }).click()
  await lena.settle()
  const allRows = await page.locator('[data-window][data-kind="table"] tbody tr').count()
  const fullNote = await page.locator('[data-window][data-kind="table"] header span.text-xs').count()
  await page.getByRole('button', { name: 'Leave full screen' }).click()
  await lena.settle()
  step('a Table at its least size shows the rows that fit and says how many, its full screen shows all', [`${fitRows} of 5\u00a0rows`, `${fitRows} of 5\u00a0rows shown`].includes(note) && fitRows < 5 && tableFits && allRows === 5 && fullNote === 0, `${tableSize}: "${note}", ${fitRows} rows, fits ${tableFits}; full screen ${allRows} rows`)

  // ---- A node offline: the Number is not known, never 0 ----
  await control('offline', 'n2')
  await page.reload()
  await lena.settle()
  await calm(lena)
  const offline = numberOf(page, 'Failed runs')
  const shownOffline = (await offline.innerText().catch(() => '')).trim()
  const line = await page.locator('[data-desk] [data-window][data-kind="number"]').filter({ has: page.locator('h2', { hasText: 'Failed runs' }) }).locator('[data-number]').innerText()
  const tableOffline = await table.innerText().catch(() => '')
  step('a node taken offline makes the Number say that it is not known, never 0', shownOffline === 'Not known' && /did not answer/.test(line), line.replace(/\s+/g, ' '))
  step('the Table of a file on that node names the node that did not answer', /Not known right now[\s\S]*did not answer\./.test(tableOffline), tableOffline.replace(/\s+/g, ' ').slice(0, 120))
  await shot(lena, 'offline')
  const defaultFits = await fits(failedWindow)
  const defaultParts = await failedWindow.evaluate((node) => ['[data-value]', '[data-line]', '[data-caption]'].map((query) => Boolean(node.querySelector(query))).join(' '))
  await shrink(page, failedWindow)
  await calm(lena)
  const leastParts = await failedWindow.evaluate((node) => ['[data-value]', '[data-line]', '[data-caption]'].map((query) => Boolean(node.querySelector(query))).join(' '))
  const leastFits = await fits(failedWindow)
  const numberSize = await failedWindow.evaluate((node) => {
    const area = node.querySelector(':scope > div.overflow-auto')
    return `${node.style.width} by ${node.style.height} (content ${area.scrollHeight} in ${area.clientHeight} px)`
  })
  await shot(lena, 'least-number')
  step('a Number with no room drops its sentence first and keeps "Not known" and the node that did not answer', defaultFits && defaultParts === 'true true false' && leastParts.startsWith('true true') && leastFits, `default size: value, line, sentence ${defaultParts}, fits ${defaultFits}; least size ${numberSize}: ${leastParts}, fits ${leastFits}`)
  await control('offline', '')
  const state = await (await fetch(`${base}/__sim/state.json`)).json()
  step('Calls to the wrong node: 0', state.misdirected.length === 0, JSON.stringify(state.misdirected.slice(0, 3)))
  step('no page error as Lena', lena.problems.length === 0, lena.problems.slice(0, 3).join(' | '))

  // ---- Dark, and 1280 by 800 ----
  for (const [width, height, scheme] of [[1440, 1200, 'dark'], [1280, 800, 'light'], [1280, 800, 'dark']]) {
    const other = await signIn(browser, 'Lena Fischer', { width, height }, scheme)
    await openDesk(other)
    await calm(other)
    await shot(other, 'desk')
    await other.page.getByRole('button', { name: 'Add to Desk' }).first().click()
    await other.page.getByRole('button', { name: 'Add a Table' }).click()
    await calm(other)
    await shot(other, 'add-table')
    await other.context.close()
  }

  // ---- A phone ----
  const phone = await signIn(browser, 'Lena Fischer', { width: 390, height: 844 })
  await openDesk(phone)
  await calm(phone)
  const pageWide = await phone.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  const inner = await wideRows(phone.page)
  const phoneFit = await Promise.all([windowOf(phone.page, 'number', 'Failed runs'), windowOf(phone.page, 'table', 'Top counts')].map(fits))
  await shot(phone, 'desk')
  await menu(phone.page, windowOf(phone.page, 'number', 'Failed runs'), 'Failed runs', 'Configure')
  const phoneDialog = await phone.page.locator('[data-save]').isVisible().catch(() => false)
  step('at 390 px the windows show what fits, and Configure opens the dialog', phoneFit.every(Boolean) && phoneDialog, `fits ${phoneFit.join(' ')}, dialog ${phoneDialog}`)
  await phone.page.keyboard.press('Escape')
  await phone.page.getByRole('button', { name: 'Add to Desk' }).first().click()
  // A phone shows one kind of window at a time.
  await phone.page.getByRole('group', { name: 'Kind of window' }).getByRole('button', { name: 'Elements' }).click()
  await phone.page.getByRole('button', { name: 'Add a Number' }).click()
  await calm(phone)
  const dialogWide = await phone.page.evaluate(() => {
    const dialog = document.querySelector('[data-add-step="2"]')
    return dialog ? [...dialog.querySelectorAll('*')].some((node) => node.getBoundingClientRect().right > dialog.getBoundingClientRect().right + 1) || dialog.scrollWidth > dialog.clientWidth + 1 : true
  })
  await shot(phone, 'add-number')
  step('at 390 px wide nothing scrolls sideways', !pageWide && inner === 0 && !dialogWide, `page ${pageWide}, inner ${inner}, dialog ${dialogWide}`)
  await phone.context.close()

  // ---- Jonas Weber (group admin), Maria Keller (realm admin) and Paul Schneider (viewer) ----
  for (const person of ['Jonas Weber', 'Maria Keller', 'Paul Schneider']) {
    const someone = await signIn(browser, person)
    await openDesk(someone)
    await someone.page.getByRole('button', { name: 'Add to Desk' }).first().click()
    await someone.page.getByRole('button', { name: 'Add a Number' }).click()
    await calm(someone)
    await someone.page.getByRole('combobox', { name: 'Source' }).click()
    const offeredSources = await someone.page.getByRole('option').allInnerTexts()
    await someone.page.keyboard.press('Escape')
    const preview = (await someone.page.locator('[data-preview] [data-value]').innerText().catch(() => '')).trim()
    await shot(someone, 'add-number')
    await someone.page.locator('[data-add-go]').click()
    await calm(someone)
    const placedNumber = someone.page.locator('[data-desk] [data-window][data-kind="number"]').last()
    await menu(someone.page, placedNumber, await placedNumber.locator('h2').innerText(), 'Configure')
    await calm(someone)
    await shot(someone, 'configure', false)
    await someone.page.keyboard.press('Escape')
    await someone.page.reload()
    await calm(someone)
    const value = (await placedNumber.locator('[data-value]').innerText().catch(() => '')).trim()
    step(`as ${person}: Add a Number with its preview, Configure it, and it stays on the own Desk`, /^\d[\d,]*$/.test(preview) && value === preview && offeredSources.length > 0 && someone.problems.length === 0, `${offeredSources.length} sources, preview ${preview}, after a reload ${value}${someone.problems.length ? `; ${someone.problems.slice(0, 2).join(' | ')}` : ''}`)
    await someone.context.close()
    const dark = await signIn(browser, person, { width: 1280, height: 800 }, 'dark')
    await openDesk(dark)
    await calm(dark)
    await shot(dark, 'desk')
    const darkNumber = dark.page.locator('[data-desk] [data-window][data-kind="number"]').last()
    await menu(dark.page, darkNumber, await darkNumber.locator('h2').innerText(), 'Configure')
    await calm(dark)
    await shot(dark, 'configure', false)
    await dark.context.close()
  }

  // ---- Tom Becker in Soil microbiome is not offered a source of Plant genomics ----
  const tom = await signIn(browser, 'Tom Becker')
  await openDesk(tom)
  await tom.page.getByRole('button', { name: 'Add to Desk' }).first().click()
  await tom.page.getByRole('button', { name: 'Add a Table' }).click()
  await calm(tom)
  await tom.page.getByRole('combobox', { name: 'Source' }).click()
  const sources = await tom.page.getByRole('option').allInnerTexts()
  await tom.page.keyboard.press('Escape')
  await expression(tom.page, "select *\nfrom 'plant-genomics-results/README.txt'")
  await expression(tom.page, "select *\nfrom 'plant-genomics-results/'")
  await calm(tom)
  const refused = await tom.page.locator('[data-preview]').innerText()
  step('as Tom Becker in Soil microbiome a source of Plant genomics is not offered', sources.length > 0 && !sources.some((entry) => /plant/i.test(entry)) && sources.some((entry) => entry.includes('Soil microbiome')) && refused.includes('There is no bucket plant-genomics-results in this group.'), `${sources.length} sources; preview: ${refused.replace(/\s+/g, ' ').slice(0, 120)}`)
  await shot(tom, 'add-table')
  step('no page error as Tom', tom.problems.length === 0, tom.problems.slice(0, 3).join(' | '))
} finally {
  await browser.close()
}

const failed = results.filter((result) => !result.ok)
console.log(`\n${results.length - failed.length} of ${results.length} steps passed`)
process.exit(failed.length ? 1 : 0)
