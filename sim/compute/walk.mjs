// Walks the Compute pages of the real portal against `npm run sim` in headless Chrome.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/compute/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
// A 501 from another area is expected until that area is simulated; it is listed, not failed.
const OWN = new Set(['compute', 'realm', 'account', 'groups', 'notifications', 'search', 'data'])
const results = []
// Fresh example data, so the seeded notebook session runs and every walk starts alike.
await fetch(`${base}/__sim`, { method: 'POST', body: 'action=reset', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
const world = await (await fetch(`${base}/__sim/state.json`)).json()
const patterns = world.table.map((route) => {
  const [method, path] = route.key.split(' ')
  return { method, area: route.area, pattern: new RegExp(`^${path.replace(/\{\w+\}/g, '[^/]+')}$`) }
})

function areaOf(method, url) {
  const path = new URL(url).pathname.replace(/^(\/__sim\/nodes\/n\d+)?\/api\/v1/, '')
  return patterns.find((entry) => entry.method === method && entry.pattern.test(path))?.area ?? 'not in the table'
}

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } })
  // Every address outside the simulated node is answered here, so the browser never leaves the machine.
  await context.route((url) => !url.href.startsWith(base), (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>An address outside the simulated node.</p>' }))
  const page = await context.newPage()
  const settle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    const method = response.request().method()
    if (response.status() === 501 && !OWN.has(areaOf(method, response.url()))) return
    if (response.status() >= 500) problems.push(`${response.status()} ${method} ${response.url().replace(base, '')}`)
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

async function visit(session, path, name) {
  const before = session.problems.length
  await session.page.goto(`${base}${path}`)
  await session.settle()
  await shot(session, name)
  const found = session.problems.slice(before)
  step(`${session.label} opens ${path}`, found.length === 0, found.slice(0, 6).join(' | '))
}

const shows = (page, text, timeout = 60_000) => page.getByText(text).first().waitFor({ timeout }).then(() => true, () => false)

// A finished run offers Run again; a failed one says so above its details.
async function completes(page) {
  const dialog = page.getByRole('dialog')
  const done = await dialog.getByRole('button', { name: 'Run again' }).waitFor({ timeout: 60_000 }).then(() => true, () => false)
  return done && !(await dialog.getByText(/^Failed after/).count())
}

// Fills the run form with an image and a command, starts it and opens the new run.
async function startToolRun(session, name, command) {
  const { page } = session
  await page.goto(`${base}/app/compute/new`)
  await session.settle()
  await page.getByPlaceholder('align-and-count').fill(name)
  await page.getByPlaceholder('ubuntu:22.04').fill('docker.io/library/alpine:3.20')
  await page.getByLabel('Command line').fill(command)
  await page.getByRole('button', { name: /^Run$/ }).last().click()
  return page.waitForURL(/run=[0-9A-Z]{26}/).then(() => true, () => false)
}

async function memberWalk(session) {
  const { page } = session
  for (const [path, name] of [['/app/compute?tab=monitor', 'runs'], ['/app/compute?tab=notebooks', 'notebooks'], ['/app/compute?tab=templates', 'templates'], ['/app/compute?tab=jobs', 'jobs']]) await visit(session, path, name)
  const jobsText = await page.locator('main').innerText()
  step('system jobs show copied bytes in binary units', /[\d.]+\u00a0(B|KiB|MiB|GiB) \/ 2\.4\u00a0GiB/.test(jobsText) && !/\d+ \/ \d+ bytes/.test(jobsText), (jobsText.match(/[^\n]*GiB[^\n]*/) ?? [''])[0])

  step('tool run starts', await startToolRun(session, 'walk tool run', 'wc -l /etc/hostname'))
  step('tool run completes', await completes(page))
  await shot(session, 'tool-run-done')

  await page.getByRole('button', { name: 'Run again' }).click()
  await page.waitForURL(/\/app\/compute\/new/)
  await session.settle()
  await page.getByRole('button', { name: /^Run$/ }).last().click()
  step('run again starts', await page.waitForURL(/run=[0-9A-Z]{26}/).then(() => true, () => false))
  // A new run queues 3 s and prepares 4 s on the simulated clock before it runs.
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel run' }).waitFor()
  const started = () => ![...document.querySelectorAll('[role=dialog]')].some((dialog) => dialog.textContent.includes('Not started yet'))
  step('run again runs', await page.waitForFunction(started, null, { timeout: 60_000 }).then(() => true, () => false))
  await page.getByRole('button', { name: 'Cancel run' }).click()
  await page.getByRole('button', { name: 'Confirm cancel' }).click()
  step('cancel stops the run', await shows(page.getByRole('dialog'), 'Canceled', 30_000))
  await shot(session, 'cancelled')
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Confirm delete' }).click()
  step('delete closes the run', await page.waitForURL(/\/app\/compute(\?.*)?$/).then(() => true, () => false))

  await page.goto(`${base}/app/compute/new`)
  await session.settle()
  await page.getByPlaceholder('align-and-count').fill('walk script run')
  await page.getByRole('button', { name: 'Script runtime' }).click()
  await session.settle()
  await page.locator('.cm-content').first().click()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('print("hello from the walk")\n')
  await page.getByRole('button', { name: /^Run$/ }).last().click()
  step('script run starts', await page.waitForURL(/run=[0-9A-Z]{26}/).then(() => true, () => false))
  step('script run completes', await completes(page))
  step('script run prints', await shows(page.getByRole('dialog'), 'hello from the walk', 10_000))
  await shot(session, 'script-run-done')

  await page.goto(`${base}/app/compute?tab=monitor`)
  // The runs list pages above ten rows: turn pages until the failed run shows.
  const failedRun = page.getByText('Assemble contigs').first()
  const nextPage = page.locator('#monitor-runs').getByRole('button', { name: 'Next page' })
  await page.getByRole('row').nth(1).waitFor()
  while (!(await failedRun.isVisible()) && (await nextPage.isEnabled().catch(() => false))) await nextPage.click()
  await failedRun.click()
  step('failed run shows its log', await shows(page.getByRole('dialog'), 'MemoryError', 20_000))
  await shot(session, 'failed-run')

  await page.goto(`${base}/app/compute?tab=notebooks`)
  await page.getByRole('link', { name: /drought-trial/ }).first().click()
  step('notebook attaches to its kernel', await shows(page, 'Running', 30_000))
  await session.settle()
  const editors = page.locator('.cm-content')
  const before = await editors.count()
  await page.getByRole('button', { name: 'Add cell' }).first().click()
  // Typing goes into the new cell only once its editor stands.
  await editors.nth(before).waitFor()
  await page.locator('.cm-content').last().click()
  await page.keyboard.type('6 * 7')
  await page.getByRole('button', { name: /^Run$/ }).last().click()
  step('cell answers', await shows(page, /^\s*42\s*$/, 30_000))
  await shot(session, 'notebook-cells')
  await page.getByRole('button', { name: /^Kernel/ }).click()
  await page.getByRole('button', { name: 'Stop kernel' }).click()
  step('kernel stops', await shows(page, 'Stopped', 30_000))
  await shot(session, 'notebook-stopped')

  await visit(session, '/app', 'dashboard')
  step('dashboard counts running runs', await shows(page, /\d+\s*(runs? )?in progress/, 10_000))
  await visit(session, '/app/status', 'status')
}

async function adminWalk(session) {
  for (const [path, name] of [['/app/compute?tab=monitor', 'runs'], ['/app/compute?tab=jobs', 'jobs'], ['/app', 'dashboard'], ['/app/status', 'status'], ['/app/admin?tab=compute', 'compute-settings']]) await visit(session, path, name)
  const n3 = (await (await fetch(`${base}/__sim/nodes/n3/api/v1/system/info`)).json()).node.peer_id
  await visit(session, `/app/status?node=${n3}`, 'compute-node')
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  for (const [person, walk] of [['Lena Fischer', memberWalk], ['Maria Keller', adminWalk]]) {
    const session = await signIn(browser, person)
    step(`${session.label} signs in`, session.page.url().includes('/app'))
    try {
      await walk(session)
    } catch (error) {
      await shot(session, 'stopped')
      step(`${session.label} walk went on`, false, String(error).split('\n')[0])
    }
    if (session.problems.length) console.log(`${session.label} problems:\n  ${[...new Set(session.problems)].slice(0, 20).join('\n  ')}`)
    await session.context.close()
  }
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const own = state.missed.filter((entry) => entry.key && areaOf(entry.method, `${base}/api/v1${entry.path}`) === 'compute')
console.log(`501 answers of the compute area: ${own.length}`)
for (const entry of own) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
