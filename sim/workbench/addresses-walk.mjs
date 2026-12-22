// Walks the old addresses of the Compute page against `npm run sim` in headless Chrome: each lands on
// its Workbench tab and section, rewritten once, Back leaves the page, and a viewer, another group and a phone.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workbench/addresses-walk.mjs http://127.0.0.1:<port> [shots folder]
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
  // Nothing leaves the machine: an address outside the simulated node gets a small local page.
  await context.route((url) => url.origin !== new URL(base).origin, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Outside</title>' }))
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

async function api(session, path) {
  const token = await session.page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith('aruna.authToken:'))?.[1])
  const response = await fetch(`${base}/api/v1${path}`, { headers: { Authorization: `Bearer ${token}` } })
  return response.json()
}

// The address after a page load, without the origin.
const here = (page) => page.url().replace(base, '')
const selected = (page) => page.locator('[role="tab"][aria-selected="true"]').first().innerText()

// Opens an old address from another page and reads where it landed, the open tab and the history it left.
async function land(session, address) {
  const { page } = session
  await page.goto(`${base}/app/status`)
  await session.settle()
  const before = await page.evaluate(() => history.length)
  await page.goto(`${base}${address}`)
  await session.settle()
  await page.locator('[role="tab"][aria-selected="true"]').first().waitFor()
  const after = await page.evaluate(() => history.length)
  return { url: here(page), tab: (await selected(page)).trim(), added: after - before }
}

// Old address, the address it becomes, the tab it opens and the section it shows.
const ADDRESSES = [
  ['/app/compute', '/app/compute', 'Desk', null],
  ['/app/compute?tab=runs', '/app/compute?tab=monitor#monitor-runs', 'Monitor', 'monitor-runs'],
  ['/app/compute?tab=workflows&state=paused', '/app/compute?tab=monitor&state=paused#monitor-workflows', 'Monitor', 'monitor-workflows'],
  ['/app/compute?tab=applets', '/app/compute?tab=monitor#monitor-applets', 'Monitor', 'monitor-applets'],
  ['/app/compute?tab=jobs', '/app/compute?tab=monitor#monitor-jobs', 'Monitor', null],
  ['/app/compute?tab=notebooks', '/app/compute?tab=catalog&kind=notebook', 'Catalog', 'catalog-list'],
  ['/app/compute?tab=templates', '/app/compute?tab=catalog&kind=template', 'Catalog', 'catalog-list'],
  ['/app/compute/notebooks', '/app/compute?tab=catalog&kind=notebook', 'Catalog', 'catalog-list'],
  ['/app/notebooks', '/app/compute?tab=catalog&kind=notebook', 'Catalog', 'catalog-list'],
  ['/app/compute/templates', '/app/compute?tab=catalog&kind=template', 'Catalog', 'catalog-list'],
  ['/app/compute/saved', '/app/compute?tab=catalog&kind=template', 'Catalog', 'catalog-list'],
  ['/app/compute/workflows', '/app/compute?tab=monitor#monitor-workflows', 'Monitor', 'monitor-workflows'],
  ['/app/compute/applets', '/app/compute?tab=monitor#monitor-applets', 'Monitor', 'monitor-applets'],
  ['/app/compute/jobs', '/app/compute?tab=monitor#monitor-jobs', 'Monitor', null],
  ['/app/jobs', '/app/compute?tab=monitor#monitor-jobs', 'Monitor', null],
  ['/app/workbench', '/app/compute', 'Desk', null],
  ['/app/workbench?tab=catalog', '/app/compute?tab=catalog', 'Catalog', 'catalog-list'],
  ['/app/workbench?tab=runs', '/app/compute?tab=monitor#monitor-runs', 'Monitor', 'monitor-runs'],
]

async function walkAddresses(session) {
  for (const [address, expected, tab, section] of ADDRESSES) {
    await check(`${session.person}: ${address} opens ${expected}, rewritten once`, async () => {
      const landed = await land(session, address)
      const wrong = []
      if (landed.url !== expected) wrong.push(`address ${landed.url}`)
      if (!landed.tab.startsWith(tab)) wrong.push(`tab ${landed.tab}`)
      if (landed.added !== 1) wrong.push(`history grew by ${landed.added}`)
      if (section) {
        await session.page.locator(`#${section}`).waitFor()
        // A section the address names is scrolled into view.
        if (expected.includes('#')) await session.page.waitForFunction((id) => document.getElementById(id).getBoundingClientRect().top < window.innerHeight, section)
      }
      return !wrong.length || wrong.join(', ')
    })
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined })
const sessions = []
try {
  const lena = await signIn(browser, 'Lena Fischer')
  sessions.push(lena)
  const groups = (await api(lena, '/access/groups')).groups ?? []
  const plant = groups.find((entry) => entry.display_name === 'Plant genomics')?.group_id
  step('Plant genomics is found', Boolean(plant))
  await lena.page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), plant)

  await check('the side bar entry reads Workbench and opens the Desk', async () => {
    await lena.page.goto(`${base}/app`)
    await lena.settle()
    await lena.page.getByRole('link', { name: 'Workbench', exact: true }).first().click()
    await lena.page.waitForURL(/\/app\/compute/)
    await lena.settle()
    const tab = (await selected(lena.page)).trim()
    const compute = await lena.page.getByRole('link', { name: 'Compute', exact: true }).count()
    return (here(lena.page) === '/app/compute' && tab === 'Desk' && compute === 0) || `${here(lena.page)}, tab ${tab}, Compute links ${compute}`
  })

  await walkAddresses(lena)

  for (const [tab, name] of [['desk', 'Desk'], ['catalog', 'Catalog'], ['monitor', 'Monitor']]) {
    await check(`pictures of the ${name} at 1440 by 1200 light and 1280 by 800 dark`, async () => {
      const query = tab === 'desk' ? '' : `?tab=${tab}`
      await lena.page.setViewportSize({ width: 1440, height: 1200 })
      await lena.page.emulateMedia({ colorScheme: 'light' })
      await lena.page.evaluate(() => localStorage.setItem('aruna.theme', 'light'))
      await lena.page.goto(`${base}/app/compute${query}`)
      await lena.settle()
      await shot(lena, `${tab}-1440-light`)
      await lena.page.setViewportSize({ width: 1280, height: 800 })
      await lena.page.emulateMedia({ colorScheme: 'dark' })
      await lena.page.evaluate(() => localStorage.setItem('aruna.theme', 'dark'))
      await lena.page.reload()
      await lena.settle()
      await shot(lena, `${tab}-1280-dark`)
      await lena.page.setViewportSize({ width: 1440, height: 1200 })
      await lena.page.emulateMedia({ colorScheme: 'light' })
    })
  }

  await check('Back from a rewritten address leaves the page', async () => {
    await land(lena, '/app/compute?tab=runs')
    await lena.page.goBack()
    await lena.settle()
    return here(lena.page) === '/app/status' || here(lena.page)
  })

  await check('the old New notebook address opens Create notebook once', async () => {
    const landed = await land(lena, '/app/compute?tab=notebooks&new=1')
    const dialog = lena.page.getByRole('dialog')
    await dialog.waitFor()
    await shot(lena, 'new-notebook')
    const url = here(lena.page)
    await lena.page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    return (landed.tab === 'Catalog' && url === '/app/compute?tab=catalog&kind=notebook') || `${url}, tab ${landed.tab}`
  })

  await check("a run's old address opens its details on the Monitor", async () => {
    await lena.page.goto(`${base}/app/compute?tab=monitor`)
    await lena.settle()
    const href = await lena.page.locator('#monitor-runs tbody tr a[href*="run="]').first().getAttribute('href')
    const id = new URLSearchParams(href.split('?')[1].split('#')[0]).get('run')
    const landed = await land(lena, `/app/compute/${encodeURIComponent(id)}`)
    const dialog = lena.page.getByRole('dialog')
    await dialog.waitFor()
    await lena.settle()
    await shot(lena, 'run-details')
    const expected = `/app/compute?tab=monitor&run=${encodeURIComponent(id)}#monitor-runs`
    await lena.page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    return (landed.url === expected && landed.added === 1) || `${landed.url}, history grew by ${landed.added}`
  })

  await check("a system job's old address opens the Monitor with that job", async () => {
    const landed = await land(lena, '/app/jobs/job-1')
    return (landed.url === '/app/compute?tab=monitor&job=job-1#monitor-jobs' && landed.tab.startsWith('Monitor')) || `${landed.url}, tab ${landed.tab}`
  })

  const paul = await signIn(browser, 'Paul Schneider')
  sessions.push(paul)
  await paul.page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), plant)
  await walkAddresses(paul)
  await check('Paul, who only reads, gets no Create notebook from the old New notebook address', async () => {
    await land(paul, '/app/compute?tab=notebooks&new=1')
    await paul.settle()
    const dialogs = await paul.page.getByRole('dialog').count()
    const create = await paul.page.locator('[data-create="notebook"]').count()
    return (dialogs === 0 && create === 0) || `dialogs ${dialogs}, Create notebook ${create}`
  })

  const tom = await signIn(browser, 'Tom Becker')
  sessions.push(tom)
  const soil = ((await api(tom, '/access/groups')).groups ?? []).find((entry) => entry.display_name === 'Soil microbiome')?.group_id
  step('Soil microbiome is found', Boolean(soil))
  await tom.page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), soil)
  await walkAddresses(tom)
  await check('Tom sees no run of Plant genomics on the Monitor', async () => {
    await tom.page.goto(`${base}/app/compute?tab=monitor`)
    await tom.settle()
    await tom.page.locator('[data-monitor]').waitFor()
    return !(await tom.page.locator('[data-monitor]').innerText()).includes('Plant genomics') || 'Plant genomics is named'
  })

  const phone = await signIn(browser, 'Lena Fischer', { width: 390, height: 844 })
  sessions.push(phone)
  await phone.page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), plant)
  await check('at 390 px the entry, the three tabs in one row, each section and the Catalog are reachable', async () => {
    await phone.page.goto(`${base}/app`)
    await phone.settle()
    const entry = phone.page.getByRole('link', { name: 'Workbench', exact: true }).first()
    if (!(await entry.isVisible())) return 'the Workbench entry is not visible'
    await entry.click()
    await phone.page.waitForURL(/\/app\/compute/)
    await phone.settle()
    const tops = await phone.page.locator('[role="tab"]').evaluateAll((tabs) => tabs.map((tab) => Math.round(tab.getBoundingClientRect().top)))
    const wrong = []
    if (tops.length !== 3 || new Set(tops).size !== 1) wrong.push(`tab rows ${tops.join(', ')}`)
    await phone.page.getByRole('tab', { name: /Monitor/ }).click()
    await phone.page.locator('[data-monitor]').waitFor()
    await phone.settle()
    await shot(phone, 'monitor')
    // One list stands open at a time; the row above it switches to each.
    const sections = []
    for (const id of ['monitor-runs', 'monitor-notebooks', 'monitor-applets', 'monitor-workflows', 'monitor-jobs']) {
      const section = phone.page.locator(`#${id}`)
      if (!(await section.count())) continue
      sections.push(id)
      await phone.page.locator(`[data-monitor-pick="${id.slice('monitor-'.length)}"]`).click()
      if (!(await section.waitFor().then(() => true, () => false))) wrong.push(id)
    }
    const picks = await phone.page.locator('[data-monitor-pick]').count()
    if (!sections.includes('monitor-runs') || sections.length !== picks) wrong.push(`${picks} choices for ${sections.join(' ')}`)
    await phone.page.getByRole('tab', { name: 'Catalog' }).click()
    await phone.page.locator('#catalog-list').waitFor()
    await phone.settle()
    await shot(phone, 'catalog')
    if (!(await phone.page.locator('[data-catalog-row]').count())) wrong.push('no Catalog row')
    const sideways = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (sideways > 0) wrong.push(`sideways ${sideways}`)
    return !wrong.length || wrong.join(', ')
  })

  const state = await (await fetch(`${base}/__sim/state.json`)).json()
  step('Calls to the wrong node: 0', state.misdirected.length === 0, `${state.misdirected.length}`)
  const mine = state.missed.filter((entry) => /compute|tes|jobs|applets|automation|workflow/.test(JSON.stringify(entry)))
  step('no unanswered route of the Workbench', mine.length === 0, JSON.stringify(mine).slice(0, 300))
  for (const session of sessions) step(`no page error or server failure for ${session.person} (${session.label})`, !session.problems.length, session.problems.slice(0, 3).join(' | '))
} finally {
  await browser.close()
}

const failed = results.filter((entry) => !entry.ok)
console.log(`\n${results.length - failed.length} of ${results.length} steps passed`)
process.exit(failed.length ? 1 : 0)
