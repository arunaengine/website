// Walks the launch page, Run again, the runs list and the tool catalog of the real portal against
// `npm run sim` in headless Chrome, for a member, a group admin and a realm admin.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/launch/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
// The walk expects the seeded workflows and runs: other walks add versions and runs to them.
await fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action: 'reset' }), redirect: 'manual' })

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person, { theme = 'dark', width = 1440, height = 1200 } = {}) {
  const context = await browser.newContext({ viewport: { width, height } })
  // Every address outside the simulated node is answered here, so the browser never leaves the machine.
  await context.route((url) => !url.href.startsWith(base), (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>An address outside the simulated node.</p>' }))
  await context.addInitScript((mode) => window.localStorage.setItem('aruna.theme', mode), theme)
  const page = await context.newPage()
  const idle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
    if (/requires a `DialogTitle`|Missing `Description`/.test(message.text())) problems.push(`dialog: ${message.text().slice(0, 120)}`)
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

/** The realm token the page sends, to look up ids the way the page does. */
async function tokenOf(session) {
  const seen = session.page.waitForRequest((request) => Boolean(request.headers().authorization), { timeout: 20_000 })
  await session.page.goto(`${base}/app/compute?tab=workflows`)
  return (await seen).headers().authorization
}

async function api(token, path, node = 'n1') {
  const prefix = node === 'n1' ? '/api/v1' : `/__sim/nodes/${node}/api/v1`
  return (await fetch(`${base}${prefix}${path}`, { headers: { Authorization: token } })).json()
}

/** The options of a radix Select, read by opening it; Escape closes it again. */
async function optionsOf(page, select) {
  await select.click()
  const names = await page.getByRole('option').allInnerTexts()
  await page.keyboard.press('Escape')
  return names.map((name) => name.trim())
}
async function choose(page, select, name) {
  await select.click()
  await page.getByRole('option', { name, exact: true }).click()
}

// The groups of a workflow's settings are folded; a person opens the one they want to change.
async function openSettings(page) {
  const closed = page.locator('[data-settings] details:not([open]) > summary')
  while (await closed.count()) await closed.first().click()
}

const text = async (locator) => ((await locator.count()) ? (await locator.first().innerText()).replace(/\s+/g, ' ').trim() : '')

async function launchPage(session, label, workflows) {
  const { page } = session
  const rnaseq = workflows.find((entry) => entry.name === 'RNA-seq counts')
  await visit(session, `/app/compute/workflows/${rnaseq.workflow_id}/run`, `${label}-launch`)
  const about = await text(page.locator('[data-about]'))
  step(`${label} sees what the workflow is and its newest version`, about.includes('Version 2 (latest)') && (await text(page.locator('main'))).includes('Nextflow'), about.slice(0, 120))
  await openSettings(page)
  const settings = await text(page.locator('[data-settings]'))
  step(`${label} sees the settings apart from the inputs`, settings.includes('Strandedness'), settings.slice(0, 120))
  const earlier = page.getByRole('combobox', { name: /settings of an earlier run/i })
  const options = await optionsOf(page, earlier)
  step(`${label} is offered the settings of earlier runs`, options.length > 1, `${options.length - 1} runs`)
  if (options.length > 1) {
    await choose(page, earlier, options[1])
    await session.idle()
    step(`${label} fills the settings of an earlier run`, (await text(page.locator('[data-carry]'))).startsWith('Settings of the run of'))
  }
  await openSettings(page)
  await choose(page, page.getByRole('combobox', { name: 'Strandedness' }), 'forward')
  await choose(page, page.getByRole('combobox', { name: 'Version' }), 'Version 1')
  await session.idle()
  await page.locator('[data-about]').getByText('Version 1').first().waitFor()
  await shot(session, `${label}-launch-version-1`)
  step(`${label} changes the version and the settings that version lacks are named`, !(await text(page.locator('[data-settings]'))).includes('Strandedness') && (await text(page.locator('[data-version-note], [data-lost]'))).includes('Strandedness'))
  step(`${label} sees no scheduler words`, !(await page.locator('main').innerText()).match(/Auto locality|Pin to a node|Compute to data/))
  if (label === 'member') await sheetReads(session, label)
}

// A sample sheet input takes every FASTQ file of a folder at once, and the sheet opens from them.
async function sheetReads(session, label) {
  const { page } = session
  await page.locator('main button', { hasText: 'Browse data' }).first().click()
  const browse = page.getByRole('dialog')
  await browse.getByRole('button', { name: /plant-genomics-raw/ }).first().click()
  await session.idle()
  await browse.getByRole('button', { name: 'raw/' }).click()
  await session.idle()
  const all = browse.locator('[data-pick-reads]')
  const offer = await all.innerText()
  const count = Number(offer.match(/Pick all (\d+) FASTQ files here/)?.[1] ?? 0)
  await all.click()
  await shot(session, `${label}-browse-reads`)
  step(`${label} picks every FASTQ file of a folder at once`, count > 1 && (await browse.getByRole('button', { name: `Add ${count} selected` }).count()) === 1 && (await all.innerText()) === 'Clear the FASTQ files here', offer)
  await browse.getByRole('button', { name: `Add ${count} selected` }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByText(/^Sample sheet for /).waitFor()
  await page.getByText(/^Files for /).waitFor({ state: 'detached' })
  await shot(session, `${label}-sample-sheet`)
  if (label === 'viewer') {
    const said = await text(sheet.locator('[data-sheet-read-only]'))
    const fields = await sheet.locator('input, [role="combobox"]').count()
    const writes = (await sheet.getByRole('button', { name: 'Write and use sheet' }).count()) + (await sheet.getByText('Write the sheet to').count()) + (await sheet.getByRole('button', { name: 'Fill' }).count())
    step(`${label} sees the paired reads as a preview with nothing to edit or write, and why`, fields === 0 && writes === 0 && said === 'You may read these files but not write a sample sheet in Plant genomics.', `${fields} fields, ${writes} writes, ${said}`)
    await sheet.getByRole('button', { name: 'Close' }).first().click()
    return
  }
  step(`${label} opens the sample sheet from the picked reads`, (await sheet.getByRole('button', { name: 'Write and use sheet' }).count()) === 1)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
}

async function runAgain(session, label, token, groupId) {
  const { page } = session
  const runs = (await api(token, '/compute/workflow-runs?limit=100', 'n3')).items.filter((run) => run.group_id === groupId)
  const failed = runs.find((run) => run.state === 'failed')
  await visit(session, `/app/compute/workflow-runs/${failed.run_id}?node=${failed.node_id}`, `${label}-run-failed`)
  step(`${label} sees no Repeat that starts a run from the run page`, !(await page.getByRole('button', { name: 'Repeat' }).count()))
  step(`${label} may resume the failed run`, (await page.getByRole('button', { name: 'Resume' }).count()) === 1)
  const folder = page.locator('[data-output-folder]')
  step(`${label} sees the results folder of the run`, (await folder.count()) === 1, await text(folder))
  await page.getByRole('button', { name: 'Run again' }).click()
  await page.waitForURL(/\/run\?again=/)
  await session.idle()
  await page.locator('[data-again]').waitFor()
  await shot(session, `${label}-run-again`)
  const inputs = await page.locator('main').innerText()
  const filled = await text(page.locator('[data-again]'))
  step(`${label} gets the launch page filled from the run`, /from .*\d{2}:\d{2}.*review before running/i.test(filled) && inputs.includes('s3://'), filled)
  step(`${label} gets the results folder of the run`, (await text(page.locator('[data-written]'))).includes(failed.workflow_name === 'RNA-seq counts' ? 'runs/' : '/'))

  const done = runs.find((run) => run.state === 'succeeded' && run.workflow_name === 'Read quality')
  await visit(session, `/app/compute/workflow-runs/${done.run_id}?node=${done.node_id}`, `${label}-run-done`)
  await page.getByRole('button', { name: 'Run again' }).click()
  await page.waitForURL(/\/run\?again=/)
  await session.idle()
  await page.getByText('Ready to start').waitFor({ timeout: 20_000 })
  await shot(session, `${label}-run-again-planned`)
  const started = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/compute/workflow-runs') && response.request().method() === 'POST')
  await page.getByRole('button', { name: /^Run$/ }).click()
  const answer = await started.catch(() => null)
  await page.waitForURL(/workflow-runs\//).catch(() => {})
  await session.idle()
  step(`${label} starts the filled run only on Run`, answer?.status() === 202, answer ? String(answer.status()) : 'no request')
}

async function runsList(session, label) {
  const { page } = session
  await visit(session, '/app/compute?tab=monitor', `${label}-runs`)
  step(`${label} pages the runs list`, (await page.locator('#monitor-runs').getByText(/^1-10 of \d+$/).count()) === 1)
  await page.getByRole('button', { name: /^Workflow:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /RNA-seq counts/ }).first().click()
  await page.keyboard.press('Escape')
  await session.idle()
  await shot(session, `${label}-runs-filtered`)
  const names = await page.locator('tr[data-workflow-run] td:first-child button').allInnerTexts()
  step(`${label} filters the runs by workflow`, names.length > 0 && names.every((name) => name.includes('RNA-seq counts')), `${names.length} rows`)
  const again = page.locator('tr[data-workflow-run]').getByRole('button', { name: 'Run again' }).first()
  await again.click()
  await page.waitForURL(/\/run\?again=/)
  await session.idle()
  step(`${label} opens the launch page from Run again in the list`, (await page.locator('[data-again]').count()) === 1)
}

async function toolCatalog(session, label, workflows) {
  const { page } = session
  const quality = workflows.find((entry) => entry.name === 'Read quality')
  await visit(session, `/app/compute/workflows/${quality.workflow_id}/edit`, `${label}-studio`)
  await page.getByRole('button', { name: 'fastp', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('[data-next-tools] li').first().waitFor()
  await shot(session, `${label}-tool-detail`)
  step(`${label} sees the tools that fit after fastp`, (await text(dialog.locator('[data-next-tools]'))).includes('FastQC'))
  await dialog.getByRole('button', { name: 'FastQC' }).click()
  step(`${label} opens a fitting tool from the details`, (await text(dialog.locator('h2'))) === 'FastQC')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Extract tool' }).click()
  await page.getByRole('dialog').getByRole('combobox', { name: 'Version' }).waitFor()
  await shot(session, `${label}-extract`)
  const versions = await optionsOf(page, page.getByRole('dialog').getByRole('combobox', { name: 'Version' }))
  step(`${label} chooses the version of a saved workflow to extract from`, versions.some((entry) => entry.endsWith(', newest')), versions.join(' | '))
  await page.keyboard.press('Escape')
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  for (const [person, label, groupName, look] of [
    ['Lena Fischer', 'member', 'Plant genomics', { theme: 'dark' }],
    ['Jonas Weber', 'group-admin', 'Plant genomics', { theme: 'light', width: 1280, height: 800 }],
    ['Maria Keller', 'realm-admin', 'Soil microbiome', { theme: 'light' }],
  ]) {
    const session = await signIn(browser, person, look)
    step(`${label} signs in`, session.page.url().includes('/app'))
    const token = await tokenOf(session)
    const groups = (await api(token, '/access/groups')).groups ?? []
    const group = groups.find((entry) => entry.display_name === groupName)
    const workflows = (await api(token, `/compute/workflows?group_id=${group.group_id}`)).items
    await attempt(`${label} uses the launch page`, () => launchPage(session, label, workflows))
    if (label !== 'realm-admin') await attempt(`${label} runs again`, () => runAgain(session, label, token, group.group_id))
    await attempt(`${label} uses the runs list`, () => runsList(session, label))
    if (label === 'member') await attempt(`${label} uses the tool catalog`, () => toolCatalog(session, label, workflows))
    await session.context.close()
  }
  // Paul Schneider may only read in Plant genomics.
  const viewer = await signIn(browser, 'Paul Schneider', { theme: 'light' })
  step('viewer signs in', viewer.page.url().includes('/app'))
  await attempt('viewer reads a sample sheet', async () => {
    const token = await tokenOf(viewer)
    const plant = ((await api(token, '/access/groups')).groups ?? []).find((entry) => entry.display_name === 'Plant genomics')
    const rnaseq = (await api(token, `/compute/workflows?group_id=${plant.group_id}`)).items.find((entry) => entry.name === 'RNA-seq counts')
    await visit(viewer, `/app/compute/workflows/${rnaseq.workflow_id}/run`, 'viewer-launch')
    await sheetReads(viewer, 'viewer')
  })
  await viewer.context.close()
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const ours = state.missed.filter((entry) => /^\/compute\/(workflows|workflow-runs|tools)/.test(entry.path))
console.log(`Unanswered routes of this part: ${ours.length}`)
for (const entry of ours) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
