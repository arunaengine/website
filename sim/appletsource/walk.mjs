// Walks the Source and Drafts tabs of an applet's workspace in the real portal against `npm run sim`:
// edit and commit, a main that moved, builds followed to ready, a failed build, keep and delete, a
// reader, a host node that builds nothing and a node that does not answer.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/appletsource/walk.mjs http://127.0.0.1:<port> [shots folder]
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

// An answer the node refuses on purpose is no problem of the page; `offline` marks that time.
let offline = false
async function signIn(browser, person, { reader = false, viewport = { width: 1440, height: 1200 } } = {}) {
  const context = await browser.newContext({ viewport })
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

async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage: true })
}

const text = async (locator) => ((await locator.count()) ? (await locator.first().innerText()).replace(/\s+/g, ' ') : '')
const said = (page) => page.locator('[data-applet-said]')
const waitSaid = async (page, words) => page.locator('[data-applet-said]', { hasText: words }).first().waitFor().then(() => true, () => false)
const shown = async (locator, timeout = 20_000) => locator.first().waitFor({ timeout }).then(() => true, () => false)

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

async function openTab(session, applet, tab) {
  await session.page.goto(`${base}/app/compute/applets/${applet.applet_id}?node=${applet.host_node}&tab=${tab}`)
  await session.settle()
}

// Types at the end of the file open in the editor, as a person does.
async function typeInEditor(page, words) {
  const editor = page.locator('[data-applet-editor] .cm-content')
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(words)
}

async function commitWith(page, message) {
  await page.locator('[data-applet-source-commit]').click()
  await page.locator('[data-applet-commit-message]').fill(message)
  await page.locator('[data-applet-commit-save]').click()
}

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })
const sessions = []
try {
  const lena = await signIn(browser, 'Lena Fischer')
  sessions.push(lena)
  const lenaToken = await tokenOf(lena)
  const groups = (await api(lenaToken, '/access/groups')).body.groups ?? []
  const plant = groups.find((entry) => entry.display_name === 'Plant genomics').group_id
  const soil = groups.find((entry) => entry.display_name === 'Soil microbiome')?.group_id
  const applets = (await api(lenaToken, `/applets?group_id=${plant}`)).body.items
  const table = applets.find((entry) => entry.name === 'Isolate assembly table')
  await chooseGroup(lena, plant)
  const { page } = lena

  // ── A member edits and commits ────────────────────────────────────────────
  await attempt('member edits and commits', async () => {
    await openTab(lena, table, 'source')
    const files = await page.locator('[data-applet-file]').evaluateAll((items) => items.map((item) => item.getAttribute('data-applet-file')))
    step('member sees the files of main with the page open', files.includes('index.html') && (await page.locator('[data-applet-file="index.html"]').getAttribute('aria-current')) === 'true', files.join(', '))
    await page.locator('[data-applet-file="applet.json"]').click()
    await shot(lena, 'source')
    step('member reads a file in the editor', (await text(page.locator('[data-applet-editor] .cm-content'))).includes('"kind": "table"'))
    await typeInEditor(page, '\n')
    await page.keyboard.type('// sorted by isolate')
    const button = await text(page.locator('[data-applet-source-commit]'))
    const mark = await text(page.locator('[data-applet-file="applet.json"]'))
    step('an edit shows as changed and offers the commit', button.includes('Commit 1 file') && mark.includes('changed'), `${button} / ${mark}`)
    await commitWith(page, 'Sort the table by isolate')
    step('member commits with a message', await waitSaid(page, 'Committed 1 file to main'), await text(said(page)))
    await page.locator('[data-applet-source-commit]').waitFor({ state: 'detached' })
    step('the commit leaves no edit behind', (await text(page.locator('[data-applet-file="applet.json"]'))) === 'applet.json')
  })

  // ── Main moved meanwhile ──────────────────────────────────────────────────
  await attempt('member meets a main that moved', async () => {
    await page.locator('[data-applet-file="index.html"]').click()
    await typeInEditor(page, '<p>My line</p>')
    const head = (await api(lenaToken, `/applets/${table.applet_id}/source`)).body.commit
    const moved = await api(lenaToken, `/applets/${table.applet_id}/source/commits`, { method: 'POST', body: JSON.stringify({ base: head, message: 'Someone else', files: { 'style.css': Buffer.from('body { margin: 0 }').toString('base64') } }) })
    step('someone else commits meanwhile', moved.status === 200, String(moved.status))
    await commitWith(page, 'Add my line')
    const notice = page.locator('[data-applet-commit-moved]')
    const seen = await shown(notice)
    await shot(lena, 'source-moved')
    step('the commit is refused because main moved, and says so', seen && (await text(notice)).includes('your edits are kept'), await text(notice))
    await notice.getByRole('button', { name: 'Read main again' }).click()
    await lena.settle()
    const note = await text(page.locator('[data-applet-source-note]'))
    const kept = await text(page.locator('[data-applet-editor] .cm-content'))
    step('reading main again keeps the typed text on top of the new main', kept.includes('<p>My line</p>') && note.includes('Main moved to') && (await page.locator('[data-applet-file="style.css"]').count()) === 1, note)
    await commitWith(page, 'Add my line')
    step('the commit then goes through', await waitSaid(page, 'Committed 1 file to main'), await text(said(page)))
  })

  // ── Drafts: build, follow, collect, keep, delete ──────────────────────────
  await attempt('member builds and keeps a draft', async () => {
    await page.getByRole('tab', { name: 'Drafts' }).click()
    await lena.settle()
    await shot(lena, 'drafts')
    const failed = page.locator('tr[data-applet-draft="failed"]')
    step('a failed build shows its reason in plain words', /^The build failed\.( Its job log says why\. Show the build job)?$/.test(await text(failed.locator('[data-applet-draft-reason]'))))
    const before = await page.locator('tr[data-applet-draft]').count()
    await page.locator('[data-applet-build]').click()
    await page.locator('[data-applet-build-save]').click()
    step('member starts a build', await waitSaid(page, 'A build started'), await text(said(page)))
    await lena.settle()
    const newest = page.locator('tr[data-applet-draft]').first()
    step('the build shows as a draft at once, its job running', (await page.locator('tr[data-applet-draft]').count()) === before + 1 && (await text(newest.locator('[data-applet-draft-job]'))) === 'Running', await text(newest))
    // The simulated builder takes 20 s; the tab asks the job again on its own until it ended.
    const collect = newest.locator('[data-applet-draft-collect]')
    step('the tab follows the job until it ended', await shown(collect, 60_000), await text(newest.locator('[data-applet-draft-job]')))
    await collect.click()
    step('member collects the build, which is ready', await waitSaid(page, 'is ready'), await text(said(page)))
    await lena.settle()
    const ready = page.locator('tr[data-applet-draft="ready"]').first()
    await ready.locator('[data-applet-draft-menu]').click()
    await page.locator('[data-applet-draft-keep]').click()
    step('member keeps a ready draft and reads which version it made', await waitSaid(page, /Version \d+ was made from the draft/), await text(said(page)))
    const link = page.locator('[data-applet-kept]')
    await shot(lena, 'drafts-kept')
    const words = await text(link)
    await link.click()
    await page.waitForURL(/tab=versions/)
    step('a link leads to the version on the Versions tab', /version \d+/.test(words), words)
    await page.goto(`${base}/app/compute/applets/${table.applet_id}?node=${table.host_node}&tab=drafts`)
    await lena.settle()
    await page.locator('tr[data-applet-draft="failed"] [data-applet-draft-menu]').click()
    await page.locator('[data-applet-draft-delete]').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
    step('member deletes a draft', (await waitSaid(page, 'was deleted')) && (await page.locator('tr[data-applet-draft="failed"]').count()) === 0, await text(said(page)))
  })

  // ── A person who may only read ────────────────────────────────────────────
  const reader = await signIn(browser, 'Lena Fischer', { reader: true })
  sessions.push(reader)
  await chooseGroup(reader, plant)
  await attempt('reader sees the files and no changing action', async () => {
    await openTab(reader, table, 'source')
    await reader.page.locator('[data-applet-file]').first().waitFor()
    await shot(reader, 'source')
    const changing = await reader.page.locator('[data-applet-source-new], [data-applet-source-commit], [data-applet-file-delete]').count()
    const editable = await reader.page.locator('[data-applet-editor] .cm-content').getAttribute('contenteditable')
    step('reader reads the files with no New file, Commit or Delete', (await reader.page.locator('[data-applet-file]').count()) > 0 && changing === 0 && editable === 'false', `changing ${changing}, editable ${editable}`)
    step('reader gets no Drafts tab', (await reader.page.getByRole('tab', { name: 'Drafts' }).count()) === 0)
  })

  // ── A host node that builds nothing ───────────────────────────────────────
  const tom = await signIn(browser, 'Tom Becker', { viewport: { width: 1280, height: 800 } })
  sessions.push(tom)
  await attempt('a host node that builds nothing says so', async () => {
    const tomToken = await tokenOf(tom)
    const repository = '01KREPAAAAAAAAAAAAAAAAAAAA'
    const made = await api(tomToken, '/applets', { node: 'n2', method: 'POST', body: JSON.stringify({ group_id: soil, name: 'Soil sample map', slug: 'soil-map', repository }) })
    step('a member makes an applet with a source on Marburg storage', made.status === 201, String(made.status))
    await chooseGroup(tom, soil)
    await openTab(tom, made.body, 'drafts')
    const line = await text(tom.page.locator('[data-applet-no-builder]'))
    await shot(tom, 'no-builder')
    step('the Drafts tab says in one line that this node builds nothing, with no build', line.includes('builds no applets') && (await tom.page.locator('[data-applet-build]').count()) === 0, line)
  })

  // ── A node that does not answer ───────────────────────────────────────────
  await attempt('a node taken offline shows as not read', async () => {
    await openTab(lena, table, 'source')
    await page.locator('[data-applet-file]').first().waitFor()
    offline = true
    await sim('offline', 'n1')
    await page.locator('[data-applet-source-read]').click()
    await lena.settle()
    const kept = await text(page.locator('main'))
    step('main read again without an answer keeps the last answer and says so', kept.includes('Main could not be read again') && (await page.locator('[data-applet-file]').count()) > 0, kept.slice(0, 160))
    await page.getByRole('tab', { name: 'Drafts' }).click()
    await lena.settle()
    const unread = page.locator('[data-applet-drafts-unread]')
    await shot(lena, 'drafts-offline')
    step('the drafts of a node that does not answer are not known, never empty', (await unread.count()) === 1 && (await page.getByText('No drafts', { exact: true }).count()) === 0, await text(unread))
    await sim('offline', '')
    await unread.getByRole('button', { name: 'Try again' }).click()
    await lena.settle()
    offline = false
    step('the drafts read once the node answers again', (await page.locator('tr[data-applet-draft]').count()) > 0)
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
process.exitCode = results.every((entry) => entry.ok) ? 0 : 1
