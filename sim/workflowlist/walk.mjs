// Walks the fixes of the Workflows list and the Studio in headless Chrome against `npm run sim`.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workflowlist/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fromCopy, startExample } from '../choose.mjs'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
await fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action: 'reset' }), redirect: 'manual' })

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } })
  // Every address outside the simulated node is answered here, so the browser never leaves the machine.
  await context.route((url) => !url.href.startsWith(base), (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>An address outside the simulated node.</p>' }))
  const page = await context.newPage()
  const idle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    if (response.status() >= 500 && response.status() !== 501) problems.push(`${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`)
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

async function attempt(name, part) {
  try {
    await part()
  } catch (error) {
    step(name, false, String(error.message ?? error).split('\n')[0].slice(0, 200))
  }
}

// The one place that knows where the Workflows list lives.
async function openList(session) {
  await session.page.goto(`${base}/app/compute?tab=workflows`)
  await session.idle()
  await session.page.locator('tr[data-workflow-row]').first().waitFor()
}

const row = (page, name) => page.locator(`tr[data-workflow-row="${name}"]`)
const names = (page) => page.locator('tr[data-workflow-row]').evaluateAll((rows) => rows.map((entry) => entry.getAttribute('data-workflow-row')))
async function search(session, words) {
  await session.page.getByRole('searchbox', { name: 'Search workflows' }).fill(words)
  await session.idle()
}
const chips = (page) => page.locator('[data-state-chips] button[aria-pressed]').allInnerTexts()

async function listAsAdmin(session) {
  const { page } = session
  await openList(session)
  const group = await names(page)
  const groupChips = await chips(page)
  await shot(session, 'admin-list-group')
  step('the group list shows the workflow with triggers once, under its own name', group.filter((name) => name === 'Nightly quality check').length === 1 && group.includes('Read quality'), group.join(', '))
  step('the tool workflows a workflow with triggers runs keep a row with Run', ['Read quality', 'RNA-seq counts', 'Say hello'].every((name) => group.includes(name)) && (await row(page, 'Read quality').getByRole('link', { name: 'Run' }).count()) === 1)
  const share = await row(page, 'Share results').innerText()
  await search(session, 'Variant')
  const variants = await row(page, 'Variant calls').innerText()
  await search(session, '')
  step('no draft shows On', share.includes('Draft') && !share.includes('On') && !/draft/i.test(variants), `${share} | ${variants}`.replace(/\s+/g, ' '))

  await page.getByRole('button', { name: /^With public/ }).click()
  await session.idle()
  await page.locator('tr[data-workflow-row]').first().waitFor()
  const all = await names(page)
  await shot(session, 'admin-list-public')
  step('with public keeps every row of the group under the same name', group.every((name) => all.includes(name)), group.filter((name) => !all.includes(name)).join(', '))
  step('with public keeps the state chips', (await chips(page)).length === groupChips.length)
  step('with public names the group of a row', (await row(page, 'Nightly quality check').innerText()).includes('Plant genomics'))

  await page.getByRole('button', { name: /^This group/ }).click()
  await session.idle()
  const link = row(page, 'Archive quality reports').getByRole('link', { name: 'Archive quality reports', exact: true })
  // The open menu hides the rest of the page from roles, so the link is counted first.
  const titled = await link.count()
  await row(page, 'Archive quality reports').getByRole('button', { name: /^Actions for/ }).click()
  await page.getByRole('menuitem').first().waitFor()
  const items = (await page.getByRole('menuitem').allInnerTexts()).map((item) => item.trim())
  step('a workflow with triggers has a title link and Edit', titled === 1 && items.includes('Edit'), items.join(', '))
  await page.keyboard.press('Escape')
  await link.click()
  await page.waitForURL(/\/compute\/automations\/[^/]+\/edit\?node=/)
  await session.idle()
  await page.getByText('Archive quality reports').first().waitFor()
  await shot(session, 'admin-studio-from-list')
  step('the title opens it in the Studio under the same name', (await page.locator('h1').innerText()).includes('Archive quality reports'))
  await page.getByRole('radio', { name: 'Code' }).or(page.getByRole('button', { name: 'Code', exact: true })).first().click()
  await page.locator('[data-no-code]').waitFor()
  await shot(session, 'admin-studio-no-code')
  step('the Code view of a workflow without tools says it has no tool code', (await page.locator('[data-no-code]').innerText()).includes('Triggers and steps in Visual only'))

  await openList(session)
  await row(page, 'Nightly quality check').getByRole('link', { name: 'Nightly quality check', exact: true }).click()
  await page.waitForURL(/\/edit/)
  await session.idle()
  await page.locator('h1').waitFor()
  step('a workflow with triggers and tools keeps its name in the Studio', (await page.locator('h1').innerText()).includes('Nightly quality check'))

  await openList(session)
  await search(session, 'Soil')
  await row(page, 'Soil amplicons').getByRole('button', { name: /Actions for/ }).click()
  const menu = await page.getByRole('menu').innerText()
  step('a tool workflow has the same menu with Runs and Delete', menu.includes('Runs') && menu.includes('Delete'), menu.replace(/\s+/g, ' '))
  await page.keyboard.press('Escape')
}

async function listAsOtherGroup(session) {
  const { page } = session
  await openList(session)
  await page.getByRole('button', { name: /^With public/ }).click()
  await session.idle()
  await row(page, 'Read quality').first().waitFor()
  const text = await page.locator('table').first().innerText()
  await shot(session, 'other-group-public')
  step('a public workflow of another group never shows a raw ID', !/\b[0-9A-HJKMNP-TV-Z]{26}\b/.test(text), text.match(/\b[0-9A-HJKMNP-TV-Z]{26}\b/)?.[0] ?? '')
  const counts = (await chips(page)).map((chip) => Number(chip.match(/(\d+)\s*$/)?.[1] ?? NaN))
  step('with public the state chips add up to All', counts.length > 1 && counts[0] === counts.slice(1).reduce((sum, count) => sum + count, 0), (await chips(page)).join(', ').replace(/\s+/g, ' '))
  await page.getByRole('searchbox', { name: 'Search workflows' }).fill('Nightly quality check')
  await session.idle()
  const nightly = (await row(page, 'Nightly quality check').filter({ hasText: 'Public' }).innerText()).replace(/\s+/g, ' ')
  step('a public workflow with triggers of another group shows no Unknown and starts by hand', !nightly.includes('Unknown') && !nightly.includes('Not known') && /\bManual\b/.test(nightly), nightly)
}

async function listAsReader(session) {
  const { page } = session
  await openList(session)
  await search(session, 'Soil')
  const soil = row(page, 'Soil amplicons')
  await soil.getByRole('button', { name: /^Actions for/ }).click()
  step('a person who may only read gets no Run and keeps View', (await soil.getByRole('link', { name: 'Run' }).count()) === 0 && (await page.getByRole('menuitem', { name: 'View' }).count()) === 1)
  await page.keyboard.press('Escape')
  await soil.getByRole('link', { name: 'Soil amplicons', exact: true }).click()
  await page.waitForURL(/\/compute\/workflows\/[^/]+$/)
  await session.idle()
  await page.locator('h1').waitFor()
  step('a person who may only read gets no Run on the page of a workflow', (await page.getByRole('link', { name: 'Run', exact: true }).count()) === 0)
  await openList(session)
  const link = row(page, 'Archive quality reports').getByRole('link', { name: 'Archive quality reports', exact: true })
  step('a person who may only read gets the title link and no Edit', (await link.count()) === 1 && (await row(page, 'Archive quality reports').getByRole('link', { name: 'Edit' }).count()) === 0)
  await link.click()
  await page.waitForURL(/\/compute\/automations\/[^/]+\/edit/)
  await session.idle()
  await page.locator('h1').waitFor()
  await shot(session, 'reader-studio')
  step('the Studio shows it to a reader without Save', (await page.getByRole('button', { name: /^Save/ }).count()) === 0)
}

const boxes = (page) => page.evaluate(() => [...document.querySelectorAll('.workflow-canvas .vue-flow__node')].map((node) => {
  const box = node.getBoundingClientRect()
  return { id: node.getAttribute('data-id'), left: box.left, right: box.right, top: box.top, bottom: box.bottom }
}))
function overlaps(found) {
  const hits = []
  for (const [index, a] of found.entries()) for (const b of found.slice(index + 1)) {
    if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) hits.push(`${a.id} on ${b.id}`)
  }
  return hits
}

async function studioAsAdmin(session) {
  const { page } = session
  await page.goto(`${base}/app/compute/workflows/new`)
  await session.idle()
  await page.getByRole('button', { name: 'Add input' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Add fastp' }).click()
  await page.getByRole('button', { name: 'Add FastQC' }).click()
  await page.getByRole('button', { name: 'Add output' }).click()
  await session.idle()
  if (await page.getByRole('dialog').count()) await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Auto layout' }).click()
  await session.idle()
  await page.getByRole('button', { name: 'Fit view' }).click()
  await session.idle()
  await shot(session, 'admin-studio-layout')
  const hits = overlaps(await boxes(page))
  step('auto layout puts no card on another', hits.length === 0, hits.join(', '))
  // The HTML report of fastp into the reads of FastQC: the check knows both formats and refuses it.
  const from = await page.locator('[data-step="fastp"] li', { hasText: 'report' }).locator('.vue-flow__handle').boundingBox()
  const to = await page.locator('[data-step="fastqc"] li', { hasText: 'reads' }).locator('.vue-flow__handle').boundingBox()
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 })
  await page.mouse.up()
  await session.idle()
  const strip = page.getByRole('button', { name: /^Problems/ })
  if ((await strip.getAttribute('aria-expanded')) !== 'true') await strip.click()
  const problems = await page.locator('section[aria-label="Problems"]').innerText()
  await shot(session, 'admin-studio-formats')
  step('the check knows HTML and FASTQ and refuses one for the other', problems.includes('neither is a kind of the other') && !problems.includes('not a term this check knows'), problems.replace(/\s+/g, ' ').slice(0, 300))
  step('an output without a wire is named before saving', (await page.locator('body').innerText()).includes('Output output is not wired to a step. Wire it or remove it before you save.'))

}

// A fresh session: the Studio offers a copy only while the new workflow is empty.
async function copyAsAdmin(session) {
  const { page } = session
  await page.goto(`${base}/app/compute/workflows/new`)
  await session.idle()
  await fromCopy(page)
  await page.getByRole('dialog').getByRole('button', { name: 'Copy Read quality' }).click()
  await page.waitForURL(/copy=/)
  await session.idle()
  await page.locator('[data-step]').first().waitFor()
  await session.idle()
  const body = await page.locator('body').innerText()
  await shot(session, 'admin-studio-copy')
  step('a copy names its source and knows its tools', body.includes('A copy of Read quality is open') && !body.includes('Unknown tool'), body.match(/A copy of [^\n]+/)?.[0] ?? '')
  step('a copy lays its cards out apart', overlaps(await boxes(page)).length === 0, overlaps(await boxes(page)).join(', '))
}

// The scripted Studio assistant: each question is answered with its first choice until a change waits.
async function assistantAsAdmin(session) {
  const { page } = session
  await page.goto(`${base}/app/compute/workflows/new`)
  await session.idle()
  await startExample(page, 'Check new reads every night')
  await page.getByRole('button', { name: 'Send' }).click()
  const approve = page.getByRole('button', { name: 'Approve' }).last()
  // The third change of the turns, when earlier answers and changes already fill the panel.
  for (let change = 0; change < 3; change++) {
    if (change) {
      await approve.click()
      await session.idle()
    }
    for (let turn = 0; turn < 12 && !(await approve.isVisible()); turn++) {
      await page.locator('[data-question] [data-answer]').last().or(approve).first().waitFor()
      if (await approve.isVisible()) break
      await page.locator('[data-question]').last().locator('[data-answer]').first().click()
      await session.idle()
    }
    await approve.waitFor()
    await session.idle()
  }
  await shot(session, 'admin-assistant-approval')
  const seen = await approve.evaluate((button) => {
    let box = button.parentElement
    while (box && getComputedStyle(box).overflowY !== 'auto') box = box.parentElement
    const area = (box ?? document.documentElement).getBoundingClientRect()
    const own = button.getBoundingClientRect()
    return own.top >= area.top && own.bottom <= area.bottom
  })
  step('the change that waits for approval shows at the end of the conversation, in view', seen)
}

// Two pages of one group admin: the second decides while the review of the first is open.
async function reviewTwice(session) {
  const { page } = session
  const name = 'Count genes in office hours'
  await openList(session)
  await row(page, name).getByRole('button', { name: 'Review' }).click()
  const box = page.getByRole('dialog')
  await box.getByRole('button', { name: 'Approve' }).waitFor()
  await session.idle()

  await box.getByText('runs RNA-seq counts, version 1').first().waitFor()
  step('the review names the workflow a step runs', (await box.innerText()).includes('runs RNA-seq counts, version 1'))
  const other = await session.context.newPage()
  const otherIdle = watchRequests(other)
  await other.goto(`${base}/app/compute?tab=workflows`)
  await otherIdle()
  await other.locator(`tr[data-workflow-row="${name}"]`).getByRole('button', { name: 'Review' }).click()
  await other.getByRole('dialog').getByRole('button', { name: 'Approve' }).click()
  await other.getByRole('dialog').waitFor({ state: 'detached' })
  await other.close()

  await box.getByRole('button', { name: 'Approve' }).click()
  await page.locator('[data-review-stale]').waitFor()
  await shot(session, 'admin-review-decided-meantime')
  const buttons = (await box.getByRole('button').allInnerTexts()).map((label) => label.trim()).filter(Boolean)
  step('a review decided on another page stays open, says so and offers Close alone', (await box.innerText()).includes('This request was decided in the meantime') && !buttons.includes('Approve') && !buttons.includes('Reject') && buttons.includes('Close'), buttons.join(', '))
  await box.getByRole('button', { name: 'Close', exact: true }).last().click()
  await box.waitFor({ state: 'detached' })
  await session.idle()
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable', headless: true })
try {
  const parts = [
    ['Jonas Weber', 'group admin lists the workflows', listAsAdmin],
    ['Jonas Weber', 'group admin builds in the Studio', studioAsAdmin],
    ['Jonas Weber', 'group admin starts from a copy', copyAsAdmin],
    ['Jonas Weber', 'group admin builds with the assistant', assistantAsAdmin],
    ['Jonas Weber', 'group admin reviews on two pages', reviewTwice],
    ['Tom Becker', 'a member of another group lists the public workflows', listAsOtherGroup],
    ['Paul Schneider', 'a reader opens a workflow with triggers', listAsReader],
  ]
  for (const [person, name, part] of parts) {
    const session = await signIn(browser, person)
    await attempt(name, () => part(session))
    step(`${name} without errors`, session.problems.length === 0, session.problems.slice(0, 4).join(' | '))
    await session.context.close()
  }
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const ours = state.missed.filter((entry) => /^\/compute\/(workflows|workflow-runs|tools|automations|automation-runs|edam)/.test(entry.path))
console.log(`Unanswered routes of these pages: ${ours.length}`)
for (const entry of ours) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
