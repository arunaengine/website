// Walks the plugin screens of the real portal against `npm run sim` in headless Chrome: the realm
// registry and publishing, a group's installs with their changes, the review of an update, runs by
// hand and retried, a secret slot without a fitting secret, removal, plugins off and a member's view.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/plugins/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
// The walk starts from the seeded plugins and installs, whatever ran before it.
await fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action: 'reset' }), redirect: 'manual' })

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person, { theme = 'light', width = 1440, height = 1200 } = {}) {
  const context = await browser.newContext({ viewport: { width, height } })
  await context.addInitScript((mode) => window.localStorage.setItem('aruna.theme', mode), theme)
  const page = await context.newPage()
  const idle = watchRequests(page)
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
  await idle()
  return { context, page, problems, idle }
}

async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${name}.png`), fullPage: true })
}

async function visit(session, path, name) {
  const before = session.problems.length
  await session.page.goto(`${base}${path}`)
  await session.idle()
  await shot(session, name)
  const found = session.problems.slice(before)
  step(`${name} opens without errors`, found.length === 0, found.slice(0, 6).join(' | '))
}

async function attempt(name, part) {
  try {
    await part()
  } catch (error) {
    step(name, false, String(error.message ?? error).split('\n')[0].slice(0, 200))
  }
}

async function tokenOf(session) {
  const seen = session.page.waitForRequest((request) => Boolean(request.headers().authorization), { timeout: 20_000 })
  await session.page.goto(`${base}/app/groups`)
  return (await seen).headers().authorization
}

async function api(token, path, init = {}) {
  const response = await fetch(`${base}/api/v1${path}`, { ...init, headers: { Authorization: token, 'Content-Type': 'application/json', ...(init.headers ?? {}) } })
  const text = await response.text()
  return text ? JSON.parse(text) : null
}

const dialog = (page) => page.getByRole('dialog').last()
const notice = (page, text) => page.locator('[data-say]').filter({ hasText: text })

/** Opens the "..." menu of an installed plugin's row and picks an action. */
async function rowAction(session, plugin, label) {
  await session.page.locator(`tr[data-install="${plugin}"]`).getByRole('button', { name: /^Actions for/ }).click()
  await session.page.getByRole('menuitem', { name: label }).click()
  await session.idle()
}

/** An example artifact: the wasm magic, then the manifest the simulated node reads. */
function artifact(manifest) {
  return Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d]), Buffer.from(JSON.stringify(manifest))])
}

async function registry(session) {
  const { page, idle } = session
  await visit(session, '/app/admin?tab=plugins', 'admin-registry')
  step('realm admin sees the published plugins', await page.locator('tr[data-plugin="dataset-announcer"]').isVisible())
  const bytes = artifact({ name: 'orcid-sync', version: '1.2.0', title: 'Sync ORCID works', triggers: ['timer', 'manual'], writes: true, connections: [{ name: 'orcid', url: 'https://pub.orcid.org/v3.0/', methods: ['GET'] }], settings: { every_hours: { kind: 'integer', default: 24 } }, manual: {}, secrets: [] })
  for (const [round, expected] of [[1, /Published orcid-sync 1\.2\.0/], [2, /already published with these bytes/]]) {
    await page.getByRole('button', { name: 'Publish a version' }).first().click()
    await dialog(page).locator('[data-plugin-file]').setInputFiles({ name: 'orcid-sync-1.2.0.wasm', mimeType: 'application/wasm', buffer: bytes })
    await dialog(page).getByRole('button', { name: /^Publish$/ }).click()
    await idle()
    step(`publishing the same file ${round === 1 ? 'once' : 'again'} answers as done`, await notice(page, expected).isVisible())
  }
  const latest = await page.locator('tr[data-plugin="orcid-sync"] td').nth(2).innerText()
  step('the registry lists the new version as the latest', latest.trim() === '1.2.0', latest)
  await page.getByRole('button', { name: 'Publish a version' }).first().click()
  await dialog(page).locator('[data-plugin-file]').setInputFiles({ name: 'notes.wasm', mimeType: 'application/wasm', buffer: Buffer.from('not a plugin') })
  await dialog(page).getByRole('button', { name: /^Publish$/ }).click()
  await idle()
  step('a file that is no plugin is refused in plain words', await dialog(page).getByText('This file is not a plugin').isVisible())
  await shot(session, 'admin-publish-refused')
  await page.keyboard.press('Escape')
  await page.locator('tr[data-plugin="orcid-sync"]').getByRole('button', { name: 'Sync ORCID works', exact: true }).click()
  await idle()
  step('the versions dialog lists every version and says what the registry does not send', (await dialog(page).locator('tbody tr').count()) === 3 && (await dialog(page).getByText('The registry does not send what a version declares').isVisible()))
  await shot(session, 'admin-versions')
  await page.keyboard.press('Escape')
}

async function install(session, plant) {
  const { page, idle } = session
  await visit(session, `/app/groups/${plant}?tab=plugins`, 'group-installed')
  step('the group admin sees three installs with their states', (await page.locator('tr[data-install]').count()) === 3 && (await page.getByText('Waiting for approval').first().isVisible()))
  await page.getByRole('button', { name: 'Published plugins' }).click()
  await idle()
  await page.locator('tr[data-plugin="chat-notify"]').getByRole('button', { name: 'Notify a chat channel', exact: true }).click()
  await idle()
  step('the versions dialog shows what the node needs before its check', await dialog(page).getByText(/needs a value for Channel/).isVisible())
  await shot(session, 'group-versions')
  await dialog(page).getByRole('button', { name: 'Install in Plant genomics' }).click()
  await idle()
  const form = dialog(page)
  step('the install asks for the setting the node names, without an error before any input', await form.locator('[data-setting="channel"]').isVisible() && (await form.locator('[data-problem]').count()) === 0)
  await form.locator('[data-setting="channel"]').fill('#plant-data')
  await form.getByRole('button', { name: /^Check$/ }).click()
  await idle()
  step('Check shows what it may do', await form.getByText('What it may do', { exact: true }).isVisible() && await form.getByText('Chat hook uses chat-hook').isVisible())
  await form.locator('[data-right="read"]').fill('/admin/**')
  await form.getByRole('button', { name: /^Check$/ }).click()
  await idle()
  step('a right outside the group is refused before it is sent', await form.locator('[data-problem]').filter({ hasText: 'Enter a folder under /meta/ or /data/' }).isVisible())
  await form.locator('[data-right="read"]').fill('/meta/**')
  await form.getByRole('button', { name: /^Check$/ }).click()
  await idle()
  step('a narrowed right shows in the check', await form.getByText('All metadata').isVisible())
  await shot(session, 'group-install-checked')
  await form.getByRole('button', { name: /^Install$/ }).click()
  await idle()
  step('the install answers with its node', await notice(page, /Installed Notify a chat channel 1\.2\.0\. It runs on/).isVisible())
  step('the new install is listed', await page.locator('tr[data-install="chat-notify"]').isVisible())
}

async function manage(session) {
  const { page, idle } = session
  await rowAction(session, 'chat-notify', 'Change settings')
  await dialog(page).locator('[data-setting="channel"]').fill('#plant-news')
  await dialog(page).getByRole('button', { name: /^Save$/ }).click()
  await idle()
  step('settings are saved as the same version', await notice(page, 'Saved the settings of Notify a chat channel.').isVisible())
  await rowAction(session, 'chat-notify', 'Change rights')
  await dialog(page).locator('[data-right="read"]').fill('/meta/datasets/**')
  await dialog(page).getByRole('button', { name: /^Save$/ }).click()
  await idle()
  step('a right is narrowed', await notice(page, 'Saved the rights of Notify a chat channel.').isVisible())
  await rowAction(session, 'chat-notify', 'Pause')
  step('pause keeps account and rights', await notice(page, /Paused Notify a chat channel/).isVisible() && await page.locator('tr[data-install="chat-notify"]').getByText('Paused').first().isVisible())
  await rowAction(session, 'chat-notify', 'Resume')
  step('resume does not replay events', await notice(page, /Resumed Notify a chat channel\. Events from the pause are not replayed/).isVisible())
}

async function update(session) {
  const { page, idle } = session
  await rowAction(session, 'dataset-announcer', 'Update to 0.2.0')
  const form = dialog(page)
  step('the update names the new right and waits for approval', await form.getByText('Version 0.2.0 asks for more rights').isVisible() && await form.getByText(/New: write in Plant genomics/).isVisible())
  await shot(session, 'group-update')
  await form.getByRole('button', { name: /^Update$/ }).click()
  await idle()
  step('the updated install waits for approval', await notice(page, /It waits for the approval of 1 new right/).isVisible())
}

async function member(browser, plant) {
  const session = await signIn(browser, 'Lena Fischer', { theme: 'dark' })
  const { page, idle } = session
  await visit(session, `/app/groups/${plant}?tab=plugins`, 'member-plugins')
  step('a member is told that only group admins see installs', await page.getByText('Only group admins see the plugins of a group').isVisible())
  await page.getByRole('button', { name: 'Published plugins' }).click()
  await idle()
  step('a member reads the published plugins', await page.locator('tr[data-plugin="chat-notify"]').isVisible())
  await page.locator('tr[data-plugin="chat-notify"]').getByRole('button', { name: /^Actions for/ }).click()
  step('a member is offered no install', (await page.getByRole('menuitem', { name: /Install/ }).count()) === 0)
  await page.keyboard.press('Escape')
  await shot(session, 'member-published')
  await session.context.close()
}

async function review(session) {
  const { page, idle } = session
  await rowAction(session, 'dataset-announcer', 'Review the update')
  const form = dialog(page)
  step('the review names what changes from the earlier version', await form.getByText('What changes from version 0.1.0').isVisible() && await form.getByText('Asked by').isVisible())
  step('the review says Reject takes no note', await form.getByText('The node keeps no note with a rejection.').isVisible())
  await shot(session, 'group-review')
  await form.getByRole('button', { name: /^Approve$/ }).click()
  await idle()
  step('approving lets it run again', await notice(page, 'Approved Announce new datasets. It runs again.').isVisible())
  await rowAction(session, 'fastq-qc', 'Review the update')
  await dialog(page).getByRole('button', { name: /^Reject$/ }).click()
  await idle()
  step('rejecting moves it back', await notice(page, /Rejected Check FASTQ quality\. It stays on version 0\.3\.0/).isVisible())
}

async function runs(session, token, plant) {
  const { page, idle } = session
  await rowAction(session, 'dataset-announcer', 'Run now')
  await dialog(page).getByRole('button', { name: /^Run$/ }).click()
  await idle()
  step('a run by hand asks for the field the node names', await dialog(page).locator('[data-input="dataset"]').isVisible())
  await dialog(page).locator('[data-input="dataset"]').fill('01JD3XQ7M2V8K4R6T9B1N5H0PC')
  await dialog(page).getByRole('button', { name: /^Run$/ }).click()
  await idle()
  step('the run is queued', await notice(page, /Queued a run of Announce new datasets/).isVisible())
  const installs = await api(token, `/plugin-installs?group=${plant}`)
  const announcer = installs.installs.find((entry) => entry.plugin === 'dataset-announcer')
  let latest = null
  for (let tries = 0; tries < 60; tries++) {
    const list = await api(token, `/plugin-installs/${announcer.id}/runs`)
    latest = list.runs.filter((run) => run.trigger === 'manual').at(-1)
    if (latest?.state === 'succeeded') break
    await idle(2000)
  }
  await page.locator('tr[data-install="dataset-announcer"]').getByRole('button', { name: 'Announce new datasets', exact: true }).click()
  await idle()
  await dialog(page).getByRole('tab', { name: /Runs/ }).click()
  await idle()
  await page.locator(`tr[data-run="${latest.id}"]`).getByRole('button').first().click()
  await idle()
  step('the outcome of the run is read', await dialog(page).getByText('Completed').first().isVisible() && await dialog(page).getByText('posted the dataset to the catalog').isVisible())
  await shot(session, 'group-run')
  await page.keyboard.press('Escape')
  await idle()
  await dialog(page).getByRole('button', { name: /^Failed/ }).click()
  await dialog(page).getByRole('button', { name: 'Retry' }).first().click()
  await idle()
  step('a failed run is queued again', await dialog(page).getByText('Queued the run again').isVisible())
  await shot(session, 'group-runs-retried')
  await dialog(page).getByRole('tab', { name: /Delivery/ }).click()
  await idle()
  step('event delivery names what was not delivered', await dialog(page).getByText('The queue was full').isVisible())
  await page.keyboard.press('Escape')
  await idle()
}

async function secretBlock(session) {
  const { page, idle } = session
  await page.getByRole('button', { name: 'Install a plugin' }).click()
  await idle()
  const form = dialog(page)
  await form.getByRole('combobox', { name: 'Plugin' }).click()
  await page.getByRole('option', { name: 'Mirror to Zenodo' }).click()
  await idle()
  step('a slot without a fitting secret blocks the install with its line', await form.getByText(/Plant genomics has no secret (for this|named zenodo-token) yet/).isVisible() && (await form.getByRole('button', { name: /^Install$/ }).count()) === 0)
  await shot(session, 'group-secret-missing')
  await page.keyboard.press('Escape')
  await idle()
}

async function removal(session) {
  const { page, idle } = session
  await rowAction(session, 'orcid-sync', 'Remove')
  await page.getByRole('dialog').getByRole('button', { name: /^Remove$/ }).click()
  await idle()
  step('a removed install leaves the list', await notice(page, 'Removed Sync ORCID works.').isVisible() && (await page.locator('tr[data-install="orcid-sync"]').count()) === 0)
}

async function featureOff(session, admin, plant) {
  const { page } = session
  await api(admin, '/system/realm/features', { method: 'PUT', body: JSON.stringify({ features: { plugins: { mode: 'scoped', default: true, groups: { [plant]: false } } } }) })
  await page.reload()
  await visit(session, `/app/groups/${plant}?tab=plugins`, 'group-plugins-off')
  step('with plugins off for the group nothing is offered', await page.getByText('Plugins are off for Plant genomics').isVisible() && (await page.getByRole('button', { name: 'Install a plugin' }).count()) === 0)
  await api(admin, '/system/realm/features', { method: 'PUT', body: JSON.stringify({ features: {} }) })
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  const maria = await signIn(browser, 'Maria Keller', { theme: 'light' })
  const admin = await tokenOf(maria)
  const plant = (await api(admin, '/access/groups')).groups?.find((entry) => entry.display_name === 'Plant genomics')?.group_id
  await attempt('realm admin uses the registry', () => registry(maria))
  const jonas = await signIn(browser, 'Jonas Weber', { theme: 'light', width: 1280, height: 800 })
  const token = await tokenOf(jonas)
  await attempt('group admin installs a plugin', () => install(jonas, plant))
  await attempt('group admin manages it', () => manage(jonas))
  await attempt('group admin updates one that asks for more', () => update(jonas))
  await attempt('member looks', () => member(browser, plant))
  await attempt('group admin reviews updates', () => review(jonas))
  await attempt('group admin runs by hand and retries', () => runs(jonas, token, plant))
  await attempt('a missing secret blocks an install', () => secretBlock(jonas))
  await attempt('group admin removes a plugin', () => removal(jonas))
  await attempt('plugins off for the group', () => featureOff(jonas, admin, plant))
  await jonas.context.close()
  await maria.context.close()
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const ours = state.missed.filter((entry) => /^\/(plugins|plugin-installs)|\/secrets$/.test(entry.path))
console.log(`Unanswered routes of this part: ${ours.length}`)
for (const entry of ours) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
