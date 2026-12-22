// Walks an applet's versions and their approval in the real portal against `npm run sim`: release,
// request, change and withdraw as a member; review, approve, reject, a request decided meanwhile,
// roll back and take down as a group admin; grants, a reader, applets off and an offline node.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/appletversions/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const sim = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action, value }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' })
// Fresh example data, so every walk starts alike.
await sim('reset')
const world = await (await fetch(`${base}/__sim/state.json`)).json()
const patterns = world.table.map((route) => {
  const [method, path] = route.key.split(' ')
  return { method, area: route.area, pattern: new RegExp(`^${path.replace(/\{\w+\}/g, '[^/]+')}$`) }
})
const areaOf = (method, url) => patterns.find((entry) => entry.method === method && entry.pattern.test(new URL(url).pathname.replace(/^(\/__sim\/nodes\/n\d+)?\/api\/v1/, '')))?.area ?? 'not in the table'

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function attempt(name, run) {
  try {
    await run()
  } catch (error) {
    step(name, false, String(error).split('\n')[0].slice(0, 200))
  }
}

async function signIn(browser, person, { reader = false, width = 1440, height = 1200 } = {}) {
  const context = await browser.newContext({ viewport: { width, height } })
  await context.addInitScript(() => {
    if (!window.localStorage.getItem('aruna.theme')) window.localStorage.setItem('aruna.theme', 'light')
  })
  const page = await context.newPage()
  const settle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    const method = response.request().method()
    if (response.status() === 501 && areaOf(method, response.url()) !== 'applets') return
    if (response.status() >= 500 && !offline) problems.push(`${response.status()} ${method} ${response.url().replace(base, '')}`)
  })
  // The simulated realm has no member who only reads, so the account answer gives one the viewer role.
  if (reader) await page.route(/\/api\/v1\/access\/users\/me$/, async (route) => {
    const answer = await route.fetch()
    const body = await answer.json()
    for (const group of body.groups) {
      const root = `/${body.realm.realm_id}/g/${group.group_id}`
      group.roles = [{ role_id: 'viewer', name: 'viewer', permissions: { [`${root}/meta/**`]: 'Read', [`${root}/data/**`]: 'Read' } }]
    }
    await route.fulfill({ response: answer, json: body })
  })
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await settle()
  return { context, page, problems, settle, label: reader ? 'reader' : person.split(' ')[0].toLowerCase() }
}

async function shot(session, name, fullPage = true) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage })
}

/** A page at both sizes, light and dark, for the check by eye; it ends light at its first size. */
async function views(session, name) {
  if (!shots) return
  const { page } = session
  const first = page.viewportSize()
  for (const theme of ['light', 'dark']) {
    await page.evaluate((mode) => window.localStorage.setItem('aruna.theme', mode), theme)
    for (const [width, height] of [[1440, 1200], [1280, 800]]) {
      await page.setViewportSize({ width, height })
      await page.reload()
      await session.settle()
      await shot(session, `${name}-${width}-${theme}`)
    }
  }
  await page.evaluate(() => window.localStorage.setItem('aruna.theme', 'light'))
  await page.setViewportSize(first)
  await page.reload()
  await session.settle()
}

/** An open dialog, light and dark, without closing it. */
async function dialogViews(session, name) {
  if (!shots) return
  for (const dark of [false, true]) {
    await session.page.evaluate((on) => document.documentElement.classList.toggle('dark', on), dark)
    // Colors change through CSS transitions; the picture waits until they ended.
    await session.page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => null))))
    await shot(session, `${name}-${dark ? 'dark' : 'light'}`, false)
  }
  await session.page.evaluate(() => document.documentElement.classList.remove('dark'))
}

async function visit(session, path) {
  await session.page.goto(`${base}${path}`)
  await session.settle()
}

const text = async (locator) => ((await locator.count()) ? (await locator.first().innerText()).replace(/\s+/g, ' ') : '')
const said = (page) => text(page.locator('[data-applet-said]'))
const waitSaid = (page, words) => page.locator('[data-applet-said]', { hasText: words }).first().waitFor().then(() => true, () => false)
const dialog = (page) => page.getByRole('dialog')
const versionRow = (page, version) => page.locator(`tr[data-version-row="${version}"]`)
const approvalRow = (page, name) => page.locator(`tr[data-approval-row="${name}"]`)
const approvalNames = (page) => page.locator('tr[data-approval-row]').evaluateAll((rows) => rows.map((row) => [row.getAttribute('data-approval-row'), row.getAttribute('data-approval-kind')]))
const count = async (page) => {
  const badge = page.locator('[data-approvals-count]')
  return (await badge.count()) ? Number((await badge.innerText()).trim()) : null
}

async function tokenOf(session) {
  const seen = session.page.waitForRequest((request) => Boolean(request.headers().authorization), { timeout: 20_000 })
  await session.page.goto(`${base}/app/compute?tab=applets`)
  const token = (await seen).headers().authorization
  await session.settle()
  return token
}

async function api(token, path, { node = 'n1', ...init } = {}) {
  const root = node === 'n1' ? `${base}/api/v1` : `${base}/__sim/nodes/${node}/api/v1`
  const response = await fetch(`${root}${path}`, { ...init, headers: { Authorization: token, 'Content-Type': 'application/json' } })
  const body = await response.text()
  return { status: response.status, body: body ? JSON.parse(body) : null }
}

let offline = false
let applets = []
const named = (name) => applets.find((entry) => entry.name === name)
const workspace = (name, tab = '') => `/app/compute/applets/${named(name).applet_id}?node=${named(name).host_node}${tab ? `&tab=${tab}` : ''}`
const fresh = async (token, name) => (await api(token, `/applets/${named(name).applet_id}`)).body

async function openMenu(page, version) {
  await versionRow(page, version).locator('[data-version-menu]').click()
  return page.getByRole('menu')
}

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })
const sessions = []
try {
  const lena = await signIn(browser, 'Lena Fischer')
  sessions.push(lena)
  const lenaToken = await tokenOf(lena)
  const groups = (await api(lenaToken, '/access/groups')).body.groups ?? []
  const plant = groups.find((entry) => entry.display_name === 'Plant genomics').group_id
  applets = (await api(lenaToken, `/applets?group_id=${plant}`)).body.items
  await lena.page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), plant)
  const approvals = `/app/groups/${plant}?tab=approvals`

  // ── A member releases, asks, changes and withdraws ─────────────────────────
  await attempt('member withdraws a waiting request', async () => {
    const { page } = lena
    await visit(lena, workspace('Isolate assembly table'))
    await shot(lena, 'overview-waiting')
    const actions = await text(page.locator('[data-applet-waiting]'))
    step('the person who asked gets Change the request, Withdraw and Review', ['Change the request', 'Withdraw', 'Review'].every((word) => actions.includes(word)), actions.slice(0, 120))
    await page.locator('[data-applet-withdraw]').click()
    await dialog(page).getByRole('button', { name: 'Withdraw' }).click()
    step('member withdraws the request and the page says so', await waitSaid(page, 'Withdrew the request for Isolate assembly table.'), await said(page))
    step('nothing waits after the withdrawal', (await page.locator('[data-applet-waiting]').count()) === 0)
  })
  await attempt('member releases static files', async () => {
    const { page } = lena
    await visit(lena, workspace('Isolate assembly table', 'versions'))
    await views(lena, 'versions')
    step('the Versions tab lists each version, newest first', JSON.stringify(await page.locator('tr[data-version-row]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-version-row')))) === '["2","1"]')
    await page.locator('[data-versions-release]').click()
    await page.locator('[data-release-folder]').fill('site')
    await page.locator('[data-release-send]').click()
    await page.locator('[data-release-error]').waitFor()
    step('a folder that is not in the source is refused in plain words, in the dialog', (await text(page.locator('[data-release-error]'))) === 'That folder or revision is not in the source.', await text(page.locator('[data-release-error]')))
    await dialogViews(lena, 'release')
    await page.locator('[data-release-folder]').fill('')
    await page.locator('[data-release-send]').click()
    step('member releases the static files as a private version', await waitSaid(page, 'Version 3 is a new private version.'), await said(page))
    step('the new version shows as private', (await text(versionRow(page, 3))).includes('Private'))
  })
  await attempt('member asks for approval with an access kind', async () => {
    const { page } = lena
    await page.locator('[data-versions-ask]').click()
    const box = dialog(page)
    await box.getByRole('combobox', { name: 'Who can open it' }).click()
    await page.getByRole('option', { name: 'Anyone with the address' }).click()
    await dialogViews(lena, 'request')
    step('the request starts on the newest private version', (await text(box.getByRole('combobox', { name: 'Version' }))).includes('Version 3, private'))
    await box.locator('[data-request-send]').click()
    step('member asks for approval of version 3', await waitSaid(page, 'Version 3 waits for approval. It shows in the Approvals of Plant genomics.'), await said(page))
    step('the version shows as waiting for approval', (await text(versionRow(page, 3))).includes('Waiting for approval'))
  })
  await attempt('member changes the waiting request', async () => {
    const { page } = lena
    await page.getByRole('tab', { name: 'Overview' }).click()
    await lena.settle()
    await page.locator('[data-applet-request-change]').click()
    const box = dialog(page)
    step('the request dialog says it replaces the one that waits', (await text(box)).includes('The new request replaces the one that waits now.'))
    await box.getByRole('combobox', { name: 'Who can open it' }).click()
    await page.getByRole('option', { name: 'Members of the group' }).click()
    await box.locator('[data-request-send]').click()
    await waitSaid(page, 'Version 3 waits for approval.')
    step('the changed request shows on the overview', (await text(page.locator('[data-applet-waiting]'))).includes('Members of the group'), await text(page.locator('[data-applet-waiting]')))
    await page.locator('[data-applet-withdraw]').click()
    await dialog(page).getByRole('button', { name: 'Withdraw' }).click()
    step('member withdraws the changed request', await waitSaid(page, 'Withdrew the request for'), await said(page))
    await page.getByRole('tab', { name: 'Versions' }).click()
    await lena.settle()
    const menu = await openMenu(page, 3)
    await menu.getByRole('menuitem', { name: 'Request approval' }).click()
    await dialog(page).locator('[data-request-send]').click()
    step('member asks again from the version menu', await waitSaid(page, 'Version 3 waits for approval.'), await said(page))
  })

  // ── A member who may only read ─────────────────────────────────────────────
  const reader = await signIn(browser, 'Lena Fischer', { reader: true })
  sessions.push(reader)
  await attempt('reader sees the versions and no changing step', async () => {
    const { page } = reader
    await visit(reader, workspace('Isolate assembly table', 'versions'))
    await shot(reader, 'versions')
    const rows = await page.locator('tr[data-version-row]').count()
    const steps = await page.locator('[data-version-menu], [data-versions-release], [data-versions-ask]').count()
    step('reader sees every version without a menu, Release or Request', rows === 3 && steps === 0, `rows ${rows}, steps ${steps}`)
    await page.getByRole('tab', { name: 'Overview' }).click()
    step('reader gets no Review, Change the request or Withdraw', (await page.locator('[data-applet-review], [data-applet-request-change], [data-applet-withdraw]').count()) === 0)
    await visit(reader, approvals)
    await approvalRow(page, 'Isolate assembly table').getByRole('button', { name: 'Show changes' }).click()
    await dialog(page).locator('[data-version-changes]').waitFor()
    await reader.settle()
    await shot(reader, 'review', false)
    const box = await text(dialog(page))
    step('reader reads "Changes to" with the request and Close alone', box.includes('Changes to Isolate assembly table') && box.includes('Access after approval') && !/\bApprove\b|\bReject\b/.test(box) && box.includes('Close'), box.slice(0, 140))
    await dialog(page).getByRole('button', { name: 'Close' }).first().click()
  })

  // ── A group admin decides in the group's Approvals ─────────────────────────
  const jonas = await signIn(browser, 'Jonas Weber', { width: 1280, height: 800 })
  sessions.push(jonas)
  const jonasToken = await tokenOf(jonas)
  await attempt('group admin finds the waiting versions', async () => {
    const { page } = jonas
    await visit(jonas, approvals)
    await views(jonas, 'approvals')
    const found = await approvalNames(page)
    const mine = found.filter(([, kind]) => kind === 'applet').map(([name]) => name).sort()
    step('the applet versions that wait show in Approvals', JSON.stringify(mine) === '["Isolate assembly table","Submit reads"]', JSON.stringify(found))
    step('the tab counts every row', (await count(page)) === found.length, `${await count(page)} of ${found.length}`)
    await page.locator('[data-approval-chips]').getByRole('button', { name: /^Applet versions/ }).click()
    step('the chip shows applet versions only', (await approvalNames(page)).every(([, kind]) => kind === 'applet'))
    await page.getByLabel('Find a request').fill('nothing like this')
    await page.locator('[data-approvals-clear]').click()
    step('Clear filters brings every row back', (await approvalNames(page)).length === found.length && (await page.getByLabel('Find a request').inputValue()) === '')
  })
  await attempt('group admin reviews and approves', async () => {
    const { page } = jonas
    const before = await count(page)
    await approvalRow(page, 'Isolate assembly table').getByRole('button', { name: 'Review' }).click()
    const box = dialog(page)
    await box.locator('[data-version-changes]').waitFor()
    await jonas.settle()
    await dialogViews(jonas, 'review')
    const words = await text(box)
    step('the review shows four facts and what changes', ['Kind', 'Asked by', 'Asked on', 'Group', 'Access after approval', 'Files', 'Packages'].every((word) => words.includes(word)) && words.includes('Lena Fischer'), words.slice(0, 160))
    step('the review says the node keeps no note with a rejection', words.includes('The node keeps no note with a rejection.'))
    await box.getByRole('button', { name: 'Approve' }).click()
    await page.locator('[data-approvals-said]', { hasText: 'Approved Isolate assembly table.' }).waitFor()
    await jonas.settle()
    step('the approved row leaves and the count falls', (await approvalRow(page, 'Isolate assembly table').count()) === 0 && (await count(page)) === before - 1, `${before} to ${await count(page)}`)
    step('the node serves the approved version', (await fresh(jonasToken, 'Isolate assembly table')).live_version === 3)
  })
  await attempt('group admin rejects another', async () => {
    const { page } = jonas
    await approvalRow(page, 'Submit reads').getByRole('button', { name: 'Review' }).click()
    await dialog(page).locator('[data-version-changes]').waitFor()
    await dialog(page).getByRole('button', { name: 'Reject' }).click()
    await page.locator('[data-approvals-said]', { hasText: 'Rejected Submit reads.' }).waitFor()
    const after = await fresh(jonasToken, 'Submit reads')
    step('a rejection leaves no request and no note, and version 3 keeps serving', after.pending === null && after.live_version === 3 && (await approvalRow(page, 'Submit reads').count()) === 0)
  })
  await attempt('a request decided elsewhere while the review is open', async () => {
    const { page } = jonas
    const sheet = await fresh(lenaToken, 'Sample sheet check')
    const asked = await api(lenaToken, `/applets/${sheet.applet_id}/request-approval`, { method: 'POST', body: JSON.stringify({ version: 3, access: 'group_members', expected_revision: sheet.revision }) })
    step('a member asks for version 3 of Sample sheet check', asked.status === 200, String(asked.status))
    await visit(jonas, approvals)
    await approvalRow(page, 'Sample sheet check').getByRole('button', { name: 'Review' }).click()
    await dialog(page).locator('[data-version-changes]').waitFor()
    const meanwhile = await api(jonasToken, `/applets/${sheet.applet_id}/reject`, { method: 'POST', body: JSON.stringify({ expected_revision: asked.body.revision }) })
    step('someone rejects it through the node meanwhile', meanwhile.status === 200, String(meanwhile.status))
    await dialog(page).getByRole('button', { name: 'Approve' }).click()
    await page.locator('[data-review-stale]').waitFor()
    await shot(jonas, 'review-stale', false)
    const footer = await dialog(page).getByRole('button').allInnerTexts()
    step('the review says so and offers Close alone', footer.filter((label) => /Approve|Reject|Cancel/.test(label)).length === 0 && footer.some((label) => label.trim() === 'Close'), JSON.stringify(footer))
    await dialog(page).getByRole('button', { name: 'Close' }).first().click()
    await page.locator('[data-approvals-said]', { hasText: 'Sample sheet check no longer waits.' }).waitFor()
    await jonas.settle()
    step('the version decided meanwhile leaves the list with its line', (await approvalRow(page, 'Sample sheet check').count()) === 0)
  })

  // ── Roll back and take down ───────────────────────────────────────────────
  await attempt('group admin rolls back and takes a version down', async () => {
    const { page } = jonas
    await visit(jonas, workspace('Submit reads', 'versions'))
    await shot(jonas, 'versions')
    let menu = await openMenu(page, 2)
    await menu.getByRole('menuitem', { name: 'Roll back to this version' }).click()
    await dialog(page).getByRole('button', { name: 'Roll back' }).click()
    step('group admin rolls back to version 2', (await waitSaid(page, 'Submit reads serves version 2 again.')) && (await text(versionRow(page, 2))).includes('Live'), await said(page))
    menu = await openMenu(page, 4)
    const items = await text(menu)
    step('a private version offers its changes, a request and taking down, no rollback', items.includes('Show changes') && items.includes('Request approval') && items.includes('Take this version down') && !items.includes('Roll back'), items)
    await menu.getByRole('menuitem', { name: 'Show changes' }).click()
    await dialog(page).locator('[data-version-changes]').waitFor()
    step('Show changes reads what version 4 would change', (await text(dialog(page))).includes('Files'))
    await dialog(page).getByRole('button', { name: 'Close' }).first().click()
    menu = await openMenu(page, 4)
    await menu.getByRole('menuitem', { name: 'Take this version down' }).click()
    await dialog(page).getByRole('button', { name: 'Take down' }).click()
    step('group admin takes version 4 down', (await waitSaid(page, 'Version 4 is taken down.')) && (await text(versionRow(page, 4))).includes('Taken down'), await said(page))
    step('a version taken down has no menu', (await versionRow(page, 4).locator('[data-version-menu]').count()) === 0)
  })

  // ── A version that asks for grants needs a group admin ─────────────────────
  await attempt('grants need a group admin', async () => {
    const sheet = await fresh(jonasToken, 'Sample sheet check')
    const realm = (await api(jonasToken, '/access/users/me')).body.realm.realm_id
    const read = `/${realm}/g/${plant}/data/${sheet.host_node}/plant-rnaseq-raw/reference/**`
    const asked = await api(jonasToken, `/applets/${sheet.applet_id}/request-approval`, { method: 'POST', body: JSON.stringify({ version: 3, access: 'group_members', grants: { read: [read] }, expected_revision: sheet.revision }) })
    step('a group admin asks for version 3 with a read grant', asked.status === 200, JSON.stringify(asked.body).slice(0, 160))
    const { page } = lena
    await visit(lena, approvals)
    await approvalRow(page, 'Sample sheet check').getByRole('button', { name: 'Review' }).click()
    await dialog(page).locator('[data-version-changes]').waitFor()
    await lena.settle()
    await shot(lena, 'review-grants', false)
    const words = await text(dialog(page))
    step('a member may reject it but not approve, and reads why', words.includes('Reject') && !/\bApprove\b/.test(words) && (await text(dialog(page).locator('[data-review-missing]'))) === 'It asks for grants, so a group admin of Plant genomics approves it.', words.slice(-200))
    await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  })

  // ── Applets off for the group ──────────────────────────────────────────────
  const maria = await signIn(browser, 'Maria Keller')
  sessions.push(maria)
  const mariaToken = await tokenOf(maria)
  await attempt('applets off for the group', async () => {
    const sheet = await fresh(lenaToken, 'Sample sheet check')
    const asked = await api(lenaToken, `/applets/${sheet.applet_id}/request-approval`, { method: 'POST', body: JSON.stringify({ version: 3, access: 'group_members', expected_revision: sheet.revision }) })
    step('a member asks again, without grants, which replaces the request that waits', asked.status === 200 && asked.body.pending.requested_by !== sheet.pending.requested_by, String(asked.status))
    const current = (await api(mariaToken, '/system/realm/features')).body.features
    const features = { ...current, applets: { ...(current.applets ?? { mode: 'scoped', default: true }), groups: { ...(current.applets?.groups ?? {}), [plant]: false } } }
    step('a realm admin turns applets off for the group', (await api(mariaToken, '/system/realm/features', { method: 'PUT', body: JSON.stringify({ features }) })).status === 200)
    const { page } = jonas
    await visit(jonas, approvals)
    await views(jonas, 'approvals-off')
    const who = await text(page.locator('[data-approvals-who]'))
    step('Approvals says applet versions can only be rejected now', who.includes('Applet versions can be rejected, not approved, while applets are turned off for Plant genomics.'), who)
    await approvalRow(page, 'Sample sheet check').getByRole('button', { name: 'Review' }).click()
    await dialog(page).locator('[data-version-changes]').waitFor()
    await jonas.settle()
    await shot(jonas, 'review-off', false)
    const words = await text(dialog(page))
    step('the review offers no Approve and says why, Reject stays', !/\bApprove\b/.test(words) && words.includes('Reject') && (await text(dialog(page).locator('[data-review-missing]'))).startsWith('Applets are off for Plant genomics'), words.slice(-200))
    await dialog(page).getByRole('button', { name: 'Reject' }).click()
    step('the node takes the rejection while applets are off', await page.locator('[data-approvals-said]', { hasText: 'Rejected Sample sheet check.' }).waitFor().then(() => true, () => false))
    const back = await api(mariaToken, '/system/realm/features', { method: 'PUT', body: JSON.stringify({ features: current }) })
    step('a realm admin turns applets on again', back.status === 200)
  })

  // ── A host node that does not answer ─────────────────────────────────────
  await attempt('a host node taken offline', async () => {
    const { page } = jonas
    offline = true
    await sim('offline', 'n2')
    await visit(jonas, approvals)
    await shot(jonas, 'approvals-offline')
    const notices = await page.locator('[data-approvals-unknown]').allInnerTexts()
    const applet = notices.find((entry) => entry.startsWith('Applet versions'))
    step('applet versions show as not known, with the node, and no count', Boolean(applet?.includes('did not answer')) && (await count(page)) === null, JSON.stringify(notices))
    await sim('offline', '')
    offline = false
    await page.locator('[data-approvals-unknown]', { hasText: 'Applet versions' }).getByRole('button', { name: 'Retry' }).click()
    await jonas.settle()
    step('Retry reads them again once the node answers', (await page.locator('[data-approvals-unknown]').count()) === 0 && (await count(page)) !== null)
  })

  for (const session of sessions) step(`${session.label} meets no errors`, !session.problems.length, session.problems.slice(0, 3).join('; '))
} finally {
  await sim('offline', '')
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const own = state.missed.filter((entry) => entry.key && areaOf(entry.method, `${base}/api/v1${entry.path}`) === 'applets')
console.log(`501 answers of the applets area: ${own.length}`)
for (const entry of own) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
process.exitCode = results.every((entry) => entry.ok) && !state.misdirected.length ? 0 : 1
