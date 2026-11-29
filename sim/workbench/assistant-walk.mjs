// Walks the Assistant on the Workbench's Desk against `npm run sim` with the scripted example: the window
// from Add to Desk, the floating panel kept closed, a proposed Number checked against the Monitor, a change
// while the person moves the Number, the assistant button of its settings, a reload, another page, Paul
// Schneider's own Desk, and a phone.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workbench/assistant-walk.mjs http://127.0.0.1:<port> [shots folder]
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

// Fresh example data with the example assistant on, so no layout or chat of an earlier walk is stored.
await control('reset')
if (!(await (await fetch(`${base}/__sim/state.json`)).json()).scenario.scriptedAssistant) await control('assistant')

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function check(name, run) {
  try {
    const detail = await run()
    step(name, true, detail ?? '')
  } catch (error) {
    step(name, false, String(error).split('\n')[0].slice(0, 300))
  }
}

async function signIn(browser, person, viewport = { width: 1440, height: 1200 }, scheme = 'light') {
  const context = await browser.newContext({ viewport })
  await context.addInitScript((mode) => window.localStorage.setItem('aruna.theme', mode), scheme)
  // Nothing leaves the machine: every address outside the simulated node gets a small local page.
  await context.route((url) => url.origin !== new URL(base).origin, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Outside</title>' }))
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

async function shot(session, name, fullPage = false) {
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
  await session.page.waitForFunction(() => !document.querySelector('[data-number] [role="status"], [data-table] [role="status"]'), null, { timeout: 20_000 }).catch(() => {})
  await session.settle()
}

const panel = (page) => page.locator('[role="dialog"][aria-label="Aruna assistant"]')
const chatWindow = (page) => page.locator('[data-desk] [data-window][data-kind="assistant"]')
const numberWindow = (page, title) => page.locator('[data-desk] [data-window][data-kind="number"]').filter({ has: page.locator('h2', { hasText: title }) })
const places = (page) =>
  page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-desk] [data-window]')].map((node) => {
    const style = node.style
    const at = (value, inset) => Math.round((parseFloat(value) - inset) / 24)
    return [node.dataset.window, { kind: node.dataset.kind, x: at(style.left, 6), y: at(style.top, 6), w: at(style.width, -12), h: at(style.height, -12) }]
  })))
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const overlaps = (list) => Object.entries(list).flatMap(([id, box], index, all) => all.slice(index + 1).filter(([, other]) => overlap(box, other)).map(([other]) => `${id}/${other}`))

/** Sends a message from the composer inside `scope` and waits for an answer, a card to approve or a question. */
async function ask(session, scope, text) {
  const marks = async () => [await scope.locator('.assistant-markdown').count(), await scope.getByRole('button', { name: 'Approve' }).count(), await scope.locator('[data-question]').count()]
  const before = await marks()
  await scope.getByRole('textbox', { name: 'Message' }).fill(text)
  await scope.getByRole('button', { name: 'Send' }).click()
  const end = Date.now() + 20_000
  for (;;) {
    const now = await marks()
    if (now.some((value, index) => value > before[index])) break
    if (Date.now() > end) throw new Error(`no answer to "${text}"`)
    await session.settle(2_000)
  }
  await session.settle()
}
const lastReply = (scope) => scope.locator('.assistant-markdown').last().innerText()
const cardLines = (scope) => scope.locator('li.break-words').allInnerTexts()
async function approve(session, scope, yes = true) {
  // The answer may join the text of the message that asked, so the last text changing counts too.
  const said = async () => `${await scope.locator('.assistant-markdown').count()} ${await scope.locator('.assistant-markdown').last().innerText().catch(() => '')}`
  const before = await said()
  await scope.getByRole('button', { name: yes ? 'Approve' : 'Abort' }).last().click()
  const end = Date.now() + 20_000
  while ((await said()) === before) {
    if (Date.now() > end) throw new Error('no answer after the decision')
    await session.settle(2_000)
  }
  await calm(session)
}
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable' })
try {
  // ---- Lena Fischer puts the Assistant on her Desk ----
  const lena = await signIn(browser, 'Lena Fischer')
  const { page } = lena
  await openDesk(lena)
  const win = chatWindow(page)

  await check('Add to Desk lists the Assistant under Tools and adds it as a window', async () => {
    await page.getByRole('button', { name: 'Add to Desk' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Add to Desk' })
    const section = await dialog.locator('section').filter({ has: page.locator('[data-add="kind:assistant"]') }).locator('h3').innerText()
    if (section.trim() !== 'Tools') throw new Error(`listed under ${section}`)
    await dialog.getByRole('button', { name: 'Add an Assistant' }).click()
    await win.waitFor()
    await lena.settle()
    if (await panel(page).count()) throw new Error('the floating panel shows as well')
    const now = await places(page)
    if (overlaps(now).length) throw new Error(`overlaps ${overlaps(now).join(' ')}`)
    await shot(lena, 'window')
    return JSON.stringify(Object.values(now).find((entry) => entry.kind === 'assistant'))
  })

  await check('the top bar\'s assistant button brings the window into view and opens no panel', async () => {
    await page.mouse.wheel(0, 2000)
    await page.locator('[data-tour="top-assistant"]').click()
    await page.waitForFunction(() => document.activeElement?.closest('[data-kind="assistant"]') !== null)
    if (await panel(page).count()) throw new Error('the floating panel opened')
    if (await page.locator('button[aria-label^="Assistant"][data-assistant-layer]').count()) throw new Error('the round launcher shows beside the window')
    return 'the composer of the window has the focus'
  })

  let failedValue = ''
  await check('"count the failed runs" brings a card with the sentence the Number will show', async () => {
    await ask(lena, win, 'count the failed runs')
    const lines = await cardLines(win)
    if (!lines.includes('It shows: Number of your runs and workflow runs in Plant genomics whose state is Failed')) throw new Error(lines.join(' | '))
    if (!lines.some((line) => /^Place: .* steps wide and \d+ high$/.test(line))) throw new Error('the card names no place')
    await shot(lena, 'proposal')
    return lines.join(' | ')
  })

  await check('Approve adds the Number at a free place', async () => {
    await approve(lena, win)
    const number = numberWindow(page, 'Failed runs')
    await number.waitFor()
    await calm(lena)
    failedValue = (await number.locator('[data-value]').innerText()).trim()
    const now = await places(page)
    if (overlaps(now).length) throw new Error(`overlaps ${overlaps(now).join(' ')}`)
    const reply = await lastReply(win)
    if (!reply.includes('Added: Number of your runs and workflow runs in Plant genomics whose state is Failed')) throw new Error(reply)
    await shot(lena, 'added')
    return `value ${failedValue}`
  })

  await check('its value is the Monitor\'s count of failed runs', async () => {
    await page.goto(`${base}/app/workbench?tab=monitor`)
    await calm(lena)
    const cell = await page.locator('[data-monitor-cell="runs"]').innerText()
    const count = /([\d,]+)\s*failed/.exec(cell)?.[1]
    if (count !== failedValue) throw new Error(`Monitor ${count}, Number ${failedValue}`)
    return `${count} failed`
  })

  let moved = null
  await check('a follow-up changes the condition, the card names what changes from what to what, and a move meanwhile stays', async () => {
    await openDesk(lena)
    await calm(lena)
    await ask(lena, win, 'also count the canceled ones')
    const lines = await cardLines(win)
    const shows = lines.find((line) => line.startsWith('It shows:')) ?? ''
    if (shows !== 'It shows: Number of your runs and workflow runs in Plant genomics whose state is Failed or Canceled, was Number of your runs and workflow runs in Plant genomics whose state is Failed') throw new Error(lines.join(' | '))
    await shot(lena, 'change-proposal')
    // While the card is open the person moves the Number with the keyboard.
    const number = numberWindow(page, 'Failed runs')
    const id = await number.getAttribute('data-window')
    const before = (await places(page))[id]
    await number.getByRole('button', { name: 'Menu of Failed runs' }).click()
    await page.getByRole('menuitem', { name: 'Move', exact: true }).click()
    await page.getByText('Move with the arrow keys').waitFor()
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Enter')
    await lena.settle()
    moved = (await places(page))[id]
    if (moved.y === before.y) throw new Error('the Number did not move')
    await approve(lena, win)
    const after = (await places(page))[id]
    if (after.x !== moved.x || after.y !== moved.y) throw new Error(`moved to ${JSON.stringify(moved)}, after the change ${JSON.stringify(after)}`)
    const reply = await lastReply(win)
    if (!reply.startsWith('Changed:')) throw new Error(reply)
    return `${JSON.stringify(before)} to ${JSON.stringify(after)}`
  })

  await check('the assistant button in the Number\'s settings opens the chat with the Number and a ready instruction, and sends nothing', async () => {
    const number = numberWindow(page, 'Failed runs')
    await number.getByRole('button', { name: 'Menu of Failed runs' }).click()
    await page.getByRole('menuitem', { name: 'All settings', exact: true }).click()
    await page.locator('[data-save]').waitFor()
    await page.locator('[role="dialog"] [data-more] summary').click()
    const expression = await page.locator('[role="dialog"] [data-field="expression"]').inputValue()
    if (!expression.includes("('Failed', 'Canceled')")) throw new Error(`the expression is ${expression}`)
    await shot(lena, 'settings')
    const sent = await win.locator('.assistant-markdown').count()
    await page.locator('[role="dialog"] [data-ask]').click()
    await page.locator('[data-save]').waitFor({ state: 'hidden' })
    const draft = await win.getByRole('textbox', { name: 'Message' }).inputValue()
    const chip = await win.locator('[data-attached]').innerText()
    if (draft !== 'Change what Failed runs shows: ') throw new Error(`the composer holds "${draft}"`)
    if (!chip.includes('Number') || !chip.includes('Failed runs')) throw new Error(`attached: ${chip}`)
    if ((await win.locator('.assistant-markdown').count()) !== sent || (await panel(page).count())) throw new Error('something was sent, or the panel opened')
    await shot(lena, 'ask-button')
    return chip.replace(/\s+/g, ' ')
  })

  await check('the ready instruction changes the attached Number; declining leaves it', async () => {
    await ask(lena, win, 'Change what Failed runs shows: only the completed ones')
    const lines = await cardLines(win)
    if (!lines.at(-2)?.includes('whose state is Completed, was')) throw new Error(lines.slice(-3).join(' | ') || await lastReply(win))
    await approve(lena, win, false)
    const reply = await lastReply(win)
    if (!reply.includes('You declined')) throw new Error(reply)
    if (await win.locator('[data-attached]').count()) throw new Error('the Number is still attached after the message')
  })

  await check('"undo" takes the assistant\'s last change back after the go', async () => {
    await ask(lena, win, 'undo that')
    const lines = await cardLines(win)
    if (!lines.at(-2)?.includes('whose state is Failed, was')) throw new Error(lines.slice(-3).join(' | '))
    await approve(lena, win)
    if (!(await lastReply(win)).startsWith('Taken back:')) throw new Error(await lastReply(win))
  })

  await check('an expression that cannot be read never reaches a card', async () => {
    const cards = await win.getByRole('button', { name: 'Approve' }).count()
    const windows = Object.keys(await places(page)).length
    await ask(lena, win, 'add a Number with `count() from runs where state =`')
    const reply = await lastReply(win)
    if (!reply.includes('The expression cannot be read. Line 1, column 32')) throw new Error(reply)
    if ((await win.getByRole('button', { name: 'Approve' }).count()) !== cards || Object.keys(await places(page)).length !== windows) throw new Error('a card or a window came')
    return reply.slice(0, 140)
  })

  await check('a request the Desk cannot show is answered plainly', async () => {
    await ask(lena, win, 'put the weather on my desk')
    const reply = await lastReply(win)
    if (!reply.includes('The Desk cannot show that.')) throw new Error(reply)
  })

  await check('a request that leaves open what to show asks one question with proposed answers', async () => {
    await ask(lena, win, 'add an element to my desk')
    await win.getByText('What should the new element show?').waitFor()
    await shot(lena, 'question')
    await win.getByRole('button', { name: 'How many runs are in progress' }).click()
    await win.getByRole('button', { name: 'Approve' }).waitFor()
    await approve(lena, win)
    await numberWindow(page, 'Runs in progress').waitFor()
  })

  await check('the Desk\'s Undo takes the added window back', async () => {
    await page.locator('#workbench-tools').getByRole('button', { name: 'Undo' }).click()
    await lena.settle()
    if (await numberWindow(page, 'Runs in progress').count()) throw new Error('the window is still there')
    if (!(await numberWindow(page, 'Failed runs').count())) throw new Error('the Number of failed runs went too')
  })

  await check('a reload keeps the Desk and the conversation goes on', async () => {
    await page.reload()
    await calm(lena)
    await win.waitFor()
    if (!(await numberWindow(page, 'Failed runs').count())) throw new Error('the Number is gone')
    if (!(await win.getByText('also count the canceled ones').count())) throw new Error('the conversation is gone')
    await ask(lena, win, 'count the completed runs')
    await approve(lena, win)
    await numberWindow(page, 'Completed runs').waitFor()
    await shot(lena, 'after-reload')
  })

  await check('on another page the floating panel opens again with the same conversation', async () => {
    await page.getByRole('link', { name: 'Datasets' }).first().click()
    await page.waitForURL(/\/app\/datasets/)
    await lena.settle()
    if (await panel(page).count()) throw new Error('the panel opened by itself')
    await page.locator('[data-tour="top-assistant"]').click()
    await panel(page).waitFor()
    if (!(await panel(page).getByText('count the completed runs').count())) throw new Error('another conversation shows')
    await shot(lena, 'panel-elsewhere')
  })

  await check('an open proposal goes on when the person leaves the Desk, and approved there it lands on the Desk', async () => {
    await page.goBack()
    await win.waitFor()
    await lena.settle()
    if (await panel(page).count()) throw new Error('the panel shows beside the window')
    await ask(lena, win, 'count the queued runs')
    await page.getByRole('link', { name: 'Datasets' }).first().click()
    await page.waitForURL(/\/app\/datasets/)
    await panel(page).waitFor()
    await approve(lena, panel(page))
    await page.goBack()
    await numberWindow(page, 'Queued runs').waitFor()
  })

  await check('at its least size the window keeps the composer reachable and nothing cut sideways', async () => {
    await win.locator('[data-edge="se"]').scrollIntoViewIfNeeded()
    const corner = await win.locator('[data-edge="se"]').boundingBox()
    const box = await win.boundingBox()
    await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + 20, box.y + 20, { steps: 12 })
    await page.mouse.up()
    await lena.settle()
    const id = await win.getAttribute('data-window')
    const size = (await places(page))[id]
    const fits = await win.evaluate((node) => {
      const frame = node.getBoundingClientRect()
      const send = node.querySelector('button[aria-label="Send"]').getBoundingClientRect()
      const area = node.querySelector(':scope > div.overflow-auto')
      return send.bottom <= frame.bottom && send.right <= frame.right && area.scrollWidth <= area.clientWidth + 1
    })
    if (size.w !== 12 || size.h !== 12 || !fits) throw new Error(`size ${JSON.stringify(size)}, fits ${fits}`)
    await shot(lena, 'least-size')
    return `${size.w} by ${size.h}`
  })
  step('no page error as Lena', lena.problems.length === 0, lena.problems.slice(0, 3).join(' | '))
  await lena.context.close()

  // ---- At 390 px wide ----
  const phone = await signIn(browser, 'Lena Fischer', { width: 390, height: 844 })
  await check('at 390 px wide the window is usable and nothing scrolls sideways', async () => {
    await openDesk(phone)
    await calm(phone)
    const small = chatWindow(phone.page)
    await small.scrollIntoViewIfNeeded()
    await shot(phone, 'desk', true)
    const box = await small.boundingBox()
    const send = await small.getByRole('button', { name: 'Send' }).boundingBox()
    const wide = await sideways(phone.page)
    if (!box || !send || send.x + send.width > box.x + box.width || box.x + box.width > 390 || wide > 0) throw new Error(`window ${JSON.stringify(box)}, send ${JSON.stringify(send)}, sideways ${wide}`)
    await ask(phone, small, 'count the failed runs')
    await small.getByRole('button', { name: 'Approve' }).waitFor()
    await shot(phone, 'proposal')
    if ((await sideways(phone.page)) > 0) throw new Error('the card scrolls the page sideways')
    await approve(phone, small, false)
  })
  step('no page error at 390 px', phone.problems.length === 0, phone.problems.slice(0, 3).join(' | '))
  await phone.context.close()

  // ---- Paul Schneider, a viewer of Plant genomics, on his own Desk ----
  const paul = await signIn(browser, 'Paul Schneider')
  await check('as Paul Schneider the assistant builds elements on his own Desk from what he may read', async () => {
    await openDesk(paul)
    await paul.page.getByRole('button', { name: 'Add to Desk' }).first().click()
    await paul.page.getByRole('dialog', { name: 'Add to Desk' }).getByRole('button', { name: 'Add an Assistant' }).click()
    const own = chatWindow(paul.page)
    await own.waitFor()
    await ask(paul, own, 'count the failed runs')
    await approve(paul, own)
    await numberWindow(paul.page, 'Failed runs').waitFor()
    await ask(paul, own, 'show metadata/samples.csv as a table')
    const lines = await cardLines(own)
    const source = lines.find((line) => line.startsWith('Source:')) ?? ''
    if (!/Source: Rows of samples\.csv in plant-genomics-[a-z0-9-]+\/metadata\//.test(source)) throw new Error(lines.join(' | '))
    await approve(paul, own)
    const table = paul.page.locator('[data-desk] [data-window][data-kind="table"]').filter({ has: paul.page.locator('h2', { hasText: 'samples.csv' }) })
    await table.waitFor()
    await calm(paul)
    const rows = await table.locator('tbody tr').count()
    await shot(paul, 'desk')
    if (!rows) throw new Error('the Table shows no rows')
    return `${source}; ${rows} rows`
  })
  step('no page error as Paul', paul.problems.length === 0, paul.problems.slice(0, 3).join(' | '))
  await paul.context.close()

  const state = await (await fetch(`${base}/__sim/state.json`)).json()
  step('Calls to the wrong node: 0', (state.misdirected ?? []).length === 0, JSON.stringify(state.misdirected ?? []).slice(0, 200))
  const missed = (state.missed ?? []).filter((entry) => !/favicon/.test(JSON.stringify(entry)))
  step('no route of the walk is unanswered', missed.length === 0, JSON.stringify(missed).slice(0, 300))
} finally {
  await browser.close()
}

const failed = results.filter((result) => !result.ok)
console.log(`\n${results.length - failed.length} of ${results.length} steps passed`)
process.exit(failed.length ? 1 : 0)
