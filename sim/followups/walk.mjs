// Walks the follow-ups of the use reviews of 29 Nov 2026 against `npm run sim`: the Studio's forms,
// palette, problems and code, and the bucket, access, mount and plugin pages, as Jonas Weber.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/followups/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { webcrypto } from 'node:crypto'
import { watchRequests } from '../settle.mjs'
import { fromCopy } from '../choose.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const control = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `action=${action}&value=${value}` })
for (const action of ['reset', 'clear']) await control(action)
const world = await (await fetch(`${base}/__sim/state.json`)).json()
const raw = world.buckets.find((bucket) => bucket.name === 'plant-genomics-raw')
const plant = raw.group
const peers = {}
for (const slug of ['n1', 'n2', 'n3']) peers[slug] = (await (await fetch(`${base}/__sim/nodes/${slug}/api/v1/system/info`)).json()).node.peer_id

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person, viewport = { width: 1440, height: 1200 }) {
  const context = await browser.newContext({ viewport })
  // No request leaves the machine: every address outside the simulated node gets a small local page.
  await context.route((url) => !url.href.startsWith(base), (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Outside page</p>' }))
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const problems = []
  const session = { context, page, problems, settle: watchRequests(page) }
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    if (response.status() >= 500) problems.push(`${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`)
  })
  page.on('request', (request) => {
    const header = request.headers().authorization
    if (header && request.url().startsWith(base)) session.token = header
  })
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await session.settle()
  return session
}

/** Runs one check; a timeout or a problem it caused fails the step instead of the walk. */
async function act(session, name, work) {
  const before = session.problems.length
  const ok = await work().then((value) => value !== false, (error) => (session.problems.push(String(error).split('\n')[0].slice(0, 240)), false))
  await session.settle()
  if (shots) await session.page.screenshot({ path: resolve(shots, `${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 80)}.png`), fullPage: true })
  const found = session.problems.slice(before)
  step(name, ok && found.length === 0, found.slice(0, 6).join(' | '))
}

async function open(session, path) {
  await session.page.goto(`${base}${path}`)
  await session.settle()
}

const dialog = (session, name) => session.page.getByRole('dialog', { name })
const seen = async (locator) => locator.first().waitFor().then(() => true, () => false)
const bucketPath = (bucket) => `/app/buckets/${bucket.name}?group=${bucket.group}&node=${peers[bucket.node]}`

/** An Ed25519 key of a pretend computer, signed over the enrollment text the dialog shows. */
async function computerKey(text) {
  const user = /aruna-nfs-host-enroll-v1:([^:]+@[^:]+):%s/.exec(text)?.[1]
  if (!user) throw new Error('The enrollment text names no user')
  const pair = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const spki = new Uint8Array(await webcrypto.subtle.exportKey('spki', pair.publicKey))
  const fingerprint = Buffer.from(await webcrypto.subtle.digest('SHA-256', spki)).toString('hex')
  const signature = await webcrypto.subtle.sign('Ed25519', pair.privateKey, new TextEncoder().encode(`aruna-nfs-host-enroll-v1:${user}:${fingerprint}`))
  return { pem: `-----BEGIN PUBLIC KEY-----\n${Buffer.from(spki).toString('base64')}\n-----END PUBLIC KEY-----`, proof: Buffer.from(signature).toString('base64') }
}

async function studioForms(session) {
  const { page } = session
  await open(session, '/app/compute/workflows/new')
  await act(session, 'the Schedule form names the missing time next to it', async () => {
    await page.getByRole('button', { name: 'Add Schedule' }).click()
    const form = dialog(session, /Schedule/)
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    const at = form.locator('label', { hasText: /^At/ })
    const named = (await at.locator('[data-field-problem]').innerText()) === 'Choose a time.'
    const once = (await form.locator('[data-form-problem]').count()) === 0
    const text = await form.innerText()
    const hint = text.includes('In the chosen time zone.') === false && !text.includes('HH:MM')
    await form.getByLabel('Time', { exact: true }).fill('06:00')
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    await form.waitFor({ state: 'detached' })
    return named && once && hint
  })
  await act(session, 'the Days of the week form names the missing day next to the days', async () => {
    await page.getByRole('button', { name: 'Conditions' }).click()
    await page.getByRole('button', { name: 'Add Days of the week' }).click()
    const form = dialog(session, /Days of the week/)
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    const named = (await form.locator('[data-field-problem]').innerText()) === 'Choose at least one day.'
    const once = (await form.locator('[data-form-problem]').count()) === 0
    await form.getByRole('button', { name: 'Cancel' }).click()
    return named && once
  })
  await act(session, 'the Limits form says once that an empty field takes the node default', async () => {
    await page.getByRole('heading', { name: 'Limits', exact: true }).locator('xpath=ancestor::*[.//button[normalize-space()="Change"]][1]').getByRole('button', { name: 'Change' }).click()
    const form = dialog(session, /Limits/)
    const text = await form.innerText()
    const ok = text.split("Blank uses node default").length === 2 && !text.includes("Empty keeps the node's default.")
    await form.getByRole('button', { name: 'Cancel' }).click()
    return ok
  })
  await act(session, 'the tool palette cuts no label and scrolls nothing inside', async () => {
    const aside = page.locator('aside[aria-label="Tools"]')
    const found = await aside.evaluate((root) => [...root.querySelectorAll('*')].filter((element) => {
      const style = getComputedStyle(element)
      const scrolls = /(auto|scroll)/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1
      const cut = element.matches('button, select') && element.scrollWidth > element.clientWidth + 1
      const out = element.matches('button') && element.getBoundingClientRect().right > root.getBoundingClientRect().right + 1
      return scrolls || cut || out
    }).map((element) => element.textContent.trim().slice(0, 40)))
    return found.length === 0 || (console.log(`  cut or scrolling: ${found.join(' | ')}`), false)
  })
}

async function studioProblems(session) {
  const { page } = session
  await open(session, '/app/compute/workflows/new')
  await page.getByRole('button', { name: 'Add fastp' }).click()
  await page.getByRole('button', { name: 'Add FastQC' }).click()
  await page.getByRole('button', { name: /Auto layout/ }).click()
  await session.settle()
  await page.getByRole('button', { name: 'Fit view' }).click()
  await session.settle()
  await act(session, 'a wrong format shows once in Problems, also after the node checked it', async () => {
    const from = await page.locator('[data-step="fastp"] li', { hasText: 'report' }).locator('.vue-flow__handle').boundingBox()
    const to = await page.locator('[data-step="fastqc"] li', { hasText: 'reads' }).locator('.vue-flow__handle').boundingBox()
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 })
    await page.mouse.up()
    await session.settle()
    const strip = page.getByRole('button', { name: /^Problems/ })
    if ((await strip.getAttribute('aria-expanded')) !== 'true') await strip.click()
    const count = async () => (await page.locator('section[aria-label="Problems"]').innerText()).split('neither is a kind of the other').length - 1
    const local = await count()
    await page.getByRole('button', { name: /^Check\b/ }).click()
    await session.settle()
    const checked = await count()
    const text = await page.locator('section[aria-label="Problems"]').innerText()
    return (local === 1 && checked === 1 && !text.includes('->')) || (console.log(`  before the check ${local}, after ${checked}`), false)
  })
}

async function copyStart(session) {
  const { page } = session
  await open(session, '/app/compute/workflows/new')
  await act(session, 'a copy keeps the triggers of its source and says it starts nothing until approved', async () => {
    await fromCopy(page)
    await page.getByRole('dialog').getByRole('button', { name: 'Copy Nightly quality check' }).click()
    await page.waitForURL(/copy=/)
    await session.settle()
    const triggers = await page.locator('[data-trigger]').allInnerTexts()
    const body = await page.locator('main').innerText()
    return (triggers.length > 0 && !triggers.every((text) => text.includes('Manual')) && body.includes('starts nothing until a group admin approves it')) || (console.log(`  triggers ${JSON.stringify(triggers)}`), false)
  })
}


/** The input form: a name that keeps the input's wires, and formats chosen by name from the node's list. */
async function inputForm(session) {
  const { page } = session
  await open(session, '/app/compute/workflows/new')
  await act(session, 'an input renamed in its form keeps its wire and its place', async () => {
    // A new input opens its form at once; it keeps the proposed name here.
    await page.getByRole('button', { name: 'Add input' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
    await page.getByRole('button', { name: 'Add fastp' }).click()
    await page.getByRole('button', { name: /Auto layout/ }).click()
    await session.settle()
    await page.getByRole('button', { name: 'Fit view' }).click()
    await session.settle()
    const from = await page.locator('[data-input="input"] .vue-flow__handle.source').boundingBox()
    const to = await page.locator('[data-step="fastp"] li', { hasText: 'reads' }).locator('.vue-flow__handle').first().boundingBox()
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 })
    await page.mouse.up()
    await session.settle()
    const before = await page.locator('.vue-flow__edge[data-id^="input:input/"]').count()
    // The place on the canvas, as the page itself may scroll when the form closes.
    const placeOf = (name) => page.locator(`[data-input="${name}"]`).evaluate((card) => card.closest('.vue-flow__node').style.transform)
    const was = await placeOf('input')
    await page.locator('[data-input="input"]').getByRole('button', { name: 'Configure' }).click()
    const form = page.getByRole('dialog')
    await form.getByRole('textbox', { name: 'Name', exact: true }).fill('reads')
    await form.getByRole('button', { name: 'Done' }).click()
    await form.waitFor({ state: 'detached' })
    await session.settle()
    const wired = await page.locator('.vue-flow__edge[data-id="input:reads/reads->fastp/reads"]').count()
    const now = await placeOf('reads')
    const kept = Boolean(was) && was === now
    return (before === 1 && wired === 1 && kept) || (console.log(`  wires before ${before}, after ${wired}, card ${JSON.stringify(was)} then ${JSON.stringify(now)}`), false)
  })
  await act(session, 'the input form refuses a name another input has, next to the field', async () => {
    await page.getByRole('button', { name: 'Add input' }).click()
    const form = page.getByRole('dialog')
    await form.getByRole('textbox', { name: 'Name', exact: true }).fill('reads')
    await form.getByRole('button', { name: 'Done' }).click()
    const said = await form.locator('[data-field-problem]').innerText()
    await form.getByRole('button', { name: 'Cancel' }).click()
    return said === 'Another input has this name.'
  })
  await act(session, 'the input form chooses formats by name and shows them as pills', async () => {
    await page.locator('[data-input="reads"]').getByRole('button', { name: 'Configure' }).click()
    const form = page.getByRole('dialog')
    // The usual formats open with the search box; "All formats" pages the node's whole list.
    const search = form.getByRole('searchbox', { name: 'Search formats' })
    await search.click()
    await form.getByRole('button', { name: 'All formats' }).click()
    const paged = await seen(form.getByRole('button', { name: 'Next' }))
    await search.fill('fastq')
    await form.getByRole('button', { name: 'Add FASTQ', exact: true }).click()
    await search.fill('fasta')
    await form.getByRole('button', { name: 'Add FASTA', exact: true }).click()
    const shown = await form.locator('[data-format]').allInnerTexts()
    await form.getByRole('button', { name: 'Done' }).click()
    await form.waitFor({ state: 'detached' })
    await page.locator('[data-input="reads"]').getByRole('button', { name: 'Configure' }).click()
    const kept = await page.getByRole('dialog').locator('[data-format]').count()
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    return (paged && shown.length === 2 && /FASTQ\s*format_1930/.test(shown[0]) && /FASTA\s*format_1929/.test(shown[1]) && kept === 2) || (console.log(`  paged ${paged}, shown ${JSON.stringify(shown)}, kept ${kept}`), false)
  })
  await act(session, 'a tool step renamed in its form keeps its place and its wire', async () => {
    const was = await page.locator('[data-step="fastp"]').boundingBox()
    await page.locator('[data-step="fastp"]').getByRole('button', { name: 'Configure' }).click()
    const form = page.getByRole('dialog')
    await form.locator('label', { hasText: 'Step id' }).getByRole('textbox').fill('trim')
    await form.getByRole('button', { name: 'Done' }).click()
    await form.waitFor({ state: 'detached' })
    await session.settle()
    const now = await page.locator('[data-step="trim"]').boundingBox()
    const kept = Boolean(was && now) && Math.abs(was.x - now.x) < 1 && Math.abs(was.y - now.y) < 1
    const wired = await page.locator('.vue-flow__edge[data-id="input:reads/reads->trim/reads"]').count()
    return (kept && wired === 1) || (console.log(`  wire ${wired}, card ${JSON.stringify(was)} then ${JSON.stringify(now)}`), false)
  })
}

/** The node's check and the canvas judge a wire between two formats of the node's list. */
async function knownFormats(session) {
  const { page } = session
  const list = await (await fetch(`${base}/api/v1/compute/workflows?group_id=${plant}`, { headers: { Authorization: session.token } })).json()
  const variants = list.items.find((entry) => entry.name === 'Variant calls')
  await open(session, `/app/compute/workflows/${variants.workflow_id}`)
  await act(session, 'the FASTA reference wired into a GTF port is judged on the workflow page, never Unchecked', async () => {
    const wire = page.locator('.vue-flow__edge[data-id^="input:reference->"]')
    await wire.first().waitFor({ state: 'attached' })
    const classes = (await wire.first().getAttribute('class')) ?? ''
    return (classes.includes('is-bad') && !classes.includes('is-unknown')) || (console.log(`  wire ${classes}`), false)
  })
  await open(session, '/app/compute/workflows/new')
  await act(session, 'an HTML report wired into FASTQ reads is refused by the node without a not a term warning', async () => {
    await page.getByRole('button', { name: 'Add fastp' }).click()
    await page.getByRole('button', { name: 'Add FastQC' }).click()
    await page.getByRole('button', { name: /Auto layout/ }).click()
    await session.settle()
    await page.getByRole('button', { name: 'Fit view' }).click()
    await session.settle()
    const from = await page.locator('[data-step="fastp"] li', { hasText: 'report' }).locator('.vue-flow__handle').boundingBox()
    const to = await page.locator('[data-step="fastqc"] li', { hasText: 'reads' }).locator('.vue-flow__handle').boundingBox()
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 })
    await page.mouse.up()
    await session.settle()
    const before = (await page.locator('.vue-flow__edge[data-id^="fastp/report->"]').getAttribute('class')) ?? ''
    await page.getByRole('button', { name: /^Check\b/ }).click()
    await session.settle()
    const strip = page.getByRole('button', { name: /^Problems/ })
    if ((await strip.getAttribute('aria-expanded')) !== 'true') await strip.click()
    const text = await page.locator('section[aria-label="Problems"]').innerText()
    return (before.includes('is-bad') && !text.includes('is not a term') && text.includes('Checked on the node')) || (console.log(`  wire ${before}, problems ${text.replace(/\s+/g, ' ').slice(0, 300)}`), false)
  })
}

/**
 * Split view refits the workflow into its narrower pane at a readable size, between 86 and 100 %:
 * the graph folds, so every card of Read quality keeps within the pane at 1440 by 1200.
 */
async function splitFit(session) {
  const { page } = session
  const list = await (await fetch(`${base}/api/v1/compute/workflows?group_id=${plant}`, { headers: { Authorization: session.token } })).json()
  const quality = list.items.find((entry) => entry.name === 'Read quality')
  await open(session, `/app/compute/workflows/${quality.workflow_id}/edit`)
  await act(session, 'after switching to Split Read quality shows whole at a readable size, and Visual goes back to the size before', async () => {
    await page.locator('.vue-flow__node').first().waitFor()
    await session.settle()
    const percent = () => page.locator('[data-zoom]').first().innerText()
    const whole = await percent()
    const width = (await page.locator('.vue-flow').first().boundingBox()).width
    const mode = (name) => page.getByRole('radio', { name }).or(page.getByRole('tab', { name })).or(page.getByRole('button', { name, exact: true })).first()
    await mode('Split').click()
    await session.settle()
    // The fit follows the pane's new width on the next frames.
    const fits = await page.waitForFunction((before) => {
      const pane = document.querySelector('.vue-flow').getBoundingClientRect()
      const cards = [...document.querySelectorAll('.vue-flow__node')].map((card) => card.getBoundingClientRect())
      const trigger = document.querySelector('[data-trigger]')?.getBoundingClientRect()
      return pane.width < before && trigger && trigger.top >= pane.top && trigger.bottom <= pane.bottom && cards.every((card) => card.left >= pane.left && card.right <= pane.right)
    }, width).then(() => true, () => false)
    const size = parseInt(await percent(), 10)
    await mode('Visual').click()
    await session.settle()
    const back = await page.locator('[data-zoom]', { hasText: whole }).first().waitFor().then(() => true, () => false)
    return (fits && size >= 86 && size <= 100 && back) || (console.log(`  fits ${fits} at ${size}%, back to ${whole} ${back}`), false)
  })
}

/** Reads every page of one list on one node of the simulated realm. */
async function readAll(session, slug, path) {
  const items = []
  let cursor = ''
  do {
    const page = await (await fetch(`${base}/__sim/nodes/${slug}/api/v1${path}${cursor ? `&cursor=${cursor}` : ''}`, { headers: { Authorization: session.token } })).json()
    items.push(...(page.items ?? []))
    cursor = page.next_cursor ?? ''
  } while (cursor)
  return items
}

/** Opens each stored workflow of the groups this person administers and reads the Studio's Problems. */
async function storedWorkflows(session, groups) {
  const { page } = session
  const found = []
  for (const group of groups) {
    // The simulated node keeps one store of workflows and lists it on each node; automations live on one node.
    const workflows = await readAll(session, 'n1', `/compute/workflows?group_id=${group.id}`)
    const linked = new Set(workflows.map((entry) => entry.automation_id).filter(Boolean))
    found.push(...workflows.map((entry) => ({ group: group.name, name: entry.name, path: `/app/compute/workflows/${entry.workflow_id}/edit` })))
    for (const slug of ['n1', 'n2', 'n3']) {
      const automations = await readAll(session, slug, `/compute/automations?group_id=${group.id}`)
      for (const entry of automations.filter((item) => !linked.has(item.automation_id) && item.lifecycle !== 'removed')) {
        linked.add(entry.automation_id)
        found.push({ group: group.name, name: entry.name, path: `/app/compute/automations/${entry.automation_id}/edit?node=${entry.host_node}` })
      }
    }
  }
  const shown = []
  for (const entry of found) {
    await open(session, entry.path)
    const section = page.locator('section[aria-label="Problems"]')
    if (!(await section.waitFor().then(() => true, () => false))) {
      shown.push(`${entry.group} / ${entry.name}: no Problems at ${entry.path}, ${(await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 160)}`)
      continue
    }
    await session.settle()
    // The node checks the tools a moment after the page opened; its answer is what counts.
    if (entry.path.includes('/workflows/')) await section.getByText(/Checked on the node|Node check passed/).first().waitFor()
    // The bar counts errors and warnings, and says the check passed without any.
    const counts = (await section.locator('span', { hasText: /^\d+ (errors?|warnings?)$/ }).allInnerTexts()).join(' ')
    if (counts || !(await section.locator('[data-no-problems]').count())) {
      const strip = page.getByRole('button', { name: /^Problems/ })
      if ((await strip.getAttribute('aria-expanded')) !== 'true') await strip.click()
      const text = `${entry.group} / ${entry.name}: ${(await section.innerText()).replace(/\s+/g, ' ').slice(0, 400)}`
      // Variant calls is seeded on purpose with a tool the catalog does not hold (examples.ts).
      // Soil amplicons is seeded with one rule that runs nothing (examples.ts).
      const amplicons = entry.name === 'Soil amplicons' && counts === '1 warning' && text.includes('Rule plot has no shell, run, script or wrapper.')
      if (entry.name === 'Variant calls' || amplicons) console.log(`  as seeded, ${text}`)
      else shown.push(text)
    }
  }
  return { count: found.length, shown }
}

/** The copy of a workflow with triggers and steps but no tools of its own, read on the node that holds it. */
async function copyStarts(session, person) {
  const { page } = session
  await open(session, '/app/compute/workflows/new')
  const writes = []
  const count = (request) => {
    if (request.method() !== 'GET' && /\/compute\/(automations|workflows)/.test(request.url())) writes.push(`${request.method()} ${request.url().replace(base, '')}`)
  }
  page.on('request', count)
  await act(session, `${person}: From copy offers Share checked reads once`, async () => {
    await fromCopy(page)
    const form = page.getByRole('dialog')
    await form.getByRole('button', { name: 'Copy Share checked reads' }).waitFor()
    const names = await form.locator('li span').allInnerTexts()
    return names.filter((name) => name === 'Share checked reads').length === 1 && new Set(names).size === names.length || (console.log(`  offered ${names.join(' | ')}`), false)
  })
  await act(session, `${person}: the copy shows the triggers and steps of Share checked reads and saves nothing`, async () => {
    await page.getByRole('dialog').getByRole('button', { name: 'Copy Share checked reads' }).click()
    await page.waitForURL(/copyAutomation=/)
    await session.settle()
    const body = await page.locator('main').innerText()
    const triggers = await page.locator('[data-trigger]').count()
    const steps = ['check', 'review', 'share', 'tell'].every((name) => body.includes(name))
    const notice = body.includes('A copy of Share checked reads is open') && body.includes('starts nothing until a group admin approves it')
    return (triggers > 0 && steps && notice && writes.length === 0) || (console.log(`  triggers ${triggers}, steps ${steps}, notice ${notice}, writes ${writes.join(' | ')}`), false)
  })
  page.off('request', count)
}

async function importedCode(session) {
  const { page } = session
  const list = await (await fetch(`${base}/api/v1/compute/workflows?group_id=${plant}`, { headers: { Authorization: session.token } })).json()
  const rnaseq = list.items.find((entry) => entry.name === 'RNA-seq counts')
  await open(session, `/app/compute/workflows/${rnaseq.workflow_id}/edit`)
  await act(session, 'the code of an imported workflow shows its stored files', async () => {
    await page.getByRole('radio', { name: 'Code' }).or(page.getByRole('tab', { name: 'Code' })).or(page.getByRole('button', { name: 'Code', exact: true })).first().click()
    await session.settle()
    const editor = page.locator('.cm-content').first()
    await editor.waitFor()
    return (await editor.innerText()).trim().length > 0
  })
}

async function bucketPage(session) {
  const { page } = session
  await open(session, bucketPath(raw))
  await act(session, 'the bucket side list shortens a long name in the middle', async () => {
    const row = page.locator('button[role="option"]', { hasText: /^plant-genomics-images-2$/ })
    const tail = row.locator('span').last()
    const whole = await tail.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)
    return (await tail.innerText()) === 'images-2' && whole
  })
  await act(session, 'without a key of the node the bucket page names no count of retained writes', async () => (await page.locator('[data-retained]').count()) === 0)
  await page.getByRole('button', { name: 'More for this bucket' }).click()
  await page.getByRole('menuitem', { name: 'Mount as folder' }).click()
  const mount = dialog(session, /Mount as folder/)
  await session.settle()
  await act(session, 'a key and a Linux computer are made from Mount as folder', async () => {
    // This node also takes aruna-cli over HTTPS; the key belongs to the direct way.
    await mount.getByRole('button', { name: /^Direct/ }).click()
    await page.getByRole('button', { name: /^New key$/ }).first().click()
    const made = dialog(session, /New key/)
    await made.getByLabel('Key name').fill('Walk follow-ups')
    await made.getByRole('button', { name: /^Create key$/ }).click()
    await made.waitFor({ state: 'detached' })
    await session.settle()
    await mount.getByRole('button', { name: 'Linux', exact: true }).click()
    await mount.getByRole('button', { name: /Enroll (a )?computer/ }).click()
    const enroll = dialog(session, /Enroll (a )?computer/)
    const key = await computerKey(await enroll.innerText())
    await enroll.getByLabel('Certificate').fill(key.pem)
    await enroll.getByLabel('Signature').fill(key.proof)
    await enroll.getByLabel('Networks the computer connects from').fill('10.20.0.0/16')
    await enroll.getByRole('button', { name: /^Enroll$/ }).click()
    const done = await seen(dialog(session, /Computer enrolled/).getByText(/Computer enrolled on/))
    await dialog(session, /Computer enrolled/).getByRole('button', { name: /^Close$/ }).first().click()
    await mount.getByRole('button', { name: /^Create mount$/ }).click()
    return done && (await seen(mount.getByText(/Mount created on/)))
  })
  await page.keyboard.press('Escape')
  await open(session, bucketPath(raw))
  await act(session, 'the bucket page names the waiting retained writes and opens them', async () => {
    const notice = page.locator('[data-retained]')
    const named = /^4 retained writes wait to be published or discarded\./.test(await notice.innerText())
    await notice.getByRole('button', { name: 'Retained writes' }).click()
    const list = dialog(session, /Retained writes/)
    const rows = await seen(list.getByRole('row').filter({ hasText: 'README.txt' }))
    await page.keyboard.press('Escape')
    return named && rows
  })
}

async function accessNarrow(browser) {
  const session = await signIn(browser, 'Jonas Weber', { width: 390, height: 844 })
  const { page } = session
  await open(session, '/app/settings?tab=access')
  await act(session, 'at 390 px the access tables stack into labelled rows with Revoke in reach', async () => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    const inside = await page.locator('table.data-table-stack').evaluateAll((tables) => tables.filter((table) => table.scrollWidth > table.parentElement.clientWidth + 1).length)
    const revoke = page.getByRole('button', { name: /Revoke/ }).first()
    const box = await revoke.boundingBox()
    const keys = page.locator('section[aria-labelledby="s3-keys-heading"]')
    const fits = await keys.locator('table').evaluate((table) => table.scrollWidth <= table.parentElement.clientWidth + 1)
    // On a phone a row shows the key and its end; its node and kind open from the key.
    const names = keys.getByRole('button', { name: /^Details of / })
    const rows = await keys.locator('tbody tr').count()
    let facts = rows > 0 && (await names.count()) === rows
    let said = ''
    for (let index = 0; facts && index < rows; index++) {
      await names.nth(index).click()
      said = await page.getByRole('dialog').innerText()
      facts = /Kind\s+(Key|Temporary)/.test(said) && /Node\s+(Giessen|Marburg|Frankfurt)/.test(said)
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
    }
    return (!wide && inside === 0 && fits && box && box.x + box.width <= 390 && facts) || (console.log(`  page wider ${wide}, tables wider ${inside}, keys fit ${fits}, rows ${rows}, details ${JSON.stringify(said).slice(0, 200)}`), false)
  })
  await act(session, 'enrolled computers and mounts show the computer ID shortened in the middle', async () => {
    const computers = await page.locator('td[data-label="Computer"]').allInnerTexts()
    return computers.length >= 2 && computers.every((text) => /^[0-9A-Z]{6}…[0-9A-Z]{4}/.test(text.trim().split('\n').at(-1)?.trim() ?? '') || /[0-9A-Z]{6}…[0-9A-Z]{4}/.test(text))
  })
  await session.context.close()
}

async function pluginPages(session) {
  const { page } = session
  await open(session, `/app/groups/${plant}?tab=plugins`)
  await page.locator('tr[data-install="dataset-announcer"]').getByRole('button', { name: 'Announce new datasets', exact: true }).click()
  await session.settle()
  const install = page.getByRole('dialog')
  await act(session, 'the Delivery tab names a long wait in days and hours', async () => {
    await install.getByRole('tab', { name: /Delivery/ }).click()
    await session.settle()
    return /\d+d \d+h/.test(await install.innerText())
  })
  await act(session, 'the run that needs attention names its dataset and keeps its buttons on one row', async () => {
    await install.getByRole('tab', { name: /Runs/ }).click()
    await session.settle()
    await install.locator('tr[data-run]').filter({ hasText: 'Needs attention' }).first().getByRole('button', { name: 'Resolve' }).click()
    await session.settle()
    const run = page.getByRole('dialog').last()
    const named = await seen(run.getByText('Plant field study'))
    const tops = await Promise.all(['Close', 'It did not happen', 'It happened'].map(async (name) => (await run.getByRole('button', { name, exact: true }).last().boundingBox()).y))
    return named && Math.max(...tops) - Math.min(...tops) < 2
  })
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable' })
try {
  const jonas = await signIn(browser, 'Jonas Weber')
  for (const part of [copyStart, studioForms, studioProblems, importedCode, bucketPage, pluginPages]) {
    await part(jonas).catch((error) => step(`${part.name} ran to its end`, false, String(error).split('\n')[0].slice(0, 200)))
  }
  await jonas.context.close()
  // A fresh sign-in each, so no draft of the steps above lies on the new workflow.
  // Each group's stored workflows, opened by its group admin: none shows an error or a warning.
  for (const [person, names] of [['Jonas Weber', ['Plant genomics']], ['Maria Keller', ['Soil microbiome', 'Imaging core', 'Climate models']]]) {
    const admin = await signIn(browser, person)
    // The simulated node names each group's buckets after the group.
    const groups = names.map((name) => ({ name, id: world.buckets.find((bucket) => bucket.name.startsWith(`${name.toLowerCase().replace(' ', '-')}-`))?.group }))
    if (groups.some((group) => !group.id)) console.log(`  no bucket names ${groups.filter((group) => !group.id).map((group) => group.name).join(', ')}`)
    await act(admin, `${person}: every stored workflow of ${names.join(', ')} opens in the Studio without a problem`, async () => {
      const { count, shown } = await storedWorkflows(admin, groups)
      for (const line of shown) console.log(`  ${line}`)
      console.log(`  ${count} opened, ${shown.length} with problems`)
      return count > 0 && shown.length === 0
    }).catch((error) => step(`storedWorkflows ran to its end for ${person}`, false, String(error).split('\n')[0].slice(0, 200)))
    await admin.context.close()
  }
  const formats = await signIn(browser, 'Jonas Weber')
  await knownFormats(formats).catch((error) => step('knownFormats ran to its end', false, String(error).split('\n')[0].slice(0, 200)))
  await splitFit(formats).catch((error) => step('splitFit ran to its end', false, String(error).split('\n')[0].slice(0, 200)))
  await formats.context.close()
  const forms = await signIn(browser, 'Jonas Weber')
  await inputForm(forms).catch((error) => step('inputForm ran to its end', false, String(error).split('\n')[0].slice(0, 200)))
  await forms.context.close()
  for (const person of ['Jonas Weber', 'Lena Fischer']) {
    const session = await signIn(browser, person)
    await copyStarts(session, person.split(' ')[0]).catch((error) => step(`copyStarts ran to its end for ${person}`, false, String(error).split('\n')[0].slice(0, 200)))
    await session.context.close()
  }
  await accessNarrow(browser).catch((error) => step('accessNarrow ran to its end', false, String(error).split('\n')[0].slice(0, 200)))
} finally {
  await browser.close()
}

const state = await (await fetch(`${base}/__sim/state.json`)).json()
console.log(`Calls to the wrong node: ${state.misdirected?.length ?? 0}`)
console.log(`Routes the simulated node does not have: ${state.notYet?.length ?? 0}${state.notYet?.length ? `, ${state.notYet.slice(0, 6).join(', ')}` : ''}`)
const failed = results.filter((entry) => !entry.ok)
console.log(`${results.length - failed.length} of ${results.length} steps passed`)
process.exit(failed.length ? 1 : 0)
