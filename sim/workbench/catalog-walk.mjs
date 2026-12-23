// Walks the Catalog of the Workbench against `npm run sim` in headless Chrome: the Create entries, the
// list with its chips, From, search and Clear filters, Details, pins, Run and Open, the Create window on
// the Desk, a member who only reads, another group, a node that does not answer, a feature turned off
// for the group, and a phone.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workbench/catalog-walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const sim = (body) => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams(body), redirect: 'manual' })
// Fresh example data, so no pin or feature switch of an earlier walk is stored.
await sim({ action: 'reset' })

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person, viewport = { width: 1440, height: 1200 }, scheme = 'light') {
  const context = await browser.newContext({ viewport })
  // Nothing leaves this computer: an address outside the simulated node, such as an applet's own
  // host, gets a small local page, so the walk can still read where a link went.
  await context.route((url) => url.origin !== new URL(base).origin, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Outside</title>' }))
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
  return { context, page, problems, settle, label: person.split(' ')[0].toLowerCase() }
}

async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage: true })
}

// Opens the Catalog and waits until its list shows rows and no part still loads.
async function openCatalog(session, query = '') {
  await session.page.goto(`${base}/app/workbench?tab=catalog${query}`)
  await session.settle()
  await session.page.locator('[data-catalog-row]').first().waitFor()
  await session.settle()
}

const rowsOf = (page) => page.locator('[data-catalog-row]').evaluateAll((rows) => rows.map((row) => ({ name: row.dataset.catalogRow, kind: row.dataset.kind, act: row.querySelector('[data-catalog-act]')?.textContent?.trim() ?? null })))
const search = (page) => page.getByRole('searchbox', { name: 'Find in the Catalog' })
const chip = (page, label) => page.locator('[data-kind-chips] button[aria-pressed]').filter({ hasText: new RegExp(`^${label}`) })
// The count on the All chip: every item that passes the search and the filters, across the kinds.
const total = async (page) => (await chip(page, 'All').innerText()).replace(/\D/g, '')
// Waits until a dialog's opening animations ended, so its place is final.
const opened = (dialog) => dialog.evaluate((node) => Promise.all(node.getAnimations({ subtree: true }).map((animation) => animation.finished)))

async function back(session) {
  await session.page.goBack()
  await session.settle()
  await session.page.locator('[data-catalog-row]').first().waitFor()
}

// A dialog is centered when its middle is near the middle of the window.
async function centered(page, dialog) {
  const box = await dialog.boundingBox()
  const view = page.viewportSize()
  return Math.abs(box.x + box.width / 2 - view.width / 2) < 24 && box.y > 8 && box.y + box.height < view.height
}

async function memberWalk(session) {
  const { page } = session
  await page.goto(`${base}/app/workbench`)
  await session.settle()
  await page.getByRole('tab', { name: 'Catalog' }).click()
  await page.locator('[data-catalog-row]').first().waitFor()
  step('the Catalog opens from the tab row', page.url().includes('tab=catalog'))
  await openCatalog(session)
  await shot(session, 'catalog')
  const counts = await page.locator('[data-kind-chips] button[aria-pressed]').allInnerTexts()
  step('the Catalog opens from its address with a count for every kind', ['Workflows', 'Tools', 'Notebooks', 'Applets', 'Run templates'].every((label) => counts.some((text) => new RegExp(`^${label}\\s*[1-9]`).test(text))), counts.join(' / '))

  for (const [key, pattern] of [['workflow', /\/compute\/workflows\/new$/], ['import', /\/compute\/workflows\/import$/], ['applet', /\/compute\/applets\/new$/]]) {
    await page.locator(`[data-create="${key}"]`).first().click()
    await page.waitForURL(pattern)
    step(`Create ${key} opens what it names`, pattern.test(new URL(page.url()).pathname))
    await back(session)
  }
  await page.locator('[data-create="notebook"]').first().click()
  const picker = page.getByRole('dialog')
  await picker.waitFor()
  step('Create notebook opens the notebook dialog', /notebook/i.test(await picker.innerText()))
  await page.keyboard.press('Escape')
  await picker.waitFor({ state: 'hidden' })

  const all = await total(page)
  await chip(page, 'Tools').click()
  await session.settle()
  const tools = await rowsOf(page)
  step('a kind chip narrows the list to tools', tools.length > 0 && tools.every((row) => row.kind === 'tool') && page.url().includes('kind=tool'))
  step('a tool offers no Run, since the node has no launch page for one tool', tools.every((row) => row.act === null))
  await page.getByRole('button', { name: 'Clear filters' }).first().click()
  await page.getByRole('button', { name: /^From:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /Built into the portal/ }).click()
  await page.keyboard.press('Escape')
  const built = await rowsOf(page)
  step('From narrows the list', built.length > 0 && built.every((row) => row.kind === 'template'), String(built.length))
  await page.getByRole('button', { name: 'Clear filters' }).first().click()
  await search(page).fill('fastp')
  const found = await rowsOf(page)
  const texts = await page.locator('[data-catalog-row]').allInnerTexts()
  step('search narrows the list to rows that name the word', found.length > 0 && texts.every((text) => /fastp/i.test(text)), found.map((row) => row.name).join(','))
  await page.getByRole('button', { name: 'Clear filters' }).first().click()
  step('Clear filters brings the whole list back', (await total(page)) === all && (await search(page).inputValue()) === '', `${await total(page)} of ${all}`)

  await search(page).fill('FastQC')
  await page.locator('[data-catalog-row="FastQC"] [data-catalog-name]').click()
  let dialog = page.getByRole('dialog', { name: 'FastQC' })
  await dialog.waitFor()
  await opened(dialog)
  const toolFacts = await dialog.innerText()
  step('Details of a tool open in a centered dialog', (await centered(page, dialog)) && toolFacts.includes('Checked by') && toolFacts.includes('Takes'))
  await shot(session, 'details-tool')
  await page.keyboard.press('Escape')
  await search(page).fill('Soil amplicons')
  await page.locator('[data-catalog-row="Soil amplicons"] [data-catalog-name]').click()
  dialog = page.getByRole('dialog', { name: 'Soil amplicons' })
  await dialog.waitFor()
  await opened(dialog)
  step('Details of a workflow open in a centered dialog', (await centered(page, dialog)) && (await dialog.innerText()).includes('Language'))
  await page.keyboard.press('Escape')

  await search(page).fill('MultiQC')
  await page.locator('[data-catalog-row="MultiQC"] [data-pin]').click()
  await session.settle()
  await search(page).fill('')
  step('a pin moves the item to the top', (await rowsOf(page))[0]?.name === 'MultiQC')
  await page.reload()
  await openCatalog(session)
  step('the pin is still there after a reload', (await rowsOf(page))[0]?.name === 'MultiQC' && (await page.locator('[data-catalog-row="MultiQC"] [data-pin]').getAttribute('aria-pressed')) === 'true')

  await search(page).fill('Soil amplicons')
  await page.locator('[data-catalog-row="Soil amplicons"] [data-catalog-act]').click()
  await page.waitForURL(/\/compute\/workflows\/[^/]+\/run/)
  step('Run on a workflow opens its launch page', /\/compute\/workflows\/[^/]+\/run/.test(page.url()))
  await openCatalog(session, '&kind=applet')
  const live = page.locator('[data-catalog-row] a[data-catalog-act]').first()
  const href = await live.getAttribute('href')
  const [popup] = await Promise.all([page.waitForEvent('popup'), live.click()])
  await popup.waitForLoadState()
  step('Open on a live applet opens the applet itself', Boolean(href) && popup.url() === href, `${href} ${popup.url()}`)
  await popup.close()

  // The Create window, added with Add to Desk, offers the same entries on the Desk.
  await page.goto(`${base}/app/workbench`)
  await session.settle()
  await page.getByRole('button', { name: 'Add to Desk' }).first().click()
  const add = page.getByRole('dialog', { name: 'Add to Desk' })
  await add.getByRole('button', { name: 'Add a Create' }).click()
  await add.waitFor({ state: 'hidden' })
  const window = page.locator('[data-desk] [data-window][data-kind="create"]')
  await window.locator('[data-create="workflow"]').waitFor()
  await session.settle()
  await shot(session, 'desk-create')
  const entries = await window.locator('[data-create]').evaluateAll((cells) => cells.map((cell) => cell.dataset.create))
  step('Add to Desk adds the Create window with its entries', entries.join(',') === 'workflow,import,applet,notebook', entries.join(','))
  await window.locator('[data-create="import"]').click()
  await page.waitForURL(/\/compute\/workflows\/import$/)
  step('an entry of the Create window opens what it names', true)
  await openCatalog(session)
  await page.locator('[data-catalog-more]').click()
  await page.locator('[data-create-to-desk]').click()
  await page.locator('[data-desk] [data-window]').first().waitFor()
  step('Show on Desk leads to the Desk without a second Create window', (await page.locator('[data-desk] [data-window][data-kind="create"]').count()) === 1)
}

async function readerWalk(session) {
  const { page } = session
  await openCatalog(session)
  await shot(session, 'catalog')
  const rows = await rowsOf(page)
  const starts = rows.filter((row) => row.act === 'Run')
  step('Paul, who only reads, sees the list without a Create entry or a Run', rows.length > 0 && (await page.locator('[data-create]').count()) === 0 && starts.length === 0, starts.map((row) => row.name).join(','))
}

async function otherWalk(session) {
  const { page } = session
  await openCatalog(session)
  const words = await page.locator('main').innerText()
  // The top bar names the group, the page does not repeat it.
  const group = await page.getByRole('button', { name: 'Switch group or realm' }).innerText()
  const other = words.match(/.{0,60}(Plant genomics|plant-genomics).{0,40}/)?.[0]
  step('Tom in Soil microbiome sees nothing of Plant genomics', !other && group.includes('Soil microbiome'), other ?? group.replace(/\s+/g, ' '))
}

async function offlineWalk(session) {
  const { page } = session
  await sim({ action: 'offline', value: 'n3' })
  await openCatalog(session)
  const notice = await page.locator('[data-catalog-missing]').innerText().catch(() => '')
  const chips = await page.locator('[data-kind-chips] button[aria-pressed]').allInnerTexts()
  const applets = chips.find((text) => text.startsWith('Applets')) ?? ''
  step('a node taken offline is named and leaves its kinds not known', notice.includes('Frankfurt compute') && !/\d/.test(applets) && !/^All\s*\d/.test(chips[0]), `${notice} | ${chips.join(' / ')}`)
  await shot(session, 'node-offline')
  await sim({ action: 'offline', value: '' })
  await page.getByRole('button', { name: 'Try again' }).first().click()
  await session.settle()
  await page.locator('[data-catalog-missing]').waitFor({ state: 'detached' })
  step('Try again reads the node again once it answers', (await page.locator('[data-catalog-missing]').count()) === 0)
}

async function featureOff(browser) {
  const maria = await signIn(browser, 'Maria Keller')
  const { page } = maria
  await page.goto(`${base}/app/groups`)
  await maria.settle()
  await page.getByRole('link', { name: /Plant genomics/ }).first().click()
  await page.waitForURL(/\/app\/groups\/[0-9A-Z]{26}/)
  const plant = page.url().match(/groups\/([0-9A-Z]{26})/)[1]
  await page.goto(`${base}/app/groups/${plant}?tab=features`)
  await maria.settle()
  await page.getByRole('switch', { name: 'Applets on for Plant genomics' }).click()
  await page.getByRole('main').getByRole('button', { name: 'Save', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Save the feature policy' })
  await dialog.getByRole('button', { name: 'Save policy' }).click()
  await page.getByText('The feature policy was saved.').waitFor()
  await maria.context.close()

  const lena = await signIn(browser, 'Lena Fischer')
  lena.label = 'lena-applets-off'
  await openCatalog(lena)
  await shot(lena, 'catalog')
  const cells = await lena.page.locator('[data-create]').evaluateAll((nodes) => nodes.map((node) => ({ key: node.dataset.create, ...node.getBoundingClientRect().toJSON() })))
  const grid = await lena.page.locator('[data-create-cards]').boundingBox()
  const filled = cells.length === 3 && cells.every((cell) => Math.abs(cell.width - cells[0].width) < 2 && Math.abs(cell.y - cells[0].y) < 2) && Math.abs(cells.at(-1).right - (grid.x + grid.width)) < 2
  const chips = await lena.page.locator('[data-kind-chips] button[aria-pressed]').allInnerTexts()
  const kinds = await rowsOf(lena.page)
  step('Applets off for the group: no Create applet, no Applets chip, and the entries left fill the row', filled && !chips.some((text) => text.startsWith('Applets')) && !kinds.some((row) => row.kind === 'applet'), `${cells.map((cell) => `${cell.key} ${Math.round(cell.width)}`).join(', ')} | ${chips.join(' / ')}`)
  await lena.context.close()
}

async function phoneWalk(session) {
  const { page } = session
  await openCatalog(session)
  await shot(session, 'catalog')
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  // On a phone the kinds are one menu; it still offers every kind with its count.
  const menu = page.getByRole('combobox', { name: 'Filter the Catalog by kind' })
  await menu.click()
  const offered = await page.getByRole('option').allInnerTexts()
  await page.keyboard.press('Escape')
  const controls = page.locator('[data-create], [data-catalog-row] [data-pin], [data-catalog-row] [data-catalog-menu], [data-catalog-row] [data-catalog-act]')
    .or(page.getByRole('button', { name: /^(From|Checked by):/ })).or(menu)
  const outside = await controls.evaluateAll((nodes) =>
    nodes.filter((node) => { const box = node.getBoundingClientRect(); return box.width === 0 || box.left < 0 || box.right > window.innerWidth }).length)
  const kinds = ['All', 'Workflows', 'Tools', 'Notebooks', 'Applets', 'Run templates'].every((label) => offered.some((text) => new RegExp(`^${label}\\s*[1-9]`).test(text.trim())))
  step('at 390 px every control is reachable and nothing scrolls sideways', wide <= 0 && outside === 0 && kinds && (await menu.isVisible()), `sideways ${wide}, outside ${outside}, ${offered.join(' / ')}`)
}

async function pictures(browser) {
  for (const scheme of ['light', 'dark']) {
    for (const [width, height] of [[1440, 1200], [1280, 800]]) {
      for (const person of ['Maria Keller', 'Jonas Weber', 'Lena Fischer']) {
        const session = await signIn(browser, person, { width, height }, scheme)
        session.label = `${session.label}-${scheme}-${width}`
        await openCatalog(session)
        await shot(session, 'catalog')
        await session.context.close()
      }
    }
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  if (shots) await pictures(browser)
  for (const [person, walk, viewport] of [['Lena Fischer', memberWalk], ['Paul Schneider', readerWalk], ['Tom Becker', otherWalk], ['Lena Fischer', offlineWalk], ['Lena Fischer', phoneWalk, { width: 390, height: 844 }]]) {
    const session = await signIn(browser, person, viewport)
    if (viewport) session.label += '-phone'
    try {
      await walk(session)
    } catch (error) {
      await shot(session, 'stopped')
      step(`${session.label} walk went on`, false, String(error).split('\n').slice(0, 4).join(' '))
    }
    if (session.problems.length) console.log(`${session.label} problems:\n  ${[...new Set(session.problems)].slice(0, 20).join('\n  ')}`)
    step(`${session.label} saw no page errors and no 5xx answers`, session.problems.length === 0)
    await session.context.close()
  }
  try {
    await featureOff(browser)
  } catch (error) {
    step('the feature walk went on', false, String(error).split('\n')[0])
  }
} finally {
  await sim({ action: 'offline', value: '' })
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
console.log(`Unanswered routes: ${state.missed.length}`)
for (const entry of state.missed) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
