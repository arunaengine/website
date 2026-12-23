// Walks what a person sees of a workflow that starts by itself, in the real portal against `npm run sim`:
// the Workflows list with its states, pause, resume and a refused delete, starts in the runs list, the
// run page of a start with its decisions, the events page, automatic starts off and a node offline.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/starts/walk.mjs http://127.0.0.1:<port> [shots folder]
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

async function signIn(browser, person, { theme = 'light', width = 1440, height = 1200 } = {}) {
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
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    if (response.status() >= 500 && !response.url().includes('/__sim/nodes/')) problems.push(`${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`)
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

const text = async (locator) => (await locator.innerText()).replace(/ /g, ' ')
const control = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ action, value }), redirect: 'manual' })

/** The realm token the page sends, to set features as the realm admin would. */
async function tokenOf(session) {
  const seen = session.page.waitForRequest((request) => Boolean(request.headers().authorization), { timeout: 20_000 })
  await session.page.goto(`${base}/app/compute?tab=workflows`)
  return (await seen).headers().authorization
}

async function api(token, path, init = {}) {
  return fetch(`${base}/api/v1${path}`, { ...init, headers: { Authorization: token, 'Content-Type': 'application/json' } })
}

const row = (page, name) => page.locator(`tr[data-workflow-row="${name}"]`)

async function listByState(session, label) {
  const { page } = session
  await visit(session, '/app/compute?tab=workflows', `${label}-workflows`)
  const chips = (await page.locator('[data-state-chips] button[aria-pressed]').allInnerTexts()).join(' ')
  const counts = [...chips.matchAll(/(\d+)/g)].map((found) => Number(found[1]))
  step(`${label} sees state chips that add up to All`, counts.length === 5 && counts[0] === counts.slice(1).reduce((sum, count) => sum + count, 0), chips.replace(/\s+/g, ' '))
  await page.locator('[data-state-chips]').getByRole('button', { name: /^Paused/ }).click()
  await session.idle()
  const names = await page.locator('tr[data-workflow-row]').evaluateAll((rows) => rows.map((entry) => entry.getAttribute('data-workflow-row')))
  step(`${label} finds a paused workflow by its state`, names.length === 1 && names[0] === 'Ingest new reads' && page.url().includes('state=paused'), names.join(', '))
  await visit(session, '/app/compute?tab=workflows&state=waiting_for_approval', `${label}-workflows-waiting`)
  const filtered = await text(row(page, 'Count genes in office hours'))
  const rows = await page.locator('tr[data-workflow-row]').count()
  // A change that waits counts with the first approvals, so the chip and the approvals name one number.
  const change = await text(row(page, 'Archive quality reports'))
  step(`${label} opens the list filtered from the address`, filtered.includes('Waits for its first approval') && change.includes('A change waits for approval') && rows === 2, `${rows} rows`)
  step(`${label} gets no Run on a workflow that starts by itself`, (await row(page, 'Count genes in office hours').getByRole('link', { name: 'Run' }).count()) === 0)
}

async function runsList(session, label) {
  const { page } = session
  await visit(session, '/app/compute?tab=runs', `${label}-runs`)
  await page.getByRole('button', { name: /^Workflow:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /Share checked reads/ }).click()
  await page.keyboard.press('Escape')
  await session.idle()
  const waiting = page.locator('tr[data-start-run="waiting_for_approval"]').first()
  // The row shortens "Started by" to "By"; the whole sentence is its tooltip.
  const origin = await waiting.getByTitle(/^Started by /).count()
  const said = (await text(waiting)).replace(/\s+/g, ' ')
  step(`${label} sees a start with what started it`, origin === 1 && / By \S/.test(said) && said.includes('1 of 4 steps completed'), said.slice(0, 160))
  await page.goto(`${base}/app/compute?tab=runs`)
  await session.idle()
  await page.getByRole('button', { name: /^State:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /Skipped/ }).click()
  await page.keyboard.press('Escape')
  await session.idle()
  const states = await page.locator('#monitor-runs tbody tr').evaluateAll((rows) => rows.map((entry) => entry.getAttribute('data-start-run')))
  await shot(session, `${label}-runs-skipped`)
  step(`${label} filters the runs to skipped starts`, states.length > 0 && states.every((state) => state === 'skipped'), states.join(', '))
}

const STATE_LABELS = { waiting_for_approval: 'Waiting for approval', needs_attention: 'Needs attention', skipped: 'Skipped', failed: 'Failed', rejected: 'Rejected' }

/** Opens the first start in a state from the runs list, filtered by that state as a person would. */
async function openStart(session, state, name) {
  const { page } = session
  await page.goto(`${base}/app/compute?tab=runs`)
  await session.idle()
  await page.getByRole('button', { name: /^State:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: new RegExp(STATE_LABELS[state]) }).click()
  await page.keyboard.press('Escape')
  await session.idle()
  // A rejected start keeps the node's state failed; the list files it under Rejected.
  await page.locator(`tr[data-start-run="${state === 'rejected' ? 'failed' : state}"]`).first().click()
  await page.waitForURL(/workflow-starts\//)
  await session.idle()
  await shot(session, name)
}

async function memberOnStarts(session, label) {
  const { page } = session
  await openStart(session, 'waiting_for_approval', `${label}-start-waiting`)
  const decision = page.locator('[data-decision]')
  step(`${label} sees what a waiting step waits for, without Approve`, (await text(decision)).includes('An admin of this group decides.') && (await decision.getByRole('button', { name: 'Approve' }).count()) === 0)
  step(`${label} follows a step to its workflow run`, (await page.locator('[data-step-run]').count()) === 1)
  await openStart(session, 'skipped', `${label}-start-skipped`)
  const conditions = await text(page.locator('[data-conditions]'))
  step(`${label} reads why a start was skipped`, (await page.getByText('This start was skipped. No step ran.').count()) === 1 && conditions.includes('Not met.'), conditions.slice(0, 120))
  await openStart(session, 'needs_attention', `${label}-start-attention`)
  step(`${label} sees what a copy wrote where`, (await page.locator('[data-step-folder]').count()) === 1)
  step(`${label} sees the target folder of a copy that needs attention before Resolve`, (await text(page.locator('[data-step="share"] [data-step-target]'))).startsWith('Target:') && (await page.locator('[data-step="share"] dt', { hasText: 'Copied to' }).count()) === 0)
  const folder = page.locator('[data-step-folder]')
  const [shown, whole] = [await text(folder), await folder.getAttribute('title')]
  const [head, tail] = shown.split('…')
  step(`${label} reads a long folder shortened in the middle, whole on hover`, Boolean(whole && tail && whole.startsWith(head) && whole.endsWith(tail) && whole.length > shown.length), `${shown} | ${whole}`)
  await page.getByRole('button', { name: 'Resolve' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('It did not happen').click()
  await dialog.locator('#step-note').fill('The report is not in the shared folder.')
  await dialog.getByRole('button', { name: 'Resolve' }).click()
  await page.locator('[data-start-said]').waitFor()
  await session.idle()
  await shot(session, `${label}-start-resolved`)
  step(`${label} resolves an uncertain step`, (await text(page.locator('[data-start-said]'))).includes('is resolved') && (await page.getByText('It did not happen').count()) >= 1)
  await page.getByRole('button', { name: /^Resume$/ }).click()
  await page.getByText('The run goes on from its failed steps.').waitFor()
  step(`${label} resumes the start after the answer`, true)
  await page.goto(`${base}/app/compute?tab=runs`)
  await session.idle()
  await page.getByLabel('Find a run').fill('Nightly quality check')
  await session.idle()
  await page.locator('tr[data-start-run]').first().click()
  await page.waitForURL(/workflow-starts\//)
  await session.idle()
  const link = page.locator('section[aria-label="Summary"]').getByRole('link', { name: 'Nightly quality check', exact: true })
  step(`${label} follows the workflow by its name from the summary`, (await link.count()) === 1)

  // A start whose workflow run failed shows the last lines of the failed task, the failing ones marked.
  await page.goto(`${base}/app/compute?tab=runs`)
  await session.idle()
  await page.getByRole('button', { name: /^State:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /Failed/ }).click()
  await page.keyboard.press('Escape')
  await session.idle()
  await page.locator('tr[data-start-run="failed"]').filter({ hasText: '0 of 4 steps completed' }).first().click()
  await page.waitForURL(/workflow-starts\//)
  await session.idle()
  const output = page.locator('[data-step="check"] [data-step-log]')
  await output.locator('summary').click()
  await shot(session, `${label}-start-failed-run`)
  const lines = await output.locator('pre span').evaluateAll((spans) => spans.map((span) => [span.textContent, span.className.includes('text-destructive')]))
  const marked = lines.filter(([, bad]) => bad).map(([line]) => line)
  step(`${label} reads the output of the failed task on the step, the failing lines marked`, (await output.locator('summary').innerText()).startsWith('Output of the failed task') && marked.length > 0 && marked.every((line) => /error/i.test(line)) && lines.length > marked.length && (await page.locator('[data-step="check"] [data-step-run]').count()) === 1, JSON.stringify(marked))
  await page.getByRole('button', { name: /^Resume$/ }).click()
  await page.locator('[data-start-said]').waitFor()
  const resumed = await text(page.locator('[data-start-said]'))
  step(`${label} resumes a start whose run failed and reads that it goes on from its failed steps`, resumed.includes('The run goes on from its failed steps.'), resumed)
}

/** Pause and Resume stand in the menu of a workflow's row. */
async function rowAction(page, name, action) {
  await row(page, name).getByRole('button', { name: /Actions for/ }).click()
  await page.getByRole('menuitem', { name: action, exact: true }).click()
}

async function adminOnList(session, label) {
  const { page } = session
  await page.goto(`${base}/app/compute?tab=workflows`)
  await session.idle()
  await rowAction(page, 'Nightly quality check', 'Pause')
  await page.locator('[data-workflow-said]').waitFor()
  step(`${label} pauses a workflow`, (await text(row(page, 'Nightly quality check'))).includes('Paused'))
  await rowAction(page, 'Nightly quality check', 'Resume')
  await page.getByText('Nightly quality check is on again.').waitFor()
  step(`${label} resumes it`, (await text(row(page, 'Nightly quality check'))).includes('On'))
  await row(page, 'Share checked reads').getByRole('button', { name: /Actions for/ }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByText('Runs of this workflow still go on.').waitFor()
  await shot(session, `${label}-delete-refused`)
  step(`${label} is refused the delete of a workflow whose runs go on`, true)
  await page.keyboard.press('Escape')
}

async function adminOnStarts(session, label) {
  const { page } = session
  await openStart(session, 'waiting_for_approval', `${label}-start-waiting`)
  await page.locator('[data-decision]').getByRole('button', { name: 'Approve' }).click()
  await page.getByRole('dialog').locator('#step-note').fill('The report looks fine.')
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click()
  await page.locator('[data-start-said]').waitFor()
  await session.idle()
  await shot(session, `${label}-start-approved`)
  step(`${label} approves a waiting step`, (await text(page.locator('[data-start-said]'))).includes('is approved') && (await page.locator('[data-decision]').count()) === 0)
  await openStart(session, 'rejected', `${label}-start-rejected`)
  step(`${label} reads that the workflow changed since a start`, (await page.locator('[data-revision-note]').count()) === 1)
  await page.getByRole('button', { name: /^Resume$/ }).click()
  await page.locator('[data-start-said]').waitFor()
  await session.idle()
  const said = await text(page.locator('[data-start-said]'))
  step(`${label} resumes a rejected start, reads that the step is decided again, and the approval asks again`, said.includes('The run goes on. A group admin decides the rejected step again.') && (await page.locator('[data-decision]').count()) === 1, said)
  await page.getByRole('button', { name: 'Cancel run' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel run' }).click()
  await page.getByText('The run is canceled.').waitFor()
  await shot(session, `${label}-start-cancelled`)
  step(`${label} cancels a start`, true)
}

async function events(session, label) {
  const { page } = session
  // The simulated node makes its applets, and the workflow an applet starts, on the first applet call.
  await page.goto(`${base}/app/compute?tab=applets`)
  await session.idle()
  await page.goto(`${base}/app/compute?tab=workflows`)
  await session.idle()
  await row(page, 'Ingest new reads').getByRole('button', { name: /Actions for/ }).click()
  await page.getByRole('menuitem', { name: 'Events' }).click()
  await page.waitForURL(/workflow-events\//)
  await session.idle()
  await shot(session, `${label}-events-paused`)
  step(`${label} sees the kept events of a paused workflow`, (await page.locator('tr[data-event-row="kept"]').count()) === 2)
  await page.getByRole('button', { name: /^Resume$/ }).click()
  await page.locator('[data-events-said]').waitFor()
  await session.idle()
  const events = page.url()
  await page.locator('tr[data-event-row="kept"] [data-review]').first().click()
  await page.waitForURL(/compute\/automations\/.+\/run\?.*event=/)
  await session.idle()
  await shot(session, `${label}-events-review`)
  step(`${label} reviews one kept event on the launch page before it starts`, (await page.locator('[data-event]').count()) === 1 && (await page.locator('[data-start]').count()) === 1)
  await page.goto(events)
  await session.idle()
  step(`${label} started nothing by reviewing`, (await page.locator('tr[data-event-row="kept"]').count()) === 2)
  const rows = await page.locator('tr[data-event-row]').count()
  await page.getByRole('combobox', { name: 'When' }).click()
  const periods = await page.getByRole('option').allInnerTexts()
  await page.getByRole('option', { name: 'Last 24 hours' }).click()
  await session.idle()
  step(`${label} narrows the events to a period, and today's events stay`, periods.join('|') === 'Any time|Last 24 hours|Last 7 days|Last 30 days' && (await page.locator('tr[data-event-row]').count()) === rows, periods.join('|'))
  await page.getByRole('checkbox', { name: 'Choose every kept event shown' }).check()
  await page.locator('[data-start-kept]').click()
  await page.getByText('2 runs started.').waitFor()
  await session.idle()
  await shot(session, `${label}-events-started`)
  const runs = page.locator('[data-events-said] [data-events-runs]')
  step(`${label} starts runs for two kept events at once and is offered their runs`, (await page.locator('tr[data-event-row="started"]').count()) === 2 && (await page.locator('tr[data-event-row="kept"]').count()) === 0 && (await runs.count()) === 1)
  const automationId = page.url().match(/workflow-events\/([0-9A-Z]{26})/)?.[1]
  await runs.click()
  await page.waitForURL(/tab=monitor/)
  step(`${label} opens the runs of that workflow from the notice`, new URL(page.url()).searchParams.get('workflow') === automationId, page.url())
  await page.goBack()
  await page.waitForURL(/workflow-events\//)
  await session.idle()
  await page.getByRole('combobox', { name: 'Workflow' }).click()
  const choices = await page.getByRole('option').allInnerTexts()
  await page.getByRole('option', { name: 'Sort leaf images' }).click()
  await page.waitForURL((url) => url.pathname.includes('/workflow-events/') && !url.pathname.endsWith(automationId))
  await session.idle()
  await shot(session, `${label}-events-other`)
  step(`${label} goes to the events of another workflow from the events page`, choices.includes('Ingest new reads') && (await page.getByRole('combobox', { name: 'Workflow' }).innerText()).includes('Sort leaf images') && !(await page.locator('[data-events-said]').count()), choices.join('|'))
}

async function startsOff(session, label, token, groupId) {
  const { page } = session
  const set = (on) => api(token, '/system/realm/features', { method: 'PUT', body: JSON.stringify({ features: { automations: { mode: 'scoped', default: true, groups: { [groupId]: on } } } }) })
  step(`${label} turns automatic starts off for the group`, (await set(false)).ok)
  await page.goto(`${base}/app/compute?tab=workflows`)
  await session.idle()
  await rowAction(page, 'Nightly quality check', 'Pause')
  await page.locator('[data-workflow-said]').waitFor()
  await shot(session, `${label}-starts-off`)
  const said = await page.getByText('Automatic workflow starts are turned off for this group.').count()
  await row(page, 'Nightly quality check').getByRole('button', { name: /Actions for/ }).click()
  step(`${label} reads that automatic starts are off and is offered no Resume`, said === 1 && (await page.getByRole('menuitem', { name: 'Resume' }).count()) === 0)
  await page.keyboard.press('Escape')
  step(`${label} turns automatic starts on again`, (await set(true)).ok)
}

async function nodeOffline(session, label) {
  const { page } = session
  await control('offline', 'n3')
  await page.goto(`${base}/app/compute?tab=workflows`)
  await session.idle()
  await shot(session, `${label}-node-offline`)
  const notice = await page.getByText(/Workflows on .+ could not be read/).count()
  const unknown = await row(page, 'Nightly quality check').locator('text=Unknown >> visible=true').count()
  step(`${label} sees the workflows of an offline node as unknown`, notice === 1 && unknown === 1)
  await page.goto(`${base}/app/compute?tab=runs`)
  await session.idle()
  await shot(session, `${label}-runs-offline`)
  step(`${label} sees the starts of an offline node as unknown`, (await page.getByText(/Starts of workflows on .+ could not be read/).count()) === 1)
  await control('offline', '')
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  await control('reset')
  await control('clear')
  const member = await signIn(browser, 'Lena Fischer', { theme: 'dark' })
  step('member signs in', member.page.url().includes('/app'))
  await attempt('member finds workflows by state', () => listByState(member, 'member'))
  await attempt('member uses the runs list', () => runsList(member, 'member'))
  await attempt('member follows starts', () => memberOnStarts(member, 'member'))
  await member.context.close()

  const admin = await signIn(browser, 'Jonas Weber', { width: 1280, height: 800 })
  step('group-admin signs in', admin.page.url().includes('/app'))
  await attempt('group-admin pauses, resumes and deletes', () => adminOnList(admin, 'group-admin'))
  await attempt('group-admin decides and cancels starts', () => adminOnStarts(admin, 'group-admin'))
  await attempt('group-admin starts kept events', () => events(admin, 'group-admin'))
  await attempt('group-admin sees a node offline', () => nodeOffline(admin, 'group-admin'))

  const realm = await signIn(browser, 'Maria Keller')
  step('realm-admin signs in', realm.page.url().includes('/app'))
  const token = await tokenOf(realm)
  const groups = (await (await api(token, '/access/groups')).json()).groups ?? []
  const plant = groups.find((entry) => entry.display_name === 'Plant genomics')
  await attempt('group-admin works with automatic starts off', () => startsOff(admin, 'group-admin', token, plant.group_id))
  await admin.context.close()
  await visit(realm, '/app/compute?tab=workflows', 'realm-admin-workflows')
  await visit(realm, '/app/compute?tab=runs', 'realm-admin-runs')
  await attempt('realm-admin opens a waiting start', async () => {
    await openStart(realm, 'waiting_for_approval', 'realm-admin-start-waiting')
    step('realm-admin may approve in a group it administers', (await realm.page.locator('[data-decision]').getByRole('button', { name: 'Approve' }).count()) === 1)
  })
  await realm.context.close()
} finally {
  await control('offline', '')
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const ours = state.missed.filter((entry) => /^\/compute\/(automations|automation-runs|workflows|workflow-runs)/.test(entry.path))
console.log(`Unanswered routes of this part: ${ours.length}`)
for (const entry of ours) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
