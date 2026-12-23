// Asks the scripted example for every card, in the panel and on the page: lists, charts, tables, figures,
// a listing, runs, a dataset, a comparison and a diagram, and for steps and rows in plain text. Opens one
// large, reads it with the arrow keys, switches a series off, turns pages and saves a CSV, a PNG and an SVG.
// Usage: node sim/assistant/cards-walk.mjs <base> [shots]
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const problems = []

async function check(name, run) {
  let [ok, detail] = [true, '']
  try {
    detail = (await run()) ?? ''
  } catch (error) {
    ;[ok, detail] = [false, String(error).split('\n').slice(0, 2).join(' ').slice(0, 240)]
  }
  results.push(ok)
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

function expect(fits, message) {
  if (!fits) throw new Error(message)
}

async function control(action) {
  const response = await fetch(`${base}/__sim`, { method: 'POST', body: `action=${action}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' })
  if (response.status !== 303) throw new Error(`the tool page answered ${response.status}`)
}

await control('reset')
if (!(await (await fetch(`${base}/__sim/state.json`)).json()).scenario.scriptedAssistant) await control('assistant')

const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', acceptDownloads: true })
await context.grantPermissions(['clipboard-read', 'clipboard-write'])
const page = await context.newPage()
page.setDefaultTimeout(20_000)
page.on('console', (message) => {
  // The file dialog of the Data page, which an answer opens, has no description of its own.
  if (/Missing `Description`/.test(message.text())) return
  if (['error', 'warning'].includes(message.type()) && !message.text().startsWith('Failed to load resource')) problems.push(`${message.type()}: ${message.text().slice(0, 240)}`)
})
page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))

const shot = async (name) => { if (shots) await page.screenshot({ path: resolve(shots, `${name}.png`), animations: 'disabled' }) }
const card = (title) => page.locator(`section[aria-label="${title}"], section[aria-label^="${title} of "]`).last()
const dialog = () => page.getByRole('dialog').filter({ has: page.locator('[data-large]') })
const enlarge = (title) => card(title).getByRole('button', { name: 'Open large' }).click()

async function ask(text) {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

async function saved(button) {
  const [file] = await Promise.all([page.waitForEvent('download'), button()])
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) }
}

/** Every request once; each has to bring its cards. */
async function cards() {
  await ask('What is in my groups?')
  await card('Your groups').locator('li a').first().waitFor()
  await card('Their buckets').locator('[data-section]').nth(1).waitFor()
  await ask('Find soil')
  await card('Matches for soil').locator('li a').first().waitFor()
  await ask('Show my buckets as a table')
  await card('Your buckets').locator('tbody tr').first().waitFor()
  await ask('Show the largest buckets')
  await card('Largest buckets').locator('[data-bar]').first().waitFor()
  expect((await card('Largest buckets').locator('[data-look="value"]').first().innerHTML()).includes('iB'), 'the bars name no size')
  await ask('Chart the storage per group')
  await card('Storage per group').locator('[data-arc]').first().waitFor()
  await card('Storage of your groups').locator('[data-figure]').first().waitFor()
  await ask('Chart the files per month')
  await card('Files per month').locator('[data-series]').nth(1).waitFor()
  await ask('What is in this bucket?')
  await card('Bucket at a glance').locator('[data-figure]').nth(3).waitFor()
  await card('Files').locator('[data-tree]').waitFor()
  await ask('What ran lately?')
  await card('Your latest runs').getByText('Failed', { exact: true }).first().waitFor()
  await ask('How do I show this table to others?')
  await page.locator('[data-answer-steps]').last().getByText('Choose who may see it').waitFor()
  await page.getByRole('note').last().getByText('Everyone can read a public file').waitFor()
  await ask('Write me a poem')
  await page.locator('[data-answer-rows]').last().getByText('Show the largest buckets').waitFor()
  await ask('Explain this run')
  await card('Tool run').locator('[data-steps]').waitFor()
  await card('What happened').locator('[data-timeline]').waitFor()
  await ask('Why did my last run fail?')
  await card('End of the log').locator('[data-code]').waitFor()
  await card('Next steps').locator('[data-action]').first().waitFor()
  await ask('Summarize this dataset')
  await page.getByRole('link', { name: 'Open the dataset' }).last().waitFor()
  await ask('Compare the two versions of a file')
  await card('Workflow file').locator('[data-line="add"]').first().waitFor()
  await ask('Draw how my workflow fits together')
  await card('Flowchart').locator('img').waitFor()
}

await check('sign in as a member', async () => {
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: /Lena Fischer/ }).click()
  await page.waitForURL(/\/app/)
})

await check('answer every request with its cards on the page', async () => {
  await page.goto(`${base}/app/assistant`)
  await cards()
  await shot('page-end')
})

await check('switch a line off and on by its name', async () => {
  const chart = card('Files per month')
  const lines = chart.locator('[data-scene] path[stroke-width="2"]')
  await chart.scrollIntoViewIfNeeded()
  expect((await lines.count()) === 2, 'the chart does not draw two lines')
  await chart.locator('[data-series]').first().click()
  expect((await lines.count()) === 1, 'the line stayed')
  await chart.locator('[data-series]').first().click()
  expect((await lines.count()) === 2, 'the line did not come back')
})

await check('open a chart large, read it with the arrow keys and as a table', async () => {
  await enlarge('Largest buckets')
  await dialog().locator('[data-bar]').first().waitFor()
  await dialog().locator('[data-chart] [tabindex="0"]').focus()
  await page.keyboard.press('ArrowDown')
  const spoken = await dialog().getByRole('status').first().innerText()
  expect(/iB$/.test(spoken), `the keys read "${spoken}"`)
  await shot('large-chart')
  await dialog().getByRole('button', { name: 'Table', exact: true }).click()
  await dialog().locator('tbody tr').nth(1).waitFor()
  await shot('large-chart-table')
  return spoken
})

await check('save the numbers as CSV and the chart as PNG and SVG', async () => {
  const csv = await saved(() => dialog().getByRole('button', { name: 'Save as CSV' }).click())
  expect(csv.name === 'largest-buckets.csv' && csv.bytes.toString().split('\n').length > 2, `the CSV is ${csv.name}`)
  await dialog().getByRole('button', { name: 'Chart', exact: true }).click()
  const pick = (kind) => async () => {
    await dialog().getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('menuitem', { name: kind }).click()
  }
  const png = await saved(pick('PNG image'))
  expect(png.bytes.subarray(1, 4).toString() === 'PNG' && png.bytes.length > 5_000, 'the PNG is empty')
  const svg = await saved(pick('SVG image'))
  expect(/^<svg/.test(svg.bytes.toString()) && !/var\(--|class="/.test(svg.bytes.toString()), 'the SVG needs a style sheet')
  await page.getByRole('menu').waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await dialog().waitFor({ state: 'detached' })
  return `${png.bytes.length} bytes of PNG`
})

await check('open a diagram, a listing and a comparison large', async () => {
  for (const [title, inside] of [['Flowchart', 'img'], ['Files', '[data-tree]'], ['Workflow file', '[data-diff]']]) {
    await enlarge(title)
    await dialog().locator(inside).waitFor()
    if (title === 'Flowchart') await shot('large-diagram')
    await dialog().getByRole('button', { name: 'Close' }).click()
    await dialog().waitFor({ state: 'detached' })
  }
})

await check('open and close a folder of the listing', async () => {
  const rows = card('Files').locator('[data-tree] li')
  const before = await rows.count()
  await card('Files').locator('[data-tree] button[aria-expanded="true"]').first().click()
  expect((await rows.count()) < before, 'the folder stayed open')
})

await check('answer every request with its cards in the panel, inside its width', async () => {
  await page.goto(`${base}/app/groups`)
  if (!(await page.getByRole('textbox', { name: 'Message' }).count())) await page.locator('button[aria-label*="ssistant"]').last().click()
  await cards()
  await shot('panel-end')
  const wide = await page.evaluate(() => [...document.querySelectorAll('[data-assistant-layer] section')].filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => node.getAttribute('aria-label')))
  expect(!wide.length, `wider than the panel: ${wide.join(', ')}`)
})

await check('open a card of the panel above the panel', async () => {
  await enlarge('Largest buckets')
  await dialog().locator('[data-bar]').first().waitFor()
  const [front, panel] = await page.evaluate(() => ['[data-large]', '[data-assistant-layer]'].map((name) => {
    let node = document.querySelector(name)
    for (; node; node = node.parentElement) if (getComputedStyle(node).position === 'fixed') return Number(getComputedStyle(node).zIndex)
    return 0
  }))
  expect(front > panel, `the dialog stands at ${front}, the panel at ${panel}`)
  await shot('large-panel')
  await page.keyboard.press('Escape')
  await dialog().waitFor({ state: 'detached' })
})

await check('turn the page of a long table and follow a link in it', async () => {
  await page.goto(`${base}/app/assistant`)
  await ask('Chart the files per month')
  await card('Files per month').locator('[data-series]').first().waitFor()
  await enlarge('Files per month')
  await dialog().getByRole('button', { name: 'Table', exact: true }).click()
  const first = await dialog().locator('tbody tr').first().innerText()
  await dialog().getByRole('button', { name: 'Page 2' }).click()
  expect((await dialog().locator('tbody tr').first().innerText()) !== first, 'the second page shows the first rows')
  await page.keyboard.press('Escape')
  await dialog().waitFor({ state: 'detached' })
  await ask('Show my buckets as a table')
  await card('Your buckets').getByRole('textbox', { name: 'Find in this table' }).or(card('Your buckets').getByRole('searchbox', { name: 'Find in this table' })).fill('images')
  const found = await card('Your buckets').locator('tbody tr').allInnerTexts()
  expect(found.length > 0 && found.every((row) => row.includes('images')), `the search shows ${found.join(', ')}`)
  await card('Your buckets').locator('tbody a').first().click()
  await page.waitForURL(/\/app\/buckets\/[\w-]*images/)
})

await check('turn the page of a list and open a run from its row', async () => {
  await page.goto(`${base}/app/assistant`)
  await ask('What is in my groups?')
  const list = card('Their buckets')
  const rows = list.locator('li a')
  await rows.first().waitFor()
  const first = await rows.first().innerText()
  expect((await rows.count()) === 10, `the list shows ${await rows.count()} rows`)
  await list.getByRole('button', { name: 'Page 2' }).click()
  expect((await rows.first().innerText()) !== first, 'the second page shows the first rows')
  await ask('What ran lately?')
  const text = await card('Your latest runs').innerText()
  expect(/ago/.test(text) && !/\d{4}-\d{2}-\d{2}T|UTC/.test(text), `the times read "${text.slice(0, 120)}"`)
  // The whole row opens the run, not only its name.
  await card('Your latest runs').locator('li').first().click({ position: { x: 300, y: 12 } })
  await page.waitForURL(/[?&](run|job)=\w{26}/)
})

await check('open a file an answer names over the chat', async () => {
  await page.goto(`${base}/app/assistant`)
  await ask('What is in this bucket?')
  await page.locator('.assistant-markdown a[data-object]').last().click()
  await page.getByRole('dialog').first().waitFor()
  expect(new URL(page.url()).pathname === '/app/assistant', `the link led to ${page.url()}`)
  await page.keyboard.press('Escape')
})

await check('no console errors', async () => expect(!problems.length, problems.slice(0, 8).join('; ')))
await browser.close()
const failed = results.filter((ok) => !ok).length
console.log(`${results.length - failed} of ${results.length} steps passed`)
process.exit(failed ? 1 : 0)
