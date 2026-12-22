// Walks the Files window of the Workbench against `npm run sim` in headless Chrome: My files, links on two
// nodes, a collection, folders, Find, a preview, Upload, the selection, a reload, a deleted file, a
// silent node, a viewer, another group, a small window and a phone.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workbench/files-walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
// Fresh example data, so no link of an earlier walk is stored.
await fetch(`${base}/__sim`, { method: 'POST', body: 'action=reset', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })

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
    // The node taken offline answers 503 on purpose; every other 5xx is a fault.
    if (response.status() >= 500 && !page.offline) problems.push(`${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`)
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

const filesWindow = (page) => page.locator('[data-desk] [data-window][data-kind="files"]')

async function openDesk(session) {
  await session.page.goto(`${base}/app/workbench`)
  await session.settle()
  await filesWindow(session.page).waitFor()
  await session.settle()
}

const rowNames = (page) => filesWindow(page).locator('[data-files-row]').evaluateAll((rows) => rows.map((row) => row.dataset.filesRow))
const row = (page, name) => filesWindow(page).locator(`[data-files-row="${name}"]`)

// Chooses a bucket in "Add files", walks into its folders and ticks the named entries, then adds them.
async function link(session, bucket, folders, names) {
  const dialog = session.page.locator('[data-files-add]')
  await dialog.locator(`[data-files-bucket="${bucket}"]`).click()
  await session.settle()
  for (const folder of folders) {
    await dialog.getByRole('button', { name: `${folder}/`, exact: true }).click()
    await session.settle()
  }
  // A pattern ticks the first two files whose names match it.
  const listed = await dialog.getByRole('checkbox', { name: /^Select / }).evaluateAll((boxes) => boxes.map((box) => box.getAttribute('aria-label').replace(/^Select (folder )?/, '')))
  const chosen = names instanceof RegExp ? listed.filter((name) => names.test(name)).slice(0, 2) : names
  for (const name of chosen) await dialog.getByRole('checkbox', { name: new RegExp(`^Select (folder )?${name.replace(/\./g, '\\.')}$`) }).check()
  await dialog.getByRole('button', { name: /^Add \d+ selected$/ }).click()
  await session.settle()
  return (await dialog.locator('[data-files-said]').innerText().catch(() => '')).trim()
}

async function memberWalk(session) {
  const { page } = session
  await openDesk(session)
  const files = filesWindow(page)
  const offered = await files.locator('[data-files-offer]').count()
  step('the Files window of the default Desk offers the buckets of the group and a way to link files', offered > 0 && (await files.getByRole('button', { name: 'Add files' }).count()) === 1)
  await shot(session, 'empty')

  await files.getByRole('button', { name: 'Add files' }).first().click()
  await session.settle()
  const dialog = page.locator('[data-files-add]')
  const folderSaid = await link(session, 'plant-genomics-raw', [], ['processed'])
  step('a folder of a bucket on Giessen main is linked', folderSaid.includes('1 link is in My files'), folderSaid)
  const fileSaid = await link(session, 'plant-genomics-images-2', ['runs', 'deseq2'], ['results.tsv'])
  step('a file of a bucket on Frankfurt compute is linked', fileSaid.includes('1 link is in My files'), fileSaid)
  await dialog.getByRole('combobox', { name: 'Put them in' }).click()
  await page.getByRole('option', { name: 'New collection' }).click()
  await dialog.locator('[data-files-collection]').fill('Leaf study')
  const leafSaid = await link(session, 'plant-genomics-raw', ['processed'], /_counts\.tsv$/)
  step('a collection with two links is made', leafSaid.includes('2 links are in the collection Leaf study'), leafSaid)
  if (shots) await page.screenshot({ path: resolve(shots, `${session.label}-add.png`) })
  await dialog.getByRole('button', { name: 'Done' }).click()
  await session.settle()

  const top = await rowNames(page)
  step('My files lists the collection, the folder and the file', JSON.stringify(top) === JSON.stringify(['Leaf study', 'processed/', 'results.tsv']), top.join(', '))
  const stored = await row(page, 'results.tsv').innerText()
  step('each row says where it is stored, with its node', stored.includes('plant-genomics-images-2/runs/deseq2/') && stored.includes('Frankfurt compute') && (await row(page, 'processed/').innerText()).includes('Giessen main'), stored.replace(/\s+/g, ' '))
  await shot(session, 'linked')

  await row(page, 'processed/').getByRole('button', { name: 'processed/', exact: true }).click()
  await session.settle()
  const inside = await rowNames(page)
  const placeLine = await files.locator('[data-files-place-line]').innerText()
  const heading = (await files.locator('header').innerText()).replace(/\s+/g, ' ')
  step('the folder opens inside the window', inside.length > 0 && inside.every((name) => name.endsWith('_counts.tsv')) && placeLine.includes('plant-genomics-raw/processed/') && /\d+ of \d+ rows|\d+ items/.test(heading), `${heading}, ${placeLine}`)
  await files.locator('[data-files-back]').click()
  await session.settle()
  step('Back returns to My files', JSON.stringify(await rowNames(page)) === JSON.stringify(top))
  await row(page, 'Leaf study').getByRole('button', { name: 'Leaf study', exact: true }).click()
  await session.settle()
  const leaf = await rowNames(page)
  step('the collection holds its two links', leaf.length === 2 && leaf.every((name) => name.endsWith('_counts.tsv')), leaf.join(', '))
  await files.locator('[data-files-back]').click()
  await session.settle()

  await files.locator('[data-files-find]').fill('results')
  const found = await rowNames(page)
  step('Find in my files finds a file by name', JSON.stringify(found) === JSON.stringify(['results.tsv']), found.join(', '))
  await files.locator('[data-files-find]').fill('')

  await row(page, 'results.tsv').getByRole('button', { name: 'results.tsv' }).click()
  await session.settle()
  const preview = page.getByRole('dialog')
  await preview.waitFor()
  await session.settle()
  const box = await preview.boundingBox()
  const viewport = page.viewportSize()
  const centered = box && Math.abs(box.x + box.width / 2 - viewport.width / 2) < 4
  const text = await preview.innerText()
  step('the TSV file previews in a centered dialog', Boolean(centered) && text.includes('results.tsv') && /baseMean|gene_id/.test(text), text.slice(0, 120).replace(/\s+/g, ' '))
  if (shots) await page.screenshot({ path: resolve(shots, `${session.label}-preview.png`) })
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'detached' })

  await row(page, 'processed/').getByRole('button', { name: 'processed/', exact: true }).click()
  await session.settle()
  await files.locator('[data-files-upload-open]').click()
  const upload = page.locator('[data-files-upload]')
  const into = await upload.getByRole('combobox', { name: 'Upload to' }).innerText()
  await upload.locator('[data-files-choose]').setInputFiles({ name: 'walk-note.txt', mimeType: 'text/plain', buffer: Buffer.from('Written by the Files walk.\n') })
  await upload.locator('[data-files-send]').click()
  await upload.locator('[data-files-uploaded]').waitFor()
  const uploaded = await upload.locator('[data-files-uploaded]').innerText()
  await upload.getByRole('button', { name: 'Close', exact: true }).last().click()
  await session.settle()
  step('a small file uploads into the open folder and shows there', uploaded.includes('1 file uploaded') && into.includes('processed/') && (await row(page, 'walk-note.txt').count()) === 1, uploaded)

  const pick = (await rowNames(page)).filter((name) => name.endsWith('_counts.tsv')).slice(0, 2)
  for (const name of pick) await row(page, name).getByRole('checkbox').check()
  const line = await files.locator('[data-files-picked]').innerText()
  const held = await page.evaluate(async () => {
    const { useDeskSelection } = await import('/src/components/workbench/selection.ts')
    return useDeskSelection().files.value.map((ref) => `${ref.bucket}/${ref.key}`)
  })
  step('two files selected: the line names their count and size', /^2 selected, [\d.]+\u00a0KiB$/.test(line), line)
  step('the Desk selection holds the two files', held.length === 2 && pick.every((name) => held.includes(`plant-genomics-raw/processed/${name}`)), held.join(', '))
  await shot(session, 'selected')
  await files.locator('[data-files-clear]').click()

  await page.reload()
  await session.settle()
  await filesWindow(page).waitFor()
  await session.settle()
  const after = await rowNames(page)
  const keptPlace = (await files.locator('[data-files-place-line]').innerText().catch(() => '')).includes('plant-genomics-raw/processed/')
  step('after a reload the open place is kept', keptPlace && after.includes('walk-note.txt'), `${after.length} rows`)
  await files.locator('[data-files-back]').click()
  await session.settle()
  step('after a reload the links and the collection are kept', JSON.stringify(await rowNames(page)) === JSON.stringify(top))

  await page.goto(`${base}/app/buckets/plant-genomics-raw?prefix=processed`)
  await session.settle()
  const gone = page.getByRole('row', { name: new RegExp(pick[0].replace('.', '\\.')) })
  await gone.getByRole('button').last().click()
  await page.getByRole('menuitem', { name: /^Delete$/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Move to deleted files', exact: true }).click()
  // The open dialog hides the rows from roles, so it has to be gone before the row counts as gone.
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await gone.waitFor({ state: 'detached' })
  await openDesk(session)
  await row(page, 'Leaf study').getByRole('button', { name: 'Leaf study', exact: true }).click()
  await session.settle()
  const note = await row(page, pick[0]).locator('[data-files-note]').innerText().catch(() => '')
  const kept = await rowNames(page)
  step('a file deleted on the Data page shows as gone and stays in My files', note === 'Deleted from its bucket.' && kept.length === 2, `${note} | ${kept.join(', ')}`)
  await shot(session, 'gone')
  await files.locator('[data-files-back]').click()
  await session.settle()

  const tool = await session.context.newPage()
  await tool.goto(`${base}/__sim`)
  await tool.getByRole('button', { name: 'Take Frankfurt compute offline' }).click()
  await tool.waitForLoadState()
  page.offline = true
  await files.getByRole('button', { name: /^Menu of / }).click()
  await page.getByRole('menuitem', { name: 'Refresh' }).click()
  await session.settle()
  const silent = await row(page, 'results.tsv').innerText()
  step('a link on a node taken offline is not known and names the node', silent.includes('Not known: Frankfurt compute did not answer.') && !/\d\u00a0(B|KiB|MiB)/.test(silent), silent.replace(/\s+/g, ' '))
  await shot(session, 'offline')
  await tool.getByRole('button', { name: 'Frankfurt compute is offline' }).click()
  await tool.waitForLoadState()
  await tool.close()
  page.offline = false

  await row(page, 'processed/').getByRole('button', { name: 'processed/', exact: true }).click()
  await session.settle()
  const frame = files
  const before = await frame.boundingBox()
  const edge = await frame.locator('[data-edge="s"]').boundingBox()
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
  await page.mouse.down()
  await page.mouse.move(edge.x + edge.width / 2, edge.y - 600, { steps: 8 })
  await page.mouse.up()
  await session.settle()
  const small = await frame.boundingBox()
  const sub = await frame.locator('header').innerText()
  const scrolls = await frame.evaluate((node) => {
    const area = node.querySelector('header + div')
    return { inner: area.scrollHeight > area.clientHeight + 1, sideways: area.scrollWidth > area.clientWidth + 1 }
  })
  step('the window made small shows every row or says how many it shows', small.height < before.height && !scrolls.inner && !scrolls.sideways, `${Math.round(before.height)} to ${Math.round(small.height)} px, "${sub.replace(/\s+/g, ' ')}"`)
  await shot(session, 'small')
}

async function viewerWalk(session) {
  const { page } = session
  await openDesk(session)
  const files = filesWindow(page)
  await files.getByRole('button', { name: 'Add files' }).first().click()
  await session.settle()
  const said = await link(session, 'plant-genomics-raw', [], ['processed'])
  await page.locator('[data-files-add]').getByRole('button', { name: 'Done' }).click()
  await session.settle()
  step('Paul links a folder', said.includes('1 link is in My files'), said)
  step('Paul sees no Upload in My files', (await files.locator('[data-files-upload-open]').count()) === 0)
  await row(page, 'processed/').getByRole('button', { name: 'processed/', exact: true }).click()
  await session.settle()
  step('Paul sees no Upload in the folder', (await files.locator('[data-files-upload-open]').count()) === 0)
  const tsv = (await rowNames(page)).find((name) => name.endsWith('.tsv'))
  await row(page, tsv).getByRole('button', { name: tsv }).click()
  const preview = page.getByRole('dialog')
  await preview.waitFor()
  await session.settle()
  step('Paul previews a TSV file', (await preview.innerText()).includes('gene_id'))
  await shot(session, 'preview')
  await page.keyboard.press('Escape')
}

async function otherWalk(session) {
  const { page } = session
  await openDesk(session)
  const files = filesWindow(page)
  // Without links of his own the window offers the buckets of his group and lists no row.
  await files.locator('[data-files-offered], [data-files-empty]').first().waitFor()
  const shown = await files.locator('[data-files-offer]').evaluateAll((nodes) => nodes.map((node) => node.dataset.filesOffer))
  step('Tom sees none of Lena\'s links', (await files.locator('[data-files-row]').count()) === 0 && !shown.some((name) => name.startsWith('plant-genomics')), shown.join(', '))
  await files.getByRole('button', { name: 'Add files' }).first().click()
  await session.settle()
  const offered = await page.locator('[data-files-add] [data-files-bucket]').evaluateAll((nodes) => nodes.map((node) => node.dataset.filesBucket))
  step('Tom is offered no bucket of Plant genomics', offered.length > 0 && !offered.some((name) => name.startsWith('plant-genomics')), offered.slice(0, 4).join(', '))
  await page.locator('[data-files-add]').getByRole('button', { name: 'Done' }).click()
}

async function phoneWalk(session) {
  const { page } = session
  await openDesk(session)
  const sideways = await page.evaluate(() => {
    const area = document.querySelector('[data-desk] [data-window][data-kind="files"] header + div')
    return { page: document.documentElement.scrollWidth > window.innerWidth, window: area.scrollWidth > area.clientWidth + 1 }
  })
  // Inside a folder the line above the rows says where they are stored; at the top each row does.
  const line = await filesWindow(page).locator('[data-files-place-line]').innerText().catch(() => '')
  const where = line || (await filesWindow(page).locator('[data-files-row]').first().innerText().catch(() => ''))
  step('at 390 px wide nothing scrolls sideways', !sideways.page && !sideways.window, JSON.stringify(sideways))
  step('at 390 px each row still says where it is stored', /Giessen main|Frankfurt compute|plant-genomics-raw\//.test(where) || where.includes('My files'), where.replace(/\s+/g, ' '))
  await shot(session, 'phone')
}

async function pictures(browser) {
  for (const scheme of ['light', 'dark']) {
    for (const [width, height] of [[1440, 1200], [1280, 800]]) {
      const session = await signIn(browser, 'Lena Fischer', { width, height }, scheme)
      session.label = `lena-${scheme}-${width}`
      await openDesk(session)
      await shot(session, 'desk')
      await session.context.close()
    }
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  for (const [person, walk, viewport] of [['Lena Fischer', memberWalk], ['Paul Schneider', viewerWalk], ['Tom Becker', otherWalk], ['Lena Fischer', phoneWalk, { width: 390, height: 844 }]]) {
    const session = await signIn(browser, person, viewport)
    if (viewport) session.label += '-phone'
    try {
      await walk(session)
    } catch (error) {
      await shot(session, 'stopped')
      step(`${session.label} walk went on`, false, String(error).split('\n')[0])
    }
    if (session.problems.length) console.log(`${session.label} problems:\n  ${[...new Set(session.problems)].slice(0, 20).join('\n  ')}`)
    step(`${session.label} saw no page errors and no 5xx answers`, session.problems.length === 0)
    await session.context.close()
  }
  if (shots) await pictures(browser)
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
console.log(`Unanswered routes: ${state.missed.length}`)
for (const entry of state.missed) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
