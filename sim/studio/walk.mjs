// Walks the outer level of the Workflow Studio against `npm run sim` in headless Chrome: a new workflow
// that starts by itself, its review, a wider edit of an approved one, pause, resume and delete, a
// person who may only look, and the Studio while automatic starts are off.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/studio/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'
import { fromCopy } from '../choose.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

// Every answer of 500 or more counts, and so does any warning of Vue Flow about a wire it cannot draw.
async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } })
  // Every address outside the simulated node is answered here, so the browser never leaves the machine.
  await context.route((url) => !url.href.startsWith(base), (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>An address outside the simulated node.</p>' }))
  const page = await context.newPage()
  const idle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
  page.on('console', (message) => {
    const text = message.text()
    if (message.type() === 'error' && !text.startsWith('Failed to load resource')) problems.push(`console: ${text.slice(0, 240)}`)
    if (text.includes('[Vue Flow]')) problems.push(`vue flow: ${text.slice(0, 240)}`)
    if (text.includes('requires a `DialogTitle`') || text.includes('Missing `Description`')) problems.push(`dialog: ${text.slice(0, 120)}`)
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
  step(`${name} opens ${path.split('?')[0]}`, found.length === 0, found.slice(0, 6).join(' | '))
}

async function tokenOf(session) {
  const seen = session.page.waitForRequest((request) => Boolean(request.headers().authorization), { timeout: 20_000 })
  await session.page.goto(`${base}/app/compute?tab=workflows`)
  return (await seen).headers().authorization
}

async function api(token, path, node = 'n1', init = {}) {
  const prefix = node === 'n1' ? '/api/v1' : `/__sim/nodes/${node}/api/v1`
  const response = await fetch(`${base}${prefix}${path}`, { ...init, headers: { Authorization: token, 'Content-Type': 'application/json', ...(init.headers ?? {}) } })
  return response.status === 204 ? null : response.json()
}

async function attempt(name, part, session = null) {
  try {
    await part()
  } catch (error) {
    if (session) await shot(session, `failed-${name.replace(/[^a-z]+/gi, '-')}`).catch(() => {})
    step(name, false, String(error.message ?? error).split('\n')[0].slice(0, 200))
  }
}

/** Clicks and waits for the one answer of a route; the answer, or null when none came. */
async function answerOf(session, pattern, method, act) {
  const answer = session.page.waitForResponse((response) => pattern.test(new URL(response.url()).pathname) && response.request().method() === method, { timeout: 20_000 })
  await act()
  const found = await answer.catch(() => null)
  await session.idle()
  return found
}

const dialog = (page) => page.getByRole('dialog')
/** Presses a button of the open dialog and waits until the dialog is gone. */
async function press(page, name) {
  await dialog(page).getByRole('button', { name, exact: true }).click()
  await dialog(page).waitFor({ state: 'detached' })
}
const text = (page) => page.evaluate(() => document.querySelector('main')?.innerText ?? document.body.innerText)

async function buildNew(session) {
  const { page } = session
  await visit(session, '/app/compute/workflows/new', 'member-new')
  const conditions = page.locator('[data-conditions]')
  await conditions.getByRole('button', { name: 'Add condition' }).waitFor()
  const empty = (await conditions.getByRole('listitem').count()) === 0
  const manual = await page.locator('[data-trigger]').allInnerTexts()
  step('a new workflow opens the Studio at once with Manual and no conditions', empty && manual.length === 1 && manual[0].includes('Manual') && !(await dialog(page).count()), manual.join(' | ').replace(/\n/g, ' '))
  await page.getByRole('button', { name: 'Add Schedule' }).click()
  await dialog(page).getByRole('button', { name: 'Add', exact: true }).click()
  step('Add refuses a schedule without its time', (await dialog(page).innerText()).includes('Choose a time.'))
  await dialog(page).getByLabel('Time', { exact: true }).fill('06:00')
  await shot(session, 'member-trigger-form')
  await press(page, 'Add')
  await page.getByRole('button', { name: 'Conditions' }).click()
  await page.getByRole('button', { name: 'Add Days of the week' }).click()
  for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) await dialog(page).getByRole('checkbox', { name: day }).check()
  await shot(session, 'member-condition-form')
  step('a condition of days says whether it holds now', /Holds now|Does not hold now/.test(await dialog(page).innerText()))
  await press(page, 'Add')
  await page.getByRole('button', { name: 'Add FastQC' }).click()
  await page.getByRole('button', { name: 'Follow-up steps' }).click()
  await page.getByRole('button', { name: 'Add Copy files' }).click()
  await shot(session, 'member-step-form')
  await press(page, 'Add')
  await session.idle()
  await shot(session, 'member-new-built')
  const cards = await page.evaluate(() => ({ trigger: document.querySelectorAll('[data-trigger]').length, conditions: document.querySelectorAll('[data-conditions]').length, stage: document.querySelectorAll('[data-stage]').length }))
  step('triggers, conditions, tools and steps after them stand on one canvas', cards.trigger === 2 && cards.conditions === 1 && cards.stage === 1, JSON.stringify(cards))
  await page.getByRole('button', { name: /Save version/ }).click()
  step('Save asks the name last', (await dialog(page).innerText()).includes('Name the workflow'))
  await dialog(page).getByLabel('Name').fill('Nightly reads')
  const saved = await answerOf(session, /\/compute\/automations\/save$/, 'POST', () => dialog(page).getByRole('button', { name: 'Save', exact: true }).click())
  await page.waitForURL(/\/edit\?node=/).catch(() => {})
  await session.idle()
  await shot(session, 'member-new-saved')
  step('the tools and what starts them are saved in one call', saved?.status() === 200, saved ? String(saved.status()) : 'no request')
  const asked = await answerOf(session, /\/request-approval$/, 'POST', () => page.getByRole('button', { name: 'Ask for approval' }).first().click())
  await shot(session, 'member-new-asked')
  step('the member asks for approval', asked?.status() === 200 && (await text(page)).includes('waits for approval'), asked ? String(asked.status()) : 'no request')
  return page.url().replace(base, '')
}

async function copy(session) {
  const { page } = session
  await visit(session, '/app/compute/workflows/new', 'member-copy-start')
  await fromCopy(page)
  await dialog(page).getByRole('button', { name: 'Copy Nightly quality check' }).click()
  await page.waitForURL(/copy=/)
  await session.idle()
  await shot(session, 'member-copy')
  const body = await text(page)
  const cards = await page.evaluate(() => ({ triggers: document.querySelectorAll('[data-trigger]').length, steps: document.querySelectorAll('[data-step]').length }))
  step('a copy keeps the tools, triggers and conditions and starts nothing until approved', body.includes('A copy of Nightly quality check is open') && body.includes('starts nothing until a group admin approves it') && cards.triggers === 2 && cards.steps === 3 && body.includes('Monday to Friday'), JSON.stringify(cards))
}

async function review(session, path) {
  const { page } = session
  await visit(session, path, 'admin-waiting')
  const waits = await page.locator('[data-waiting]').innerText().catch(() => '')
  step('a group admin sees what waits', waits.includes('approval to start'), waits.replace(/\n/g, ' '))
  await page.getByRole('button', { name: 'Review', exact: true }).first().click()
  await session.idle()
  await shot(session, 'admin-review')
  const box = await dialog(page).innerText()
  step('the review names the workflow and what changes', box.includes('Review Nightly reads') && box.includes('What changes') && box.includes('Approve'), box.slice(0, 160).replace(/\n/g, ' '))
  const approved = await answerOf(session, /\/approve$/, 'POST', () => dialog(page).getByRole('button', { name: 'Approve' }).click())
  await shot(session, 'admin-approved')
  step('the group admin approves it', approved?.status() === 200 && (await text(page)).includes('Approved Nightly reads.'), approved ? String(approved.status()) : 'no request')
}

async function widen(session, workflowId) {
  const { page } = session
  await visit(session, `/app/compute/workflows/${workflowId}/edit`, 'member-approved')
  step('an approved workflow shows that it is on', (await text(page)).includes('Revision'))
  await page.getByRole('button', { name: 'Follow-up steps' }).click()
  await page.getByRole('button', { name: 'Add Send a notice' }).click()
  await press(page, 'Add')
  const saved = await answerOf(session, /\/compute\/automations\/save$/, 'POST', () => page.getByRole('button', { name: /Save version/ }).click())
  await shot(session, 'member-widened')
  const after = await text(page)
  const on = await page.locator('[data-state-line]').getByText('On', { exact: true }).count()
  step('a wider edit waits for approval while the approved one keeps working', saved?.status() === 200 && /Approved version still runs/.test(after) && on === 1, saved ? `${saved.status()}, ${on} On` : 'no request')
}

async function onlyLook(session, path) {
  const { page } = session
  await visit(session, path, 'member-show-changes')
  await page.getByRole('button', { name: 'Show changes' }).first().click()
  await session.idle()
  await shot(session, 'member-changes-dialog')
  const box = await dialog(page).innerText()
  step('a person who may only look reads "Changes to" and Close alone', box.includes('Changes to Count genes in office hours') && !box.includes('Approve') && box.includes('Close'), box.slice(0, 120).replace(/\n/g, ' '))
  await page.keyboard.press('Escape')
}

async function lifecycle(session, path) {
  const { page } = session
  await visit(session, path, 'member-lifecycle')
  const menu = () => page.getByRole('button', { name: 'More' }).click()
  const paused = await answerOf(session, /\/pause$/, 'POST', async () => { await menu(); await page.getByRole('menuitem', { name: 'Pause' }).click() })
  await shot(session, 'member-paused')
  step('a member pauses a workflow', paused?.status() === 200 && (await text(page)).includes('Paused'), paused ? String(paused.status()) : 'no request')
  const resumed = await answerOf(session, /\/resume$/, 'POST', async () => { await menu(); await page.getByRole('menuitem', { name: 'Resume' }).click() })
  step('a member resumes it', resumed?.status() === 200, resumed ? String(resumed.status()) : 'no request')
  await menu()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const deleted = await answerOf(session, /\/compute\/automations\/[^/]+$/, 'DELETE', () => dialog(page).getByRole('button', { name: 'Delete' }).click())
  await page.waitForURL(/#monitor-workflows/).catch(() => {})
  step('a member deletes it and lands on the list', deleted?.status() === 204 && page.url().includes('#monitor-workflows'), deleted ? String(deleted.status()) : 'no request')
}

async function readOnly(session, workflowId) {
  const { page } = session
  await visit(session, `/app/compute/workflows/${workflowId}/edit`, 'reader-public')
  const body = await text(page)
  const steps = await page.locator('[data-step]').count()
  step('a person who may only read sees the tools, no Save and no parts, and that the starts are not readable',
    steps > 0 && body.includes('You cannot read its triggers') && !(await page.getByRole('button', { name: /Save version/ }).count()) && !(await page.getByRole('button', { name: 'Add Schedule' }).count()),
    `${steps} tool cards`)
}

async function featureOff(session, token, groupId, workflowId) {
  const { page } = session
  await api(token, '/system/realm/features', 'n1', { method: 'PUT', body: JSON.stringify({ features: { automations: { mode: 'scoped', default: true, groups: { [groupId]: false } } } }) })
  await visit(session, `/app/compute/workflows/${workflowId}/edit`, 'member-feature-off')
  const body = await text(page)
  step('while automatic starts are off the Studio says why and offers only the tools', body.includes('Automatic workflow starts are turned off') && !(await page.getByRole('button', { name: 'Add Schedule' }).count()) && (await page.getByRole('button', { name: 'Add FastQC' }).count()) > 0, body.slice(0, 200).replace(/\n/g, ' '))
  await api(token, '/system/realm/features', 'n1', { method: 'PUT', body: JSON.stringify({ features: {} }) })
}

// A workflow with triggers, conditions and steps opens with readable cards, its wire legend clear of
// the floating assistant button, and Fit view shows every card.
async function readable(session, path) {
  const { page } = session
  for (const [width, height] of [[1440, 900], [1280, 800], [1100, 800]]) {
    await page.setViewportSize({ width, height })
    await page.goto(`${base}${path}`)
    await session.idle()
    await page.locator('.workflow-canvas .vue-flow__node').first().waitFor()
    await shot(session, `member-studio-opens-${width}`)
    const zoom = Number.parseInt(await page.locator('[data-zoom]').innerText())
    const clear = await page.evaluate(() => {
      const last = [...document.querySelectorAll('ul[aria-label="Kinds of wire"] li')].at(-1)
      const bar = last?.closest('ul')?.parentElement?.getBoundingClientRect()
      const seen = [0, 20, 40, 60].map((down) => {
        window.scrollTo(0, down)
        const box = last.getBoundingClientRect()
        const hit = document.elementFromPoint(box.right - 4, box.top + box.height / 2)
        return box.right <= bar.right && (!hit || last.contains(hit))
      })
      window.scrollTo(0, 0)
      return seen.every(Boolean)
    })
    step(`member opens a workflow with triggers at a readable size at ${width} px`, zoom >= 85, `${zoom} %`)
    step(`member reads the whole wire legend at ${width} px`, clear)
    await page.getByRole('button', { name: 'Fit view' }).click()
    await session.idle()
    const inside = await page.evaluate(() => {
      const pane = document.querySelector('.workflow-canvas .vue-flow')?.getBoundingClientRect()
      return [...document.querySelectorAll('.workflow-canvas .vue-flow__node')].every((node) => {
        const box = node.getBoundingClientRect()
        return box.left >= pane.left - 1 && box.right <= pane.right + 1 && box.top >= pane.top - 1 && box.bottom <= pane.bottom + 1
      })
    })
    step(`member sees every card with Fit view at ${width} px`, inside)
  }
  await page.setViewportSize({ width: 1440, height: 1200 })
}

// Opens a tool's details, a step's Configure, a wire and a trigger form; none may miss its title or description.
async function dialogs(session, workflowId) {
  const { page } = session
  const before = session.problems.length
  const opened = []
  const close = async (name) => {
    await dialog(page).first().waitFor()
    opened.push(name)
    await page.keyboard.press('Escape')
    await dialog(page).first().waitFor({ state: 'detached' })
  }
  await visit(session, `/app/compute/workflows/${workflowId}/edit`, 'member-dialogs')
  await page.locator('.vue-flow__edge').first().waitFor()
  await page.getByRole('button', { name: 'Fit view' }).click()
  await session.idle()
  await page.locator('button[title]').filter({ hasText: /FastQC/ }).first().click()
  await close('tool details')
  await page.locator('.vue-flow__node').getByRole('button', { name: 'Configure' }).first().click()
  await close('Configure')
  const points = await page.evaluate(() => [...document.querySelectorAll('.vue-flow__edge path')].map((path) => {
    const point = path.getPointAtLength(path.getTotalLength() / 2)
    const matrix = path.getScreenCTM()
    return { x: point.x * matrix.a + matrix.e, y: point.y * matrix.d + matrix.f }
  }).filter((point) => point.x > 0 && point.y > 0 && point.x < 1440 && point.y < 1200))
  for (const point of points) {
    await page.mouse.click(point.x, point.y)
    if (await dialog(page).count()) break
  }
  await close('wire')
  await page.getByRole('button', { name: 'Add Schedule' }).click()
  await close('trigger form')
  const missing = session.problems.slice(before).filter((entry) => entry.startsWith('dialog:'))
  step('no dialog of the Studio misses its title or description', opened.length === 4 && !missing.length, `${opened.join(', ')}${missing.length ? ` | ${missing.join(' | ')}` : ''}`)
}

await fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action: 'reset' }), redirect: 'manual' })
const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  const lena = await signIn(browser, 'Lena Fischer')
  const token = await tokenOf(lena)
  const group = ((await api(token, '/access/groups')).groups ?? []).find((entry) => entry.display_name === 'Plant genomics')
  const workflows = (await api(token, `/compute/workflows?group_id=${group.group_id}`)).items
  const automations = (await api(token, `/compute/automations?group_id=${group.group_id}`, 'n3')).items
  const named = (name) => automations.find((entry) => entry.name === name)
  let built = null
  await attempt('member builds a workflow that starts by itself', async () => (built = await buildNew(lena)), lena)
  if (built) {
    const jonas = await signIn(browser, 'Jonas Weber')
    await attempt('group admin reviews it', () => review(jonas, built), jonas)
    await jonas.context.close()
  }
  await attempt('member starts from a copy', () => copy(lena), lena)
  await attempt('member widens an approved workflow', () => widen(lena, workflows.find((entry) => entry.name === 'Nightly quality check').workflow_id), lena)
  const office = named('Count genes in office hours')
  await attempt('member reads a waiting change', () => onlyLook(lena, `/app/compute/automations/${office.automation_id}/edit?node=${office.host_node}`))
  const hello = named('Say hello on demand')
  await attempt('member pauses, resumes and deletes', () => lifecycle(lena, `/app/compute/automations/${hello.automation_id}/edit?node=${hello.host_node}`))
  const nightly = named('Nightly quality check')
  await attempt('member opens a workflow at a readable size', () => readable(lena, `/app/compute/automations/${nightly.automation_id}/edit?node=${nightly.host_node}`), lena)
  await attempt('member opens the dialogs of the Studio', () => dialogs(lena, workflows.find((entry) => entry.name === 'Nightly quality check').workflow_id), lena)
  const tom = await signIn(browser, 'Tom Becker')
  await attempt('a person who may only look', () => readOnly(tom, workflows.find((entry) => entry.name === 'Nightly quality check').workflow_id), tom)
  await tom.context.close()
  const maria = await signIn(browser, 'Maria Keller')
  const adminToken = await tokenOf(maria)
  await attempt('the Studio while automatic starts are off', () => featureOff(lena, adminToken, group.group_id, workflows.find((entry) => entry.name === 'Variant calls').workflow_id), lena)
  await maria.context.close()
  await lena.context.close()
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const ours = state.missed.filter((entry) => /^\/compute\/(workflows|automations|automation-runs)/.test(entry.path))
console.log(`501 answers of the Studio's routes: ${ours.length}`)
for (const entry of ours) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
