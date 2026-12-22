// Walks the Status page: a node's details, a promotion through each outcome, an offline node and
// what a group admin and a member see. Usage: CHROME=/usr/bin/google-chrome-stable node
// sim/status/walk.mjs http://127.0.0.1:<port> [shots folder] [light|dark] [width] [height]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = '', scheme = 'light', width = '1440', height = '1200'] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []

const sim = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action, value }), redirect: 'manual' })
await sim('reset')
await sim('offline', '')
const world = await (await fetch(`${base}/__sim/state.json`)).json()
if (world.scenario.scriptedAssistant) await sim('assistant')
const realm = await (await fetch(`${base}/api/v1/system/realm`)).json()
const owner = realm.nodes.filter((node) => node.kind === 'management').map((node) => node.node_id).sort()[0]
// Two server nodes the realm would take: one walks the waiting promotion, the other the refusals.
const [waiting, refused] = realm.nodes.filter((node) => node.kind === 'server' && node.node_id > owner)
const slugOf = (node) => new URL(node.info.urls.api).pathname.split('/')[3]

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
    // A lost promotion answer is a 502 and a refused one a 503 by design; an offline node drops.
    if (response.url().includes('/promote')) return
    if (response.status() === 501 || response.status() >= 500) problems.push(`${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`)
  })
  return problems
}

async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: Number(width), height: Number(height) }, colorScheme: scheme })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base })
  const page = await context.newPage()
  const settle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = watch(page)
  await page.goto(`${base}/`)
  await page.evaluate((dark) => localStorage.setItem('aruna.theme', dark ? 'dark' : 'light'), scheme === 'dark')
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await settle()
  return { context, page, problems, settle }
}

// An open dialog is drawn over the window, so only a page without one is taken in full length.
async function shot(session, label, name) {
  const full = !(await session.page.getByRole('dialog').count())
  if (shots) await session.page.screenshot({ path: resolve(shots, `${label}-${name}-${scheme}-${width}.png`), fullPage: full })
}

async function openStatus(session) {
  await session.page.goto(`${base}/app/status`)
  await session.page.getByRole('heading', { name: 'Nodes' }).waitFor()
  await session.settle()
}

const card = (session, node) => session.page.locator('li', { has: session.page.getByRole('link', { name: node.display_name, exact: true }) })
const dialog = (session) => session.page.getByRole('dialog').last()
const seen = (locator, text) => locator.getByText(text).first().waitFor({ timeout: 25_000 }).then(() => true, () => false)
const offers = async (session, label) => (await dialog(session).getByRole('button', { name: label, exact: true }).count()) > 0

async function openNode(session, node) {
  await card(session, node).getByRole('button', { name: /Details/ }).click()
  await dialog(session).getByRole('heading', { name: node.display_name }).waitFor()
  await session.settle()
}

async function closeNode(session) {
  await dialog(session).getByRole('button', { name: 'Close' }).first().click()
  await session.page.getByRole('dialog').waitFor({ state: 'detached' })
}

async function promote(session, node) {
  await dialog(session).getByRole('button', { name: 'Promote to management node' }).click()
  const confirm = session.page.getByRole('dialog', { name: `Promote ${node.display_name}` })
  await confirm.getByLabel(/Type .* to confirm/).fill(node.display_name)
  await shot(session, 'realm-admin', 'confirm')
  await confirm.getByRole('button', { name: 'Promote', exact: true }).click()
}

async function realmAdmin(browser) {
  const session = await signIn(browser, 'Maria Keller')
  const { page } = session
  const label = 'realm-admin'
  await openStatus(session)
  await shot(session, label, 'status')
  step(`${label} sees a card per node`, (await card(session, waiting).count()) === 1 && (await card(session, refused).count()) === 1)

  await openNode(session, waiting)
  await dialog(session).getByText('For developers').click()
  const copy = dialog(session).getByRole('button', { name: 'Copy the REST address' }).first()
  await copy.click()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  step(`${label} copies a node's REST address`, copied === waiting.info.urls.api.replace(/\/+$/, ''), copied)
  await dialog(session).getByText('For developers').click()

  await sim('promotion', 'waiting')
  await promote(session, waiting)
  const notYet = await seen(dialog(session), 'Do not restart yet.')
  await shot(session, label, 'waiting')
  step(`${label} promotes ${waiting.display_name} and reads "Do not restart yet"`, notYet && (await offers(session, 'Check again')))
  await closeNode(session)
  await page.reload()
  await session.settle()
  step(`${label} still sees the waiting promotion on the card after a reload`, await seen(card(session, waiting), 'Promoted, not ready to restart'))

  await openNode(session, waiting)
  step(`${label} reads it in the dialog again`, await seen(dialog(session), 'Do not restart yet.'))
  await dialog(session).getByRole('button', { name: 'Check again' }).click()
  const ready = await seen(dialog(session), 'Ready to restart.')
  await shot(session, label, 'ready')
  step(`${label} checks again until the node may restart`, ready && (await seen(dialog(session), 'outside the portal')))
  await closeNode(session)

  await openNode(session, refused)
  await sim('promotion', 'refused')
  await promote(session, refused)
  const notPromoted = await seen(dialog(session), `${refused.display_name} did not take the realm key`)
  await shot(session, label, 'refused')
  step(`${label} reads a refused promotion with its reason`, notPromoted && (await offers(session, 'Try again')))
  await sim('promotion', 'deletion')
  await dialog(session).getByRole('button', { name: 'Try again' }).click()
  step(`${label} reads a refusal while a group deletion is pending`, await seen(dialog(session), 'A group deletion is still pending.'))

  await sim('promotion', 'lost')
  await dialog(session).getByRole('button', { name: 'Try again' }).click()
  const lost = await seen(dialog(session), 'The answer was lost')
  await shot(session, label, 'lost')
  step(`${label} reads a lost answer with "Repeat the promotion"`, lost && (await offers(session, 'Repeat the promotion')))
  await closeNode(session)
  await page.reload()
  await session.settle()
  step(`${label} still sees the lost answer on the card after a reload`, await seen(card(session, refused), 'promotion answer lost'))

  await sim('offline', slugOf(refused))
  await page.reload()
  await session.settle()
  // The card does not know of an outage; the node's details, which check its address, say offline.
  const unconfirmed = await seen(card(session, refused), 'Not confirmed')
  await openNode(session, refused)
  const offline = unconfirmed && (await seen(dialog(session), 'The node is offline'))
  const lastSeen = await seen(dialog(session), 'Last seen')
  await shot(session, label, 'offline')
  const nothing = !(await offers(session, 'Repeat the promotion')) && !(await offers(session, 'Promote to management node'))
  step(`${label} sees ${refused.display_name} offline with its last seen time and no promotion`, offline && lastSeen && nothing)
  await closeNode(session)
  return session
}

async function reader(browser, person, label) {
  const session = await signIn(browser, person)
  await openStatus(session)
  await openNode(session, waiting)
  const words = await seen(dialog(session), 'Promotion in progress.')
  await shot(session, label, 'promotion')
  const none = !(await offers(session, 'Check again')) && !(await offers(session, 'Promote to management node'))
  await closeNode(session)
  await openNode(session, refused)
  const plain = !(await offers(session, 'Repeat the promotion')) && !(await offers(session, 'Promote to management node'))
  await closeNode(session)
  step(`${label} reads the promotion in plain words and is offered nothing`, words && none && plain)
  const found = session.problems
  step(`${label} sees no errors`, found.length === 0, found.slice(0, 6).join(' | '))
  await session.context.close()
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  const admin = await realmAdmin(browser)
  await reader(browser, 'Jonas Weber', 'group-admin')
  await reader(browser, 'Lena Fischer', 'member')
  await sim('offline', '')
  await sim('restart', slugOf(waiting))
  await admin.page.reload()
  await admin.settle()
  const restarted = await seen(card(admin, waiting), 'Management node')
  const clear = (await card(admin, waiting).getByText('Promoted').count()) === 0
  step('realm-admin sees the restarted node as a management node', restarted && clear)
  step('realm-admin sees no errors', admin.problems.length === 0, admin.problems.slice(0, 6).join(' | '))
  await admin.context.close()
} finally {
  await browser.close()
  if (world.scenario.scriptedAssistant) await sim('assistant')
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const mine = state.missed.filter((entry) => /^\/system\/(realm|info|usage)/.test(entry.path))
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
console.log(`501 answers: ${state.missed.length} distinct calls, ${mine.length} of the Status page`)
for (const entry of state.missed) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
process.exitCode = results.every((entry) => entry.ok) && !state.misdirected.length && !mine.length ? 0 : 1
