// Walks the round button and the window of the assistant against `npm run sim` with the scripted
// example: the place of the button on many pages in three widths, then open, move, size, dock, close
// and stop during an answer, an approval behind a closed window, the keyboard and a phone.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/assistant/window-walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const CORNER = 20
const PHONE_CORNER = 16
// `ONLY=<word>` runs the steps whose name holds it, for work on one of them.
const only = process.env.ONLY ?? ''
const results = []

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}
async function check(name, run) {
  if (only && !name.includes(only)) return
  try {
    step(name, true, (await run()) ?? '')
  } catch (error) {
    step(name, false, String(error).split('\n')[0].slice(0, 400))
    await shot(session, `failed-${results.length}`).catch(() => {})
  }
}
function must(ok, words) {
  if (!ok) throw new Error(words)
}

const control = (action) => fetch(`${base}/__sim`, { method: 'POST', body: `action=${action}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' })
const world = async () => (await fetch(`${base}/__sim/state.json`)).json()
await control('reset')
if (!(await world()).scenario.scriptedAssistant) await control('assistant')
const { buckets } = await world()
const bucket = (name) => buckets.find((entry) => entry.name === name)
const raw = bucket('plant-genomics-raw')
const tables = bucket('plant-genomics-tables')

async function signIn(browser, person, viewport) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const session = { context, page, problems: [], settle: watchRequests(page) }
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) session.problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  // The walk leaves a page while it still loads parts, which the browser reports as a failed import.
  page.on('pageerror', (error) => !/Failed to fetch dynamically imported module/.test(String(error)) && session.problems.push(`page error: ${String(error).slice(0, 240)}`))
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await session.settle()
  return session
}

const launcher = (page) => page.locator('button[data-tour="top-assistant"]')
const panel = (page) => page.getByRole('dialog', { name: 'Aruna assistant' })
const box = (page) => panel(page).getByRole('textbox', { name: 'Message' })
const near = (left, right, by = 1) => Math.abs(left - right) <= by
async function go(session, path) {
  await session.page.goto(`${base}${path}`)
  await session.settle()
  await launcher(session.page).waitFor()
}
async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${name}.png`) })
}
/** The four sides of the open window. */
async function frame(page) {
  const at = await panel(page).boundingBox()
  return { left: at.x, top: at.y, right: at.x + at.width, bottom: at.y + at.height, width: at.width, height: at.height }
}
async function drag(page, from, dx, dy) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 })
  await page.mouse.up()
}
/** A free spot of the head, left of its buttons. */
async function headOf(page) {
  const { left, top } = await frame(page)
  return { x: left + 60, y: top + 24 }
}

/** Where the button stands and what of the page lies under it once the page is scrolled to its end. */
const standing = (page) => page.evaluate(async () => {
  window.scrollTo(0, document.documentElement.scrollHeight)
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  const button = document.querySelector('button[data-tour="top-assistant"]').getBoundingClientRect()
  const bar = [...document.querySelectorAll('nav[aria-label="Portal navigation"]')].find((nav) => getComputedStyle(nav).position === 'fixed' && nav.getBoundingClientRect().height)
  const floor = bar ? bar.getBoundingClientRect().top : window.innerHeight
  // What can be hit below the button; a control that its own scroller cuts away cannot.
  const under = new Set()
  for (const x of [0.15, 0.5, 0.85]) for (const y of [0.15, 0.5, 0.85]) {
    for (const node of document.elementsFromPoint(button.left + button.width * x, button.top + button.height * y)) {
      const control = node.closest('button, a, input, select, textarea, [role=switch], [role=tab]')
      if (control && control.closest('main, [data-run-bar]')) under.add(control)
    }
  }
  return {
    right: Math.round(document.documentElement.clientWidth - button.right),
    bottom: Math.round(floor - button.bottom),
    size: Math.round(button.width),
    under: [...under].map((control) => (control.getAttribute('aria-label') || control.textContent || control.tagName).trim().slice(0, 40)),
  }
})

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable' })
const session = await signIn(browser, 'Lena Fischer', { width: 1440, height: 900 })
const { page } = session

const inBucket = (entry, tail = '') => `/app/buckets/${entry.name}${tail}?group=${entry.group}`
const pages = {
  Dashboard: '/app',
  buckets: '/app/buckets',
  bucket: inBucket(raw),
  'table bucket': inBucket(tables),
  datasets: '/app/datasets',
  'new dataset': '/app/datasets/new',
  groups: '/app/groups',
  group: `/app/groups/${raw.group}`,
  Desk: '/app/compute',
  Catalog: '/app/compute?tab=catalog',
  Monitor: '/app/compute?tab=monitor',
  Studio: '/app/compute/workflows/new',
  'run form': '/app/compute/new',
  notebook: `/app/notebooks/${raw.name}/notebooks/expression-check.ipynb?group=${raw.group}`,
  'API reference': '/app/docs/v1/api',
  docs: '/app/docs/v1/assistant',
  settings: '/app/settings?tab=appearance',
  status: '/app/status',
}
for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]]) {
  await check(`at ${width} px the button stands at one place on ${Object.keys(pages).length} pages and covers nothing at their end`, async () => {
    await page.setViewportSize({ width, height })
    const corner = width < 768 ? PHONE_CORNER : CORNER
    const wrong = []
    for (const [name, path] of Object.entries(pages)) {
      await go(session, path)
      const at = await standing(page)
      if (at.right !== corner || at.bottom !== corner || at.size !== 44 || at.under.length) wrong.push(`${name} ${JSON.stringify(at)}`)
      await shot(session, `button-${width}-${name.replace(/ /g, '-')}`)
    }
    must(!wrong.length, wrong.join('; '))
  })
}
await page.setViewportSize({ width: 1440, height: 900 })

await check('Ctrl J opens the window in the corner of the button, with the focus in the message box, and closes it', async () => {
  await go(session, '/app/groups')
  const button = await launcher(page).boundingBox()
  await page.keyboard.press('Control+j')
  await panel(page).waitFor()
  const at = await frame(page)
  must(near(at.right, button.x + button.width) && near(at.bottom, button.y + button.height), `the window ends at ${at.right}, ${at.bottom}`)
  must(near(at.width, 420) && near(at.height, 640), `it is ${at.width} by ${at.height}`)
  must(await box(page).evaluate((field) => field === document.activeElement), 'the focus is elsewhere')
  must((await launcher(page).count()) === 0, 'the button shows beside the window')
  await page.keyboard.press('Control+j')
  await panel(page).waitFor({ state: 'detached' })
  must(await launcher(page).evaluate((button) => button === document.activeElement), 'the focus did not come back to the button')
})

await check('Ctrl J works while a code editor has the focus, and leaves its text alone', async () => {
  await go(session, '/app/compute/new?template=python')
  const editor = page.locator('.cm-content').first()
  await editor.click()
  const text = await editor.innerText()
  await page.keyboard.press('Control+j')
  await panel(page).waitFor()
  await page.keyboard.press('Control+j')
  await panel(page).waitFor({ state: 'detached' })
  must((await editor.innerText()) === text, 'the editor changed')
})

let moved
await check('the head moves the window, never out of the browser, and a reload keeps the place', async () => {
  await go(session, '/app/groups')
  await launcher(page).click()
  await panel(page).waitFor()
  await drag(page, await headOf(page), 3000, 3000)
  let at = await frame(page)
  must(at.right <= 1440 && at.bottom <= 900, `it stands at ${JSON.stringify(at)}`)
  await drag(page, await headOf(page), -3000, -3000)
  at = await frame(page)
  must(at.left >= 0 && at.top >= 0, `it stands at ${JSON.stringify(at)}`)
  await drag(page, await headOf(page), 300, 60)
  moved = await frame(page)
  await go(session, '/app/groups')
  await launcher(page).click()
  await panel(page).waitFor()
  at = await frame(page)
  must(near(at.left, moved.left) && near(at.top, moved.top), `it came back at ${at.left}, ${at.top}, not ${moved.left}, ${moved.top}`)
  await shot(session, 'moved')
})

await check('its corner sizes it, and the browser never gets smaller than the window', async () => {
  const before = await frame(page)
  await drag(page, { x: before.right, y: before.bottom }, 120, 80)
  const at = await frame(page)
  must(near(at.width, before.width + 120) && near(at.height, before.height + 80), `${at.width} by ${at.height}`)
  must(near(at.left, before.left) && near(at.top, before.top), 'the other corner moved')
  await page.setViewportSize({ width: 800, height: 500 })
  await page.waitForTimeout(100)
  const small = await frame(page)
  must(small.left >= 0 && small.top >= 0 && small.right <= 800 && small.bottom <= 500, JSON.stringify(small))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForTimeout(100)
  must(near((await frame(page)).width, at.width), 'the size was lost')
})

await check('the menu moves and sizes it with the arrow keys, and puts it back into the corner', async () => {
  const menu = async (name) => {
    await panel(page).getByRole('button', { name: 'Assistant menu' }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  await menu('Back to the corner')
  const corner = await frame(page)
  must(near(corner.right, 1440 - CORNER) && near(corner.width, 420), JSON.stringify(corner))
  await menu('Move')
  await page.getByText('Move with the arrow keys').waitFor()
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  let at = await frame(page)
  must(near(at.left, corner.left - 80) && near(at.top, corner.top - 16), JSON.stringify(at))
  await menu('Resize')
  await page.getByText('Resize with the arrow keys').waitFor()
  await page.keyboard.press('Shift+ArrowLeft')
  must(near((await frame(page)).width, 500), 'it did not grow')
  await page.keyboard.press('Escape')
  at = await frame(page)
  must(near(at.width, 420), 'Escape did not put the size back')
  await menu('Back to the corner')
})

await check('Escape closes an open menu first, then the window, and gives the focus back to the button', async () => {
  await panel(page).getByRole('button', { name: 'Assistant menu' }).click()
  await page.getByRole('menuitem', { name: 'Move', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('menuitem').first().waitFor({ state: 'detached' })
  must(await panel(page).count(), 'the window closed with the menu')
  await page.keyboard.press('Escape')
  await panel(page).waitFor({ state: 'detached' })
  must(await launcher(page).evaluate((button) => button === document.activeElement), 'the focus is elsewhere')
})

await check('a dialog of the page and the window can both be used', async () => {
  await page.locator('main').getByRole('button', { name: 'New group' }).click()
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('textbox') }).first()
  await dialog.waitFor()
  await page.keyboard.press('Control+j')
  await panel(page).waitFor()
  await box(page).fill('beside a dialog')
  must((await box(page).inputValue()) === 'beside a dialog', 'the message box takes no text')
  await dialog.getByRole('textbox').first().fill('Leaf atlas')
  must(await panel(page).count(), 'the window went away')
  await page.keyboard.press('Control+j')
  await panel(page).waitFor({ state: 'detached' })
  must(await dialog.count(), 'the dialog went with the window')
  await page.keyboard.press('Escape')
})

await check('docked it stands beside the page, whose content and dialogs end where it begins', async () => {
  await launcher(page).click()
  await box(page).fill('')
  await panel(page).getByRole('button', { name: 'Dock to the right side' }).click()
  const at = await frame(page)
  must(at.top === 0 && at.right === 1440 && at.height === 900, JSON.stringify(at))
  const wide = await page.evaluate(() => Math.max(...[...document.querySelectorAll('main, main *')].map((node) => node.getBoundingClientRect().right)))
  must(wide <= at.left + 1, `the page reaches to ${wide}, the window begins at ${at.left}`)
  must(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page scrolls sideways')
  await page.locator('main').getByRole('button', { name: 'New group' }).click()
  const dialog = await page.locator('[data-dialog-panel]').boundingBox()
  must(dialog.x + dialog.width <= at.left, 'the dialog lies under the window')
  await shot(session, 'docked-dialog')
  await page.locator('[data-dialog-panel]').getByRole('button', { name: 'Close' }).click()
})

await check('its edge changes the width by pointer and keys, and a reload brings it back docked and open', async () => {
  const edge = panel(page).getByRole('separator', { name: 'Width of the assistant' })
  const before = await frame(page)
  await drag(page, { x: before.left, y: 450 }, 40, 0)
  must(near((await frame(page)).width, 360), `it is ${(await frame(page)).width} wide`)
  await edge.focus()
  await page.keyboard.press('ArrowLeft')
  must(near((await frame(page)).width, 376), 'the arrow key did nothing')
  await drag(page, { x: (await frame(page)).left, y: 450 }, -3000, 0)
  const most = (await frame(page)).width
  must(1440 - most >= 1024, `the page keeps only ${1440 - most}`)
  await page.reload()
  await panel(page).waitFor()
  await session.settle()
  must(near((await frame(page)).width, most) && (await frame(page)).top === 0, 'it did not come back as it was')
  must(!(await box(page).evaluate((field) => field === document.activeElement)), 'it took the focus from the page')
})

await check('it floats where the page would get too narrow, and closed it stays closed after a reload', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.waitForTimeout(100)
  must((await frame(page)).top > 0, 'it is still docked')
  must((await panel(page).getByRole('button', { name: 'Dock to the right side' }).count()) === 0, 'docking is offered')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForTimeout(100)
  must((await frame(page)).top === 0, 'it did not dock again')
  await panel(page).getByRole('button', { name: 'Float over the page' }).click()
  must((await frame(page)).top > 0, 'it does not float')
  await panel(page).getByRole('button', { name: 'Close the assistant' }).click()
  await page.reload()
  await session.settle()
  must((await panel(page).count()) === 0, 'it opened by itself')
})

// Holds the answers of the example until the walk lets them go.
let release = () => {}
let gate = null
const hold = () => (gate = new Promise((done) => (release = () => { gate = null; done() })))
await page.route(/\/chat\/completions$/, async (route) => {
  await gate
  await route.continue().catch(() => {})
})

await check('the starts fit the page, one that asks sends itself, and the chip takes the page out', async () => {
  await go(session, inBucket(raw))
  await launcher(page).click()
  const starts = panel(page).getByRole('list', { name: 'Ways to begin' }).getByRole('button')
  await starts.first().waitFor()
  must((await starts.allInnerTexts()).slice(0, 2).join('|') === 'What is in this bucket?|Chart the files per month', (await starts.allInnerTexts()).join('|'))
  const chip = panel(page).locator('[data-page-chip]')
  must(/Bucket\s+plant-genomics-raw/.test(await chip.innerText()), await chip.innerText())
  await chip.getByRole('button').click()
  must((await starts.first().innerText()) === 'Show the largest buckets', 'the starts still follow the page')
  await chip.getByRole('button').click()
  await starts.first().click()
  await panel(page).locator('.assistant-markdown').first().waitFor()
  must((await box(page).inputValue()) === '', 'the box holds the start')
})

await check('a question of the page lands in the open box with the focus, and a typed text survives closing', async () => {
  await go(session, '/app/compute/new')
  await launcher(page).click()
  await panel(page).waitFor()
  await page.locator('main').getByRole('button', { name: 'Build with the assistant' }).click()
  await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA' && document.activeElement.value === 'Help me set up this run.')
  await page.keyboard.press('Control+j')
  await panel(page).waitFor({ state: 'detached' })
  await page.keyboard.press('Control+j')
  await panel(page).waitFor()
  must((await box(page).inputValue()) === 'Help me set up this run.', 'the text is gone')
  await box(page).fill('')
})

await check('closing during an answer lets it run on: the button shows it, then that an answer waits', async () => {
  hold()
  await box(page).fill('What is in my group?')
  await panel(page).getByRole('button', { name: 'Send' }).click()
  await panel(page).getByRole('button', { name: 'Stop' }).waitFor()
  await panel(page).getByRole('button', { name: 'Close the assistant' }).click()
  await page.getByRole('button', { name: 'Assistant, answering' }).waitFor()
  await shot(session, 'button-answering')
  await page.getByRole('link', { name: 'Datasets' }).first().click()
  await page.waitForURL(/datasets/)
  release()
  await page.getByRole('button', { name: 'Assistant, 1 answer waits' }).waitFor()
  await shot(session, 'button-waiting')
  await launcher(page).click()
  await panel(page).getByText('You are a member of').last().waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Assistant', exact: true }).waitFor()
})

await check('Stop ends the answer, keeps the question, and Retry asks it again', async () => {
  await launcher(page).click()
  hold()
  await box(page).fill('What is in my group?')
  await page.keyboard.press('Enter')
  await panel(page).getByRole('button', { name: 'Stop' }).click()
  await panel(page).getByText('You stopped this answer.').waitFor()
  must(await box(page).evaluate((field) => field === document.activeElement), 'the focus is elsewhere')
  must(await panel(page).getByRole('button', { name: 'Send' }).count(), 'Send did not come back')
  await shot(session, 'stopped')
  release()
  const before = await panel(page).locator('.assistant-markdown').count()
  await panel(page).getByRole('button', { name: 'Retry' }).click()
  await page.waitForFunction((count) => document.querySelectorAll('[data-assistant-place] .assistant-markdown').length > count, before)
  must((await panel(page).getByText('You stopped this answer.').count()) === 0, 'the stopped answer is still there')
  // The next message waits until this answer has ended.
  await panel(page).getByRole('button', { name: 'Send' }).waitFor()
})

await check('an approval waits behind the closed window, which neither approves nor declines it', async () => {
  await box(page).fill('Create a dataset for my files')
  await page.keyboard.press('Enter')
  await panel(page).getByRole('button', { name: 'Approve' }).waitFor()
  await page.keyboard.press('Escape')
  const button = page.getByRole('button', { name: 'Assistant, your approval is needed' })
  await button.waitFor()
  await page.getByText('Your approval is needed', { exact: true }).waitFor()
  await shot(session, 'button-approval')
  await button.click()
  await panel(page).getByRole('button', { name: 'Approve' }).click()
  await panel(page).getByText('was created').waitFor()
})

await check('several chats stand as tabs with the open one in view, and closing them leaves the plain name', async () => {
  for (let count = 0; count < 5; count += 1) {
    await panel(page).getByRole('button', { name: 'New chat', exact: true }).click()
    await box(page).fill(`What ran lately? ${count}`)
    await page.keyboard.press('Enter')
    await panel(page).locator('.assistant-markdown').first().waitFor()
    await session.settle()
  }
  const tabs = panel(page).getByRole('tab')
  must((await tabs.count()) < 6, `${await tabs.count()} tabs in one row`)
  must(await panel(page).getByRole('tab', { selected: true }).isVisible(), 'the open chat has no tab')
  const over = await panel(page).getByRole('tablist').evaluate((list) => list.scrollWidth - list.clientWidth)
  must(over <= 0, `the tabs are ${over} px too wide`)
  await panel(page).getByRole('button', { name: /more open chats/ }).click()
  await page.getByRole('menuitem').first().click()
  await shot(session, 'tabs')
  while (await panel(page).getByRole('button', { name: 'Close chat' }).count()) await panel(page).getByRole('button', { name: 'Close chat' }).click()
  must((await tabs.count()) === 0, 'one chat still has the look of a tab')
  await panel(page).getByRole('button', { name: 'Assistant menu' }).click()
  await page.getByRole('menuitem', { name: 'Rename chat' }).click()
  await panel(page).getByRole('textbox', { name: 'Chat name' }).fill('Reads of the week')
  await page.keyboard.press('Enter')
  await panel(page).getByRole('heading', { name: 'Reads of the week' }).waitFor()
})

await check('the full page goes on with the same chat and hands it back to the window', async () => {
  await panel(page).getByRole('button', { name: 'Open the full page' }).click()
  await page.waitForURL(/\/app\/assistant/)
  await page.getByTitle('Rename Reads of the week').waitFor()
  must((await launcher(page).count()) === 0 && (await panel(page).count()) === 0, 'the button or the window shows on the page')
  await page.keyboard.press('Control+j')
  must(await page.getByRole('textbox', { name: 'Message' }).evaluate((field) => field === document.activeElement), 'Ctrl J does not go to the message box')
  await page.getByRole('button', { name: 'Continue in the window' }).click()
  await panel(page).getByRole('heading', { name: 'Reads of the week' }).waitFor()
  await page.keyboard.press('Escape')
})

await check('file transfers stand above the button and beside the open window', async () => {
  await go(session, inBucket(raw))
  let done = () => {}
  const waits = new Promise((resume) => (done = resume))
  await page.route((url) => url.pathname.includes('window-walk.txt'), async (route) => {
    if (route.request().method() === 'PUT') await waits
    await route.continue().catch(() => {})
  })
  await page.locator('input[type=file]').first().setInputFiles({ name: 'window-walk.txt', mimeType: 'text/plain', buffer: Buffer.from('one line') })
  const upload = page.getByRole('dialog').getByRole('button', { name: /^Upload/ })
  await upload.waitFor({ timeout: 2_000 }).then(() => upload.click(), () => {})
  const list = page.getByRole('status', { name: 'File transfers' })
  await list.waitFor()
  const button = await launcher(page).boundingBox()
  let at = await list.boundingBox()
  must(at.y + at.height < button.y && near(at.x + at.width, button.x + button.width), `transfers ${JSON.stringify(at)}, button ${JSON.stringify(button)}`)
  await shot(session, 'transfers')
  await page.keyboard.press('Control+j')
  await panel(page).waitFor()
  at = await list.boundingBox()
  must(at.x + at.width < (await frame(page)).left, 'the window covers the transfers')
  await shot(session, 'transfers-window')
  await page.keyboard.press('Control+j')
  done()
  await list.waitFor({ state: 'detached' })
})

await check('on a phone the window fills the screen and gives it back', async () => {
  await page.setViewportSize({ width: 390, height: 844 })
  await go(session, '/app/buckets')
  await launcher(page).click()
  await panel(page).waitFor()
  const at = await frame(page)
  must(at.left === 0 && at.top === 0 && at.width === 390 && at.height === 844, JSON.stringify(at))
  must(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page is wider than the screen')
  await shot(session, 'phone')
  await panel(page).getByRole('button', { name: 'Close the assistant' }).click()
  await launcher(page).waitFor()
})

step('no console errors', session.problems.length === 0, session.problems.slice(0, 6).join(' | '))
await browser.close()
const failed = results.filter((entry) => !entry.ok).length
console.log(`${results.length - failed} of ${results.length} steps passed`)
process.exit(failed ? 1 : 0)
