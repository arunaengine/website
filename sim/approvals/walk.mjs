// Walks a group's Approvals tab in the real portal against `npm run sim`: the count and one row of
// each kind, search and chips, a first approval, a rejected change, a plugin update, a waiting step,
// a member who may only look, a request decided meanwhile, an offline node and the Workflows list.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/approvals/walk.mjs http://127.0.0.1:<port> [shots folder]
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
  await context.addInitScript((mode) => {
    if (!window.localStorage.getItem('aruna.theme')) window.localStorage.setItem('aruna.theme', mode)
  }, theme)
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

/** The same screen at both sizes, light and dark, for the check by eye. */
async function views(session, name) {
  if (!shots) return
  const { page } = session
  for (const theme of ['light', 'dark']) {
    await page.evaluate((mode) => window.localStorage.setItem('aruna.theme', mode), theme)
    for (const [width, height] of [[1440, 1200], [1280, 800]]) {
      await page.setViewportSize({ width, height })
      await page.reload()
      await session.idle()
      await shot(session, `${name}-${width}-${theme}`)
    }
  }
  await page.evaluate(() => window.localStorage.setItem('aruna.theme', 'light'))
  await page.setViewportSize({ width: 1440, height: 1200 })
  await page.reload()
  await session.idle()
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

const text = async (locator) => (await locator.innerText()).replace(/ /g, ' ')
const control = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ action, value }), redirect: 'manual' })

/** The realm token the page sends, to act through the node's routes as that person. */
async function tokenOf(session) {
  const seen = session.page.waitForRequest((request) => Boolean(request.headers().authorization), { timeout: 20_000 })
  await session.page.goto(`${base}/app/compute?tab=workflows`)
  const token = (await seen).headers().authorization
  await session.idle()
  return token
}

async function api(token, path, { node = 'n1', ...init } = {}) {
  const root = node === 'n1' ? `${base}/api/v1` : `${base}/__sim/nodes/${node}/api/v1`
  const response = await fetch(`${root}${path}`, { ...init, headers: { Authorization: token, 'Content-Type': 'application/json' } })
  const body = await response.text()
  return { status: response.status, body: body ? JSON.parse(body) : null }
}

const row = (page, name) => page.locator(`tr[data-approval-row="${name}"]`)
const rows = (page) => page.locator('tr[data-approval-row]').evaluateAll((found) => found.map((entry) => [entry.getAttribute('data-approval-row'), entry.getAttribute('data-approval-kind')]))
const count = async (page) => {
  const badge = page.locator('[data-approvals-count]')
  return (await badge.count()) ? Number((await badge.innerText()).trim()) : null
}
const dialog = (page) => page.getByRole('dialog')
const heldStep = (page) => page.locator('tr[data-approval-row="Share checked reads"][data-approval-kind="step"]')
const said = (page) => text(page.locator('[data-approvals-said]'))

async function automationNamed(token, groupId, name) {
  const listed = await api(token, `/compute/automations?group_id=${groupId}`, { node: 'n3' })
  return listed.body.items.find((entry) => entry.name === name)
}

async function memberLooks(session, groupId) {
  const { page } = session
  await visit(session, `/app/groups/${groupId}?tab=approvals`, 'member-approvals')
  await views(session, 'member-approvals')
  const who = await text(page.locator('[data-approvals-who]'))
  step('member reads who decides and that plugin updates are for group admins', who.includes('A group admin of Plant genomics decides') && who.includes('You can reject applet versions and approve those without grants.') && who.includes('Plugin updates show only to a group admin.'), who)
  const found = await rows(page)
  step('member sees the workflow rows and no plugin row', found.some(([, kind]) => kind === 'workflow') && found.some(([, kind]) => kind === 'step') && !found.some(([, kind]) => kind === 'plugin'), JSON.stringify(found))
  step('member gets no deciding action, a way to look on each row', (await page.locator('tr[data-approval-row]:not([data-approval-kind="applet"])').getByRole('button', { name: 'Review' }).count()) === 0
    && (await row(page, 'Count genes in office hours').getByRole('button', { name: 'Show changes' }).count()) === 1
    && (await heldStep(page).getByRole('link', { name: 'Open run' }).count()) === 1
    && (await text(heldStep(page).locator('td').nth(1))).trim() === 'Run')
  step('member sees the count of what they may see', (await count(page)) === found.length, `${await count(page)} of ${found.length}`)
  await row(page, 'Count genes in office hours').getByRole('button', { name: 'Show changes' }).click()
  await dialog(page).getByText('What changes').waitFor()
  await session.idle()
  await shot(session, 'member-show-changes')
  const box = await text(dialog(page))
  step('member reads "Changes to" with Close alone', box.includes('Changes to Count genes in office hours') && !box.includes('Approve') && box.includes('Close'), box.slice(0, 100).replace(/\n/g, ' '))
  await dialog(page).getByRole('button', { name: 'Close' }).first().click()
}

async function workflowsList(session) {
  const { page } = session
  await visit(session, '/app/compute?tab=workflows', 'admin-workflows-list')
  const entry = page.locator('tr[data-workflow-row="Count genes in office hours"]').getByRole('button', { name: 'Review' })
  await entry.click()
  await dialog(page).getByText('What changes').waitFor()
  await session.idle()
  await shot(session, 'admin-workflows-review')
  const box = await text(dialog(page))
  step('Review on a waiting row of the Workflows list opens the same review', box.includes('Review Count genes in office hours') && box.includes('Approve') && box.includes('Reject'), box.slice(0, 100).replace(/\n/g, ' '))
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
}

async function adminList(session, groupId) {
  const { page } = session
  await visit(session, `/app/groups/${groupId}?tab=approvals`, 'admin-approvals')
  await views(session, 'admin-approvals')
  const found = await rows(page)
  const kinds = new Set(found.map(([, kind]) => kind))
  step('group admin sees one row of each kind', ['workflow', 'step', 'plugin'].every((kind) => kinds.has(kind)) && found.some(([name]) => name === 'Archive quality reports'), JSON.stringify(found))
  step('the tab counts every row', (await count(page)) === found.length, `${await count(page)} of ${found.length}`)
  const chips = (await page.locator('[data-approval-chips] button[aria-pressed]').allInnerTexts()).join(' ')
  const numbers = [...chips.matchAll(/(\d+)/g)].map((match) => Number(match[1]))
  step('the chips add up to All', numbers.length === 4 && numbers[0] === numbers[1] + numbers[2] + numbers[3], chips.replace(/\s+/g, ' '))
  await page.getByLabel('Find a request').fill('Archive')
  step('search finds a request by its name', JSON.stringify((await rows(page)).map(([name]) => name)) === '["Archive quality reports"]')
  await page.getByLabel('Find a request').fill('')
  await page.locator('[data-approval-chips]').getByRole('button', { name: /^Plugin updates/ }).click()
  const plugins = await rows(page)
  step('the chip filters by kind', plugins.length === 1 && plugins[0][1] === 'plugin', JSON.stringify(plugins))
  await page.locator('[data-approval-chips]').getByRole('button', { name: /^All/ }).click()
  return found.length
}

// `?open=workflow:<id>` opens that review at once; the Monitor's Needs you list leads there.
async function byAddress(session, groupId) {
  const { page } = session
  await page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), groupId)
  await visit(session, '/app/workbench?tab=monitor', 'admin-monitor')
  const waiting = page.locator('[data-monitor-waiting] li', { hasText: 'Count genes in office hours' }).getByRole('link', { name: 'Review' })
  await waiting.click()
  await dialog(page).getByText('What changes').waitFor()
  await session.idle()
  await shot(session, 'admin-approvals-opened')
  const box = await text(dialog(page))
  step('Review in the Monitor opens the review of a waiting workflow', box.includes('Review Count genes in office hours') && page.url().includes('tab=approvals') && !page.url().includes('open='), page.url().replace(base, ''))
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await visit(session, `/app/groups/${groupId}?tab=approvals&open=workflow:01AAAAAAAAAAAAAAAAAAAAAAAA`, 'admin-approvals-gone')
  await page.locator('[data-approvals-said]').waitFor()
  step('an address of a request that no longer waits says so in one line', (await said(page)) === 'Request no longer pending' && !(await dialog(page).count()), await said(page))
}

async function decide(session, name, button, expect) {
  const { page } = session
  const before = await count(page)
  await row(page, name).getByRole('button', { name: 'Review' }).click()
  await dialog(page).getByRole('button', { name: button }).click()
  await page.getByText(expect).waitFor()
  await session.idle()
  await shot(session, `admin-${button.toLowerCase()}-${name.split(' ')[0].toLowerCase()}`)
  const after = await count(page)
  step(`${button} ${name}: the row leaves and the count falls`, (await row(page, name).count()) === 0 && (before === 1 ? after === null : after === before - 1), `${before} to ${after}`)
}

async function waitingStep(session, groupId) {
  const { page } = session
  await heldStep(page).getByRole('link', { name: 'Review' }).click()
  await page.waitForURL(/workflow-starts\//)
  await session.idle()
  await page.locator('[data-decision]').getByRole('button', { name: 'Approve' }).click()
  await dialog(page).getByRole('button', { name: 'Approve' }).click()
  await page.locator('[data-start-said]').waitFor()
  await session.idle()
  await shot(session, 'admin-step-approved')
  step('group admin decides a waiting step on its run page', (await text(page.locator('[data-start-said]'))).includes('is approved'))
  await page.goBack()
  await session.idle()
  if (!page.url().includes('tab=approvals')) await visit(session, `/app/groups/${groupId}?tab=approvals`, 'admin-after-step')
  step('the step leaves the list after its decision', (await heldStep(page).count()) === 0)
}

async function meanwhile(session, token, adminToken, groupId) {
  const { page } = session
  const draft = await automationNamed(token, groupId, 'Share results')
  const asked = await api(token, `/compute/automations/${draft.automation_id}/request-approval`, { node: 'n3', method: 'POST', body: JSON.stringify({ expected_revision: draft.revision }) })
  step('a member asks for the first approval of a draft', asked.status === 200, String(asked.status))
  await page.reload()
  await session.idle()
  step('the new request shows in the list', (await row(page, 'Share results').count()) === 1)
  const approved = await api(adminToken, `/compute/automations/${draft.automation_id}/approve`, { node: 'n3', method: 'POST', body: JSON.stringify({ expected_revision: asked.body.revision }) })
  step('someone approves it through the node meanwhile', approved.status === 200, String(approved.status))
  await row(page, 'Share results').getByRole('button', { name: 'Review' }).click()
  await page.getByText('Share results was decided or withdrawn.').waitFor()
  await session.idle()
  await shot(session, 'admin-decided-meanwhile')
  step('a request decided meanwhile leaves the list with its line, and no dialog stays', (await row(page, 'Share results').count()) === 0 && (await dialog(page).count()) === 0)
}

async function offline(session, groupId) {
  const { page } = session
  await control('offline', 'n3')
  await visit(session, `/app/groups/${groupId}?tab=approvals`, 'admin-node-offline')
  const notice = page.locator('[data-approvals-unknown]')
  const said = (await notice.count()) ? await text(notice.first()) : ''
  step('an offline node shows its kind as not read, without a count', said.includes('Workflows that wait for approval are not known here.') && (await count(page)) === null, said)
  await control('offline', '')
  await notice.first().getByRole('button', { name: 'Retry' }).click()
  await session.idle()
  step('Retry reads it again once the node answers', (await page.locator('[data-approvals-unknown]').count()) === 0)
}

async function realmAdmin(session, groupId) {
  const { page } = session
  await visit(session, `/app/groups/${groupId}?tab=approvals`, 'realm-admin-approvals')
  await views(session, 'realm-admin-approvals')
  // The rows come from every node that answers; read them once the first one is drawn.
  await page.locator('tr[data-approval-row]').first().waitFor({ timeout: 15000 }).catch(() => {})
  const found = await rows(page)
  step('realm admin decides in a group they administer', found.length > 0 && (await page.locator('tr[data-approval-row]').getByRole('button', { name: 'Review' }).count()) > 0, JSON.stringify(found))
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  await control('reset')
  await control('clear')
  const lena = await signIn(browser, 'Lena Fischer', { theme: 'dark' })
  step('member signs in', lena.page.url().includes('/app'))
  const lenaToken = await tokenOf(lena)
  const groups = (await api(lenaToken, '/access/groups')).body.groups ?? []
  const plant = groups.find((entry) => entry.display_name === 'Plant genomics').group_id
  await attempt('member looks at what waits', () => memberLooks(lena, plant))

  const jonas = await signIn(browser, 'Jonas Weber', { width: 1280, height: 800 })
  step('group-admin signs in', jonas.page.url().includes('/app'))
  const jonasToken = await tokenOf(jonas)
  await attempt('group-admin reviews from the Workflows list', () => workflowsList(jonas))
  await attempt('group-admin reads the list', () => adminList(jonas, plant))
  await attempt('group-admin opens a request by its address', () => byAddress(jonas, plant))
  await attempt('group-admin approves a first approval', () => decide(jonas, 'Count genes in office hours', 'Approve', 'Approved Count genes in office hours.'))
  await attempt('group-admin rejects a change', async () => {
    const before = await automationNamed(jonasToken, plant, 'Archive quality reports')
    await decide(jonas, 'Archive quality reports', 'Reject', 'Rejected Archive quality reports.')
    const after = await automationNamed(jonasToken, plant, 'Archive quality reports')
    step('the approved workflow stays as it was', after.lifecycle === 'active' && after.pending === null && JSON.stringify(after.spec.stages) === JSON.stringify(before.spec.stages))
  })
  await attempt('group-admin approves a plugin update', () => decide(jonas, 'Check FASTQ quality', 'Approve', 'Approved Check FASTQ quality.'))
  await attempt('group-admin decides a waiting step', () => waitingStep(jonas, plant))
  await attempt('a request decided meanwhile', () => meanwhile(jonas, lenaToken, jonasToken, plant))
  await attempt('a node offline', () => offline(jonas, plant))
  await lena.context.close()
  await jonas.context.close()

  const maria = await signIn(browser, 'Maria Keller')
  step('realm-admin signs in', maria.page.url().includes('/app'))
  const soil = groups.length ? (await api(await tokenOf(maria), '/access/groups')).body.groups.find((entry) => entry.display_name === 'Soil microbiome').group_id : ''
  await attempt('realm-admin looks at another group', () => realmAdmin(maria, soil))
  await maria.context.close()
} finally {
  await control('offline', '')
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const ours = state.missed.filter((entry) => /^\/(compute\/(automations|automation-runs)|plugin-installs|plugins)/.test(entry.path))
console.log(`Unanswered routes of this part: ${ours.length}`)
for (const entry of ours) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
