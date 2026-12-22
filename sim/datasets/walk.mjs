// Walks the dataset pages of the real portal against `npm run sim` in headless Chrome.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/datasets/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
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

// Any 5xx counts, except a 501 of an area that another builder simulates.
async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  const problems = []
  const session = { context, page, problems, token: '', settle: watchRequests(page) }
  // The portal keeps its realm token in memory, so the walk reads it off the API requests.
  page.on('request', (request) => {
    const header = request.headers().authorization
    if (header?.startsWith('Bearer ') && request.url().includes('/api/v1/')) session.token = header.slice(7)
  })
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    const method = response.request().method()
    const area = areaOf(method, response.url())
    if (response.status() === 501 && area !== 'datasets') return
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

async function look(session, label, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${label}-${name}.png`), fullPage: true })
}

async function visit(session, path, label, name) {
  const before = session.problems.length
  await session.page.goto(`${base}${path}`)
  await session.settle()
  await look(session, label, name)
  const found = session.problems.slice(before)
  step(`${label} opens ${name}`, found.length === 0, found.slice(0, 6).join(' | '))
}

/** The dataset ids the person reads, by title, through the session the page holds. */
async function datasets(session) {
  const response = await fetch(`${base}/api/v1/metadata?include=summary&limit=200`, { headers: { Authorization: `Bearer ${session.token}` } })
  const list = await response.json()
  return list.documents.map((entry) => ({ id: entry.document_id, path: entry.document_path, title: entry.rocrate_summary?.['@graph']?.[1]?.name ?? entry.document_path }))
}

// Create a dataset, edit it into a second version, read its history, find it and delete it.
async function lifecycle(session, label) {
  const { page } = session
  const before = session.problems.length
  const name = `Walk dataset ${label} ${Date.now()}`
  await page.goto(`${base}/app/datasets/new`)
  await page.getByLabel('Dataset name').fill(name)
  await page.getByLabel('Dataset description').fill('Made by the dataset walk.')
  // The optional fields of a new dataset wait folded.
  await page.locator('summary', { hasText: 'More fields' }).click()
  await page.getByRole('combobox', { name: 'License preset' }).click()
  await page.getByRole('option', { name: 'CC BY 4.0', exact: true }).click()
  await page.getByPlaceholder('Add a keyword').fill('walk')
  await page.getByPlaceholder('Add a keyword').press('Enter')
  await page.getByRole('button', { name: /Create dataset/ }).click()
  const created = await page.waitForURL(/\/app\/datasets\/[0-9A-Z]{26}$/).then(() => true, () => false)
  await session.settle()
  await page.getByRole('heading', { name }).first().waitFor().catch(() => undefined)
  await look(session, label, 'created')
  step(`${label} creates a dataset`, created && (await page.getByRole('heading', { name }).count()) > 0, page.url())
  const id = page.url().split('/').pop()
  await page.goto(`${base}/app/datasets/${id}/edit`)
  await page.getByLabel('Dataset description').fill('Made by the dataset walk, then edited.')
  await page.getByLabel('Version message').fill('Edit the description')
  await page.getByRole('button', { name: /^Save/ }).first().click()
  await page.waitForURL(new RegExp(`/app/datasets/${id}$`)).catch(() => undefined)
  await session.settle()
  await page.getByText('then edited.').first().waitFor().catch(() => undefined)
  step(`${label} edits the dataset`, (await page.getByText('then edited.').count()) > 0)
  await page.getByRole('tab', { name: /History/ }).click()
  await page.getByText('Edit the description').first().waitFor().catch(() => undefined)
  await look(session, label, 'history')
  step(`${label} sees the new version`, (await page.getByText('Edit the description').count()) > 0)
  await page.goto(`${base}/app/datasets?q=${encodeURIComponent(name)}`)
  await page.getByText(name).first().waitFor().catch(() => undefined)
  await look(session, label, 'search')
  step(`${label} finds the dataset`, (await page.getByText(name).count()) > 0)
  await page.goto(`${base}/app/datasets/${id}`)
  await session.settle()
  await page.getByRole('button', { name: /^More( actions)?$/ }).first().click()
  await page.getByRole('menuitem', { name: /^Delete/ }).click()
  const dialog = page.getByRole('dialog')
  const confirm = dialog.getByRole('textbox')
  if (await confirm.count()) await confirm.fill(name)
  await dialog.getByRole('button', { name: /^Delete/ }).click()
  await session.settle()
  const gone = await fetch(`${base}/api/v1/metadata/${id}`, { headers: { Authorization: `Bearer ${session.token}` } })
  step(`${label} deletes the dataset`, gone.status === 404, `status ${gone.status}`)
  const found = session.problems.slice(before)
  step(`${label} lifecycle has no errors`, found.length === 0, found.slice(0, 6).join(' | '))
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  for (const [person, label] of [['Lena Fischer', 'member'], ['Maria Keller', 'realm-admin']]) {
    const session = await signIn(browser, person)
    step(`${label} signs in`, session.page.url().includes('/app'))
    await visit(session, '/app', label, 'dashboard')
    await visit(session, '/app/datasets', label, 'datasets')
    await visit(session, '/app/profiles', label, 'profiles')
    await lifecycle(session, label).catch((error) => step(`${label} lifecycle`, false, String(error).slice(0, 300)))
    const list = await datasets(session)
    step(`${label} reads ${list.length} datasets`, list.length > 0)
    for (const entry of list) {
      const name = `dataset-${entry.title.slice(0, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
      await visit(session, `/app/datasets/${entry.id}`, label, name)
      // The member also opens the other tabs of every dataset: provenance, history and JSON-LD.
      if (label !== 'member') continue
      for (const tab of ['provenance', 'history', 'jsonld']) await visit(session, `/app/datasets/${entry.id}?tab=${tab}`, label, `${name}-${tab}`)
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
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
