// Walks the Desk of the Workbench against `npm run sim` in headless Chrome: layouts, dragging, sizing,
// Undo, Tidy up, the keyboard, a phone, and that layouts are personal.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workbench/desk-walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
// The windows of Lena's Overview from top to bottom on a wide screen, which a phone must keep.
let readingOrder = []
const byPlace = (list) => Object.entries(list).sort(([, a], [, b]) => a.y - b.y || a.x - b.x).map(([id]) => id)
// Fresh example data, so no layout of an earlier walk is stored.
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

async function openDesk(session, query = '') {
  await session.page.goto(`${base}/app/workbench${query}`)
  await session.settle()
  await session.page.locator('[data-desk] [data-window]').first().waitFor()
}

// Every window's place in grid steps, read from its px place (24 px steps, 6 px inside its cells).
const places = (page) =>
  page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-desk] [data-window]')].map((node) => {
    const style = node.style
    const step = (value, inset) => Math.round((parseFloat(value) - inset) / 24)
    return [node.dataset.window, { kind: node.dataset.kind, x: step(style.left, 6), y: step(style.top, 6), w: step(style.width, -12), h: step(style.height, -12) }]
  })))

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
function overlaps(list) {
  const entries = Object.entries(list)
  const out = []
  for (let i = 0; i < entries.length; i += 1) for (let k = i + 1; k < entries.length; k += 1) if (overlap(entries[i][1], entries[k][1])) out.push(`${entries[i][0]} over ${entries[k][0]}`)
  return out
}

// Waits until the last save of the layouts is answered: nothing open and no save notice.
async function saved(session) {
  await session.settle()
  const failed = await session.page.getByRole('alert').count()
  return failed === 0
}

async function drag(page, from, to, { hold = false } = {}) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 })
  await page.mouse.move(to.x, to.y, { steps: 4 })
  if (hold) await page.locator('[data-desk][data-holding="room"]').waitFor()
  await page.mouse.up()
}

async function titleOf(page, id) {
  const box = await page.locator(`[data-window="${id}"] header h2`).boundingBox()
  return { x: box.x + 10, y: box.y + box.height / 2 }
}

async function addNote(page) {
  await page.getByRole('button', { name: 'Add to Desk' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Add to Desk' })
  await dialog.getByRole('button', { name: 'Add a Note' }).click()
  await dialog.waitFor({ state: 'hidden' })
  return page.locator('[data-desk] [data-window][data-kind="note"]').last().getAttribute('data-window')
}

async function layoutMenu(page, entry) {
  await page.locator('[data-layout-menu]').click()
  await page.getByRole('menuitem', { name: entry }).click()
}

async function memberWalk(session) {
  const { page } = session
  await openDesk(session)
  await shot(session, 'desk')
  let now = await places(page)
  const kinds = Object.values(now).map((entry) => entry.kind)
  const titles = await page.locator('[data-desk] [data-window] header h2').allTextContents()
  step('the Desk shows the default layout', JSON.stringify(kinds) === JSON.stringify(['files', 'start', 'list', 'list']) && titles.join('|') === 'Buckets|Run from catalog|Runs|Latest results', titles.join(', '))

  const note = await addNote(page)
  now = await places(page)
  step('Add to Desk adds a Note at a free place', Boolean(note && now[note]) && overlaps(now).length === 0, JSON.stringify(now[note]))
  await saved(session)

  // The Note goes onto Start; Start gives way, nothing overlaps, and the Note stays where it went.
  const before = await places(page)
  const startBox = await page.locator('[data-window="start"]').boundingBox()
  const from = await titleOf(page, note)
  const noteBox = await page.locator(`[data-window="${note}"]`).boundingBox()
  // The Note's corner lands on Start's corner, wherever its title is grabbed.
  const target = { x: startBox.x + from.x - noteBox.x, y: startBox.y + from.y - noteBox.y }
  await drag(page, from, target)
  const after = await places(page)
  const startMoved = JSON.stringify(before.start) !== JSON.stringify(after.start)
  const untouched = ['files', 'runs'].every((id) => JSON.stringify(before[id]) === JSON.stringify(after[id]))
  step('a window dragged onto another makes it give way', startMoved && overlaps(after).length === 0 && untouched, `start ${JSON.stringify(before.start)} to ${JSON.stringify(after.start)}`)
  await shot(session, 'gave-way')

  // An edge and a corner.
  const sized = await places(page)
  const east = await page.locator(`[data-window="${note}"] [data-edge="e"]`).boundingBox()
  await drag(page, { x: east.x + 5, y: east.y + east.height / 2 }, { x: east.x + 5 + 72, y: east.y + east.height / 2 })
  const wider = await places(page)
  step('an edge pulls the window wider', wider[note].w > sized[note].w && wider[note].x === sized[note].x && overlaps(wider).length === 0, `${sized[note].w} to ${wider[note].w}`)
  const corner = await page.locator(`[data-window="${note}"] [data-edge="se"]`).boundingBox()
  await drag(page, { x: corner.x + 10, y: corner.y + 10 }, { x: corner.x + 10 + 48, y: corner.y + 10 + 72 })
  const bigger = await places(page)
  step('a corner pulls in both directions', bigger[note].w > wider[note].w && bigger[note].h > wider[note].h && overlaps(bigger).length === 0, `${wider[note].w}x${wider[note].h} to ${bigger[note].w}x${bigger[note].h}`)

  await page.getByRole('button', { name: 'Undo' }).click()
  const undone = await places(page)
  step('Undo restores the layout before the last change exactly', JSON.stringify(undone) === JSON.stringify(wider))

  // Holding still over free room takes the whole room.
  const free = await page.locator('[data-desk]').boundingBox()
  const bottom = Math.max(...Object.values(undone).map((entry) => entry.y + entry.h))
  await drag(page, await titleOf(page, note), { x: free.x + 200, y: free.y + (bottom + 2) * 24 }, { hold: true })
  const grown = await places(page)
  step('holding still makes the window take the free room', grown[note].w > undone[note].w && overlaps(grown).length === 0, `${undone[note].w} to ${grown[note].w} steps wide`)
  step('the changes are saved', await saved(session))

  // A layout of her own: new, rename, Tidy up, reload, delete.
  await layoutMenu(page, 'New layout')
  await page.getByRole('dialog', { name: 'New layout' }).getByLabel('Name').fill('Walk layout')
  await page.getByRole('dialog', { name: 'New layout' }).getByRole('button', { name: 'Create' }).click()
  await page.getByText('Empty layout').waitFor()
  step('a new layout starts empty and opens', (await page.locator('[data-layout-menu]').textContent()).includes('Walk layout'))
  await page.getByRole('button', { name: 'Add to Desk' }).last().click()
  await page.getByRole('dialog', { name: 'Add to Desk' }).getByRole('button', { name: 'Add a Note' }).click()
  await page.locator('[data-desk] [data-window]').first().waitFor()
  await addNote(page)
  const notes = await places(page)
  const ids = Object.keys(notes)
  // Apart, with room above and to the left, so Tidy up has something to do.
  await drag(page, await titleOf(page, ids[1]), { x: free.x + 30 * 24, y: free.y + 12 * 24 })
  await drag(page, await titleOf(page, ids[0]), { x: free.x + 6 * 24, y: free.y + 6 * 24 })
  await layoutMenu(page, 'Rename this layout')
  await page.getByRole('dialog', { name: 'Rename layout' }).getByLabel('Name').fill('Walk results')
  await page.getByRole('dialog', { name: 'Rename layout' }).getByRole('button', { name: 'Save' }).click()
  await page.getByRole('dialog', { name: 'Rename layout' }).waitFor({ state: 'hidden' })
  const spread = await places(page)
  await layoutMenu(page, 'Tidy up this layout')
  const tidied = await places(page)
  step('Tidy up slides the windows up and left', Object.values(tidied).every((entry, index) => entry.y <= Object.values(spread)[index].y && entry.x <= Object.values(spread)[index].x) && JSON.stringify(tidied) !== JSON.stringify(spread))
  step('the new layout is saved', await saved(session))
  const address = page.url()
  await page.reload()
  await session.settle()
  await page.locator('[data-desk] [data-window]').first().waitFor()
  const reloaded = await places(page)
  step('after a reload every place is kept', JSON.stringify(reloaded) === JSON.stringify(tidied) && page.url() === address, new URL(address).search)
  step('the renamed layout keeps its name', (await page.locator('[data-layout-menu]').textContent()).includes('Walk results'))
  await shot(session, 'own-layout')
  await layoutMenu(page, 'Delete this layout')
  await page.getByRole('button', { name: 'Delete layout' }).click()
  await page.locator('[data-layout-menu]').filter({ hasText: 'Overview' }).waitFor()
  await page.locator('[data-layout-menu]').click()
  const left = await page.getByRole('menuitem').allTextContents()
  await page.keyboard.press('Escape')
  step('a deleted layout is gone', !left.some((entry) => entry.includes('Walk results')), left.slice(0, 3).join(', '))
  step('the deletion is saved', await saved(session))

  // Keyboard only: the "..." menu, Move with the arrow keys, Resize, Enter.
  await openDesk(session)
  const keys = await places(page)
  await page.getByRole('button', { name: 'Menu of Runs' }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('menuitem', { name: 'Move', exact: true }).waitFor()
  await page.getByRole('menuitem', { name: 'Move', exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.getByText('Move with the arrow keys').waitFor()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Enter')
  const moved = await places(page)
  step('the arrow keys move a window', moved.runs.y === keys.runs.y + 5 && moved.runs.x === keys.runs.x && overlaps(moved).length === 0, `${keys.runs.y} to ${moved.runs.y}`)
  await page.getByRole('button', { name: 'Menu of Runs' }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('menuitem', { name: 'Resize', exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.getByText('Resize with the arrow keys').waitFor()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  const resized = await places(page)
  step('the arrow keys size a window', resized.runs.h === moved.runs.h + 2 && overlaps(resized).length === 0, `${moved.runs.h} to ${resized.runs.h}`)
  await page.keyboard.press('Control+z')
  step('Ctrl+Z takes the last change back', JSON.stringify(await places(page)) === JSON.stringify(moved))
  step('the keyboard changes are saved', await saved(session))
  readingOrder = byPlace(await places(page))
}

async function phoneWalk(session) {
  const { page } = session
  await openDesk(session)
  const shown = await places(page)
  const order = byPlace(shown).map((id) => shown[id])
  const stacked = order.every((entry, index) => index === 0 || entry.y >= order[index - 1].y + order[index - 1].h) && byPlace(shown).join() === readingOrder.join()
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  step('at 390 px the windows stack in their order', stacked, byPlace(shown).join(', '))
  step('at 390 px nothing scrolls sideways', sideways <= 0, `${sideways} px`)
  await shot(session, 'phone')
}

async function otherWalk(session) {
  const { page } = session
  await openDesk(session)
  await page.locator('[data-layout-menu]').click()
  const names = await page.getByRole('menuitem').allTextContents()
  await page.keyboard.press('Escape')
  const kinds = Object.values(await places(page)).map((entry) => entry.kind)
  step('Tom sees none of Lena\'s layouts', !names.some((entry) => entry.includes('Walk')) && JSON.stringify(kinds) === JSON.stringify(['files', 'start', 'list', 'list']))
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
  // The pictures show the default layout, before the walk changes it.
  if (shots) await pictures(browser)
  for (const [person, walk, viewport] of [['Lena Fischer', memberWalk], ['Lena Fischer', phoneWalk, { width: 390, height: 844 }], ['Tom Becker', otherWalk]]) {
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
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
console.log(`Unanswered routes: ${state.missed.length}`)
for (const entry of state.missed) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
