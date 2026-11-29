// Walks the workflow pages of the real portal against `npm run sim` in headless Chrome.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workflows/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

// The sign-in of sim/walk.mjs; every answer of 500 or more counts, a 501 of the workflow routes too.
async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, acceptDownloads: true })
  const page = await context.newPage()
  const idle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname
    const ours = /\/api\/v1\/compute\/(workflows|workflow-runs|tools|automations|automation-runs)/.test(path)
    if (response.status() === 501 && !ours) return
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

/** Opens a page, waits for it to settle, saves a picture and counts what went wrong there. */
async function visit(session, path, name) {
  const before = session.problems.length
  await session.page.goto(`${base}${path}`)
  await session.idle()
  await shot(session, name)
  const found = session.problems.slice(before)
  step(`${name} opens ${path}`, found.length === 0, found.slice(0, 6).join(' | '))
}

/** The realm token the page sends, so the walk can look up ids the way the page does. */
async function tokenOf(session) {
  const seen = session.page.waitForRequest((request) => Boolean(request.headers().authorization), { timeout: 20_000 })
  await session.page.goto(`${base}/app/compute?tab=workflows`)
  return (await seen).headers().authorization
}

async function api(token, path, node = 'n1') {
  const prefix = node === 'n1' ? '/api/v1' : `/__sim/nodes/${node}/api/v1`
  const response = await fetch(`${base}${prefix}${path}`, { headers: { Authorization: token } })
  return response.json()
}

/** Runs one part of the walk; a part that throws is a failed step, and the walk goes on. */
async function attempt(name, part) {
  try {
    await part()
  } catch (error) {
    step(name, false, String(error.message ?? error).split('\n')[0].slice(0, 200))
  }
}

async function settle(session) {
  await session.idle()
}

async function studio(session, label, workflow) {
  const { page } = session
  await visit(session, `/app/compute/workflows/${workflow.workflow_id}/edit`, `${label}-studio-existing`)
  await page.getByRole('button', { name: /^Check$/ }).click()
  await settle(session)
  await shot(session, `${label}-studio-checked`)
  await page.getByRole('button', { name: 'Add MultiQC' }).click()
  await settle(session)
  const saved = page.waitForResponse((response) => /\/compute\/workflows\/[^/]+\/versions$/.test(new URL(response.url()).pathname) && response.request().method() === 'POST')
  await page.getByRole('button', { name: /Save version/ }).click()
  const answer = await saved.catch(() => null)
  await settle(session)
  await shot(session, `${label}-studio-saved`)
  step(`${label} saves a version in the Studio`, answer?.status() === 201, answer ? String(answer.status()) : 'no request')
}

async function studioNew(session, label) {
  const { page } = session
  await visit(session, '/app/compute/workflows/new', `${label}-studio-new`)
  await page.getByRole('button', { name: 'Add fastp' }).click()
  await page.getByRole('button', { name: 'Add FastQC' }).click()
  await page.getByRole('button', { name: /^Check$/ }).click()
  await settle(session)
  await shot(session, `${label}-studio-new-checked`)
  const created = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/compute/workflows') && response.request().method() === 'POST')
  await page.getByRole('button', { name: /Save version/ }).click()
  const answer = await created.catch(() => null)
  await settle(session)
  await shot(session, `${label}-studio-new-saved`)
  step(`${label} saves a new workflow from the Studio`, answer?.status() === 201, answer ? String(answer.status()) : 'no request')
}

async function importDialog(session, label) {
  const { page } = session
  await visit(session, '/app/compute?tab=workflows', `${label}-import-list`)
  await page.getByRole('button', { name: /^Import$/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: /Upload files/ }).or(dialog.getByRole('button', { name: /Upload files/ })).first().click()
  await dialog.getByRole('combobox', { name: 'Language' }).or(dialog.getByLabel('Language')).first().selectOption?.('nextflow').catch(() => {})
  await dialog.locator('input[type=file]').setInputFiles({ name: 'main.nf', mimeType: 'text/plain', buffer: Buffer.from('process HELLO {\n  script:\n  "echo hello"\n}\nworkflow {\n  HELLO()\n}\n') })
  await dialog.getByRole('button', { name: /^Check/ }).click()
  await settle(session)
  await shot(session, `${label}-import-checked`)
  const created = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/compute/workflows') && response.request().method() === 'POST')
  await dialog.getByRole('button', { name: /^Import$/ }).click()
  const answer = await created.catch(() => null)
  step(`${label} imports uploaded files`, answer?.status() === 201, answer ? String(answer.status()) : 'no request')
  await settle(session)
  await visit(session, '/app/compute?tab=workflows', `${label}-import-git-list`)
  await page.getByRole('button', { name: /^Import$/ }).click()
  await dialog.getByRole('radio', { name: /Git URL/ }).or(dialog.getByRole('button', { name: /Git URL/ })).first().click()
  await dialog.getByPlaceholder('https://github.com/nf-core/rnaseq').fill('https://github.com/nf-core/rnaseq')
  const refused = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/compute/tools/extract'))
  await dialog.getByRole('button', { name: /^Check/ }).click()
  const git = await refused.catch(() => null)
  await settle(session)
  await shot(session, `${label}-import-git`)
  step(`${label} sees the refusal of a Git address`, git?.status() === 400, git ? String(git.status()) : 'no request')
  await page.keyboard.press('Escape')
}

async function launch(session, label, workflow, bucket) {
  const { page } = session
  await visit(session, `/app/compute/workflows/${workflow.workflow_id}/run`, `${label}-launch`)
  await page.getByRole('button', { name: /Choose bucket/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(bucket) }).first().click()
  await settle(session)
  await shot(session, `${label}-launch-planned`)
  const started = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/compute/workflow-runs') && response.request().method() === 'POST')
  await page.getByRole('button', { name: /^Run$/ }).click()
  const answer = await started.catch(() => null)
  step(`${label} starts a run`, answer?.status() === 202, answer ? String(answer.status()) : 'no request')
  await page.waitForURL(/workflow-runs\//).catch(() => {})
  await shot(session, `${label}-run-started`)
  // The run of "Say hello" takes about ten seconds after planning; the page follows its events.
  const done = await page.getByText(/Completed/).first().waitFor({ timeout: 40_000 }).then(() => true, () => false)
  await settle(session)
  await shot(session, `${label}-run-done`)
  step(`${label} follows the run to its end`, done)
  const tab = (name) => page.getByRole('tab', { name }).or(page.getByRole('button', { name, exact: true })).first()
  await tab('Tasks').click()
  await settle(session)
  await shot(session, `${label}-run-tasks`)
  const logs = page.waitForResponse((response) => /\/tasks\/[^/]+\/logs/.test(response.url()), { timeout: 10_000 })
  await page.locator('table tbody tr').first().click()
  const log = await logs.catch(() => null)
  await settle(session)
  await shot(session, `${label}-run-task`)
  step(`${label} reads the log of a task`, log?.status() === 200, log ? String(log.status()) : 'no request')
  await page.keyboard.press('Escape')
  await tab('Outputs').click()
  await settle(session)
  await shot(session, `${label}-run-outputs`)
  return page.url()
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  for (const [person, label] of [['Lena Fischer', 'member'], ['Maria Keller', 'realm-admin']]) {
    const session = await signIn(browser, person)
    step(`${label} signs in`, session.page.url().includes('/app'))
    const token = await tokenOf(session)
    const me = await api(token, '/access/users/me')
    const groups = (await api(token, '/access/groups')).groups ?? []
    const group = groups.find((entry) => entry.display_name === (label === 'member' ? 'Plant genomics' : 'Soil microbiome'))
    const workflows = (await api(token, `/compute/workflows?group_id=${group.group_id}`)).items
    const named = (name) => workflows.find((entry) => entry.name === name)
    await visit(session, '/app/compute?tab=workflows', `${label}-workflows`)
    await visit(session, `/app/compute/workflows/${named('Read quality').workflow_id}`, `${label}-detail`)
    await visit(session, `/app/compute/workflows/${named('RNA-seq counts').workflow_id}`, `${label}-detail-imported`)
    if (label === 'member') {
      await attempt(`${label} edits a workflow in the Studio`, () => studio(session, label, named('Read quality')))
      await attempt(`${label} builds a workflow in the Studio`, () => studioNew(session, label))
      await attempt(`${label} uses the import dialog`, () => importDialog(session, label))
    }
    const world = await (await fetch(`${base}/__sim/state.json`)).json()
    const output = world.buckets.find((entry) => entry.group === group.group_id && entry.node === 'n3') ?? world.buckets.find((entry) => entry.node === 'n3')
    let runPage = null
    await attempt(`${label} launches a run`, async () => (runPage = await launch(session, label, named('Say hello'), output?.name ?? '')))
    const runs = (await api(token, '/compute/workflow-runs', 'n3')).items.filter((run) => run.group_id === group.group_id)
    const failed = runs.find((run) => run.state === 'failed')
    const running = runs.find((run) => run.state === 'running' && run.workflow_name === 'Read quality')
    const done = runs.filter((run) => run.state === 'succeeded' && run.workflow_name === 'Read quality')
    await visit(session, `/app/compute/workflow-runs/${failed.run_id}?node=${failed.node_id}`, `${label}-run-failed`)
    await visit(session, `/app/compute/workflow-runs/${running.run_id}?node=${running.node_id}`, `${label}-run-running`)
    await attempt(`${label} cancels and repeats a run`, async () => {
      await session.page.getByRole('button', { name: /^Cancel$/ }).click()
      await session.page.getByRole('button', { name: /Cancel run/ }).click()
      const cancelled = await session.page.getByText(/Cancelled/).first().waitFor({ timeout: 20_000 }).then(() => true, () => false)
      await shot(session, `${label}-run-cancelled`)
      step(`${label} cancels a running run`, cancelled)
      await session.page.getByRole('button', { name: /^Repeat$/ }).click()
      const repeated = await session.page.waitForURL((url) => !url.href.includes(running.run_id), { timeout: 20_000 }).then(() => true, () => false)
      await settle(session)
      await shot(session, `${label}-run-repeated`)
      step(`${label} repeats a run`, repeated)
    })
    if (done.length >= 2) await visit(session, `/app/compute/workflow-runs/compare/${done[0].run_id}/${done[1].run_id}?firstNode=${done[0].node_id}&secondNode=${done[1].node_id}`, `${label}-compare`)
    step(`${label} has a run page`, Boolean(runPage && me))
    await session.context.close()
  }
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const ours = state.missed.filter((entry) => /^\/compute\/(workflows|workflow-runs|tools|automations|automation-runs)/.test(entry.path))
console.log(`501 answers of the workflow routes: ${ours.length}`)
for (const entry of ours) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
