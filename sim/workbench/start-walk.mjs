// Walks the Start window of the Workbench against `npm run sim` in headless Chrome: pins first, what fits
// the files selected in the Files window, Run with those files on the launch page, search, Open of a
// notebook, Import, a node that does not answer, a member who only reads, another group, a small
// window and a phone.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workbench/start-walk.mjs http://127.0.0.1:<port> [shots folder]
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
// Fresh example data, so no pin, link or layout of an earlier walk is stored.
await sim({ action: 'reset' })

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person, viewport = { width: 1440, height: 1200 }, scheme = 'light') {
  const context = await browser.newContext({ viewport })
  // Nothing leaves this computer: an address outside the simulated node, such as an applet's own
  // host, gets a small local page.
  await context.route((url) => url.origin !== new URL(base).origin, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Outside</title>' }))
  await context.addInitScript((mode) => window.localStorage.setItem('aruna.theme', mode), scheme)
  const page = await context.newPage()
  const settle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
  const starts = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('request', (request) => {
    // A run or a start the walk did not ask for; planning a run starts nothing.
    if (request.method() === 'POST' && /\/compute\/(workflow-runs|automations\/[^/]+\/(start|fire))(\?|$)/.test(request.url())) starts.push(request.url())
  })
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
  return { context, page, problems, starts, settle, label: person.split(' ')[0].toLowerCase() }
}

async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage: true })
}

const startWindow = (page) => page.locator('[data-desk] [data-window][data-kind="start"]')
const filesWindow = (page) => page.locator('[data-desk] [data-window][data-kind="files"]')
const startRows = (page) => startWindow(page).locator('[data-start-row]').evaluateAll((rows) => rows.map((row) => ({ name: row.dataset.startRow, kind: row.dataset.kind, act: row.querySelector('[data-start-act]')?.textContent?.trim() ?? null })))
const lineOf = (page) => startWindow(page).locator('[data-start-line]').innerText().catch(() => '')
const find = (page) => startWindow(page).getByRole('searchbox', { name: 'Find something to start' })

// Opens the Desk and waits until the Start window has read the Catalog.
async function openDesk(session) {
  await session.page.goto(`${base}/app/workbench`)
  await session.settle()
  await startWindow(session.page).locator('[data-start-find]').waitFor()
  await session.settle()
}

// Chooses a bucket in "Add files", walks into its folders and ticks the named entries, then adds them.
async function link(session, bucket, names) {
  const dialog = session.page.locator('[data-files-add]')
  await dialog.locator(`[data-files-bucket="${bucket}"]`).click()
  await session.settle()
  for (const name of names) await dialog.getByRole('checkbox', { name: new RegExp(`^Select (folder )?${name}$`) }).check()
  await dialog.getByRole('button', { name: /^Add \d+ selected$/ }).click()
  await session.settle()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await session.settle()
}

async function memberWalk(session) {
  const { page } = session
  await openDesk(session)
  await shot(session, 'empty')
  // Before anything is pinned the window offers the first entries of the Catalog that can start.
  const offered = await startRows(page)
  await startWindow(page).locator('[data-start-menu]').first().click()
  const pin = (await page.locator('[data-start-pin]').innerText().catch(() => '')).trim()
  await page.keyboard.press('Escape')
  step('the Start window of the default Desk offers entries to start and has no pin yet', offered.length > 0 && offered.length <= 5 && offered.every((row) => row.act) && pin === 'Pin', `${offered.map((row) => `${row.act} ${row.name}`).join(', ')} | menu offers ${pin}`)

  await page.goto(`${base}/app/workbench?tab=catalog`)
  await session.settle()
  await page.getByRole('searchbox', { name: 'Find in the Catalog' }).fill('Archive quality reports')
  await page.locator('[data-catalog-row="Archive quality reports"] [data-pin]').click()
  await session.settle()
  await openDesk(session)
  const pinned = await startRows(page)
  step('a workflow pinned in the Catalog comes first in the Start window', pinned[0]?.name === 'Archive quality reports' && pinned[0]?.act === 'Run', pinned.map((row) => row.name).join(', '))

  await filesWindow(page).getByRole('button', { name: 'Add files' }).first().click()
  await session.settle()
  await link(session, 'plant-genomics-raw', ['raw'])
  await filesWindow(page).locator('[data-files-row="raw/"]').getByRole('button', { name: 'raw/', exact: true }).click()
  await session.settle()
  const reads = (await filesWindow(page).locator('[data-files-row]').evaluateAll((rows) => rows.map((row) => row.dataset.filesRow))).filter((name) => name.endsWith('.fastq')).slice(0, 2)
  for (const name of reads) await filesWindow(page).locator(`[data-files-row="${name}"]`).getByRole('checkbox').check()
  await session.settle()
  const fitting = await startRows(page)
  const said = await lineOf(page)
  await shot(session, 'fits')
  step('two FASTQ files selected: the Start window shows what fits them and says why', reads.length === 2 && said === 'Workflows that take FASTQ, the format of the 2 selected files by their names.' && fitting[0]?.name === 'Archive quality reports' && fitting.every((row) => row.kind === 'workflow'), `${said} | ${fitting.map((row) => row.name).join(', ')}`)

  await startWindow(page).locator('[data-start-row="Archive quality reports"] [data-start-act]').click()
  await page.waitForURL(/\/compute\/workflows\/[^/]+\/run/)
  await session.settle()
  const inputs = page.locator('main')
  await inputs.getByText(reads[0]).first().waitFor()
  await shot(session, 'launch')
  const chosen = await inputs.innerText()
  step('Run opens the launch page with both files chosen in its input', reads.every((name) => chosen.includes(name)), reads.join(', '))
  step('nothing is started', session.starts.length === 0 && /\/run/.test(page.url()), session.starts.join(', '))
  const remove = inputs.getByRole('button', { name: new RegExp(`Remove .*${reads[1].replace(/\./g, '\\.')}`) })
  await remove.first().click()
  await session.settle()
  const after = await inputs.innerText()
  step('one of the two files can be removed on the launch page', after.includes(reads[0]) && !after.includes(reads[1]))

  await openDesk(session)
  const ticked = await filesWindow(page).locator('input[type="checkbox"]:checked').count()
  step('back on the Desk the selection is cleared, as the files went to the launch page', (await lineOf(page)) === 'Select files for suggestions' && ticked === 0, `${ticked} ticked`)

  await find(page).fill('quality')
  await session.settle()
  const found = await startRows(page)
  step('Search catalog narrows the list', found.length > 0 && found.every((row) => /quality/i.test(row.name) || row.kind !== 'workflow') && (await lineOf(page)) === 'Results for "quality"', found.map((row) => row.name).join(', '))

  await find(page).fill('ipynb')
  await session.settle()
  const notebook = (await startRows(page)).find((row) => row.kind === 'notebook' && row.act === 'Open')
  await startWindow(page).locator(`[data-start-row="${notebook?.name}"] [data-start-act]`).click()
  await page.waitForURL(/\/notebook/)
  step('Open on a notebook opens it', Boolean(notebook) && /\/notebook/.test(page.url()), notebook?.name ?? 'no notebook')

  await openDesk(session)
  await find(page).fill('import')
  await startWindow(page).locator('[data-start-import]').click()
  await page.waitForURL(/\/compute\/workflows\/import/)
  step('Import opens the import page', true)
  await openDesk(session)
  await startWindow(page).getByRole('button', { name: /^Menu of / }).click()
  await page.getByRole('menuitem', { name: /^Import (a )?workflow$/ }).click()
  await page.waitForURL(/\/compute\/workflows\/import/)
  step('Import workflow in the window menu opens the import page', true)
}

async function smallWalk(session) {
  const { page } = session
  await openDesk(session)
  await find(page).fill('a')
  await session.settle()
  await startWindow(page).getByRole('button', { name: /^Menu of / }).click()
  await page.getByRole('menuitem', { name: 'Resize', exact: true }).click()
  await page.getByText('Resize with the arrow keys').waitFor()
  for (let turn = 0; turn < 8; turn++) await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await session.settle()
  await page.waitForFunction(() => document.querySelector('[data-desk] [data-window][data-kind="start"] [data-start-row]') !== null)
  const shown = (await startRows(page)).length
  const title = (await startWindow(page).locator('header').innerText()).replace(/\s+/g, ' ')
  // A wide window says it beside its title, a narrow one under the list.
  const under = (await startWindow(page).locator('[data-start-rows]').innerText().catch(() => '')).trim()
  const counted = (under || title).match(/(\d+) of (\d+)/)
  const area = await startWindow(page).evaluate((node) => {
    const content = node.querySelector('[data-start]')?.parentElement
    return content ? content.scrollHeight - content.clientHeight : -1
  })
  await shot(session, 'small')
  step('the window made small shows the rows that fit, says so, and nothing is cut', Number(counted?.[1]) === shown && Number(counted?.[2]) > shown && shown > 0 && area <= 1, `${title}, ${counted?.[0]}, ${shown} rows, overflow ${area}`)
}

async function offlineWalk(session) {
  const { page } = session
  await sim({ action: 'offline', value: 'n3' })
  await openDesk(session)
  await startWindow(page).locator('[data-start-missing]').waitFor()
  const notice = await startWindow(page).locator('[data-start-missing]').innerText()
  await shot(session, 'offline')
  step('a node taken offline leaves its kinds not known and is named', notice.includes('Frankfurt compute did not answer') && notice.includes('not known'), notice)
  await find(page).fill('zzz-nothing')
  const none = await startWindow(page).locator('[data-start-empty]').innerText().catch(() => '')
  step('while a part is not known the window never says that nothing matches', none === 'No known matches', none)
  await sim({ action: 'offline', value: '' })
}

async function readerWalk(session) {
  const { page } = session
  await openDesk(session)
  await find(page).fill('a')
  await session.settle()
  const rows = await startRows(page)
  const readonly = await startWindow(page).locator('[data-start-readonly]').innerText().catch(() => '')
  await shot(session, 'reader')
  step('Paul, who only reads, sees what exists and is offered no Run', rows.some((row) => row.kind === 'workflow') && rows.every((row) => row.act !== 'Run') && readonly.includes('read-only'), rows.filter((row) => row.act === 'Run').map((row) => row.name).join(', '))
}

async function otherWalk(session) {
  const { page } = session
  await openDesk(session)
  await find(page).fill('a')
  await session.settle()
  const rows = await startWindow(page).locator('[data-start-row]').evaluateAll((list) => list.map((row) => row.innerText))
  const text = await startWindow(page).innerText()
  step('Tom in Soil microbiome is offered nothing of Plant genomics', rows.length > 0 && !/Plant genomics/.test(text), `${rows.length} rows`)
}

async function phoneWalk(session) {
  const { page } = session
  await openDesk(session)
  await find(page).fill('a')
  await session.settle()
  await shot(session, 'phone')
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  const outside = await startWindow(page).locator('[data-start-act], [data-start-menu], [data-start-find], [data-start-catalog]').evaluateAll((nodes) =>
    nodes.filter((node) => { const box = node.getBoundingClientRect(); return box.width === 0 || box.left < 0 || box.right > window.innerWidth }).length)
  step('at 390 px nothing scrolls sideways and every control is reachable', wide <= 0 && outside === 0, `sideways ${wide}, outside ${outside}`)
}

async function pictures(browser) {
  for (const scheme of ['light', 'dark']) {
    for (const [width, height] of [[1440, 1200], [1280, 800]]) {
      for (const person of ['Maria Keller', 'Jonas Weber', 'Lena Fischer']) {
        const session = await signIn(browser, person, { width, height }, scheme)
        session.label = `${session.label}-${scheme}-${width}`
        await openDesk(session)
        await find(session.page).fill('quality')
        await session.settle()
        await shot(session, 'desk')
        await session.context.close()
      }
    }
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  for (const [person, walk, viewport] of [['Lena Fischer', memberWalk], ['Lena Fischer', smallWalk, { width: 1280, height: 800 }], ['Lena Fischer', offlineWalk], ['Paul Schneider', readerWalk], ['Tom Becker', otherWalk], ['Lena Fischer', phoneWalk, { width: 390, height: 844 }]]) {
    const session = await signIn(browser, person, viewport)
    session.label += `-${walk.name.replace(/Walk$/, '')}`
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
  if (shots) await pictures(browser)
} finally {
  await sim({ action: 'offline', value: '' })
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
console.log(`Unanswered routes: ${state.missed.length}`)
for (const entry of state.missed) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
