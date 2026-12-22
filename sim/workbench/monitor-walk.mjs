// Walks the Monitor of the Workbench against `npm run sim` in headless Chrome: counts against rows,
// run details, cancel, stopping a session, applets, workflows, rights, a node offline, a feature off and a phone.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workbench/monitor-walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const control = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', body: `action=${action}&value=${value}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
// Fresh example data, so nothing of an earlier walk is stopped, paused or canceled.
await control('reset')

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function check(name, run) {
  try {
    const answer = await run()
    step(name, answer === undefined || answer === true, typeof answer === 'string' ? answer : '')
  } catch (error) {
    step(name, false, String(error).split('\n')[0].slice(0, 300))
  }
}

async function signIn(browser, person, viewport = { width: 1440, height: 1200 }) {
  const context = await browser.newContext({ viewport })
  // Every address outside the simulated node is answered here, so the browser never leaves the machine.
  await context.route((url) => !url.href.startsWith(base), (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>An address outside the simulated node.</p>' }))
  const page = await context.newPage()
  const settle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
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
  return { context, page, problems, settle, person, label: person.split(' ')[0].toLowerCase() }
}

async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage: true })
}

async function tokenOf(session) {
  return session.page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith('aruna.authToken:'))?.[1])
}

async function api(token, path, init = {}) {
  const response = await fetch(`${base}/api/v1${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } })
  const body = await response.text()
  return { status: response.status, body: body ? JSON.parse(body) : null }
}

// The Monitor by its address; every cell has left "Loading" once it returns.
async function openMonitor(session) {
  await session.page.goto(`${base}/app/workbench?tab=monitor`)
  await session.settle()
  await session.page.locator('[data-monitor]').waitFor()
  await session.page.waitForFunction(() => [...document.querySelectorAll('[data-monitor-cell]')].every((cell) => !cell.textContent.includes('Loading')))
  await session.settle()
}

// One list of the Monitor stands open; the cards above it, or the row on a phone, switch it.
async function showList(session, key) {
  await session.page.locator(`[data-monitor-cell="${key}"]:visible, [data-monitor-pick="${key}"]:visible`).click()
  await session.page.locator(`#monitor-${key}`).waitFor()
  await session.settle()
}

const cellValue = (page, kind) => page.locator(`[data-monitor-cell="${kind}"] .type-number`).innerText()
// The total a list says in its footer: "1-10 of 16" from the pager, else "7 of 8 applets" (the rows shown).
async function footerCount(page, section) {
  const text = await page.locator(`#${section}`).innerText()
  const paged = text.match(/\d+-\d+ of ([\d,]+)/)
  if (paged) return paged[1].replace(/,/g, '')
  const shown = text.match(/([\d,]+) of [\d,]+ (runs?|applets?|workflows?)/)
  if (shown) return shown[1].replace(/,/g, '')
  const notebooks = text.match(/([\d,]+) notebooks?\b/)
  return notebooks ? notebooks[1].replace(/,/g, '') : null
}
const badge = async (page) => ((await page.locator('[data-in-progress]').count()) ? Number(await page.locator('[data-in-progress]').innerText()) : null)
const row = (page, section, text) => page.locator(`#${section} tbody tr`).filter({ hasText: text }).first()

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined })
const sessions = []
try {
  const maria = await signIn(browser, 'Maria Keller')
  sessions.push(maria)
  const mariaToken = await tokenOf(maria)
  const groups = (await api(mariaToken, '/access/groups')).body.groups ?? []
  const plant = groups.find((entry) => entry.display_name === 'Plant genomics')?.group_id
  step('Plant genomics is found', Boolean(plant))

  const lena = await signIn(browser, 'Lena Fischer')
  sessions.push(lena)
  await lena.page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), plant)

  await check('Lena opens the Monitor from the tab row of the Workbench', async () => {
    await lena.page.goto(`${base}/app/workbench`)
    await lena.settle()
    await lena.page.getByRole('tab', { name: /Monitor/ }).click()
    await lena.page.locator('[data-monitor]').waitFor()
    return lena.page.url().includes('tab=monitor') || lena.page.url()
  })

  await check('Lena opens the Monitor from its address, with a cell and a section per kind', async () => {
    await openMonitor(lena)
    await shot(lena, 'monitor')
    const cells = await lena.page.locator('[data-monitor-cell]').evaluateAll((nodes) => nodes.map((node) => node.dataset.monitorCell))
    const sections = await lena.page.locator('[data-monitor] > section[id]').evaluateAll((nodes) => nodes.map((node) => node.id))
    return (cells.join() === 'runs,notebooks,applets,workflows,jobs' && sections.join() === 'monitor-runs,monitor-notebooks,monitor-applets,monitor-workflows,monitor-jobs') || `${cells} | ${sections}`
  })

  await check('each overview count equals the rows of its section', async () => {
    const wrong = []
    for (const [kind, section] of [['runs', 'monitor-runs'], ['notebooks', 'monitor-notebooks'], ['applets', 'monitor-applets'], ['workflows', 'monitor-workflows']]) {
      await showList(lena, kind)
      const value = (await cellValue(lena.page, kind)).replace(/,/g, '')
      const rows = await footerCount(lena.page, section)
      if (value !== rows) wrong.push(`${kind} ${value} against ${rows}`)
    }
    return !wrong.length || wrong.join(', ')
  })

  await check('the count on the Monitor tab is the runs in progress of the overview', async () => {
    const facts = await lena.page.locator('[data-monitor-cell="runs"]').allInnerTexts()
    const sum = facts.map((text) => Number(text.match(/([\d,]+)\s+in progress/)?.[1] ?? 0)).reduce((a, b) => a + b, 0)
    const shown = await badge(lena.page)
    return (shown === sum && sum > 0) || `tab ${shown}, overview ${sum}`
  })

  await check('a failed run opens with its details in a centered dialog, and closes again', async () => {
    await showList(lena, 'runs')
    const failed = lena.page.locator('#monitor-runs tbody tr').filter({ has: lena.page.getByText('Failed', { exact: true }) }).first()
    await failed.getByRole('link').first().click()
    const dialog = lena.page.getByRole('dialog')
    await dialog.waitFor()
    await lena.settle()
    const box = await dialog.boundingBox()
    const centered = Math.abs(box.x + box.width / 2 - 720) < 4
    await shot(lena, 'failed-run')
    const open = lena.page.url().includes('run=')
    await lena.page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    return (centered && open && !lena.page.url().includes('run=')) || `centered ${centered}, address ${open}`
  })

  await check('a run opened from below the fold keeps the place on the page, open and closed', async () => {
    // One list is short, so a lower window puts its last row below the fold.
    await lena.page.setViewportSize({ width: 1440, height: 700 })
    const last = lena.page.locator('#monitor-runs tbody tr').filter({ has: lena.page.getByRole('link') }).last()
    await last.evaluate((node) => node.scrollIntoView({ block: 'center' }))
    const before = await lena.page.evaluate(() => window.scrollY)
    await last.getByRole('link').first().click()
    const dialog = lena.page.getByRole('dialog')
    await dialog.waitFor()
    await lena.settle()
    const open = await lena.page.evaluate(() => window.scrollY)
    await lena.page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await lena.settle()
    const closed = await lena.page.evaluate(() => window.scrollY)
    await lena.page.setViewportSize({ width: 1440, height: 1200 })
    return (before > 400 && Math.abs(open - before) < 2 && Math.abs(closed - before) < 2) || `before ${before}, open ${open}, closed ${closed}`
  })

  await check('a queued tool run is canceled from its details', async () => {
    const queued = lena.page.locator('#monitor-runs tbody tr').filter({ has: lena.page.getByRole('img', { name: 'Tool run' }) }).filter({ has: lena.page.getByText('Queued', { exact: true }) }).first()
    const name = await queued.getByRole('link').first().innerText()
    await queued.getByRole('link').first().click()
    const dialog = lena.page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Cancel run' }).click()
    await dialog.getByRole('button', { name: 'Confirm cancel' }).click()
    await dialog.getByText(/Cancel(ed|ing)/).first().waitFor()
    await lena.page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await lena.settle()
    const column = (await lena.page.locator('#monitor-runs thead th').allTextContents()).findIndex((head) => head.trim() === 'State')
    const state = await row(lena.page, 'monitor-runs', name).locator('td').nth(column).innerText()
    return /Cancel/.test(state) || `${name} is ${state}`
  })

  await check('a notebook session is stopped and the count on the tab, which counts runs only, stays', async () => {
    await openMonitor(lena)
    const before = await badge(lena.page)
    await showList(lena, 'notebooks')
    const running = lena.page.locator('#monitor-notebooks tbody tr').filter({ hasText: 'Running' }).first()
    const name = await running.getAttribute('data-session-row')
    await running.locator('[data-session-menu]').click()
    await lena.page.getByRole('menuitem', { name: 'Stop the kernel' }).click()
    await lena.page.getByRole('dialog').getByRole('button', { name: 'Stop kernel' }).click()
    await lena.page.locator('[data-sessions-said]').waitFor()
    await lena.page.locator(`[data-session-row="${name}"]`).filter({ hasText: 'Stopped' }).waitFor({ timeout: 30_000 })
    await lena.settle()
    const after = await badge(lena.page)
    await shot(lena, 'session-stopped')
    return (before !== null && after === before) || `tab ${before} then ${after}`
  })

  const jonas = await signIn(browser, 'Jonas Weber')
  sessions.push(jonas)
  await jonas.page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), plant)

  await check('Jonas pauses a live applet and resumes it', async () => {
    await openMonitor(jonas)
    await showList(jonas, 'applets')
    const live = jonas.page.locator('#monitor-applets tbody tr').filter({ has: jonas.page.getByText('Live', { exact: true }) }).first()
    const name = await live.getAttribute('data-applet-row')
    await live.locator('[data-applet-menu]').click()
    await jonas.page.getByRole('menuitem', { name: 'Pause' }).click()
    // A live applet serves visitors, so the page asks before it pauses.
    await jonas.page.getByRole('dialog').getByRole('button', { name: 'Pause' }).click()
    await jonas.page.locator('[data-applets-said]').filter({ hasText: 'is paused' }).waitFor()
    await jonas.page.locator(`[data-applet-row="${name}"]`).filter({ hasText: 'Paused' }).waitFor()
    await jonas.page.locator(`[data-applet-row="${name}"] [data-applet-menu]`).click()
    await jonas.page.getByRole('menuitem', { name: 'Resume' }).click()
    await jonas.page.locator('[data-applets-said]').filter({ hasText: 'is live again' }).waitFor()
    return (await jonas.page.locator(`[data-applet-row="${name}"]`).innerText()).includes('Live') || `${name} is not live`
  })

  await check('Jonas pauses a workflow that is on', async () => {
    await showList(jonas, 'workflows')
    // Pause stands in the menu of a row; the first row that offers it is paused.
    const rows = jonas.page.locator('#monitor-workflows tbody tr')
    await rows.first().waitFor()
    for (let index = 0; index < await rows.count(); index += 1) {
      const name = await rows.nth(index).getAttribute('data-workflow-row')
      await rows.nth(index).getByRole('button', { name: `Actions for ${name}` }).click()
      await jonas.page.getByRole('menuitem').first().waitFor()
      const pause = jonas.page.getByRole('menuitem', { name: 'Pause', exact: true })
      if (!(await pause.count())) {
        await jonas.page.keyboard.press('Escape')
        continue
      }
      await pause.click()
      await jonas.page.locator('[data-workflow-said]').filter({ hasText: 'is paused' }).waitFor()
      await jonas.settle()
      return (await jonas.page.locator(`[data-workflow-row="${name}"]`).innerText()).includes('Paused') || `${name} is not paused`
    }
    return 'no workflow offers Pause'
  })

  await check('Review on a waiting workflow opens the review of that workflow', async () => {
    await showList(jonas, 'workflows')
    const waiting = jonas.page.locator('#monitor-workflows tbody tr').filter({ has: jonas.page.getByRole('button', { name: 'Review', exact: true }) }).first()
    const name = await waiting.getAttribute('data-workflow-row')
    await waiting.getByRole('button', { name: 'Review', exact: true }).click()
    const dialog = jonas.page.getByRole('dialog')
    await dialog.waitFor()
    await jonas.settle()
    await shot(jonas, 'workflow-review')
    const words = await dialog.innerText()
    await jonas.page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    return words.includes(name) || words.slice(0, 200)
  })

  await check('Review on a waiting applet opens the review of that applet', async () => {
    await showList(jonas, 'applets')
    const waiting = jonas.page.locator('#monitor-applets tbody tr').filter({ hasText: 'Waiting for approval' }).first()
    const name = await waiting.getAttribute('data-applet-row')
    await waiting.getByRole('button', { name: `Review ${name}` }).click()
    const dialog = jonas.page.getByRole('dialog')
    await dialog.waitFor()
    await jonas.settle()
    await shot(jonas, 'applet-review')
    const words = await dialog.innerText()
    await jonas.page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    return words.includes(name) || words.slice(0, 200)
  })

  await check('Run on a workflow opens its launch page', async () => {
    await showList(jonas, 'workflows')
    const runnable = jonas.page.locator('#monitor-workflows tbody tr').filter({ has: jonas.page.getByRole('link', { name: 'Run', exact: true }) }).first()
    await runnable.getByRole('link', { name: 'Run', exact: true }).click()
    await jonas.page.waitForURL(/\/run(\?|$)/)
    await jonas.settle()
    return !(await jonas.page.getByRole('dialog').count()) || 'a dialog opened'
  })

  const tom = await signIn(browser, 'Tom Becker')
  sessions.push(tom)
  await check('Tom gets no action on anything of Plant genomics', async () => {
    await openMonitor(tom)
    await shot(tom, 'monitor')
    const words = await tom.page.locator('[data-monitor]').innerText()
    if (words.includes('Plant genomics')) return 'the Monitor of his group names Plant genomics'
    await showList(tom, 'workflows')
    await tom.page.locator('#monitor-workflows').getByRole('radio', { name: 'With public' }).or(tom.page.locator('#monitor-workflows').getByRole('button', { name: 'With public' })).first().click()
    await tom.settle()
    const foreign = tom.page.locator('#monitor-workflows tbody tr').filter({ hasText: 'Plant genomics' })
    const count = await foreign.count()
    for (let index = 0; index < count; index += 1) {
      const actions = await foreign.nth(index).getByRole('button').or(foreign.nth(index).getByRole('link')).allInnerTexts()
      const menu = foreign.nth(index).getByRole('button', { name: /^Actions for / })
      if (await menu.count()) {
        await menu.click()
        await tom.page.getByRole('menuitem').first().waitFor()
        actions.push(...(await tom.page.getByRole('menuitem').allInnerTexts()))
        await tom.page.keyboard.press('Escape')
        await tom.page.getByRole('menu').waitFor({ state: 'detached' })
      }
      const wrong = actions.filter((label) => /Edit|Delete|Pause|Resume|Review/.test(label))
      if (wrong.length) return `${await foreign.nth(index).getAttribute('data-workflow-row')} offers ${wrong.join(', ')}`
    }
    return true
  })

  await check('a node offline makes the affected counts not known and names the node', async () => {
    await control('offline', 'n3')
    await openMonitor(lena)
    await shot(lena, 'node-offline')
    const runs = await cellValue(lena.page, 'runs')
    const notebooks = await cellValue(lena.page, 'notebooks')
    const words = await lena.page.locator('[data-monitor]').innerText()
    const named = words.includes('Frankfurt compute could not be read')
    const tab = await badge(lena.page)
    await control('offline', '')
    return (runs === 'Not known' && notebooks === 'Not known' && named && tab === null) || `runs ${runs}, notebooks ${notebooks}, named ${named}, tab ${tab}`
  })

  await check('Notebooks off for Plant genomics removes their cell and section', async () => {
    const current = (await api(mariaToken, '/system/realm/features')).body.features
    const off = { ...current, notebooks: { mode: 'scoped', default: true, groups: { [plant]: false } } }
    const stored = await api(mariaToken, '/system/realm/features', { method: 'PUT', body: JSON.stringify({ features: off }) })
    if (stored.status !== 200) return `the policy was not stored: ${stored.status}`
    await openMonitor(lena)
    const cell = await lena.page.locator('[data-monitor-cell="notebooks"]').count()
    const section = await lena.page.locator('#monitor-notebooks').count()
    await shot(lena, 'notebooks-off')
    await api(mariaToken, '/system/realm/features', { method: 'PUT', body: JSON.stringify({ features: current }) })
    return (cell === 0 && section === 0) || `cell ${cell}, section ${section}`
  })

  const phone = await signIn(browser, 'Lena Fischer', { width: 390, height: 844 })
  sessions.push(phone)
  phone.label = 'lena-phone'
  await check('at 390 px every section is reachable and the page does not scroll sideways', async () => {
    await phone.page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), plant)
    await openMonitor(phone)
    await shot(phone, 'monitor')
    const missing = []
    let sideways = 0
    const inner = []
    for (const id of ['monitor-runs', 'monitor-notebooks', 'monitor-applets', 'monitor-workflows', 'monitor-jobs']) {
      const key = id.slice('monitor-'.length)
      if (!(await phone.page.locator(`[data-monitor-pick="${key}"]`).count())) {
        missing.push(id)
        continue
      }
      await showList(phone, key)
      sideways = Math.max(sideways, await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
      // Reported, not checked: the reused Applets and Workflows tables are wider than a phone today.
      inner.push(...(await phone.page.locator(`#${id} .overflow-x-auto`).evaluateAll((nodes, id) => nodes.filter((node) => node.scrollWidth > node.clientWidth).map((node) => `${id} ${node.scrollWidth - node.clientWidth} px`), id)))
    }
    if (inner.length) console.log(`note: tables that scroll inside at 390 px: ${inner.join(', ')}`)
    return (!missing.length && sideways <= 0) || `missing ${missing.join(', ')}, sideways ${sideways}`
  })

  const state = await (await fetch(`${base}/__sim/state.json`)).json()
  const mine = state.missed.filter((entry) => /compute|tes|applets|automation|workflow/.test(JSON.stringify(entry)))
  step('Calls to the wrong node: 0', state.misdirected.length === 0, `${state.misdirected.length}`)
  step('no unanswered route of the Monitor', mine.length === 0, JSON.stringify(mine).slice(0, 300))
  for (const session of sessions) step(`no page error or server failure for ${session.person}`, !session.problems.length, session.problems.slice(0, 3).join(' | '))
} finally {
  await control('offline', '')
  await browser.close()
}

const failed = results.filter((entry) => !entry.ok)
console.log(`\n${results.length - failed.length} of ${results.length} steps passed`)
process.exit(failed.length ? 1 : 0)
