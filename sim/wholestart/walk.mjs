// Walks Run and Run again of a workflow that starts by itself, in the real portal against `npm run sim`:
// the launch page of a whole workflow with its values, a skipped start, Run again by hand and from a kept
// event, a gone event, a one tool workflow, and no Start with its line when the workflow is paused,
// automatic starts are off or a limit refuses.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/wholestart/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const ZONE = 'Europe/Berlin'
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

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
    step(name, false, String(error.message ?? error).split('\n').slice(0, 3).join(' ').slice(0, 300))
  }
}

const text = async (locator) => (await locator.innerText()).replace(/ /g, ' ')
const control = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ action, value }), redirect: 'manual' })

async function tokenOf(session) {
  const seen = session.page.waitForRequest((request) => Boolean(request.headers().authorization), { timeout: 20_000 })
  await session.page.goto(`${base}/app/compute?tab=workflows`)
  return (await seen).headers().authorization
}

async function api(token, path, init = {}, node = 'n1') {
  const root = node === 'n1' ? `${base}/api/v1` : `${base}/__sim/nodes/${node}/api/v1`
  const response = await fetch(`${root}${path}`, { ...init, headers: { Authorization: token, 'Content-Type': 'application/json' } })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path} answered ${response.status}: ${JSON.stringify(body).slice(0, 200)}`)
  return body
}

/** A workflow with several steps on node 3, approved by the group admin. */
async function approved(token, world, name, { days, values, limits = {} }) {
  const spec = {
    triggers: [{ kind: 'manual' }],
    conditions: { mode: 'all', items: [{ kind: 'weekdays', days, zone: ZONE }] },
    stages: [
      { name: 'greet', kind: 'run', workflow_id: world.hello, version: 1, values_json: JSON.stringify(values), output_bucket: 'plant-genomics-results', output_prefix: 'greetings/' },
      // The approval keeps a start going until someone decides, so the limit of runs at once holds.
      { name: 'check', kind: 'approval', message: 'Is the greeting fine?' },
      { name: 'tell', kind: 'notify', audience: 'group_admins', message: 'The greeting is done.' },
    ],
    scope: { read: [], write: [], metadata: [], workflows: [{ workflow_id: world.hello, version: 1 }], audiences: ['group_admins'], secrets: [], allow_downgrade: false, allow_outside_input: false, limits },
  }
  const made = await api(token, '/compute/automations', { method: 'POST', body: JSON.stringify({ group_id: world.plant, name, description: 'Says a greeting, then tells the admins.', spec }) }, 'n3')
  const asked = await api(token, `/compute/automations/${made.automation_id}/request-approval`, { method: 'POST', body: JSON.stringify({ expected_revision: made.revision }) }, 'n3')
  await api(token, `/compute/automations/${made.automation_id}/approve`, { method: 'POST', body: JSON.stringify({ expected_revision: asked.revision }) }, 'n3')
  return made.automation_id
}

/** Ingest new reads gets a second step and a file condition no kept file meets, so its kept events start skipped. */
async function eventWorkflow(token, world, minBytes) {
  const found = (await api(token, `/compute/automations?group_id=${world.plant}`, {}, 'n3')).items.find((entry) => entry.name === 'Ingest new reads')
  const spec = { ...found.spec, conditions: { mode: 'all', items: [{ kind: 'file', min_bytes: minBytes }] }, stages: [...found.spec.stages.filter((stage) => stage.kind === 'run'), { name: 'tell', kind: 'notify', audience: 'group_admins', message: 'New reads are counted.' }] }
  spec.scope = { ...spec.scope, audiences: ['group_admins'] }
  const changed = await api(token, `/compute/automations/${found.automation_id}`, { method: 'PATCH', body: JSON.stringify({ expected_revision: found.revision, spec }) }, 'n3')
  let current = changed
  if (current.lifecycle !== 'waiting_for_approval') current = await api(token, `/compute/automations/${found.automation_id}/request-approval`, { method: 'POST', body: JSON.stringify({ expected_revision: current.revision }) }, 'n3')
  current = await api(token, `/compute/automations/${found.automation_id}/approve`, { method: 'POST', body: JSON.stringify({ expected_revision: current.revision }) }, 'n3')
  return found.automation_id
}

const row = (page, name) => page.locator(`tr[data-workflow-row="${name}"]`)
// The list pages above ten rows: the walk finds its workflow by name first.
async function found(session, name) {
  await session.page.getByLabel('Search workflows').fill(name)
  await session.idle()
  return row(session.page, name)
}

async function startByHand(session, label, world) {
  const { page } = session
  await visit(session, '/app/compute?tab=workflows', `${label}-workflows`)
  await (await found(session, 'Sample greeting')).getByRole('link', { name: 'Run' }).click()
  await page.waitForURL(/compute\/automations\/.+\/run/)
  await session.idle()
  await shot(session, `${label}-whole-launch`)
  const steps = await text(page.locator('[data-steps]'))
  step(`${label} opens the launch page of the whole workflow from the list`, steps.includes('greet') && steps.includes('tell') && (await page.locator('[data-about]').getByText('On', { exact: true }).count()) === 1, steps.replace(/\s+/g, ' ').slice(0, 160))
  const field = page.locator('[data-value="greeting"]')
  step(`${label} sees the value the steps take, labeled by the input it fills`, (await text(field)).includes('Required') && (await text(field)).includes('Used by the step greet'), (await text(field)).replace(/\s+/g, ' '))
  step(`${label} reads the input name plainly where the schema repeats it as its title`, (await text(page.locator('label[for="value-greeting"]'))).startsWith('Message'))
  // The field opens with the default of the input; emptied, it holds the start back.
  await page.locator('#value-greeting').fill('')
  await page.locator('[data-start]').click()
  step(`${label} is asked to fill in the value first`, (await page.locator('[data-fill]').count()) === 1 && page.url().includes('/run'))
  await page.locator('#value-greeting').fill('Good morning')
  await page.locator('[data-start]').click()
  await page.waitForURL(/workflow-starts\//)
  await session.idle()
  await shot(session, `${label}-whole-started`)
  world.started = page.url()
  step(`${label} starts once and lands on the run page of the new start`, page.url().includes(`node=${world.n3}`) && (await text(page.locator('section[aria-label="Summary"]'))).includes('started it with the Run button'))
  const given = await text(page.locator('section[aria-label="Summary"] [data-value="greeting"]'))
  step(`${label} reads the value the start was given in its summary, labeled as on the launch page`, given.replace(/\s+/g, ' ') === 'Message Good morning', given)
}

async function againByHand(session, label) {
  const { page } = session
  await page.goto(`${session.world.started}`)
  await session.idle()
  await page.getByRole('button', { name: 'Cancel run' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel run' }).click()
  await page.getByText(/The run is (canceled|stopping)/).waitFor()
  await page.reload()
  await session.idle()
  await page.locator('[data-run-again]').waitFor()
  await page.locator('[data-run-again]').click()
  await page.waitForURL(/compute\/automations\/.+\/run\?.*again=/)
  await session.idle()
  await shot(session, `${label}-whole-again`)
  step(`${label} runs a start by hand again with its values`, (await page.locator('#value-greeting').inputValue()) === 'Good morning' && (await page.locator('[data-again]').count()) === 1)
}

async function skipped(session, label) {
  const { page } = session
  await page.goto(`${base}/app/compute?tab=workflows`)
  await session.idle()
  await (await found(session, 'Weekend greeting')).getByRole('link', { name: 'Run' }).click()
  await page.waitForURL(/compute\/automations\/.+\/run/)
  await session.idle()
  await shot(session, `${label}-whole-would-skip`)
  step(`${label} reads that a start would be skipped right now`, (await text(page.locator('[data-now]'))).startsWith('Right now it would be skipped.'))
  await page.locator('#value-greeting').fill('Hello')
  await page.locator('[data-start]').click()
  await page.waitForURL(/workflow-starts\//)
  await session.idle()
  await shot(session, `${label}-whole-skipped`)
  step(`${label} lands on the skipped start`, (await page.getByText('This start was skipped. No step ran.').count()) === 1)
}

async function limited(session, label, world) {
  const { page } = session
  await page.goto(`${base}/app/compute/automations/${world.sample}/run?node=${world.n3}`)
  await session.idle()
  await page.locator('#value-greeting').fill('Good evening')
  await page.locator('[data-start]').click()
  await page.waitForURL(/workflow-starts\//)
  await page.goto(`${base}/app/compute/automations/${world.sample}/run?node=${world.n3}`)
  await session.idle()
  step(`${label} reads that a limit refuses a start right now`, (await text(page.locator('[data-now]'))).startsWith('Right now a limit refuses it.'))
  step(`${label} reads that line next to Start, not among the conditions`, (await page.locator('aside [data-now] ~ [data-start]').count()) === 1 && (await page.locator('[data-conditions] [data-now]').count()) === 0)
  await page.locator('#value-greeting').fill('Good night')
  await page.locator('[data-start]').click()
  await page.locator('[data-start-said]').waitFor()
  await shot(session, `${label}-whole-limited`)
  const said = await text(page.locator('[data-start-said]'))
  step(`${label} is told the limit of runs at once with its time`, said.includes('Too many runs of this workflow go on at once.') && /try again in \d+ seconds/.test(said) && page.url().includes('/run'), said)
}

async function fromEvents(session, label, world) {
  const { page } = session
  await page.goto(`${base}/app/compute/workflow-events/${world.ingest}?node=${world.n3}`)
  await session.idle()
  await page.locator('tr[data-event-row="kept"] input[type="checkbox"]').first().check()
  await page.locator('[data-start-kept]').click()
  await page.locator('[data-events-said]').waitFor()
  await session.idle()
  await shot(session, `${label}-events-skipped`)
  step(`${label} keeps an event whose start was skipped`, (await page.locator('tr[data-event-row="kept"]').count()) === 2 && (await page.locator('tr[data-event-row="skipped"]').count()) === 1)
  step(`${label} gets Run again on the skipped start of a kept event`, (await page.locator('tr[data-event-row="skipped"] [data-again]').count()) === 1)
  await page.locator('tr[data-event-row="skipped"]').getByRole('link', { name: 'Open the skipped start' }).click()
  await page.waitForURL(/workflow-starts\//)
  await session.idle()
  const before = page.url()
  await page.locator('[data-run-again]').click()
  await page.waitForURL(/compute\/automations\/.+\/run\?.*event=/)
  await session.idle()
  await shot(session, `${label}-whole-event`)
  const event = await text(page.locator('[data-event]'))
  step(`${label} sees the event instead of a form`, event.includes('was uploaded') && event.includes('Kept because') && (await page.locator('[data-values]').count()) === 0, event.replace(/\s+/g, ' ').slice(0, 160))
  step(`${label} reads that the start from this file would be skipped right now`, (await text(page.locator('[data-now]'))).includes('less than 10'))
  await page.locator('[data-start]').click()
  await page.waitForURL(/workflow-starts\//)
  await session.idle()
  step(`${label} starts from the kept event and opens the new start`, page.url() !== before && (await page.getByText('This start was skipped. No step ran.').count()) === 1)
}

async function goneEvent(session, label, world, token) {
  const { page } = session
  await eventWorkflow(token, world, 1024)
  await page.goto(`${base}/app/compute/workflow-events/${world.ingest}?node=${world.n3}`)
  await session.idle()
  await page.locator('tr[data-event-row="kept"] input[type="checkbox"]').first().check()
  await page.locator('[data-start-kept]').click()
  await page.getByText('1 run started.').waitFor()
  await session.idle()
  await page.locator('tr[data-event-row="started"]').getByRole('link', { name: 'Open the run' }).first().click()
  await page.waitForURL(/workflow-starts\//)
  await session.idle()
  await page.getByRole('button', { name: 'Cancel run' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel run' }).click()
  await page.getByText(/The run is (canceled|stopping)/).waitFor()
  await page.reload()
  await session.idle()
  await page.locator('[data-again-why]').waitFor()
  await shot(session, `${label}-start-event-gone`)
  step(`${label} gets no Run again for a start whose event is gone, and reads why`, (await page.locator('[data-run-again]').count()) === 0 && (await text(page.locator('[data-again-why]'))).includes('keeps no copy of the upload'))
}

async function oneTool(session, label) {
  const { page } = session
  await page.goto(`${base}/app/compute?tab=workflows`)
  await session.idle()
  await (await found(session, 'Say hello on demand')).getByRole('link', { name: 'Run' }).click()
  await page.waitForURL(/compute\/workflows\/.+\/run/)
  await session.idle()
  await shot(session, `${label}-tools-launch`)
  step(`${label} opens the tools of a one step workflow on their own launch page`, (await page.locator('[data-on-its-own]').count()) === 1)
}

async function noStart(session, label, world, token, realmToken) {
  const { page } = session
  const launch = `${base}/app/compute/automations/${world.weekend}/run?node=${world.n3}`
  const read = await api(token, `/compute/automations/${world.weekend}`, {}, 'n3')
  await api(token, `/compute/automations/${world.weekend}/pause`, { method: 'POST', body: JSON.stringify({ expected_revision: read.revision }) }, 'n3')
  await page.goto(launch)
  await session.idle()
  await shot(session, `${label}-whole-paused`)
  step(`${label} gets no Start for a paused workflow and reads why`, (await page.locator('[data-start]').count()) === 0 && (await text(page.locator('[data-why]'))).includes('is paused'))
  const set = (on) => fetch(`${base}/api/v1/system/realm/features`, { method: 'PUT', headers: { Authorization: realmToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ features: { automations: { mode: 'scoped', default: true, groups: { [world.plant]: on } } } }) })
  step(`${label} has automatic starts turned off for the group`, (await set(false)).ok)
  await page.goto(`${base}/app/compute/automations/${world.sample}/run?node=${world.n3}`)
  await session.idle()
  await shot(session, `${label}-whole-starts-off`)
  step(`${label} gets no Start with automatic starts off and reads why`, (await page.locator('[data-start]').count()) === 0 && (await text(page.locator('[data-why]'))).includes('Automatic workflow starts are turned off'))
  step(`${label} has automatic starts turned on again`, (await set(true)).ok)
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  await control('reset')
  await control('clear')
  const admin = await signIn(browser, 'Jonas Weber', { width: 1280, height: 800 })
  step('group-admin signs in', admin.page.url().includes('/app'))
  const token = await tokenOf(admin)
  const groups = (await api(token, '/access/groups')).groups ?? []
  const plant = groups.find((entry) => entry.display_name === 'Plant genomics').group_id
  const workflows = (await api(token, `/compute/workflows?group_id=${plant}`)).items
  const world = { plant, hello: workflows.find((entry) => entry.name === 'Say hello').workflow_id }
  const today = DAYS[['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'short' }).format(new Date()))]
  world.sample = await approved(token, world, 'Sample greeting', { days: DAYS, values: { message: '{{trigger.greeting}}' }, limits: { max_active_firings: 1 } })
  world.weekend = await approved(token, world, 'Weekend greeting', { days: DAYS.filter((day) => day !== today), values: { message: '{{trigger.greeting}}' } })
  world.ingest = await eventWorkflow(token, world, 10 * 1024 ** 3)
  world.n3 = (await api(token, `/compute/automations/${world.sample}`, {}, 'n3')).host_node
  step('the walk set up its workflows', Boolean(world.sample && world.weekend && world.ingest && world.n3))
  await admin.context.close()

  const member = await signIn(browser, 'Lena Fischer')
  member.world = world
  step('member signs in', member.page.url().includes('/app'))
  await attempt('member starts a whole workflow by hand', () => startByHand(member, 'member', world))
  await attempt('member runs a start by hand again', () => againByHand(member, 'member'))
  await attempt('member starts a workflow that a condition skips', () => skipped(member, 'member'))
  await attempt('member meets the limit of runs at once', () => limited(member, 'member', world))
  await attempt('member starts again from a kept event', () => fromEvents(member, 'member', world))
  await attempt('member opens the tools of a one step workflow', () => oneTool(member, 'member'))
  await member.context.close()

  const dark = await signIn(browser, 'Jonas Weber', { theme: 'dark' })
  await attempt('group-admin meets a start whose event is gone', () => goneEvent(dark, 'group-admin', world, token))
  const realm = await signIn(browser, 'Maria Keller')
  const realmToken = await tokenOf(realm)
  await attempt('group-admin gets no Start with its line', () => noStart(dark, 'group-admin', world, token, realmToken))
  await realm.context.close()
  await dark.context.close()
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const ours = state.missed.filter((entry) => /^\/compute\/(automations|automation-runs|workflows|workflow-runs)/.test(entry.path))
console.log(`Unanswered routes of this part: ${ours.length}`)
for (const entry of ours) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected.slice(0, 10)) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
const failed = results.filter((entry) => !entry.ok)
console.log(`${results.length - failed.length} of ${results.length} steps passed`)
process.exit(failed.length || state.misdirected.length ? 1 : 0)
