// Walks the applet builder of the real portal against `npm run sim` in headless Chrome: a chart and an
// upload form by hand, a taken address, a node that stops answering while the applet is made, the
// assistant with changed answers and a reload, a member who only reads and applets turned off.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/appletbuilder/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { choose as pick } from '../choose.mjs'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
// A 501 from another area is expected until that area is simulated; it is listed, not failed.
const OWN = new Set(['applets', 'compute', 'realm', 'account', 'groups', 'notifications', 'search', 'data', 'datasets', 'assistant'])
const results = []
const sim = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action, value }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' })
// Fresh example data with the scripted assistant on, so every walk starts alike.
await sim('reset')
let world = await (await fetch(`${base}/__sim/state.json`)).json()
if (!world.scenario.scriptedAssistant) await sim('assistant')
const plant = world.buckets.find((bucket) => bucket.name.startsWith('plant-genomics'))?.group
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

let current = null
async function attempt(name, run) {
  try {
    await run()
  } catch (error) {
    step(name, false, String(error).split('\n')[0].slice(0, 220))
    if (current) await shot(current, `failed-${results.length}`)
  }
}

async function signIn(browser, person, { reader = false, writer = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } })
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
    // A node taken offline on purpose answers nothing; that is the step, not a problem.
    if (response.status() >= 500 && !expectOffline) problems.push(`${response.status()} ${method} ${response.url().replace(base, '')}`)
  })
  // The simulated realm has no member who only reads, so the account answer gives one the viewer role.
  // A writer here changes the group's data but only reads its metadata, so it may create no Dataset.
  if (reader || writer) await page.route(/\/api\/v1\/access\/users\/me$/, async (route) => {
    const answer = await route.fetch()
    const body = await answer.json()
    for (const group of body.groups) {
      const root = `/${body.realm.realm_id}/g/${group.group_id}`
      group.roles = [{ role_id: 'viewer', name: 'viewer', permissions: { [`${root}/meta/**`]: 'Read', [`${root}/data/**`]: writer ? 'Write' : 'Read' } }]
    }
    await route.fulfill({ response: answer, json: body })
  })
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), plant)
  await settle()
  return { context, page, problems, settle, label: reader ? 'reader' : writer ? 'writer' : person.split(' ')[0].toLowerCase() }
}

let expectOffline = false
const shot = async (session, name) => shots && session.page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage: true })
const text = async (locator) => ((await locator.count()) ? (await locator.first().innerText()).replace(/\s+/g, ' ') : '')
const line = (page, part) => text(page.locator(`[data-builder-part="${part}"] [data-builder-line]`))

const choose = (page, label, option) => pick(page, page, label, option)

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

/** Opens the builder from "New applet" on the Applets tab. */
async function openBuilder(session) {
  await session.page.goto(`${base}/app/compute?tab=catalog`)
  await session.settle()
  await session.page.locator('[data-create="applet"]').click()
  await session.page.waitForURL(/\/app\/compute\/applets\/new$/)
  await session.settle()
}

/** The name part, last: name, address, Dataset and node; Save, then the workspace it lands in. */
async function nameAndSave(session, name, { slug = null, node = null, existing = null } = {}) {
  const { page } = session
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name)
  if (slug) await page.getByRole('textbox', { name: 'Address' }).fill(slug)
  if (existing) {
    await page.locator('[data-builder-keep="existing"]').check()
    await choose(page, 'Source kept in', existing)
  }
  if (node) await choose(page, 'Node', node)
  await page.locator('[data-builder-save]').click()
}

/** Every Dataset of the group with the messages of the commits on its main branch, newest first. */
async function histories(token) {
  const listed = (await api(token, `/metadata?group_id=${plant}&limit=1000`)).body.documents
  const out = {}
  for (const entry of listed) out[entry.document_id] = { path: entry.document_path, messages: (await api(token, `/metadata/${entry.document_id}/versions?limit=200`)).body.versions.map((version) => version.message) }
  return out
}

/** Only the new Dataset at applets/<slug> holds a new commit; every other Dataset is as it was. */
function onlyNew(before, after, slug) {
  const added = Object.keys(after).filter((id) => !(id in before))
  const same = Object.keys(before).every((id) => JSON.stringify(after[id]?.messages) === JSON.stringify(before[id].messages))
  return added.length === 1 && after[added[0]].path === `applets/${slug}` && after[added[0]].messages[0] === 'Made in the applet builder' && same
}

/** The preview frame is as tall as the page it shows: no row cut, no empty band below. */
async function previewFits(page) {
  return page.locator('[data-builder-preview] iframe').evaluate((frame) => {
    const main = frame.contentDocument.querySelector('main')
    const bottom = Math.ceil(main.getBoundingClientRect().bottom)
    return frame.clientHeight >= bottom && frame.clientHeight - bottom <= 1 && frame.contentDocument.documentElement.scrollHeight <= frame.clientHeight
  })
}

async function landed(session) {
  await session.page.waitForURL(/\/app\/compute\/applets\/[0-9A-Z]{26}\?node=/, { timeout: 20_000 })
  await session.settle()
  return session.page.url().match(/applets\/([0-9A-Z]{26})/)[1]
}

async function chartByHand(session, file = /metadata\/samples\.csv/) {
  const { page } = session
  await page.getByRole('radio', { name: 'Chart' }).click()
  await page.locator('[data-builder-continue]').click()
  await choose(page, 'Bucket', 'plant-genomics-raw')
  await choose(page, 'File', file)
  await page.locator('[data-builder-sample]').waitFor()
  await session.settle()
}

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })
const sessions = []
try {
  const jonas = await signIn(browser, 'Jonas Weber')
  sessions.push(jonas)
  current = jonas
  const token = await tokenOf(jonas)
  const { page } = jonas

  // ── A chart from a CSV file, by hand, the name asked last ─────────────────
  let chartId = ''
  await attempt('a group admin builds a chart by hand', async () => {
    await openBuilder(jonas)
    await shot(jonas, '1-start')
    step('New applet opens the builder at once, no name asked first', (await page.getByRole('textbox', { name: 'Name', exact: true }).count()) === 0 && (await page.getByRole('dialog').count()) === 0)
    await chartByHand(jonas)
    const sample = await text(page.locator('[data-builder-sample]'))
    step('the file is read and its first rows show', /5 columns, [\d,]+ rows/.test(sample) && sample.includes('yield_g'), sample.slice(0, 90))
    step('the data part says the rows are shipped as they are now', (await text(page.locator('[data-builder-part="data"]'))).includes('New rows need a new version'))
    const frame = page.frameLocator('[data-builder-preview] iframe')
    step('the preview draws the chart of the file', (await frame.locator('svg rect').count()) > 0)
    step('the chart preview frame is as tall as the chart', await previewFits(page))
    await shot(jonas, '2-look')
    await page.locator('[data-builder-continue]').click()
    await page.locator('[data-builder-continue]').click()
    step('the name is asked last, in the fourth part', (await page.getByRole('textbox', { name: 'Name', exact: true }).count()) === 1)
    step('a new Dataset for its files is chosen first', await page.locator('[data-builder-keep="new"]').isChecked())
    const before = await histories(token)
    await nameAndSave(jonas, 'Yield per condition')
    chartId = await landed(jonas)
    await shot(jonas, '3-workspace')
    const made = (await api(token, `/applets/${chartId}`)).body
    step('it lands in the workspace of a private applet with a private version 1', made.lifecycle === 'private' && made.versions.length === 1 && made.versions[0].version === 1 && made.versions[0].state === 'private' && (await text(page.locator('h1'))).includes('Yield per condition'), JSON.stringify(made.versions))
    step('by hand, a new Dataset keeps its files and no other Dataset has a new commit', onlyNew(before, await histories(token), 'yield-per-condition'))
    const tree = (await api(token, `/applets/${chartId}/source?contents=true`)).body
    const data = JSON.parse(Buffer.from(tree.files.find((file) => file.path === 'applet/data.json').content, 'base64').toString())
    step('its version ships the rows of the file', data.rows.length > 10 && data.columns.some((column) => column.name === 'yield_g'), `${data.rows.length} rows`)
  })

  // ── An upload form, by hand, on the second node that hosts applets ──────
  await attempt('a group admin builds an upload form by hand', async () => {
    await openBuilder(jonas)
    await page.getByRole('radio', { name: 'Upload form' }).click()
    await page.locator('[data-builder-continue]').click()
    await choose(page, 'Uploads go to', 'plant-genomics-raw')
    await page.getByRole('checkbox', { name: 'Notes' }).check()
    await choose(page, 'Files per upload', 'Two files, such as paired reads')
    const frame = page.frameLocator('[data-builder-preview] iframe')
    step('the preview shows the form with its fields and two files', (await frame.locator('input[type=file]').count()) === 2 && (await frame.locator('input[data-label="Notes"]').count()) === 1)
    step('the form preview frame is as tall as the form', await previewFits(page))
    await page.locator('[data-builder-continue]').click()
    await page.getByRole('radio', { name: /^Group/ }).click()
    await page.locator('[data-builder-continue]').click()
    await shot(jonas, '4-form')
    await nameAndSave(jonas, 'Submit plates', { node: 'Marburg storage' })
    const id = await landed(jonas)
    const made = (await api(token, `/applets/${id}`, { node: 'n2' })).body
    step('the form lives on the node chosen for it', made.host.endsWith('apps.marburg.example.org') && made.versions.length === 1, made.host)
  })

  // ── A table kept in a Dataset that exists, chosen on purpose ─────────────
  await attempt('a group admin keeps the files in a Dataset that exists', async () => {
    await openBuilder(jonas)
    await page.getByRole('radio', { name: 'Table' }).click()
    await page.locator('[data-builder-continue]').click()
    await choose(page, 'Bucket', 'plant-genomics-raw')
    await choose(page, 'File', /metadata\/samples\.csv/)
    await page.locator('[data-builder-sample]').waitFor()
    await jonas.settle()
    const frame = page.frameLocator('[data-builder-preview] iframe')
    const count = await text(frame.locator('[data-table-count]'))
    step('the table preview shows the first 10 rows and says how many', (await frame.locator('tbody tr').count()) === 10 && /^The first 10 of [\d,]+ rows$/.test(count), count)
    step('the table preview frame is as tall as the table', await previewFits(page))
    await shot(jonas, '4-table')
    await page.locator('[data-builder-continue]').click()
    await page.locator('[data-builder-continue]').click()
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Sample table')
    await page.locator('[data-builder-keep="existing"]').check()
    step('the Dataset that exists says what happens', (await text(page.locator('[data-builder-source]'))).includes("Its files and every later change of them become part of that Dataset's history."))
    await shot(jonas, '4-existing')
    const before = await histories(token)
    await page.getByRole('combobox', { name: 'Source kept in', exact: true }).click()
    const options = await page.getByRole('option').allInnerTexts()
    await page.getByRole('option').first().click()
    await page.locator('[data-builder-save]').click()
    await landed(jonas)
    const after = await histories(token)
    const changed = Object.keys(before).filter((id) => JSON.stringify(after[id].messages) !== JSON.stringify(before[id].messages))
    step('it commits to that Dataset only, and makes none', changed.length === 1 && after[changed[0]].messages[0] === 'Made in the applet builder' && Object.keys(after).length === Object.keys(before).length, `${changed.length} changed of ${options.length} offered`)
  })

  // ── A file whose rows do not fit one save ──────────────────────────────
  await attempt('a file too large to ship is stopped before anything is made', async () => {
    const rows = (count) => `sample_id,condition,replicate,yield_g,collected\n${Array.from({ length: count }, (_, index) => `S${index},control,${index % 3},${(index % 97) + 0.5},2026-01-10`).join('\n')}\n`
    const big = rows(28_000)
    await page.route(/plant-genomics-raw\/metadata\/samples\.csv/, (route) => route.fulfill({ status: 200, contentType: 'text/csv', body: big }))
    const before = (await api(token, `/applets?group_id=${plant}`)).body.items.length
    const datasets = Object.keys(await histories(token)).length
    await openBuilder(jonas)
    await page.getByRole('radio', { name: 'Table' }).click()
    await page.locator('[data-builder-continue]').click()
    await choose(page, 'Bucket', 'plant-genomics-raw')
    await choose(page, 'File', /metadata\/samples\.csv/)
    await page.locator('[data-builder-sample]').waitFor()
    const words = await text(page.locator('[data-builder-size]'))
    // The text read here has every space folded, the unit's no-break space too.
    step('it says the file size, the limit in binary units and what to do', /^metadata\/samples\.csv holds [\d.]+ KiB\. With the rows it ships, the applet's files take [\d.]+ MiB \([\d,]+ bytes\) to save, and the node takes at most 1(\.0)? MiB \(1,048,576 bytes\) at once\. Choose a smaller file, or fewer columns\. Nothing is made until it fits\.$/.test(words), words)
    step('no Save is offered while it does not fit', (await page.locator('[data-builder-save]').count()) === 0)
    await shot(jonas, '5-too-large')
    for (const column of ['sample_id', 'collected', 'replicate']) {
      if (!(await page.locator('[data-builder-size]').count())) break
      await page.getByRole('checkbox', { name: new RegExp(`^${column} `) }).first().uncheck()
    }
    step('fewer columns make it fit', (await page.locator('[data-builder-size]').count()) === 0)
    for (let index = 0; index < 2; index++) await page.locator('[data-builder-continue]').click()
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Yield list')
    await page.locator('[data-builder-save]').click()
    await landed(jonas)
    const after = (await api(token, `/applets?group_id=${plant}`)).body.items.length
    step('until then nothing was made; then one applet and one Dataset', after === before + 1 && Object.keys(await histories(token)).length === datasets + 1)
    await page.unroute(/plant-genomics-raw\/metadata\/samples\.csv/)
  })

  // ── A taken address ─────────────────────────────────────────────────────
  await attempt('a taken address is said at the address', async () => {
    await openBuilder(jonas)
    await chartByHand(jonas)
    for (let index = 0; index < 2; index++) await page.locator('[data-builder-continue]').click()
    const datasets = await histories(token)
    await nameAndSave(jonas, 'Yield again', { slug: 'yield-per-condition' })
    await page.getByText('This address is taken. Choose another one.').first().waitFor()
    const before = (await api(token, `/applets?group_id=${plant}`)).body.items.filter((item) => item.name === 'Yield again').length
    step('nothing is made, no Dataset either, and the address says it is taken', before === 0 && Object.keys(await histories(token)).length === Object.keys(datasets).length)
    await shot(jonas, '5-taken')
    await page.getByRole('textbox', { name: 'Address' }).fill('yield-again')
    await page.locator('[data-builder-save]').click()
    await landed(jonas)
    step('another address makes it, with one new Dataset', (await text(page.locator('h1'))).includes('Yield again') && onlyNew(datasets, await histories(token), 'yield-again'))
  })

  // ── The node stops answering while the applet is made ──────────────────
  await attempt('a node that stops answering while the applet is made', async () => {
    await openBuilder(jonas)
    await page.getByRole('radio', { name: 'Upload form' }).click()
    await page.locator('[data-builder-continue]').click()
    await choose(page, 'Uploads go to', 'plant-genomics-raw')
    for (let index = 0; index < 2; index++) await page.locator('[data-builder-continue]').click()
    let held = 0
    const commits = /\/__sim\/nodes\/n2\/api\/v1\/applets\/[0-9A-Z]+\/source\/commits$/
    await page.route(commits, async (route) => {
      held++
      expectOffline = true
      await sim('offline', 'n2')
      await route.continue()
    })
    await nameAndSave(jonas, 'Plate intake', { node: 'Marburg storage' })
    const notice = page.locator('[data-builder-made]')
    await notice.waitFor()
    const words = await text(notice)
    step('the page says what exists and that the files are not known', words.includes('Plate intake exists') && words.includes('not known whether its files were saved'), words.slice(0, 200))
    step('it offers to go on and to open the workspace, and sent the commit once', (await page.locator('[data-builder-go-on]').count()) === 1 && words.includes('Open its workspace') && held === 1)
    await shot(jonas, '6-offline')
    await page.unroute(commits)
    await sim('offline', '')
    expectOffline = false
    await page.locator('[data-builder-go-on]').click()
    const id = await landed(jonas)
    const made = (await api(token, `/applets/${id}`, { node: 'n2' })).body
    const same = (await api(token, `/applets?group_id=${plant}`, { node: 'n2' })).body.items.filter((item) => item.slug === 'plate-intake')
    step('going on finishes the same applet: one applet, one version', same.length === 1 && made.versions.length === 1, `${same.length} applets, ${made.versions.length} versions`)
  })

  // ── With the assistant: answer, change earlier answers, reload ─────────
  await attempt('a group admin builds with the assistant', async () => {
    await openBuilder(jonas)
    await page.getByRole('button', { name: 'Build with the assistant' }).click()
    const composer = page.getByRole('textbox', { name: 'Message' })
    await composer.waitFor()
    step('the assistant opens with a start in its message box', (await composer.inputValue()).includes('Help me build this applet'))
    await page.getByRole('button', { name: 'Send' }).click()
    const card = () => page.locator('[data-question]').last()
    const approval = () => page.getByRole('button', { name: 'Approve', exact: true }).locator('xpath=ancestor::div[contains(@class, "bg-muted/20")][1]')
    async function answer(label) {
      const button = card().getByRole('button', { name: label }).first()
      await button.waitFor()
      await button.click()
    }
    async function approve() {
      await page.getByRole('button', { name: 'Approve', exact: true }).waitFor()
      const lines = await approval().locator('li').allInnerTexts()
      await page.getByRole('button', { name: 'Approve', exact: true }).click()
      await page.getByRole('button', { name: 'Approve', exact: true }).waitFor({ state: 'detached' })
      await jonas.settle()
      return lines
    }
    async function typed(words) {
      await composer.fill(words)
      await page.getByRole('button', { name: 'Send' }).click()
    }
    // An open question shows its answers as buttons; an answered one shows the answer only.
    const asked = async (words) => page.locator('[data-question]', { hasText: words, has: page.locator('[data-answer]') }).last().waitFor()

    await answer('Shows a file as a chart')
    await answer(/^metadata\/samples\.csv in plant-genomics-images$/)
    let lines = await approve()
    step('the data change lists only the places it changes', lines.some((entry) => entry.startsWith('File: metadata/samples.csv')) && lines.every((entry) => /^[A-Z][a-z ]+: /.test(entry)), lines.join(' | '))
    await asked('What should people see?')
    await answer(/^Bar chart/)
    await page.locator('.assistant-markdown', { hasText: 'That is how it is already.' }).last().waitFor()
    await asked('Who may open it once it is approved?')
    const pending = await page.getByRole('button', { name: 'Approve', exact: true }).filter({ visible: true }).count()
    step('a proposal that changes nothing asks for no approval and goes on', pending === 0, `${pending} approvals open`)
    await answer(/^Members of/)
    lines = await approve()
    step('who may open it says the place and what it was', lines.join() === 'Access: Members of Plant genomics, was Only me and approvers for now', lines.join(' | '))
    await asked('Where should its files be kept?')
    const offered = await card().getByRole('button').allInnerTexts()
    step('the assistant proposes a new Dataset first', offered[0]?.trim() === 'A new Dataset for its files', offered.join(' | '))
    await shot(jonas, '7-assistant')

    // A reload in the middle: the applet so far stays, the open question is answered by typing.
    await page.reload()
    await jonas.settle()
    step('after a reload the applet so far stays', (await line(page, 'who')).includes('Members of Plant genomics'))
    // The chat keeps finished replies; the person says go on and the assistant asks from the draft.
    await page.locator('[data-builder-assistant]').click()
    await composer.waitFor()
    await jonas.settle()
    await typed('Go on')
    // The draft keeps a new Dataset for its files already, so the next open part is the name.
    await asked('What should it be called?')
    await typed('Yield g per condition')
    lines = await approve()
    step('a typed answer after the reload is taken; the name comes last, with its address', lines.includes('Name: Yield g per condition') && lines.some((entry) => entry.startsWith('Address: ')), lines.join(' | '))
    await page.locator('.assistant-markdown', { hasText: 'The applet is ready' }).last().waitFor()

    // Each earlier answer changed: another proposed answer, then a typed one.
    await typed('Change the chart')
    await asked('What should people see?')
    await answer(/^Scatter plot/)
    lines = await approve()
    const look = await line(page, 'data')
    step('another proposed chart: the card, the line and the change agree', lines.some((entry) => entry.startsWith('Chart: Scatter plot, was Bar chart')) && look.includes('Chart: Scatter plot'), `${lines.join(' | ')} / ${look}`)
    await typed('Change the chart')
    await asked('What should people see?')
    await typed('line chart of yield_g over collected')
    lines = await approve()
    step('a typed chart: the change and the line agree', lines.some((entry) => entry.startsWith('Chart: Line chart')) && (await line(page, 'data')).includes('Chart: Line chart. Across: collected. Value: yield_g'), lines.join(' | '))
    await typed('Change who may open it')
    await asked('Who may open it once it is approved?')
    await answer('Anyone with the address')
    lines = await approve()
    step('another access: the change and the line agree', lines.join() === 'Access: Anyone with the address, was Members of Plant genomics' && (await line(page, 'who')) === 'Anyone with the address', lines.join(' | '))
    await typed('Change the name')
    await asked('What should it be called?')
    await typed('Yield report')
    lines = await approve()
    step('a typed name: the change and the line agree', lines.includes('Name: Yield report, was Yield g per condition') && (await line(page, 'name')).startsWith('Name: Yield report'), lines.join(' | '))
    await typed('Change what it does')
    await asked('What should the applet do?')
    await answer('Shows a file as a table people can search')
    lines = await approve()
    step('another kind: the change and the lines agree', lines.some((entry) => entry.startsWith('What it does: Shows a file as a table')) && (await line(page, 'type')).includes('table people can search'), lines.join(' | '))
    await typed('Change the file')
    await asked('Which file should the table show?')
    await answer(/^processed\/S01_counts\.tsv/)
    lines = await approve()
    step('another file: the change and the lines agree', lines.some((entry) => entry.startsWith('File: processed/S01_counts.tsv')) && (await line(page, 'data')).includes('S01_counts.tsv') && (await line(page, 'data')).includes('gene_id'), lines.join(' | '))
    await typed('Change who may open it')
    await asked('Who may open it once it is approved?')
    await typed('members')
    lines = await approve()
    step('a typed access: the change and the line agree', lines.join() === 'Access: Members of Plant genomics, was Anyone with the address' && (await line(page, 'who')) === 'Members of Plant genomics', lines.join(' | '))
    await typed('Change where its files are kept')
    await asked('Where should its files be kept?')
    const other = (await card().getByRole('button').allInnerTexts()).map((entry) => entry.trim())[1]
    await card().getByRole('button', { name: other, exact: true }).click()
    lines = await approve()
    step('a Dataset that exists: the change says its history takes the files, and the line agrees', lines.includes(`Source kept in: ${other}, its files join its history, was A new Dataset for its files`) && (await line(page, 'name')).includes(`Source kept in: ${other}, its files join its history`), `${lines.join(' | ')} / ${await line(page, 'name')}`)
    await typed('Change where its files are kept')
    await asked('Where should its files be kept?')
    await answer('A new Dataset for its files')
    lines = await approve()
    step('back to a new Dataset: the change and the line agree', lines.join() === `Source kept in: A new Dataset for its files, was ${other}, its files join its history` && (await line(page, 'name')).includes('Source kept in: A new Dataset for its files'), lines.join(' | '))
    const questions = await page.locator('[data-question]').allInnerTexts()
    step('every answered question shows the answer that was applied', questions.filter((entry) => entry.includes('Answer:')).length >= 9, `${questions.length} questions`)
    await shot(jonas, '8-changed')
    const before = await histories(token)
    await page.locator('[data-builder-save]').click()
    const id = await landed(jonas)
    const made = (await api(token, `/applets/${id}`)).body
    step('it is made as the summary said', made.name === 'Yield report' && made.versions.length === 1, made.name)
    step('with the assistant, a new Dataset keeps its files and no other Dataset has a new commit', onlyNew(before, await histories(token), 'yield-report'))
  })

  // ── A member who may change data but no metadata ───────────────────────
  const writer = await signIn(browser, 'Lena Fischer', { writer: true })
  sessions.push(writer)
  await attempt('a member who may not create a Dataset', async () => {
    await openBuilder(writer)
    await writer.page.getByRole('radio', { name: 'Upload form' }).click()
    await writer.page.locator('[data-builder-continue]').click()
    await choose(writer.page, 'Uploads go to', 'plant-genomics-raw')
    for (let index = 0; index < 2; index++) await writer.page.locator('[data-builder-continue]').click()
    const words = await text(writer.page.locator('[data-builder-source]'))
    await shot(writer, 'source')
    step('is offered no new Dataset and no Save, and told in one line why the applet cannot be made', (await writer.page.locator('[data-builder-keep="new"]').count()) === 0 && (await writer.page.locator('[data-builder-save]').count()) === 0 && words.includes('may change none of its Datasets'), words.slice(0, 200))
  })

  // ── A member who may only read ─────────────────────────────────────────
  const reader = await signIn(browser, 'Lena Fischer', { reader: true })
  sessions.push(reader)
  await attempt('a member who may not create', async () => {
    await reader.page.goto(`${base}/app/compute?tab=catalog`)
    await reader.settle()
    step('sees no New applet', (await reader.page.locator('[data-create="applet"]').count()) === 0)
    await reader.page.goto(`${base}/app/compute/applets/new`)
    await reader.settle()
    await shot(reader, 'new')
    step('the address says why', (await text(reader.page.locator('main'))).includes('You may not create applets in Plant genomics'))
  })

  // ── Applets turned off for the group ───────────────────────────────────
  const maria = await signIn(browser, 'Maria Keller')
  sessions.push(maria)
  const mariaToken = await tokenOf(maria)
  await attempt('applets off for the group says why', async () => {
    const current = (await api(mariaToken, '/system/realm/features')).body.features
    const features = { ...current, applets: { ...(current.applets ?? { mode: 'scoped', default: true }), groups: { ...(current.applets?.groups ?? {}), [plant]: false } } }
    step('a realm admin turns applets off for the group', (await api(mariaToken, '/system/realm/features', { method: 'PUT', body: JSON.stringify({ features }) })).status === 200)
    const off = await signIn(browser, 'Jonas Weber')
    off.label = 'off'
    sessions.push(off)
    await off.page.goto(`${base}/app/compute/applets/new`)
    await off.settle()
    await shot(off, 'new')
    const words = await text(off.page.locator('main'))
    step('the address says applets are off, and no builder shows', /Applets/.test(words) && /off/.test(words) && (await off.page.locator('[data-builder-parts]').count()) === 0, words.slice(0, 160))
  })

  for (const session of sessions) step(`${session.label} meets no errors`, !session.problems.length, session.problems.slice(0, 3).join('; '))
} finally {
  await sim('offline', '')
  await browser.close()
}
world = await (await fetch(`${base}/__sim/state.json`)).json()
const own = world.missed.filter((entry) => entry.key && areaOf(entry.method, `${base}/api/v1${entry.path}`) === 'applets')
console.log(`501 answers of the applets area: ${own.length}`)
for (const entry of own) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${world.misdirected.length}`)
for (const entry of world.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
process.exitCode = results.every((entry) => entry.ok) && !world.misdirected.length ? 0 : 1
