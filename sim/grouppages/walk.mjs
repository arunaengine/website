// Walks the group, data, settings, mount, plugin, version and status pages against `npm run sim`
// for the faults of the use review of 29 Nov 2026, each as the person the review names.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/grouppages/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const control = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `action=${action}&value=${value}` })
for (const action of ['reset', 'clear']) await control(action)
const world = await (await fetch(`${base}/__sim/state.json`)).json()
const bucketNamed = (name) => world.buckets.find((bucket) => bucket.name === name)
const images = bucketNamed('plant-genomics-images')
const raw = bucketNamed('plant-genomics-raw')
const plant = images.group
const peers = {}
for (const slug of ['n1', 'n2', 'n3']) peers[slug] = (await (await fetch(`${base}/__sim/nodes/${slug}/api/v1/system/info`)).json()).node.peer_id

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person, viewport = { width: 1440, height: 1200 }) {
  const context = await browser.newContext({ viewport })
  // No request leaves the machine: every address outside the simulated node gets a small local page.
  await context.route((url) => !url.href.startsWith(base), (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Outside page</p>' }))
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const problems = []
  const answers = []
  const session = { context, page, problems, answers, settle: watchRequests(page) }
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    const method = response.request().method()
    answers.push(`${response.status()} ${method} ${new URL(response.url()).pathname}${new URL(response.url()).search}`)
    if (response.status() >= 500) problems.push(`${response.status()} ${method} ${response.url().replace(base, '')}`)
  })
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await session.settle()
  return session
}

/** Runs one check; a timeout or a problem it caused fails the step instead of the walk. */
async function act(session, label, name, work) {
  const before = session.problems.length
  const ok = await work().then((value) => value !== false, (error) => (session.problems.push(String(error).split('\n')[0].slice(0, 240)), false))
  await session.settle()
  if (shots) await session.page.screenshot({ path: resolve(shots, `${label}-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 80)}.png`), fullPage: true })
  const found = session.problems.slice(before)
  step(`${label} ${name}`, ok && found.length === 0, found.slice(0, 6).join(' | '))
}

async function open(session, path) {
  await session.page.goto(`${base}${path}`)
  await session.settle()
}

const main = (session) => session.page.locator('main')
const seen = async (locator) => locator.first().waitFor().then(() => true, () => false)
// Absent once the page settled: an action that would show did so before the last answer.
const absent = async (locator) => (await locator.count()) === 0
const bucketPath = (bucket, tail = '') => `/app/buckets/${bucket.name}${tail}?group=${bucket.group}&node=${peers[bucket.node]}`
// The rarer actions of a bucket stand in one menu of its header.
const bucketMenu = async (session) => session.page.getByRole('button', { name: 'More for this bucket' }).click()
const mountAsFolder = async (session) => {
  await bucketMenu(session)
  await session.page.getByRole('menuitem', { name: 'Mount as folder' }).click()
}

async function asReader(session) {
  const label = 'paul'
  const { page } = session
  await act(session, label, 'gets no Make public and no Run workflow in a file menu (finding 3)', async () => {
    await open(session, `/app/buckets/${images.name}?group=${plant}`)
    await main(session).getByRole('button', { name: 'Actions for README.txt' }).click()
    const items = (await page.getByRole('menuitem').allInnerTexts()).map((text) => text.trim())
    await page.keyboard.press('Escape')
    return items.includes('Preview') && items.includes('Download') && !items.includes('Make public') && !items.includes('Run workflow')
  })
  await act(session, label, 'is offered only Read only in Share bucket (finding 4)', async () => {
    await main(session).getByRole('button', { name: /^Share bucket$/ }).click()
    const dialog = page.getByRole('dialog')
    if (!(await seen(dialog.getByRole('button', { name: /^Create link$/ })))) return false
    const text = await dialog.innerText()
    await page.keyboard.press('Escape')
    return !text.includes('Download and upload') && !text.includes('Upload only')
  })
}

async function readerKey(session) {
  const label = 'paul'
  const { page } = session
  await act(session, label, 'is told in Mount as folder that only a long-lived S3 key works (finding 16)', async () => {
    await open(session, `/app/buckets/${images.name}?group=${plant}`)
    await mountAsFolder(session)
    return seen(page.getByRole('dialog').getByText('Only a long-lived S3 key of Plant genomics on Marburg storage works here, and you have none.'))
  })
  await act(session, label, 'creates a key whose label names it and claims no write (findings 15 and 17)', async () => {
    const dialog = page.getByRole('dialog', { name: /Mount as folder/ })
    await dialog.getByRole('button', { name: /New key/ }).first().click()
    await page.getByRole('textbox', { name: 'Key name' }).fill('Reader key')
    await page.getByRole('button', { name: /^Create key$/ }).click()
    await session.settle()
    await page.keyboard.press('Escape')
    await session.settle()
    if (await page.getByRole('dialog', { name: /Mount as folder/ }).count() === 0) {
      await open(session, `/app/buckets/${images.name}?group=${plant}`)
      await mountAsFolder(session)
    }
    const select = page.getByRole('dialog').getByRole('combobox', { name: 'S3 key' })
    if (!(await seen(select))) return false
    const text = await select.evaluate((element) => element.textContent ?? '')
    return text.includes('Reader key') && !/write/i.test(text) && !text.includes('/g/')
  })
  await act(session, label, 'finds the key by its name in Settings, Access (finding 17)', async () => {
    await open(session, '/app/settings?tab=access')
    return seen(main(session).getByText('Reader key'))
  })
}

async function compareVersions(session) {
  const { page } = session
  await act(session, 'jonas', 'reads every property name of Compare versions on one line (finding 19)', async () => {
    await open(session, '/app/datasets')
    const dataset = await main(session).getByRole('link', { name: 'Greenhouse batch 3 notes' }).first().getAttribute('href')
    await open(session, `${dataset}?tab=history`)
    await main(session).getByRole('button', { name: /Compare versions/ }).first().click()
    const dialog = page.getByRole('dialog')
    if (!(await seen(dialog.getByRole('columnheader', { name: 'Property' })))) return false
    // A cell is as tall as its row, so the lines of the name's own text are counted.
    const lines = await dialog.locator('tbody td.font-mono').evaluateAll((cells) => cells.map((cell) => {
      const range = document.createRange()
      range.selectNodeContents(cell)
      return new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size
    }))
    // Every heading on one line and the table inside its box: nothing is crushed or cut at the right (point 4).
    const fits = await dialog.locator('table').first().evaluate((table) => {
      const lineCount = (cell) => { const range = document.createRange(); range.selectNodeContents(cell); return new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size }
      return table.scrollWidth <= table.parentElement.clientWidth + 1 && [...table.querySelectorAll('th')].every((cell) => lineCount(cell) === 1)
    })
    await page.keyboard.press('Escape')
    return fits && lines.length > 0 && lines.every((count) => count === 1)
  })
}

async function retainedWithoutKey(session) {
  const { page } = session
  await act(session, 'jonas', 'reads on the bucket page that retained writes need a long-lived S3 key on Giessen main (point 6)', async () => {
    await open(session, `/app/buckets/${raw.name}?group=${plant}`)
    // The menu offers Retained writes and says which key it needs, so no line is taken.
    await bucketMenu(session)
    const item = page.getByRole('menuitem', { name: 'Retained writes' })
    await item.waitFor()
    const hint = await item.getAttribute('title')
    await page.keyboard.press('Escape')
    return hint === 'Needs a long-lived S3 key on Giessen main'
  })
  await act(session, 'jonas', 'reads in Retained writes that only a long-lived S3 key reads them (point 6)', async () => {
    await mountAsFolder(session)
    await page.getByRole('dialog').getByRole('button', { name: /Retained writes/ }).click()
    const found = await seen(page.getByText('Only a long-lived S3 key of Plant genomics on Giessen main reads retained writes, and you have none.'))
    await page.keyboard.press('Escape')
    return found
  })
}

async function offlineBucket(session) {
  await control('offline', 'n2')
  try {
    await act(session, 'jonas', 'reads that Marburg storage did not answer, without a raw error (finding 22)', async () => {
      await open(session, bucketPath(images))
      if (!(await seen(main(session).getByText('The node did not answer. Retry when it is back.')))) return false
      return absent(main(session).getByText(/TypeError|Failed to fetch/))
    })
  } finally {
    await control('offline', '')
  }
}

async function asOutsider(session) {
  const label = 'tom'
  await act(session, label, 'gets no Delete bucket on the settings of a Plant genomics bucket (finding 5)', async () => {
    await open(session, bucketPath(images, '/storage'))
    return absent(session.page.getByText('Delete bucket'))
  })
}

async function asPhone(session) {
  await act(session, 'jonas-phone', `scrolls every control of the group features clear of the assistant button (finding 9)`, async () => {
    await open(session, `/app/groups/${plant}?tab=features`)
    return clearOfAssistant(session)
  })
  await act(session, 'jonas-phone', 'reads Settings Access at 390 px without a page wider than the screen (finding 8)', async () => {
    await open(session, '/app/settings?tab=access')
    if (!(await seen(main(session).getByText('S3 access keys')))) return false
    return session.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  })
}

/** True when no button, switch or link of the page lies under the assistant button once scrolled to the end. */
async function clearOfAssistant(session) {
  await session.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  return session.page.evaluate(() => {
    const launcher = document.querySelector('button[data-assistant-layer]')?.getBoundingClientRect()
    if (!launcher) return false
    const hit = (box) => box.width > 0 && box.left < launcher.right && box.right > launcher.left && box.top < launcher.bottom && box.bottom > launcher.top
    return ![...document.querySelectorAll('main button, main [role=switch], main a')].some((control) => hit(control.getBoundingClientRect()))
  })
}

async function asLaptop(session) {
  for (const path of ['/app/settings?tab=appearance', '/app/compute', `/app/groups/${plant}?tab=approvals`, '/app/settings?tab=access']) {
    await act(session, 'jonas-1280', `scrolls every control of ${path} clear of the assistant button (finding 9)`, async () => {
      await open(session, path)
      return clearOfAssistant(session)
    })
  }
}

async function asGroupAdmin(session) {
  const label = 'jonas'
  const { page } = session
  await act(session, label, 'opens Published plugins without asking the node for install checks (finding 11)', async () => {
    await open(session, `/app/groups/${plant}?tab=plugins`)
    const before = session.answers.length
    await page.getByRole('button', { name: 'Published plugins' }).click()
    await session.settle()
    if (!(await seen(page.locator('tr[data-plugin]')))) return false
    return !session.answers.slice(before).some((answer) => /POST .*\/installs\?preview=true/.test(answer))
  })
  await act(session, label, 'reads the Attempts heading of a plugin run list on one line (finding 10)', async () => {
    await open(session, `/app/groups/${plant}?tab=plugins`)
    await page.locator('tr[data-install="dataset-announcer"]').getByRole('button', { name: 'Announce new datasets', exact: true }).click()
    await page.getByRole('dialog').getByRole('tab', { name: /^Runs/ }).click()
    const heading = page.getByRole('dialog').getByRole('columnheader', { name: 'Attempts' })
    if (!(await seen(heading))) return false
    const box = await heading.boundingBox()
    await page.keyboard.press('Escape')
    return box.height < 40
  })
}

async function featuresPhone(session) {
  for (const path of ['/app/admin?tab=portal-features', `/app/groups/${plant}?tab=features`]) {
    await act(session, 'maria-phone', `reads every control of ${path} inside the screen at 390 px (point 5)`, async () => {
      await open(session, path)
      if (!(await seen(main(session).getByRole('switch').or(main(session).getByRole('combobox'))))) return false
      return session.page.evaluate(() => [...document.querySelectorAll('main button, main [role=switch], main [role=combobox]')].every((control) => {
        const box = control.getBoundingClientRect()
        return box.width === 0 || box.right <= innerWidth
      }))
    })
  }
}

async function statusUsage(session) {
  await act(session, 'maria', 'opens Status with no request answered 401 and asks each node for its usage (point 3)', async () => {
    const before = session.answers.length
    // The probes of the other nodes follow the realm list; the last node's usage answer ends them.
    const probed = session.page.waitForResponse((response) => /\/__sim\/nodes\/n3\/api\/v1\/system\/usage$/.test(response.url()))
    await open(session, '/app/status')
    await probed
    await session.settle()
    const answers = session.answers.slice(before)
    return !answers.some((answer) => answer.startsWith('401 ')) && answers.filter((answer) => /^200 GET .*\/system\/usage$/.test(answer)).length >= 3
  })
}

async function statusMap(session) {
  await act(session, 'maria', 'reads Frankfurt compute as Compute on the Node map (finding 14)', async () => {
    await open(session, '/app/status')
    const spot = (name) => main(session).locator(`svg [aria-label="Open ${name}"]`)
    if (!(await seen(spot('Frankfurt compute')))) return false
    // The map names no role in words: each node wears the icon of its role and its card says it.
    const icons = (await spot('Frankfurt compute').locator('svg.lucide-cpu').count()) + (await spot('Marburg storage').locator('svg.lucide-hard-drive').count())
    const role = async (name) => (await main(session).locator('li', { hasText: name }).locator('dt:text-is("Role") + dd').innerText()).trim()
    return icons === 2 && (await role('Frankfurt compute')) === 'Compute' && (await role('Marburg storage')) === 'Storage'
  })
}

/** Maria turns Workflows off for Plant genomics; the Features row then says no more than that. */
async function workflowsOff(session) {
  const { page } = session
  await act(session, 'maria', 'turns Workflows off for Plant genomics and reads no node hint under it (finding 13)', async () => {
    await open(session, `/app/groups/${plant}?tab=features`)
    await page.getByRole('switch', { name: 'Workflows on for Plant genomics', checked: true }).click()
    await main(session).getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('dialog', { name: 'Save the feature policy' }).getByRole('button', { name: 'Save policy' }).click()
    await page.getByText('The feature policy was saved.').waitFor()
    await open(session, `/app/groups/${plant}?tab=features`)
    const row = await page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Workflows', exact: true }) }).first().innerText()
    return !row.includes('Off on')
  })
}

/** No way to start a workflow is left on the Desk's lists and the Monitor's runs; the runs themselves stay. */
async function noRunAgain(session, label, why) {
  await act(session, label, `finds no Run again of a workflow on the Desk while ${why} (point 1)`, async () => {
    await open(session, '/app/compute')
    if (!(await seen(main(session).locator('[data-thing="run"]')))) return false
    return absent(main(session).locator('[data-thing="run"], [data-thing="start"]').getByRole('button', { name: 'Run again' }))
  })
  await act(session, label, `finds the workflow runs on the Monitor without Run again while ${why} (point 1)`, async () => {
    await open(session, '/app/compute?tab=monitor#monitor-runs')
    if (!(await seen(main(session).locator('tr[data-workflow-run]')))) return false
    return (await absent(main(session).locator('[data-start-again]'))) && absent(main(session).locator('tr[data-workflow-run]').getByRole('button', { name: 'Run again' }))
  })
}

/** Jonas hides Workflows in his own Appearance settings, checks the lists, and shows it again. */
async function personalHide(session) {
  const workflows = () => main(session).getByRole('switch', { name: 'Workflows', exact: true })
  await open(session, '/app/settings?tab=appearance')
  await workflows().click()
  await session.settle()
  try {
    await noRunAgain(session, 'jonas', 'he hides Workflows')
  } finally {
    await open(session, '/app/settings?tab=appearance')
    await workflows().click()
    await session.settle()
  }
}

/** Maria also turns Notebooks off for Plant genomics. */
async function notebooksOff(session) {
  const { page } = session
  await act(session, 'maria', 'turns Notebooks off for Plant genomics (point 2)', async () => {
    await open(session, `/app/groups/${plant}?tab=features`)
    await page.getByRole('switch', { name: 'Notebooks on for Plant genomics', checked: true }).click()
    await main(session).getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('dialog', { name: 'Save the feature policy' }).getByRole('button', { name: 'Save policy' }).click()
    return page.getByText('The feature policy was saved.').waitFor().then(() => true)
  })
}

/** An address that names a kind or section that is off says so and shows what is on. */
async function offAddresses(session) {
  for (const [path, what] of [['/app/compute?tab=notebooks', 'notebooks'], ['/app/compute?tab=catalog&kind=workflow', 'workflows'], ['/app/compute?tab=catalog&kind=tool', 'tools']]) {
    await act(session, 'jonas', `opens the Catalog address of ${what}, which are off, and sees the line and every kind that is on (point 2)`, async () => {
      await open(session, path)
      if (!(await seen(main(session).locator('[data-feature-off]')))) return false
      return (await seen(main(session).locator('tr[data-catalog-row]'))) && absent(main(session).getByText('No matches'))
    })
  }
  for (const section of ['notebooks', 'workflows']) {
    await act(session, 'jonas', `opens the Monitor address of ${section}, which are off, and reads the line (point 2)`, async () => {
      await open(session, `/app/compute?tab=monitor#monitor-${section}`)
      return seen(main(session).locator('[data-feature-off]'))
    })
  }
}

async function approvalsOff(session) {
  await act(session, 'jonas', 'reads that Workflows are off for Plant genomics on Approvals (finding 12)', async () => {
    await open(session, `/app/groups/${plant}?tab=approvals`)
    return (await seen(main(session).getByText('Workflows do not show here: workflows are turned off for Plant genomics.'))) && absent(main(session).getByText(/turned off in this realm/))
  })
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, headless: true })
try {
  const paul = await signIn(browser, 'Paul Schneider')
  await asReader(paul)
  await readerKey(paul)
  await paul.context.close()
  const tom = await signIn(browser, 'Tom Becker')
  await asOutsider(tom)
  await tom.context.close()
  const jonas = await signIn(browser, 'Jonas Weber')
  await asGroupAdmin(jonas)
  await retainedWithoutKey(jonas)
  await offlineBucket(jonas)
  await compareVersions(jonas)
  await personalHide(jonas)
  await jonas.context.close()
  const laptop = await signIn(browser, 'Jonas Weber', { width: 1280, height: 800 })
  await asLaptop(laptop)
  await laptop.context.close()
  const phone = await signIn(browser, 'Jonas Weber', { width: 390, height: 844 })
  await asPhone(phone)
  await phone.context.close()
  // Last, as it changes the feature policy of Plant genomics.
  const mariaPhone = await signIn(browser, 'Maria Keller', { width: 390, height: 844 })
  await featuresPhone(mariaPhone)
  await mariaPhone.context.close()
  const maria = await signIn(browser, 'Maria Keller')
  await statusMap(maria)
  await statusUsage(maria)
  await workflowsOff(maria)
  await notebooksOff(maria)
  await maria.context.close()
  const jonasLater = await signIn(browser, 'Jonas Weber')
  await approvalsOff(jonasLater)
  await noRunAgain(jonasLater, 'jonas', 'Workflows are off for Plant genomics')
  await offAddresses(jonasLater)
  await jonasLater.context.close()
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const missed of state.missed) console.log(`unanswered route: ${missed}`)
const failed = results.filter((entry) => !entry.ok)
console.log(`${results.length - failed.length} of ${results.length} steps passed`)
process.exit(failed.length || state.misdirected.length ? 1 : 0)
