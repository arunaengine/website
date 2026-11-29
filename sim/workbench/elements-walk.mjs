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

async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage: true })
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
  await page.goto(`${base}/app/compute`)
  await lena.settle()
  await page.getByRole('button', { name: /^State:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /^Failed/ }).click()
  await page.keyboard.press('Escape')
  await lena.settle()
  const listed = await page.locator('table tbody tr').filter({ hasText: 'Plant genomics' }).count()
  step('a Number of failed runs shows the count of the runs list filtered to failed', number === String(listed), `Number ${number}, runs list ${listed}`)

  // ---- A Table of a TSV file of a bucket ----
  await openDesk(lena)
  await page.getByRole('button', { name: 'Add to Desk' }).first().click()
  await page.getByRole('button', { name: 'Add a Table' }).click()
  await page.locator('[data-add-step="2"]').waitFor()
  await choose(page, 'Source', 'Files in the bucket plant-genomics-results')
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
  step('a Table of a TSV file ordered by a column with a limit shows those rows', counts.length === 5 && sorted && foot === `5 of ${readRows.toLocaleString('en-US')} rows`, `${counts.join(' ')} | ${foot} | ${from.split('\n')[1] ?? ''}`)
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
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  await page.locator('[data-save]').waitFor()
  await calm(lena)
  const previewShown = await page.locator('[role="dialog"] [data-preview] [data-value]').innerText()
  await page.locator('[role="dialog"] [data-more] summary').click()
  await page.locator('[role="dialog"] [data-field="caption"]').check()
  await shot(lena, 'number-settings')
  await page.locator('[data-save]').click()
  await lena.settle()
  const caption = await failedWindow.locator('[data-caption]').innerText().catch(() => '')
  step('Settings open from the window with a preview, and Save changes the window', previewShown.trim() === number && caption === said, `preview ${previewShown.trim()}, caption ${caption}`)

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
  await phone.page.getByRole('button', { name: 'Add to Desk' }).first().click()
  await phone.page.getByRole('button', { name: 'Add a Number' }).click()
  await calm(phone)
  const dialogWide = await phone.page.evaluate(() => {
    const dialog = document.querySelector('[data-add-step="2"]')
    return dialog ? [...dialog.querySelectorAll('*')].some((node) => node.getBoundingClientRect().right > dialog.getBoundingClientRect().right + 1) || dialog.scrollWidth > dialog.clientWidth + 1 : true
  })
  await shot(phone, 'add-number')
  step('at 390 px wide nothing scrolls sideways', !pageWide && inner === 0 && !dialogWide, `page ${pageWide}, inner ${inner}, dialog ${dialogWide}`)
  await phone.context.close()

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
