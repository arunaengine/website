// Walks the Note, File view and Applet windows of the Workbench against `npm run sim` in headless
// Chrome: write and save a note, a refused save, File views of a table and an HTML report, a deleted
// file, a live applet in its frame, a paused one, a node offline, a viewer, another group, a phone.
// An applet's own host (https://<slug>.apps.example.org) is answered by the simulated node's edge page:
// the browser asks that host, the walk hands the request to /__sim/applets/edge/<host>/ and nothing
// leaves this computer. Every other address outside the portal is refused.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workbench/windows-walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { resolve } from 'node:path'
import { choose } from '../choose.mjs'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const control = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action, value }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
await control('reset')
// A reset keeps the scenario: no node stays offline from an earlier run.
await control('offline', '')

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}
// The page a failed part leaves is kept as a picture beside the others.
let failing = null
async function attempt(name, run) {
  try {
    await run()
  } catch (error) {
    step(name, false, String(error).split('\n')[0].slice(0, 240))
    if (shots && failing) await failing.screenshot({ path: resolve(shots, `failed-${name.replace(/\W+/g, '-')}.png`), fullPage: true }).catch(() => {})
  }
}

const APPLET_HOST = /^https:\/\/([a-z0-9-]+\.apps(?:\.marburg)?\.example\.org)(\/[^?#]*)?/
const portal = new URL(base)

// The edge of the simulated node, asked over loopback with the portal's own host.
function edge(route) {
  const found = APPLET_HOST.exec(route.request().url())
  const path = `/__sim/applets/edge/${found[1]}${found[2] || '/'}`
  return new Promise((done) => {
    const ask = httpRequest({ host: portal.hostname, port: portal.port, path, method: 'GET', headers: { Host: portal.host } }, (answer) => {
      const chunks = []
      answer.on('data', (chunk) => chunks.push(chunk))
      answer.on('end', () => done(route.fulfill({ status: answer.statusCode, headers: Object.fromEntries(Object.entries(answer.headers).map(([key, value]) => [key, String(value)])), body: Buffer.concat(chunks) })))
    })
    ask.on('error', () => done(route.abort('connectionfailed')))
    ask.end()
  })
}

async function signIn(browser, person, viewport = { width: 1440, height: 1200 }, scheme = 'light') {
  const context = await browser.newContext({ viewport })
  // Init scripts run in every frame too; a sandboxed frame has no storage.
  await context.addInitScript((mode) => {
    try {
      window.localStorage.setItem('aruna.theme', mode)
    } catch {}
  }, scheme)
  await context.route((url) => url.origin !== portal.origin, (route) => (APPLET_HOST.test(route.request().url()) ? edge(route) : route.abort('blockedbyclient')))
  const page = await context.newPage()
  const settle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource') && !message.text().includes('frame-ancestors') && !message.text().includes('X-Frame-Options')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await settle()
  // The bearer token of the signed-in person, as the portal sends it.
  const seen = page.waitForRequest((sent) => /^Bearer /.test(sent.headers().authorization ?? '') && sent.url().startsWith(`${base}/api/`), { timeout: 30_000 })
  await page.goto(`${base}/app/workbench`)
  const token = (await seen).headers().authorization
  await settle()
  return { context, page, problems, settle, token, label: `${person.split(' ')[0].toLowerCase()}-${viewport.width}-${scheme}` }
}

async function api(token, path, init = {}) {
  const response = await fetch(`${base}/api/v1${path}`, { ...init, headers: { Authorization: token, 'Content-Type': 'application/json' } })
  const body = await response.text()
  return { status: response.status, body: body ? JSON.parse(body) : null }
}

async function shot(session, name, fullPage = true) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage })
}

async function chooseGroup(session, groupId) {
  await session.page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), groupId)
}

async function openDesk(session) {
  await session.page.goto(`${base}/app/workbench`)
  await session.settle()
  await session.page.locator('[data-desk]').waitFor()
  await session.settle()
}

const windowOf = (page, kind, title) => page.locator(`[data-desk] [data-window][data-kind="${kind}"]`).filter({ has: page.locator('h2', { hasText: title }) })
const text = async (locator) => ((await locator.count()) ? ((await locator.first().textContent()) ?? '').replace(/\s+/g, ' ').trim() : '')

async function openAdd(page, kind) {
  await page.getByRole('button', { name: 'Add to Desk' }).first().click()
  await page.getByRole('button', { name: kind === 'Applet' ? 'Add an Applet' : `Add a ${kind}`, exact: true }).click()
}

// The buckets of the file picker are rows, each opened by the button with its name.
const bucketButtons = (page) => page.locator('[data-add-pick] [data-bucket-choice]').getByRole('button')

async function pickFile(page, bucket, name) {
  await page.locator('[data-add-step="2"]').waitFor()
  await bucketButtons(page).and(page.getByRole('button', { name: bucket, exact: true })).click()
  await page.getByRole('checkbox', { name: `Select ${name}` }).check()
  await page.getByRole('button', { name: /^Add 1 selected$/ }).click()
}

// Uploads one file through the Data page, as a person does.
async function upload(session, bucket, name, mimeType, body) {
  const { page } = session
  await page.goto(`${base}/app/buckets/${bucket}`)
  await session.settle()
  await page.locator('input[type=file]').first().setInputFiles({ name, mimeType, buffer: Buffer.from(body) })
  return page.getByRole('row', { name: new RegExp(name.replace('.', '\\.')) }).waitFor().then(() => true, () => false)
}

const sideways = (page) => page.evaluate(() => {
  const root = document.scrollingElement
  const wide = [...document.querySelectorAll('[data-desk] [data-window] *')].filter((node) => {
    const style = getComputedStyle(node)
    return node.scrollWidth > node.clientWidth + 1 && (style.overflowX === 'auto' || style.overflowX === 'scroll')
  }).length
  return { page: root.scrollWidth > root.clientWidth + 1, wide }
})

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable' })
try {
  const lena = await signIn(browser, 'Lena Fischer')
  const { page } = lena
  failing = page
  const me = (await api(lena.token, '/access/users/me')).body
  const plant = me.groups.find((group) => group.display_name === 'Plant genomics').group_id
  await chooseGroup(lena, plant)
  const world = await (await fetch(`${base}/__sim/state.json`)).json()
  const marburg = world.buckets.find((bucket) => bucket.group === plant && bucket.node === 'n2').name
  const puts = []
  page.on('request', (sent) => {
    if (sent.method() === 'PUT' && sent.url().includes('/notes/')) puts.push(new URL(sent.url()).pathname)
  })

  // ---- Lena writes a Note ----
  await attempt('note', async () => {
    await openDesk(lena)
    await openAdd(page, 'Note')
    const note = page.locator('[data-desk] [data-window][data-kind="note"]').last()
    await note.locator('[data-note-text]').waitFor()
    const focused = await page.evaluate(() => document.activeElement?.hasAttribute('data-note-text'))
    await page.keyboard.type('# Walk note\n\nWritten at once.')
    step('a new Note is a text field to write in at once', focused && (await note.locator('[data-note-text]').inputValue()).includes('Written at once.'))
    await note.getByRole('button', { name: 'Save' }).click()
    const dialog = page.locator('[data-note-save]')
    await dialog.getByRole('group', { name: 'Bucket' }).or(dialog.getByRole('combobox', { name: 'Bucket' })).first().waitFor()
    const folder = await dialog.getByRole('textbox', { name: 'Folder' }).inputValue()
    const file = await dialog.getByRole('textbox', { name: 'File name' }).inputValue()
    step('the first save asks where to keep it and proposes notes/ and a name', folder === 'notes/' && file === 'walk-note.md', `${folder}${file}`)
    await shot(lena, 'note-where')
    await choose(dialog, page, 'Bucket', new RegExp(`^${marburg}\\b`))
    await dialog.getByRole('button', { name: 'Save here' }).click()
    await note.locator('[data-note-shown] h1', { hasText: 'Walk note' }).waitFor()
    step('the first save stores the note and shows it as Markdown', (await text(note.locator('h2'))) === 'walk-note' && puts.length === 1, puts.join(' '))
    await page.reload()
    await lena.settle()
    const again = windowOf(page, 'note', 'walk-note')
    await again.locator('[data-note-shown] h1').waitFor()
    step('a reload shows the note again from its file', (await text(again.locator('[data-note-shown]'))).includes('Written at once.'))
    await again.getByRole('button', { name: 'Edit' }).click()
    await again.locator('[data-note-text]').press('End')
    await page.keyboard.type('\nA second line.')
    await again.getByRole('button', { name: 'Save' }).click()
    await again.locator('[data-note-said="saved"]').waitFor()
    step('a second save goes to the same file without asking', puts.length === 2 && puts[0] === puts[1] && !(await page.locator('[data-note-save]').isVisible()), puts.join(' '))
    // The node refuses the next write: its own answer for a key the person may not write.
    await page.route((url) => url.pathname.endsWith('/notes/walk-note.md'), (route) => (route.request().method() === 'PUT'
      ? route.fulfill({ status: 403, contentType: 'application/xml', body: '<?xml version="1.0"?><Error><Code>AccessDenied</Code><Message>Access denied.</Message></Error>' })
      : route.continue()))
    await again.getByRole('button', { name: 'Edit' }).click()
    await again.locator('[data-note-text]').press('End')
    await page.keyboard.type('\nRefused line.')
    await again.getByRole('button', { name: 'Save' }).click()
    await again.locator('[data-note-said="refused"]').waitFor()
    step('a save the node refuses keeps the text and says so', (await again.locator('[data-note-text]').inputValue()).includes('Refused line.') && (await text(again.locator('[data-note-said]'))).includes('Your text is kept'), await text(again.locator('[data-note-said]')))
    await shot(lena, 'note-refused')
    await page.unroute((url) => url.pathname.endsWith('/notes/walk-note.md'))
    await page.reload()
    await lena.settle()
    const kept = windowOf(page, 'note', 'walk-note')
    await kept.locator('[data-note-line="restored"]').waitFor()
    // The text view is loaded on first use, so it can draw after the line about the text.
    const field = kept.locator('[data-note-text]')
    const drawn = kept.locator('[data-note-shown]', { hasText: 'Refused line.' })
    await drawn.or(field).first().waitFor()
    step('after a reload the refused text is still there, marked as not saved', (await drawn.count()) === 1 || (await field.inputValue()).includes('Refused line.'))
  })

  // ---- File views of a table and an HTML report ----
  await attempt('file views', async () => {
    const table = await upload(lena, marburg, 'walk-table.tsv', 'text/tab-separated-values', 'gene_id\tsample\tcount\nAT1G01010\tleaf_1\t120\nAT1G01020\tleaf_1\t87\n')
    const report = await upload(lena, marburg, 'walk-report.html', 'text/html', '<!doctype html><html><body><h1>Walk report</h1><script>document.title = "ran"</script><p>Six samples.</p></body></html>')
    step('a table and an HTML report are uploaded on the Data page', table && report)
    await openDesk(lena)
    await openAdd(page, 'File view')
    await pickFile(page, marburg, 'walk-table.tsv')
    await page.locator('[data-add-preview] table').waitFor()
    step('the second step chooses the file in the bucket picker and previews it', (await text(page.locator('[data-add-preview] table'))).includes('AT1G01010'))
    await shot(lena, 'add-file')
    await page.locator('[data-add-go]').click()
    const tsv = windowOf(page, 'file', 'walk-table.tsv')
    await tsv.locator('table').waitFor()
    step('the File view is named by the file, with the place it is stored', (await text(tsv.locator('header span.text-xs'))).startsWith(marburg.slice(0, 10)), await text(tsv.locator('header span.text-xs')))
    await openAdd(page, 'File view')
    await pickFile(page, marburg, 'walk-report.html')
    await page.locator('[data-add-preview] iframe').waitFor()
    await page.locator('[data-add-go]').click()
    const html = windowOf(page, 'file', 'walk-report.html')
    const frame = html.locator('iframe')
    await frame.waitFor()
    step('an HTML report shows only in the sandboxed preview, without scripts', (await frame.getAttribute('sandbox')) === '' && !(await frame.getAttribute('src')) && !(await frame.getAttribute('srcdoc')).includes('<script'))
    await page.reload()
    await lena.settle()
    await windowOf(page, 'file', 'walk-table.tsv').locator('table').waitFor()
    await windowOf(page, 'file', 'walk-report.html').locator('iframe').waitFor()
    step('both File views survive a reload', true)
    await shot(lena, 'desk-files')
    // Deleted on the Data page, as a person does.
    await page.goto(`${base}/app/buckets/${marburg}`)
    await lena.settle()
    const row = page.getByRole('row', { name: /walk-table\.tsv/ })
    await row.getByRole('button').last().click()
    await page.getByRole('menuitem', { name: /^Delete$/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Move to deleted files', exact: true }).click()
    // The open dialog hides the rows from roles, so it has to be gone before the row counts as gone.
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await row.waitFor({ state: 'detached' })
    await openDesk(lena)
    const gone = windowOf(page, 'file', 'walk-table.tsv').locator('[data-file-line="gone"]')
    await gone.waitFor()
    step('a File view of a deleted file says that it is gone', (await text(gone)).includes('is no longer in'), await text(gone))
  })

  // ---- A live applet ----
  const applets = (await api(lena.token, `/applets?group_id=${plant}`)).body.items
  const sheet = applets.find((entry) => entry.name === 'Sample sheet check')
  await attempt('applet', async () => {
    await openAdd(page, 'Applet')
    await page.locator('[data-pick-applet]').first().waitFor()
    const names = await page.locator('[data-pick-applet]').evaluateAll((rows) => rows.map((entry) => entry.getAttribute('data-pick-applet')))
    step('only live applets that are not private are offered', names.includes('Sample sheet check') && !names.includes('Leaf image upload') && !names.includes('Primer order form') && !names.includes('Isolate assembly table'), names.join(', '))
    await page.locator('[data-pick-applet="Sample sheet check"]').click()
    await page.locator('[data-add-preview] [data-applet-frame]').waitFor()
    await shot(lena, 'add-applet')
    await page.locator('[data-add-go]').click()
    const win = windowOf(page, 'applet', 'Sample sheet check')
    await win.locator('[data-applet-frame] iframe').waitFor()
    const title = await text(win.locator('h2'))
    const frame = page.frames().find((entry) => entry.url().startsWith('https://sheet-check.apps.example.org/'))
    const ready = frame ? await frame.waitForSelector('body[data-ready="1"]', { timeout: 15_000 }).then(() => true, () => false) : false
    step('the Applet window is named by the applet and its frame loads its own host', title === 'Sample sheet check' && ready, `${title}, ${frame?.url() ?? 'no frame'}`)
    const bar = await text(win.locator('[data-applet-bar]'))
    const href = await win.locator('[data-applet-open]').getAttribute('href')
    const sandbox = await win.locator('iframe').getAttribute('sandbox')
    step('the label bar says Live, the host and Open in new tab with the applet address', bar.startsWith('Live') && bar.includes('sheet-check') && href === 'https://sheet-check.apps.example.org/', `${bar}, ${href}, ${sandbox}`)
    await shot(lena, 'desk-applet')
    await page.reload()
    await lena.settle()
    await windowOf(page, 'applet', 'Sample sheet check').locator('h2').waitFor()
    step('after a reload the Applet window keeps the applet', (await windowOf(page, 'applet', 'Sample sheet check').count()) === 1)
  })

  // ---- The applet is paused meanwhile ----
  await attempt('paused applet', async () => {
    const jonas = await signIn(browser, 'Jonas Weber')
    const record = (await api(jonas.token, `/applets/${sheet.applet_id}`)).body
    const paused = await api(jonas.token, `/applets/${sheet.applet_id}/pause`, { method: 'POST', body: JSON.stringify({ expected_revision: record.revision }) })
    await jonas.context.close()
    // The open frame asks its host again: the edge now refuses every frame.
    const win = windowOf(page, 'applet', 'Sample sheet check')
    const refused = page.waitForEvent('framenavigated', { predicate: (frame) => frame.url().startsWith('chrome-error://') || frame.url().startsWith('https://sheet-check'), timeout: 15_000 }).catch(() => null)
    await win.locator('iframe').evaluate((node) => (node.src = `${node.src.split('?')[0]}?again=1`))
    await refused
    // A refused frame ends on the browser's error page, never on the applet.
    const blocked = await page.waitForFunction(() => {
      const frame = document.querySelector('[data-kind="applet"] iframe')
      try {
        return frame && frame.contentWindow && frame.contentWindow.location.href === 'about:blank'
      } catch {
        return false
      }
    }, null, { timeout: 3_000 }).then(() => true, () => false)
    const errored = page.frames().some((frame) => frame.url().startsWith('chrome-error://'))
    step('a frame the node no longer allows is refused by its headers', paused.status === 200 && (errored || blocked), `pause ${paused.status}, ${errored ? 'the browser shows its error page' : 'the frame stays empty'}`)
    await page.reload()
    await lena.settle()
    const card = windowOf(page, 'applet', 'Sample sheet check').locator('[data-applet-card]')
    await card.waitFor()
    step('after a reload the paused applet shows the card with its state', (await text(card)).includes('Paused') && (await card.locator('[data-applet-reason="paused"]').count()) === 1 && (await card.locator('a').count()) === 0, await text(card))
    await shot(lena, 'desk-paused')
    await openAdd(page, 'Applet')
    await page.locator('[data-pick-applet]').first().waitFor()
    const names = await page.locator('[data-pick-applet]').evaluateAll((rows) => rows.map((entry) => entry.getAttribute('data-pick-applet')))
    step('a paused applet is not offered', !names.includes('Sample sheet check'), names.join(', '))
    await page.keyboard.press('Escape')
  })

  // ---- A node offline ----
  await attempt('offline', async () => {
    await control('offline', 'n2')
    try {
      await offline()
    } finally {
      await control('offline', '')
    }
  })
  async function offline() {
    await openDesk(lena)
    const note = windowOf(page, 'note', 'walk-note').locator('[data-note-line="offline"]')
    const html = windowOf(page, 'file', 'walk-report.html').locator('[data-file-line="offline"]')
    await note.waitFor()
    await html.waitFor()
    step('with Marburg storage offline the Note and the File view say so and name the node', (await text(note)).includes('Marburg storage') && (await text(html)).includes('Marburg storage'), `${await text(note)} | ${await text(html)}`)
    await shot(lena, 'desk-offline')
  }

  // ---- A phone ----
  await attempt('phone', async () => {
    const phone = await signIn(browser, 'Lena Fischer', { width: 390, height: 844 })
    await chooseGroup(phone, plant)
    await openDesk(phone)
    await windowOf(phone.page, 'note', 'walk-note').waitFor()
    const wide = await sideways(phone.page)
    step('at 390 px nothing scrolls sideways', !wide.page && wide.wide === 0, JSON.stringify(wide))
    await shot(phone, 'desk')
    await phone.context.close()
  })
  step('Lena saw no page errors', lena.problems.length === 0, lena.problems.slice(0, 4).join(' | '))
  await lena.context.close()

  // ---- Paul, a viewer ----
  await attempt('viewer', async () => {
    const paul = await signIn(browser, 'Paul Schneider')
    await chooseGroup(paul, plant)
    await openDesk(paul)
    await openAdd(paul.page, 'Note')
    const note = paul.page.locator('[data-desk] [data-window][data-kind="note"]').last()
    await note.locator('[data-note-line="reader"]').waitFor()
    step('a viewer can add a Note but is told it cannot be saved, and gets no Save', (await note.getByRole('button', { name: 'Save' }).count()) === 0, await text(note.locator('[data-note-line]')))
    await openAdd(paul.page, 'File view')
    await paul.page.locator('[data-add-step="2"]').waitFor()
    await bucketButtons(paul.page).and(paul.page.getByRole('button', { name: marburg, exact: true })).click()
    await paul.page.getByRole('button', { name: 'notes/' }).click()
    await pickFile(paul.page, marburg, 'walk-note.md').catch(async () => {
      await paul.page.getByRole('checkbox', { name: 'Select walk-note.md' }).check()
      await paul.page.getByRole('button', { name: /^Add 1 selected$/ }).click()
    })
    await paul.page.locator('[data-add-go]').click()
    const read = windowOf(paul.page, 'file', 'walk-note')
    await read.locator('[data-file-view]').waitFor()
    await paul.settle()
    step('a viewer reads Lena\'s note in a File view', (await text(read)).includes('Walk note'), (await text(read)).slice(0, 80))
    await openAdd(paul.page, 'Applet')
    await paul.page.locator('[data-pick-applet="Submit reads"]').click()
    await paul.page.locator('[data-add-go]').click()
    await windowOf(paul.page, 'applet', 'Submit reads').locator('[data-applet-frame]').waitFor()
    step('a viewer adds and sees a live applet', true)
    await shot(paul, 'desk')
    step('Paul saw no page errors', paul.problems.length === 0, paul.problems.slice(0, 4).join(' | '))
    await paul.context.close()
  })

  // ---- Tom, in Soil microbiome ----
  await attempt('other group', async () => {
    const tom = await signIn(browser, 'Tom Becker')
    await openDesk(tom)
    await openAdd(tom.page, 'File view')
    await bucketButtons(tom.page).first().waitFor()
    const buckets = await bucketButtons(tom.page).allTextContents()
    await tom.page.getByRole('button', { name: 'Back' }).click()
    await tom.page.getByRole('button', { name: 'Add an Applet', exact: true }).click()
    await tom.page.locator('[data-add-step="2"] li').first().waitFor()
    await tom.settle()
    const names = await tom.page.locator('[data-pick-applet]').evaluateAll((rows) => rows.map((entry) => entry.getAttribute('data-pick-applet')))
    const plantNames = applets.map((entry) => entry.name)
    step('Tom in Soil microbiome is offered nothing of Plant genomics', buckets.length > 0 && !buckets.some((entry) => entry.includes('plant-genomics')) && !names.some((name) => plantNames.includes(name)), `${buckets.length} buckets, applets ${names.join(', ')}`)
    await tom.context.close()
  })
} finally {
  await browser.close()
}

const state = await (await fetch(`${base}/__sim/state.json`)).json()
const mine = state.missed.filter((entry) => /applets|objects|buckets|access\/s3/.test(entry.path))
console.log(`501 answers: ${state.missed.length} distinct calls, ${mine.length} of them for these windows`)
for (const entry of mine) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
process.exitCode = results.some((entry) => !entry.ok) || state.misdirected.length || mine.length ? 1 : 0
