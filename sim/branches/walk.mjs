// Walks the history of a dataset in the real portal against `npm run sim`: drafts, tags, comparing,
// merging, kept changes, a reader's view, the Git commands and the storage location.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/branches/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const WHEAT = 'Wheat drought response RNA-seq'
const SOIL = 'Soil carbon reference set'

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

await fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action: 'reset' }), redirect: 'manual' })
await fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action: 'clear' }), redirect: 'manual' })

async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const session = { context, page, problems: [], token: '', settle: watchRequests(page) }
  page.on('request', (request) => {
    const header = request.headers().authorization
    if (header?.startsWith('Bearer ') && request.url().includes('/api/v1/')) session.token = header.slice(7)
  })
  page.on('pageerror', (error) => session.problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    if (response.status() >= 500) session.problems.push(`${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`)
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

async function look(session, name) {
  // Dialogs fade in; the picture waits until every animation ended.
  await session.page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running')).catch(() => undefined)
  if (shots) await session.page.screenshot({ path: resolve(shots, `${name}.png`), fullPage: true })
}

async function datasetId(session, title) {
  const response = await fetch(`${base}/api/v1/metadata?include=summary&limit=200`, { headers: { Authorization: `Bearer ${session.token}` } })
  const list = await response.json()
  return list.documents.find((entry) => entry.rocrate_summary?.['@graph']?.[1]?.name === title)?.document_id
}

/** Waits for a text on the page; false when it never shows. */
const shows = (page, text) => page.getByText(text).first().waitFor().then(() => true, () => false)

async function pick(page, label, option) {
  await page.getByRole('combobox', { name: label }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

async function line(session, name) {
  await pick(session.page, 'Branch or tag', name)
  await session.settle()
}

async function writer(session) {
  const { page } = session
  const id = await datasetId(session, WHEAT)
  await page.goto(`${base}/app/datasets/${id}`)
  await session.settle()
  step('the overview names the unresolved changes', await shows(page, '3 unresolved changes.'))
  await page.locator('summary', { hasText: 'Git repository' }).click()
  step('the Git commands clone and push a draft', await shows(page, 'git push origin draft/my-change'))
  const folder = page.locator('h3', { hasText: 'Storage location' }).locator('xpath=..').getByRole('link')
  const named = await folder.getAttribute('title').catch(() => null)
  step('the storage location names its folder', /^[a-z0-9.-]+\/\S*$/.test(named ?? ''), String(named))
  step('a writer may change the storage location', (await page.getByRole('button', { name: 'Change', exact: true }).count()) === 1)
  await look(session, 'member-overview')

  await page.getByRole('button', { name: 'Review them in History' }).click()
  await session.settle()
  step('the history lists the unresolved changes', await shows(page, 'Review each one to merge or discard it.'))
  await look(session, 'member-history')

  await line(session, 'draft/heat-stress')
  step('a draft that is ahead offers its merge', await page.getByRole('button', { name: 'Merge into current version' }).isVisible())
  await page.getByRole('button', { name: 'Compare versions' }).click()
  const compare = page.getByRole('dialog')
  step('comparing the draft with main counts the changed entities', await compare.getByText(/1 entity changed/).waitFor().then(() => true, () => false))
  await look(session, 'member-compare-draft')
  await pick(page, 'Compare to', 'main (current version)')
  await pick(page, 'Compare from', 'main (current version)')
  step('the same version on both sides says so', await shows(page, 'Both sides are the same version, so there is nothing to compare.'))
  await compare.getByRole('button', { name: 'Close' }).first().click()

  await line(session, 'main (current version)')
  await page.getByRole('button', { name: 'New branch' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('draft/walk')
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click()
  await session.settle()
  step('a member makes a draft', await shows(page, 'Created the branch draft/walk.'))
  step('a draft with nothing ahead offers no merge', await shows(page, 'Already merged') && (await page.getByRole('button', { name: 'Merge into current version' }).count()) === 0)
  await look(session, 'member-empty-draft')

  await line(session, 'main (current version)')
  await page.locator('ol > li').first().getByRole('button', { name: /^Actions for / }).click()
  await page.getByRole('menuitem', { name: 'Create tag' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('walk-1')
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click()
  await session.settle()
  step('a member makes a tag', await shows(page, 'Created the tag walk-1.'))
  await line(session, 'Tag walk-1')
  step('a tag shows its one version', await shows(page, 'names one version. Tags never move.'))

  await line(session, 'main (current version)')
  const rows = page.locator('ol > li')
  await rows.last().getByRole('button', { name: /^Actions for / }).click()
  await page.getByRole('menuitem', { name: 'Compare with current version' }).click()
  step('two versions compare', await page.getByRole('dialog').getByText(/entit(y|ies) changed/).waitFor().then(() => true, () => false))
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click()

  await line(session, 'draft/heat-stress')
  await page.getByRole('button', { name: 'Merge into current version' }).click()
  const merge = page.getByRole('dialog')
  step('the merge shows what it changes on main', await merge.getByText('temporalCoverage').waitFor().then(() => true, () => false))
  await look(session, 'member-merge-draft')
  await merge.getByRole('button', { name: 'Merge', exact: true }).click()
  await session.settle()
  step('after the merge the page shows the current version', await shows(page, /Merged draft\/heat-stress into main\. The current version is now/)
    && (await page.getByRole('combobox', { name: 'Branch or tag' }).innerText()).includes('main (current version)'))
  await look(session, 'member-merged')

  const kept = (text) => page.locator('li', { hasText: text })
  await kept('Add the sampling days').getByRole('button', { name: /^Review / }).click()
  const clean = page.getByRole('dialog')
  step('reviewing a kept change shows main now and after the merge', await clean.getByText('After the merge').waitFor().then(() => true, () => false))
  await look(session, 'member-review-clean')
  const footer = await clean.getByRole('button').allInnerTexts()
  step('the review footer reads Cancel, Discard, Merge', footer.filter((text) => ['Cancel', 'Discard', 'Merge'].includes(text.trim())).join(',') === 'Cancel,Discard,Merge')
  await clean.getByRole('button', { name: 'Merge', exact: true }).click()
  await session.settle()
  step('a kept change that merges cleanly is merged', await shows(page, '2 unresolved changes'))

  await kept('Name the contributor').getByRole('button', { name: /^Review / }).click()
  const clash = page.getByRole('dialog')
  step('a clashing kept change says it cannot merge as it is', await clash.getByText('So it cannot merge as it is.').waitFor().then(() => true, () => false))
  const buttons = (await clash.getByRole('button').allInnerTexts()).map((text) => text.trim()).filter((text) => text && text !== 'Close')
  step('it offers a draft and no merge', buttons.join(',') === 'Cancel,Discard,Make a draft from this change', buttons.join(','))
  await look(session, 'member-review-clash')
  await clash.getByRole('button', { name: 'Make a draft from this change' }).click()
  await session.settle()
  step('a clashing kept change becomes a draft', await shows(page, /The draft draft\/kept-\w+ holds the kept change/))
  await look(session, 'member-kept-draft')

  await kept('Change to tag v1.0').getByRole('button', { name: /^Actions for / }).click()
  await page.getByRole('menuitem', { name: 'Discard' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click()
  await session.settle()
  step('a kept change is discarded', await shows(page, /Discarded the change by/) && await shows(page, '1 unresolved change'))
}

async function reader(session) {
  const { page } = session
  const id = await datasetId(session, SOIL)
  await page.goto(`${base}/app/datasets/${id}`)
  await session.settle()
  step('a reader sees the unresolved change on the overview', await shows(page, 'View them in History'))
  await page.locator('summary', { hasText: 'Git repository' }).click()
  step('a reader clones and pulls only', await shows(page, 'Read only') && (await page.getByText('git push').count()) === 0)
  step('a reader cannot change the storage location', (await page.getByRole('button', { name: 'Change', exact: true }).count()) === 0)
  await look(session, 'reader-overview')
  await page.goto(`${base}/app/datasets/${id}?tab=history`)
  await session.settle()
  await shows(page, '1 unresolved change')
  step('a reader gets no changing action in History', (await page.getByRole('button', { name: 'New branch' }).count()) === 0
    && (await page.getByRole('button', { name: /^Review / }).count()) === 0
    && (await page.getByRole('button', { name: /^Actions for Change/ }).count()) === 0)
  await page.getByRole('button', { name: /^View / }).click()
  const view = page.getByRole('dialog')
  await view.getByText('After the merge').waitFor().catch(() => undefined)
  const buttons = (await view.getByRole('button').allInnerTexts()).map((text) => text.trim()).filter(Boolean)
  step('a reader looks at a kept change and only closes it', buttons.join(',') === 'Close', buttons.join(','))
  await look(session, 'reader-review')
  await view.getByRole('button', { name: 'Close' }).first().click()
  await page.locator('ol > li').first().getByRole('button', { name: /^Actions for / }).click()
  step('a reader gets no tag or branch in the version menu', (await page.getByRole('menuitem', { name: 'Create tag' }).count()) === 0)
  await look(session, 'reader-history')
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  for (const [person, label, walk] of [['Lena Fischer', 'member', writer], ['Lena Fischer', 'reader', reader]]) {
    const session = await signIn(browser, person)
    await walk(session).catch((error) => step(`${label} walk`, false, String(error).slice(0, 300)))
    step(`${label} walk has no errors`, session.problems.length === 0, session.problems.slice(0, 6).join(' | '))
    await session.context.close()
  }
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
console.log(`501 answers: ${state.missed.length} distinct calls`)
for (const entry of state.missed) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
