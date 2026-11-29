// Walks what a visitor of an applet meets in the real portal against `npm run sim`: the sign-in page
// an applet's host sends to, its refusals, an unknown node, Preview for a creator and a reviewer,
// a taken down applet, the question before pausing and the first request of a builder applet.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/appletvisit/walk.mjs http://127.0.0.1:<port> [shots folder]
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

const APPLET_HOST = /\.apps(\.marburg)?\.example\.org$/
const outside = []
// The applet's own address goes to the simulated node's stand-in host; any other outside address
// gets a small local page, so nothing leaves the machine.
async function keepLocal(context) {
  await context.route((url) => !url.href.startsWith(base), async (route) => {
    const url = new URL(route.request().url())
    if (APPLET_HOST.test(url.hostname)) {
      const response = await route.fetch({ url: `${base}/__sim/hosts/${url.hostname}${url.pathname}${url.search}`, maxRedirects: 0 })
      return route.fulfill({ response })
    }
    outside.push(url.host)
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>An address outside the simulated node.</p>' })
  })
}

async function open(browser, label, { width = 1440, height = 1200 } = {}) {
  const context = await browser.newContext({ viewport: { width, height } })
  await context.addInitScript(() => {
    // The stand-in pages of an applet host may not use storage; only the portal's own pages set it.
    if (window.location.protocol === 'http:' && !window.localStorage.getItem('aruna.theme')) window.localStorage.setItem('aruna.theme', 'light')
  })
  await keepLocal(context)
  const page = await context.newPage()
  const session = { context, page, problems: [], settle: watchRequests(page), label, codes: 0 }
  watch(session, page)
  return session
}

function watch(session, page) {
  page.setDefaultTimeout(20_000)
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) session.problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => session.problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/signin-code')) session.codes++
  })
  page.on('response', (response) => {
    const method = response.request().method()
    if (response.status() === 501 && areaOf(method, response.url()) !== 'applets') return
    // The node answers a paused applet's sign-in with 503 by design (signin.rs).
    const paused = response.status() === 503 && response.url().includes('/signin-info')
    if (response.status() >= 500 && !offline && !paused) session.problems.push(`${response.status()} ${method} ${response.url().replace(base, '')}`)
  })
}

async function chooseOnIdp(page, person) {
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
}

async function signIn(browser, person) {
  const session = await open(browser, person.split(' ')[0].toLowerCase())
  const { page } = session
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await chooseOnIdp(page, person)
  await page.waitForURL(/\/app/)
  await session.settle()
  return session
}

async function shot(session, name, fullPage = true, page = session.page) {
  if (shots) await page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage })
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
const dialog = (page) => page.getByRole('dialog')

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
const start = (name, { back = '/form', preview = false } = {}) => `https://${named(name).host}/_aruna/auth/start?return=${encodeURIComponent(back)}${preview ? '&preview=1' : ''}`

/** From the applet's host to the portal's sign-in page, settled. */
async function arrive(session, name, options) {
  await session.page.goto(start(name, options))
  await session.page.waitForURL(/\/applets\/signin\?/)
  await session.settle()
}

/** A new tab that a click opens, followed to the portal's sign-in page. */
async function newTab(session, click) {
  const [tab] = await Promise.all([session.context.waitForEvent('page'), click()])
  watch(session, tab)
  await tab.waitForURL(/\/applets\/signin\?/)
  await tab.locator('[data-applet-consent], [data-applet-refused]').first().waitFor()
  return tab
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

  // ── A member signs in to an applet of the group's members ─────────────────
  await attempt('a signed-in member signs in to an applet', async () => {
    const { page } = lena
    await arrive(lena, 'Read QC runs today')
    await page.locator('[data-applet-consent]').waitFor()
    await views(lena, 'signin')
    const card = await text(page.locator('[data-applet-consent]'))
    step('the page names the applet, its address, its group and who may open it', card.includes('Sign in to Read QC runs today as Lena Fischer?') && card.includes(`https://${named('Read QC runs today').host}/`) && (await text(page.locator('[data-applet-group]'))) === 'Plant genomics' && (await text(page.locator('[data-applet-who]'))) === 'Members of the group', card.slice(0, 200))
    const gets = await text(page.locator('[data-applet-gets]'))
    step('it says what the applet learns and what it does not get', gets.includes('Your account ID') && gets.includes('No sign-in of the portal and no access to your data'), gets)
    step('no code is asked for before Continue', lena.codes === 0)
    await page.locator('[data-applet-continue]').click()
    await page.waitForURL((url) => url.hostname === named('Read QC runs today').host)
    const back = new URL(page.url())
    step('Continue sends the browser to the applet host with a code, once', back.pathname === '/_aruna/auth/callback' && Boolean(back.searchParams.get('code')) && lena.codes === 1, `${back.pathname} codes ${lena.codes}`)
    const signed = await text(page.locator('[data-host-signed]'))
    step('the applet host redeems it and returns to the asked path', signed === 'Signed in as Lena Fischer' && (await text(page.locator('[data-host-return]'))) === '/form', signed)
    await shot(lena, 'signin-back')
  })

  // ── A visitor who is not signed in ─────────────────────────────────────────
  const guest = await open(browser, 'signed-out')
  sessions.push(guest)
  await attempt('a visitor who is not signed in', async () => {
    const { page } = guest
    await arrive(guest, 'Read QC runs today')
    await page.locator('[data-applet-signin-first]').waitFor()
    const asked = page.url()
    await views(guest, 'signin-first')
    step('the page asks to sign in first and asks the node nothing', (await text(page.locator('[data-applet-signin-first]'))).includes('Sign in to') && guest.codes === 0)
    await page.locator('[data-applet-signin-first]').getByRole('button', { name: 'Sign in' }).click()
    await chooseOnIdp(page, 'Lena Fischer')
    await page.waitForURL(/\/applets\/signin\?/)
    await page.locator('[data-applet-consent]').waitFor()
    const params = (address) => JSON.stringify([...new URL(address).searchParams].sort())
    step('after the sign-in the same request comes back', new URL(page.url()).pathname === '/applets/signin' && params(page.url()) === params(asked), page.url().replace(base, ''))
  })

  // ── A return address outside the applet ───────────────────────────────────
  await attempt('a return address outside the applet', async () => {
    const { page } = lena
    const qc = named('Read QC runs today')
    let asked = 0
    const count = (request) => request.url().includes('/signin-') && asked++
    page.on('request', count)
    for (const back of ['https://evil.example.com/', `https://${qc.host}.evil.example.com/`, '//evil.example.com/']) {
      await visit(lena, `/applets/signin?applet=${qc.applet_id}&host=${qc.host}&node=${qc.host_node}&state=walk&preview=0&return=${encodeURIComponent(back)}`)
      const line = await text(page.locator('[data-applet-return-refused]'))
      step(`the page refuses ${back} with one line and asks the node nothing`, line === 'This sign-in names a return address outside the applet, so it was stopped.' && asked === 0 && !(await page.locator('[data-applet-continue]').count()), line)
    }
    await shot(lena, 'signin-return-refused')
    page.off('request', count)
  })

  // ── Refusals: no member, paused ────────────────────────────────────────────
  const tom = await signIn(browser, 'Tom Becker')
  sessions.push(tom)
  await attempt('a person who is no member', async () => {
    await arrive(tom, 'Read QC runs today')
    const refused = await text(tom.page.locator('[data-applet-refused]'))
    await views(tom, 'signin-no-member')
    step('the page says the person may not open it and asks for no code', refused.includes('You may not open this applet') && tom.codes === 0 && !(await tom.page.locator('[data-applet-continue]').count()), refused)
  })
  await attempt('a paused applet', async () => {
    await arrive(lena, 'Leaf image upload')
    const refused = await text(lena.page.locator('[data-applet-refused]'))
    await shot(lena, 'signin-paused')
    step('the page says the applet is paused', refused.includes('This applet is paused'), refused)
  })

  // ── Applets off for the group ──────────────────────────────────────────────
  const maria = await signIn(browser, 'Maria Keller')
  sessions.push(maria)
  const mariaToken = await tokenOf(maria)
  await attempt('applets off for the group', async () => {
    const current = (await api(mariaToken, '/system/realm/features')).body.features
    const features = { ...current, applets: { ...(current.applets ?? { mode: 'scoped', default: true }), groups: { ...(current.applets?.groups ?? {}), [plant]: false } } }
    step('a realm admin turns applets off for the group', (await api(mariaToken, '/system/realm/features', { method: 'PUT', body: JSON.stringify({ features }) })).status === 200)
    const before = lena.codes
    await arrive(lena, 'Read QC runs today')
    const refused = await text(lena.page.locator('[data-applet-refused]'))
    await shot(lena, 'signin-off')
    step('the page says applets are off and asks for no code', refused.includes('Applets are off') && lena.codes === before, refused)
    step('a realm admin turns applets on again', (await api(mariaToken, '/system/realm/features', { method: 'PUT', body: JSON.stringify({ features: current }) })).status === 200)
  })

  // ── The node of the applet does not answer ─────────────────────────────────
  await attempt('the node of the applet taken offline', async () => {
    const tomToken = await tokenOf(tom)
    const soil = groups.length ? (await api(tomToken, '/access/groups')).body.groups.find((entry) => entry.display_name === 'Soil microbiome').group_id : null
    const intake = (await api(tomToken, `/applets?group_id=${soil}`, { node: 'n2' })).body.items.find((entry) => entry.name === 'Soil sample intake')
    applets.push(intake)
    offline = true
    await sim('offline', 'n2')
    await arrive(tom, 'Soil sample intake')
    const refused = await text(tom.page.locator('[data-applet-refused]'))
    await shot(tom, 'signin-offline')
    step('the page says the node did not answer and that it is not known, never not found', refused.includes('The node did not answer') && refused.includes('not known') && !/not found|no such/i.test(refused), refused)
    await sim('offline', '')
    offline = false
    await tom.page.locator('[data-applet-refused]').getByRole('button', { name: 'Try again' }).click()
    await tom.page.locator('[data-applet-consent]').waitFor()
    step('Try again reads it once the node answers', (await text(tom.page.locator('[data-applet-consent] h1'))).includes('Soil sample intake'))
  })

  // ── Preview of the newest private version ─────────────────────────────────
  await attempt('the creator previews the newest private version', async () => {
    const { page } = lena
    await visit(lena, workspace('Isolate assembly table', 'versions'))
    await views(lena, 'versions-preview')
    step('Preview shows on version 2 and not on the older private version 1', (await page.locator('tr[data-version-row="2"] [data-version-preview]').count()) === 1 && (await page.locator('tr[data-version-row="1"] [data-version-preview]').count()) === 0)
    const why = await text(page.locator('[data-versions-no-preview]'))
    step('one line says why version 1 has none', why === 'A preview shows only the newest private version, version 2.', why)
    const tab = await newTab(lena, () => page.locator('tr[data-version-row="2"] [data-version-preview]').click())
    step('the preview starts at the applet host and asks as a preview', new URL(tab.url()).searchParams.get('preview') === '1' && (await text(tab.locator('[data-applet-consent] h1'))) === 'Preview Isolate assembly table as Lena Fischer?')
    await shot(lena, 'preview-consent', true, tab)
    await tab.locator('[data-applet-continue]').click()
    await tab.waitForURL((url) => url.hostname === named('Isolate assembly table').host)
    const shown = await text(tab.locator('[data-host-shown]'))
    step('the applet host shows version 2 to its creator', shown === 'Preview of version 2', shown)
    await tab.close()
    await visit(lena, workspace('Isolate assembly table', 'drafts'))
    step('a ready draft offers no Preview and says why in one line', (await text(page.locator('[data-drafts-no-preview]'))).startsWith('A draft has no preview.'))
    await shot(lena, 'drafts-no-preview')
  })

  const jonas = await signIn(browser, 'Jonas Weber')
  sessions.push(jonas)
  await attempt('a reviewer previews what they approve', async () => {
    const { page } = jonas
    await page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), plant)
    await visit(jonas, `/app/groups/${plant}?tab=approvals`)
    await page.locator('tr[data-approval-row="Isolate assembly table"]').getByRole('button', { name: 'Review' }).click()
    await dialog(page).locator('[data-review-preview]').waitFor()
    await dialogViews(jonas, 'review-preview')
    const tab = await newTab(jonas, () => dialog(page).locator('[data-review-preview]').click())
    await tab.locator('[data-applet-continue]').click()
    await tab.waitForURL((url) => url.hostname === named('Isolate assembly table').host)
    const shown = await text(tab.locator('[data-host-shown]'))
    step('the review offers Preview and the host shows version 2 to Jonas Weber', shown === 'Preview of version 2' && (await text(tab.locator('[data-host-signed]'))) === 'Signed in as Jonas Weber', shown)
    await tab.close()
    await page.keyboard.press('Escape')
  })

  await attempt('a live applet offers no preview of a private version', async () => {
    const { page } = jonas
    await visit(jonas, workspace('Sample sheet check', 'versions'))
    const why = await text(page.locator('[data-versions-no-preview]'))
    step('no Preview on the private version of a live applet, with one line why', (await page.locator('[data-version-preview]').count()) === 0 && why === 'While the applet is live, a preview shows no private version.', why)
  })

  // ── A taken down applet ────────────────────────────────────────────────────
  await attempt('a taken down applet', async () => {
    const { page } = jonas
    await visit(jonas, workspace('Field survey 2025', 'versions'))
    await shot(jonas, 'versions-taken-down')
    const states = await page.locator('tr[data-version-row] td:nth-child(3)').allInnerTexts()
    step('no version is marked Live', !states.some((entry) => entry.includes('Live')), states.join(', '))
    const menus = page.locator('[data-version-menu]')
    let offered = false
    for (let index = 0; index < (await menus.count()); index++) {
      await menus.nth(index).click()
      offered ||= (await page.getByRole('menuitem', { name: 'Take this version down' }).count()) > 0
      await page.keyboard.press('Escape')
    }
    step('no version offers Take this version down', !offered)
  })

  // ── Pausing a live applet asks first ──────────────────────────────────────
  await attempt('pausing a live applet', async () => {
    const { page } = jonas
    await visit(jonas, workspace('Read QC runs today'))
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    await dialog(page).waitFor()
    await dialogViews(jonas, 'pause-question')
    const words = await text(dialog(page))
    step('Pause asks first with what visitors lose', words.includes('Pause Read QC runs today?') && words.includes('Visitors lose its page'), words.slice(0, 160))
    await dialog(page).getByRole('button', { name: 'Pause', exact: true }).click()
    step('the applet pauses after the question', await page.locator('[data-applet-said]', { hasText: 'is paused' }).waitFor().then(() => true, () => false))
    await page.getByRole('button', { name: 'Resume', exact: true }).click()
    step('Resume stays one click', await page.locator('[data-applet-said]', { hasText: 'is live again' }).waitFor().then(() => true, () => false))
  })

  // ── The first request of an applet made in the builder ────────────────────
  await attempt('the first request of a builder applet', async () => {
    const { page } = jonas
    await visit(jonas, '/app/compute/applets/new')
    const choose = async (label, option) => {
      await page.getByRole('combobox', { name: label, exact: true }).click()
      await page.getByRole('option', { name: option }).first().click()
    }
    await choose('What it does', 'Shows a file as a chart')
    await choose('Bucket', 'plant-genomics-raw')
    await choose('File', /metadata\/samples\.csv/)
    await page.locator('[data-builder-sample]').waitFor()
    for (let index = 0; index < 3; index++) {
      if (await page.locator('[data-builder-access]').isVisible()) break
      await page.locator('[data-builder-continue]').click()
    }
    await choose('Who may open it', 'Anyone with the address')
    while (!(await page.getByRole('textbox', { name: 'Name', exact: true }).isVisible())) await page.locator('[data-builder-continue]').click()
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Yield for partners')
    await page.locator('[data-builder-save]').click()
    await page.waitForURL(/\/app\/compute\/applets\/[0-9A-Z]{26}\?node=/)
    await jonas.settle()
    const url = new URL(page.url())
    await visit(jonas, `${url.pathname}?node=${url.searchParams.get('node')}&tab=versions`)
    await page.locator('[data-versions-ask]').click()
    await dialog(page).waitFor()
    await page.locator('[data-request-access]').filter({ hasText: 'Anyone with the address' }).waitFor()
    await jonas.settle()
    await dialogViews(jonas, 'request-proposed')
    const words = await text(dialog(page))
    step('the first request proposes the access wished in the builder', words.includes('Proposed as chosen when the applet was made.'), words.slice(0, 200))
    await page.keyboard.press('Escape')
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
console.log(`Addresses outside the simulated node answered locally: ${[...new Set(outside)].join(', ') || 'none'}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
process.exitCode = results.every((entry) => entry.ok) && !state.misdirected.length ? 0 : 1
