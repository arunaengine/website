// Walks the real portal against `npm run sim` in headless Chrome and reports errors and 501 answers.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const require = createRequire(new URL('../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const PAGES = ['/app', '/app/groups', '/app/buckets', '/app/status', '/app/settings']
// A 501 from an area outside these is expected until that area is simulated; it is listed, not failed.
const AREAS = new Set(['realm', 'account', 'groups', 'notifications', 'search', 'data'])
const results = []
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, acceptDownloads: true })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  const problems = []
  // The browser logs every refused request as a console error; the responses are judged below instead.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    const method = response.request().method()
    if (response.status() === 501 && !AREAS.has(areaOf(method, response.url()))) return
    if (response.status() >= 500) problems.push(`${response.status()} ${method} ${response.url().replace(base, '')}`)
  })
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  // The notification stream stays open, so the page never goes network idle.
  await page.waitForTimeout(1500)
  return { context, page, problems }
}

async function visit(session, path, label) {
  const before = session.problems.length
  await session.page.goto(`${base}${path}`)
  await session.page.waitForTimeout(2000)
  if (shots) await session.page.screenshot({ path: resolve(shots, `${label}${path.replace(/[^a-z0-9]+/gi, '-')}.png`) })
  const found = session.problems.slice(before)
  step(`${label} opens ${path}`, found.length === 0, found.slice(0, 6).join(' | '))
}

// Upload, download, rename and delete one file through the Data page and the node's S3 endpoint.
async function fileRoundTrip(session, bucket) {
  const { page } = session
  const name = `walk-${Date.now()}.txt`
  const renamed = name.replace('walk-', 'walk-renamed-')
  const text = `Written by the walk at ${new Date().toISOString()}.\n`
  await page.goto(`${base}/app/buckets/${bucket}`)
  await page.waitForTimeout(2000)
  await page.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
  const row = page.getByRole('row', { name: new RegExp(name) })
  step(`upload ${name} to ${bucket}`, await row.waitFor().then(() => true, () => false))
  // The transfers panel opens in the corner over the last rows; a person folds it away.
  const transfers = page.getByRole('status', { name: 'File transfers' }).locator('button[aria-expanded="true"]')
  if (await transfers.count()) await transfers.first().click()
  const [download] = await Promise.all([page.waitForEvent('download'), row.getByRole('button', { name: /Download/ }).click()])
  const chunks = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk)
  step('download gives the same bytes', Buffer.concat(chunks).toString() === text)
  await row.getByRole('button').last().click()
  await page.getByRole('menuitem', { name: /Rename/ }).click()
  await page.getByRole('dialog').locator('input').fill(renamed)
  await page.getByRole('dialog').getByRole('button', { name: /^Rename$/ }).click()
  const moved = page.getByRole('row', { name: new RegExp(renamed) })
  step('rename shows the new name', await moved.waitFor().then(() => true, () => false))
  step('rename removes the old name', await row.waitFor({ state: 'detached' }).then(() => true, () => false))
  await moved.getByRole('button').last().click()
  await page.getByRole('menuitem', { name: /^Delete$/ }).click()
  const confirm = page.getByRole('dialog').getByRole('button', { name: /^Delete/ })
  if (await confirm.count()) await confirm.click()
  step('delete removes the file', await moved.waitFor({ state: 'detached' }).then(() => true, () => false))
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  for (const [person, label] of [['Lena Fischer', 'member'], ['Maria Keller', 'realm-admin']]) {
    const session = await signIn(browser, person)
    step(`${label} signs in`, session.page.url().includes('/app'))
    for (const path of PAGES) await visit(session, path, label)
    if (label === 'member') {
      const plant = world.buckets.filter((bucket) => bucket.name.startsWith('plant-genomics-'))
      for (const node of ['n1', 'n2']) {
        const bucket = plant.find((entry) => entry.node === node)
        if (bucket) await fileRoundTrip(session, bucket.name)
      }
    }
    await session.context.close()
  }
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()

console.log(`501 answers: ${state.missed.length} distinct calls`)
for (const entry of state.missed) console.log(`  ${entry.count}x ${entry.method} ${entry.path}, ${entry.key ? areaOf(entry.method, `${base}/api/v1${entry.path}`) : 'not in the route table'}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
