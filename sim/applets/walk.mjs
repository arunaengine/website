// Walks the applet screens of the real portal against `npm run sim` in headless Chrome: the list, the
// workspace and its changes, a reader, a node that does not answer and applets turned off.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/applets/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
// A 501 from another area is expected until that area is simulated; it is listed, not failed.
const OWN = new Set(['applets', 'compute', 'realm', 'account', 'groups', 'notifications', 'search', 'data'])
const results = []
const sim = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action, value }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
// Fresh example data, so every walk starts alike.
await sim('reset')
const world = await (await fetch(`${base}/__sim/state.json`)).json()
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

async function attempt(name, run) {
  try {
    await run()
  } catch (error) {
    step(name, false, String(error).split('\n')[0].slice(0, 200))
  }
}

// The applets' own hosts are not reachable from here; their pages come from the stand-in of the node.
async function standIns(context) {
  await context.route(/^https:\/\/[^/]*apps\.(marburg\.)?example\.org\//, async (route) => {
    const host = new URL(route.request().url()).host
    const found = applets.find((entry) => entry.host === host)
    const page = found && found.live_version !== null ? await fetch(`${base}/__sim/applets/${found.applet_id}/versions/${found.live_version}/`) : null
    await route.fulfill({ status: page?.status ?? 404, contentType: 'text/html', body: page ? await page.text() : 'Not found' })
  })
}

async function signIn(browser, person, { reader = false, viewport = { width: 1440, height: 1200 } } = {}) {
  const context = await browser.newContext({ viewport })
  await standIns(context)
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
    if (response.status() === 501 && !OWN.has(areaOf(method, response.url()))) return
    if (response.status() >= 500) problems.push(`${response.status()} ${method} ${response.url().replace(base, '')}`)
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

async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage: true })
}

async function visit(session, path, name) {
  await session.page.goto(`${base}${path}`)
  await session.settle()
  if (name) await shot(session, name)
}

const text = async (locator) => ((await locator.count()) ? (await locator.first().innerText()).replace(/\s+/g, ' ') : '')
const row = (page, name) => page.locator(`tr[data-applet-row="${name}"]`)
const rowNames = (page) => page.locator('tr[data-applet-row]').evaluateAll((rows) => rows.map((entry) => entry.getAttribute('data-applet-row')))
const said = (page) => page.locator('[data-applet-said]')
const waitSaid = async (page, words) => page.locator('[data-applet-said]', { hasText: words }).first().waitFor().then(() => true, () => false)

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

async function chooseGroup(session, groupId) {
  await session.page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), groupId)
}

async function openWorkspace(session, name, tab = '') {
  await visit(session, '/app/compute?tab=applets')
  await row(session.page, name).waitFor()
  await row(session.page, name).getByRole('link', { name, exact: true }).click()
  await session.page.waitForURL(/\/app\/compute\/applets\/[0-9A-Z]{26}/)
  await session.settle()
  if (tab) {
    await session.page.getByRole('tab', { name: tab }).click()
    await session.settle()
  }
}

let applets = []
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })
const sessions = []
try {
  // ── A member finds and opens an applet ─────────────────────────────────────
  const lena = await signIn(browser, 'Lena Fischer')
  sessions.push(lena)
  step('member signs in', lena.page.url().includes('/app'))
  const lenaToken = await tokenOf(lena)
  const groups = (await api(lenaToken, '/access/groups')).body.groups ?? []
  const plant = groups.find((entry) => entry.display_name === 'Plant genomics').group_id
  applets = (await api(lenaToken, `/applets?group_id=${plant}`)).body.items
  await chooseGroup(lena, plant)
  await attempt('member finds applets', async () => {
    const { page } = lena
    await visit(lena, '/app/compute?tab=applets', 'list')
    const names = await rowNames(page)
    step('member sees the applets in use, ordered by name', names.length === 8 && !names.includes('Field survey 2025') && names.join() === [...names].sort((a, b) => a.localeCompare(b)).join(), names.join(', '))
    const chips = await text(page.locator('[data-applets-chips]'))
    step('member sees the chips with In use chosen and counts', /In use\s*8/.test(chips) && (await page.getByRole('button', { name: /In use/ }).getAttribute('aria-pressed')) === 'true', chips)
    await page.locator('[data-applets-search]').fill('leaf')
    step('member finds an applet by search', (await rowNames(page)).join() === 'Leaf image upload')
    await page.locator('[data-applets-search]').fill('')
    await page.getByRole('button', { name: /^Taken down/ }).click()
    step('member finds an applet by chip', (await rowNames(page)).join() === 'Field survey 2025')
    await page.getByRole('button', { name: /^Live/ }).click()
    await shot(lena, 'list-live')
    const open = row(page, 'Submit reads').locator('[data-applet-open]')
    step('member gets Open on a live applet, in a new tab', (await open.getAttribute('target')) === '_blank' && (await open.getAttribute('href')) === 'https://submit-reads.apps.example.org/')
    const [tab] = await Promise.all([lena.context.waitForEvent('page'), open.click()])
    await tab.waitForLoadState()
    step('member opens the applet itself', (await tab.title()) === 'Submit reads' && (await tab.content()).includes('Version 3'))
    await tab.close()
    await row(page, 'Submit reads').getByRole('link', { name: 'Submit reads', exact: true }).click()
    await page.waitForURL(/\/app\/compute\/applets\/[0-9A-Z]{26}\?node=/)
    await lena.settle()
    await shot(lena, 'workspace')
    const about = await text(page.locator('main'))
    step('member opens the workspace with its overview', about.includes('Served now') && about.includes('Version 3') && about.includes('Version 4 waits for approval'), about.slice(0, 120))
  })

  // ── A member who may only read sees no changing action ────────────────────
  const reader = await signIn(browser, 'Lena Fischer', { reader: true })
  sessions.push(reader)
  await chooseGroup(reader, plant)
  await attempt('reader sees no changing action', async () => {
    const { page } = reader
    await visit(reader, '/app/compute?tab=applets')
    await row(page, 'Submit reads').locator('[data-applet-menu]').click()
    const menu = await text(page.getByRole('menu'))
    step('reader gets no Pause or Resume in a row menu', !menu.includes('Pause') && !menu.includes('Resume') && menu.includes('Open the workspace'), menu)
    await page.keyboard.press('Escape')
    await openWorkspace(reader, 'Submit reads', 'Settings')
    await shot(reader, 'settings')
    const header = await page.getByRole('button', { name: 'Pause' }).count()
    const changing = await page.locator('main').getByRole('button', { name: /^(Change|Change caps|Add a site|Remove|Remove all)$/ }).count()
    const switches = await page.locator('main').getByRole('switch').count()
    await page.getByRole('button', { name: /^More actions for/ }).click()
    const more = await text(page.getByRole('menu'))
    await page.keyboard.press('Escape')
    step('reader gets no Pause, Take down, Change or switch', header === 0 && changing === 0 && switches === 0 && !more.includes('Take the applet down'), `pause ${header}, buttons ${changing}, switches ${switches}`)
    await page.getByRole('tab', { name: 'Domains' }).click()
    step('reader gets no Add a domain, Check now or Remove', (await page.locator('[data-applet-domain-add], [data-applet-domain-verify]').count()) === 0)
  })

  // ── A group admin changes applets ─────────────────────────────────────────
  const jonas = await signIn(browser, 'Jonas Weber', { viewport: { width: 1280, height: 800 } })
  sessions.push(jonas)
  const jonasToken = await tokenOf(jonas)
  await chooseGroup(jonas, plant)
  const { page } = jonas
  await attempt('group admin pauses and resumes', async () => {
    await openWorkspace(jonas, 'Read QC runs today')
    await page.getByRole('button', { name: 'Pause' }).click()
    // A live applet serves visitors, so the page asks before it pauses.
    await page.getByRole('dialog').getByRole('button', { name: 'Pause' }).click()
    step('group admin pauses an applet', await waitSaid(page, 'is paused'), await text(said(page)))
    await page.getByRole('button', { name: 'Resume' }).click()
    step('group admin resumes it', await waitSaid(page, 'is live again'), await text(said(page)))
  })
  await attempt('group admin takes an applet down', async () => {
    await openWorkspace(jonas, 'Primer order form')
    await page.getByRole('button', { name: /^More actions for/ }).click()
    await page.locator('[data-applet-takedown]').click()
    const dialog = page.getByRole('dialog')
    const confirm = dialog.getByRole('button', { name: 'Take down' })
    const lockedFirst = await confirm.isDisabled()
    await dialog.getByLabel(/Type .* to confirm/).fill('primer-order.apps.example.org')
    await shot(jonas, 'takedown')
    await confirm.click()
    step('group admin takes it down after typing its address', lockedFirst && (await waitSaid(page, 'is taken down')), await text(said(page)))
  })
  await attempt('group admin changes access and guests', async () => {
    await openWorkspace(jonas, 'Read QC runs today', 'Settings')
    await page.locator('[data-applet-access]').getByRole('button', { name: 'Change' }).click()
    await page.getByRole('dialog').getByText('Anyone with the address', { exact: true }).click()
    await page.locator('[data-applet-access-save]').click()
    step('group admin changes who may open it, with a request for approval', (await waitSaid(page, 'waits for approval with access for anyone')) && (await text(page.locator('[data-applet-access-asked]'))).includes('anyone with the address'), await text(said(page)))
    await openWorkspace(jonas, 'Submit reads', 'Settings')
    await page.locator('[data-applet-guests]').getByRole('switch').click()
    await page.locator('[data-applet-guests-save]').click()
    step('group admin turns guests on with caps', (await waitSaid(page, 'Guests may send')) && (await text(page.locator('[data-applet-guests]'))).includes('Each guest'), await text(said(page)))
    await shot(jonas, 'settings')
  })
  await attempt('group admin manages embedding', async () => {
    await page.locator('[data-applet-embed-switch]').click()
    step('group admin turns embedding on', await waitSaid(page, 'Approved sites may show'), await text(said(page)))
    await page.locator('[data-applet-site-add]').click()
    await page.locator('[data-applet-site-input]').fill('https://lab.plant-genomics.example.org')
    await page.locator('[data-applet-site-save]').click()
    step('group admin adds a site, which waits for approval', (await waitSaid(page, 'waits for approval with version 4')) && (await text(page.locator('[data-applet-site-waiting]'))).includes('lab.plant-genomics.example.org'), await text(said(page)))
  })
  await attempt('group admin links a workflow', async () => {
    await openWorkspace(jonas, 'Leaf image upload', 'Settings')
    await page.locator('[data-applet-links-change]').click()
    await page.locator('[data-applet-link-choice="Sort leaf images"]').check()
    await page.locator('[data-applet-links-save]').click()
    step('group admin links a workflow on a node where that works', (await waitSaid(page, 'starts 1 workflow now')) && (await page.locator('[data-applet-link]').count()) === 1, await text(said(page)))
    await shot(jonas, 'linked')
    await page.locator('[data-applet-link]').getByRole('button', { name: /Remove the link/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
    step('group admin removes the link', (await waitSaid(page, 'starts no workflow now')) && (await page.locator('[data-applet-link]').count()) === 0, await text(said(page)))
  })
  await attempt('group admin manages domains', async () => {
    await openWorkspace(jonas, 'Submit reads', 'Domains')
    await page.locator('[data-applet-domain-add]').click()
    await page.locator('[data-applet-domain-input]').fill('submit.plant-lab.example.org')
    await page.locator('[data-applet-domain-save]').click()
    await page.locator('[data-applet-record="TXT record value"]').waitFor()
    const value = await text(page.locator('[data-applet-record="TXT record value"]'))
    await shot(jonas, 'domain-records')
    step('group admin adds a domain and reads its record', value.startsWith('aruna-applet=') && (await text(page.locator('[data-applet-record="TXT record name"]'))) === '_aruna-verify.submit.plant-lab.example.org', value)
    await page.getByRole('dialog').getByRole('button', { name: 'Check later' }).click()
    const waiting = page.locator('[data-applet-domain="reads.plant-lab.example.org"]')
    await waiting.locator('[data-applet-domain-verify]').click()
    step('group admin checks a domain that waits and reads what the check found', await waitSaid(page, 'reads.plant-lab.example.org: The check did not pass'), await text(said(page)))
    const added = page.locator('[data-applet-domain="submit.plant-lab.example.org"]')
    await added.getByRole('button', { name: /^Remove/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
    step('group admin removes a domain', (await waitSaid(page, 'was removed')) && (await added.count()) === 0, await text(said(page)))
    await openWorkspace(jonas, 'Field trial yields for partners', 'Domains')
    const active = page.locator('[data-applet-domain="trials.plant-lab.example.org"]')
    await active.locator('[data-applet-domain-verify]').click()
    const passed = await waitSaid(page, 'trials.plant-lab.example.org: The check passed')
    await shot(jonas, 'domains')
    step('group admin verifies an active domain', passed, await text(said(page)))
  })

  // ── The node where workflows are off refuses links ────────────────────────
  const soil = groups.length ? (await api(jonasToken, '/access/groups')).body.groups.find((entry) => entry.display_name === 'Soil microbiome').group_id : ''
  await chooseGroup(jonas, soil)
  await attempt('group admin meets the refusal on the node where workflows are off', async () => {
    await openWorkspace(jonas, 'Soil sample intake', 'Settings')
    const off = await text(page.locator('[data-applet-links-off]'))
    await shot(jonas, 'links-off')
    step('the node where workflows are off says why it takes no link', off.length > 0 && !off.includes('feature') && (await page.locator('[data-applet-links-change]').count()) === 0, off)
    step('the workspace names the host node in its address', /[?&]node=[0-9a-f]+/.test(page.url()), page.url().replace(base, ''))
  })

  // ── A node that does not answer stays unknown ─────────────────────────────
  await attempt('a node taken offline shows as not read', async () => {
    const intake = (await api(jonasToken, `/applets?group_id=${soil}`, { node: 'n2' })).body?.items?.find((entry) => entry.name === 'Soil sample intake')
    await sim('offline', 'n2')
    await visit(jonas, '/app/compute?tab=applets', 'offline')
    const words = await text(page.locator('main'))
    step('the list names the node that did not answer, never empty', words.includes('could not be read') && !words.includes('No applets yet'), words.slice(0, 160))
    await visit(jonas, `/app/compute/applets/${intake?.applet_id}?node=${intake?.host_node}`, 'offline-workspace')
    step('the workspace says the applet is not known right now', (await page.locator('[data-applet-unread]').count()) === 1, await text(page.locator('main')))
    await sim('offline', '')
    await page.getByRole('button', { name: 'Try again' }).click()
    const back = await page.getByRole('tab', { name: 'Overview' }).waitFor().then(() => true, () => false)
    step('the workspace reads it once the node answers again', back && (await text(page.locator('main'))).includes('Soil sample intake'))
  })

  // ── Applets turned off for the group ──────────────────────────────────────
  const maria = await signIn(browser, 'Maria Keller')
  sessions.push(maria)
  const mariaToken = await tokenOf(maria)
  await attempt('applets off for the group says why', async () => {
    const current = (await api(mariaToken, '/system/realm/features')).body.features
    const features = { ...current, applets: { ...(current.applets ?? { mode: 'scoped', default: true }), groups: { ...(current.applets?.groups ?? {}), [plant]: false } } }
    const saved = await api(mariaToken, '/system/realm/features', { method: 'PUT', body: JSON.stringify({ features }) })
    step('a realm admin turns applets off for the group', saved.status === 200, String(saved.status))
    const offPage = await signIn(browser, 'Lena Fischer')
    sessions.push(offPage)
    offPage.label = 'off'
    await chooseGroup(offPage, plant)
    await visit(offPage, '/app/compute', 'compute')
    step('Compute offers no Applets tab', (await offPage.page.getByRole('tab', { name: 'Applets' }).count()) === 0)
    const submit = applets.find((entry) => entry.slug === 'submit-reads')
    await visit(offPage, `/app/compute/applets/${submit.applet_id}?node=${submit.host_node}`, 'workspace')
    const words = await text(offPage.page.locator('main'))
    step('the address of a workspace says why', /Applets/.test(words) && /off/.test(words) && (await offPage.page.locator('[data-applet-said], [data-applet-open]').count()) === 0, words.slice(0, 160))
  })

  for (const session of sessions) step(`${session.label} meets no errors`, !session.problems.length, session.problems.slice(0, 3).join('; '))
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const own = state.missed.filter((entry) => entry.key && areaOf(entry.method, `${base}/api/v1${entry.path}`) === 'applets')
console.log(`501 answers of the applets area: ${own.length}`)
for (const entry of own) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
process.exitCode = results.every((entry) => entry.ok) ? 0 : 1
