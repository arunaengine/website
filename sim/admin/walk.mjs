// Walks the admin, settings, vault, assistant and share link pages as three people and a visitor.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/admin/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const OWN = new Set(['admin', 'shares', 'federation', 'devices', 'vault', 'assistant'])
const ADMIN_TABS = ['realm', 'groups', 'compute', 'assistant', 'jobs', 'placement', 'data-placement', 'policies', 'federation', 'portal-features']
const SETTINGS_TABS = ['profile', 'access', 'devices', 'links', 'assistant', 'keys']
const ADMIN_PAGES = ['/app/admin/users', '/app/admin/onboarding', '/app/admin/quarantine']
const results = []
await fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action: 'reset' }), redirect: 'manual' })
const world = await (await fetch(`${base}/__sim/state.json`)).json()
// The walk checks the portal without an assistant provider: the example assistant is off while it runs.
const flip = () => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action: 'assistant' }), redirect: 'manual' })
if (world.scenario.scriptedAssistant) await flip()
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

function watch(page) {
  const problems = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    const method = response.request().method()
    const area = areaOf(method, response.url())
    if (response.status() === 501 && !OWN.has(area)) return
    if (response.status() >= 500 && response.status() !== 502) problems.push(`${response.status()} ${method} ${response.url().replace(base, '')} (${area})`)
  })
  return problems
}

async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, acceptDownloads: true })
  const page = await context.newPage()
  const settle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = watch(page)
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await settle()
  return { context, page, problems, settle }
}

async function shot(session, label, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${label}-${name.replace(/[^a-z0-9]+/gi, '-')}.png`), fullPage: true })
}

async function visit(session, path, label) {
  const before = session.problems.length
  await session.page.goto(`${base}${path}`)
  await session.settle()
  await shot(session, label, path)
  const found = session.problems.slice(before)
  step(`${label} opens ${path}`, found.length === 0, found.slice(0, 6).join(' | '))
}

// Without a provider the corner button stays hidden; the assistant page shows its state.
async function openAssistant(session, label) {
  const { page } = session
  const before = session.problems.length
  await page.goto(`${base}/app`)
  await session.settle()
  const launcher = await page.locator('button[data-assistant-layer]').count()
  await visit(session, '/app/assistant', label)
  const found = session.problems.slice(before)
  step(`${label} sees no assistant button without a provider`, launcher === 0 && found.length === 0, found.slice(0, 6).join(' | '))
}

// Creates the vault with a made-up passphrase; it stays open over a reload until the person locks it.
async function createVault(session, label) {
  const { page } = session
  const before = session.problems.length
  await page.goto(`${base}/app/settings?tab=keys`)
  await session.settle()
  const passphrase = `walk-example-${Date.now()}`
  const fields = page.locator('input[type=password]')
  await fields.nth(0).fill(passphrase)
  await fields.nth(1).fill(passphrase)
  await page.getByRole('button', { name: /^Create vault$/ }).click()
  const unlocked = await page.getByText('Unlocked').first().waitFor().then(() => true, () => false)
  await shot(session, label, 'vault-created')
  await page.reload()
  const kept = await page.getByText('Unlocked').first().waitFor().then(() => true, () => false)
  await page.getByRole('button', { name: 'Lock', exact: true }).click()
  const locked = await page.getByText('Locked', { exact: true }).first().waitFor().then(() => true, () => false)
  await shot(session, label, 'vault-locked')
  const found = session.problems.slice(before)
  step(`${label} creates a vault, finds it open after a reload and locks it`, unlocked && kept && locked && found.length === 0, found.slice(0, 6).join(' | '))
}

// Creates a link to a bucket on the Data page, then opens it in a browser that is not signed in.
async function shareRoundTrip(browser, session, bucket, label) {
  const { page } = session
  await page.goto(`${base}/app/buckets/${bucket}`)
  await session.settle()
  await page.getByRole('button', { name: 'Share bucket' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /^Create link$/ }).click()
  const field = page.locator('#share-link-url')
  const made = await field.waitFor().then(() => true, () => false)
  const url = made ? await field.inputValue() : ''
  await shot(session, label, 'share-created')
  step(`${label} creates a share link for ${bucket}`, made && url.includes('/s/'), url ? '' : 'no link shown')
  await page.getByRole('dialog').getByRole('button', { name: /^Done$/ }).click()
  if (!url) return
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } })
  const visitor = { context, page: await context.newPage(), problems: [] }
  visitor.problems = watch(visitor.page)
  const visitorSettle = watchRequests(visitor.page)
  await visitor.page.goto(url)
  const listed = await visitor.page.getByRole('heading', { name: bucket }).waitFor().then(() => true, () => false)
  await visitorSettle()
  await shot(visitor, 'visitor', 'share-visit')
  step('a signed-out visitor opens the link', listed && visitor.problems.length === 0, visitor.problems.slice(0, 6).join(' | '))
  await context.close()
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  for (const [person, label] of [['Lena Fischer', 'member'], ['Jonas Weber', 'group-admin'], ['Maria Keller', 'realm-admin']]) {
    const session = await signIn(browser, person)
    step(`${label} signs in`, session.page.url().includes('/app'))
    for (const tab of SETTINGS_TABS) await visit(session, `/app/settings?tab=${tab}`, label)
    await openAssistant(session, label)
    if (label === 'member') {
      const bucket = world.buckets.find((entry) => entry.name.startsWith('plant-genomics-') && entry.node === 'n1')
      if (bucket) await shareRoundTrip(browser, session, bucket.name, label)
      await createVault(session, label)
    }
    if (label !== 'member') for (const tab of ADMIN_TABS) await visit(session, `/app/admin?tab=${tab}`, label)
    if (label === 'realm-admin') for (const path of ADMIN_PAGES) await visit(session, path, label)
    await session.context.close()
  }
} finally {
  await browser.close()
  if (world.scenario.scriptedAssistant) await flip()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const own = state.missed.filter((entry) => OWN.has(entry.key ? areaOf(entry.method, `${base}/api/v1${entry.path}`) : ''))
console.log(`501 answers: ${state.missed.length} distinct calls, ${own.length} in the six areas`)
for (const entry of state.missed) console.log(`  ${entry.count}x ${entry.method} ${entry.path}, ${entry.key ? areaOf(entry.method, `${base}/api/v1${entry.path}`) : 'not in the route table'}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
