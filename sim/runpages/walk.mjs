// Walks the pages where a workflow is started and followed: the launch pages, a run, a start, the
// events page and the runs list, as the people the use reviews named, against `npm run sim`.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/runpages/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const control = (action, extra = {}) => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action, ...extra }), redirect: 'manual' })
await control('reset')

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

const misdirected = async () => (await (await fetch(`${base}/__sim/state.json`)).json()).misdirected ?? []

async function signIn(browser, person, { theme = 'light', width = 1440, height = 1200 } = {}) {
  const context = await browser.newContext({ viewport: { width, height } })
  // Every address outside the simulated node is answered here, so the browser never leaves the machine.
  await context.route((url) => !url.href.startsWith(base), (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>An address outside the simulated node.</p>' }))
  await context.addInitScript((mode) => window.localStorage.setItem('aruna.theme', mode), theme)
  const page = await context.newPage()
  const settle = watchRequests(page)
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
  await settle()
  return { context, page, problems, settle, person, browser }
}

async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${name}.png`), fullPage: true })
}

async function go(session, path) {
  await session.page.goto(`${base}${path}`)
  await session.settle()
}

async function attempt(name, part) {
  try {
    await part()
  } catch (error) {
    step(name, false, String(error.message ?? error).split('\n')[0].slice(0, 200))
  }
}

const text = async (locator) => ((await locator.count()) ? (await locator.first().innerText()).replace(/\s+/g, ' ').trim() : '')

/** The realm token the page sends, to look up ids the way the page does. */
async function tokenOf(session) {
  const seen = session.page.waitForRequest((request) => Boolean(request.headers().authorization), { timeout: 20_000 })
  await session.page.goto(`${base}/app/compute?tab=monitor`)
  return (await seen).headers().authorization
}

async function api(token, path, init = {}, node = 'n1') {
  const prefix = node === 'n1' ? '/api/v1' : `/__sim/nodes/${node}/api/v1`
  const response = await fetch(`${base}${prefix}${path}`, { ...init, headers: { Authorization: token, 'Content-Type': 'application/json' } })
  return response.json()
}

const parts = []

// Finding 3: every link from the launch page of a workflow with triggers keeps the node that holds it.
async function crumbNode(session, world) {
  const { page } = session
  const before = (await misdirected()).length
  await go(session, `/app/compute/automations/${world.share.automation_id}/run?node=${world.n3}`)
  await page.locator('nav[aria-label="Breadcrumb"]').getByRole('link', { name: 'Share checked reads' }).click()
  await page.waitForURL(/\/automations\/[^/]+\/edit/)
  await session.settle()
  const main = await text(page.locator('main'))
  step('Jonas: the name in the trail of the launch page opens the workflow on its node', page.url().includes(`node=${world.n3}`) && !main.includes('is not known'), page.url().replace(base, ''))
  await go(session, `/app/compute/workflow-events/${world.ingest.automation_id}?node=${world.n3}`)
  await page.locator('nav[aria-label="Breadcrumb"]').getByRole('link', { name: 'Ingest new reads' }).click()
  await page.waitForURL(/\/automations\/[^/]+\/edit/)
  await session.settle()
  step('Jonas: the name in the trail of the events page opens the workflow on its node', page.url().includes(`node=${world.n3}`) && !(await text(page.locator('main'))).includes('is not known'), page.url().replace(base, ''))
  await go(session, `/app/compute/workflow-starts/${world.attention}?node=${world.n3}`)
  await page.locator('section[aria-label="Summary"]').getByRole('link', { name: 'Share checked reads' }).click()
  await page.waitForURL(/\/automations\/[^/]+\/edit/)
  await session.settle()
  step('Jonas: the workflow named on a start opens on its node', page.url().includes(`node=${world.n3}`), page.url().replace(base, ''))
  const after = await misdirected()
  step('Jonas: these links ask no wrong node', after.length === before, after.slice(before).map((entry) => `${entry.path} on ${entry.node}`).join(', '))
}

// Finding 4: the place of a file is asked from the node that holds its bucket.
async function filePlace(session, world) {
  const { page } = session
  const before = (await misdirected()).length
  await go(session, `/app/compute/workflows/${world.quality.workflow_id}/run`)
  await page.locator('main button', { hasText: 'Browse data' }).first().click()
  const browse = page.getByRole('dialog')
  await browse.getByRole('button', { name: /plant-genomics-images-2/ }).first().click()
  await session.settle()
  await browse.getByRole('button', { name: 'raw/', exact: true }).click()
  await session.settle()
  await browse.locator('[data-pick-reads]').click()
  await browse.getByRole('button', { name: /^Add \d+ selected$/ }).click()
  await session.settle()
  await page.getByRole('dialog').waitFor({ state: 'detached' }).catch(() => {})
  await session.settle()
  await shot(session, 'jonas-launch-files-n3')
  const main = await text(page.locator('main'))
  const after = await misdirected()
  step('Jonas: files on Frankfurt are placed without an error under them', !main.includes('cannot say where files are stored') && !main.includes('Checking where this file is'), main.match(/(This node cannot[^.]*\.|not known right now)/)?.[0] ?? '')
  step('Jonas: the place of files on Frankfurt is asked from Frankfurt', after.length === before, after.slice(before).map((entry) => `${entry.path} on ${entry.node}`).join(', '))
}

// The tool run form asks the node that holds a bucket where a chosen file is stored.
async function toolPlace(session) {
  const { page } = session
  const before = (await misdirected()).length
  await go(session, '/app/compute/new')
  await page.getByRole('button', { name: 'Add input' }).first().click()
  const browse = page.getByRole('dialog')
  await browse.getByRole('button', { name: /plant-genomics-images-2/ }).first().click()
  await session.settle()
  await browse.getByRole('button', { name: 'raw/', exact: true }).click()
  await session.settle()
  await browse.getByRole('checkbox', { name: /^Select [^ ]+\.fastq/ }).first().check()
  await browse.getByRole('button', { name: /^Add \d+ selected$/ }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' }).catch(() => {})
  await session.settle()
  await page.getByRole('button', { name: 'Table', exact: true }).first().click()
  await page.locator('main').getByText(/Compute-to-data|Data will be moved|Locality unknown|not known right now|cannot say|needs an s3/).first().waitFor()
  await session.settle()
  await shot(session, 'jonas-tool-run-file-n3')
  const main = await text(page.locator('main'))
  const after = await misdirected()
  step('Jonas: a Frankfurt file in the tool run form is placed without an error under it', !/cannot say where files are stored|needs an s3:\/\/ input|Checking where this file is/.test(main), main.match(/(This node cannot[^.]*\.|Locality needs[^.]*\.|not known right now)/)?.[0] ?? '')
  step('Jonas: its place is asked from Frankfurt', after.length === before, after.slice(before).map((entry) => `${entry.path} on ${entry.node}`).join(', '))
  const outputs = await text(page.locator('main h3', { hasText: /^Outputs$/ }).locator('..'))
  step('Jonas: under Outputs the tool run form offers Add output and no Add input', outputs.includes('Add output') && !outputs.includes('Add input'), outputs.slice(-80))
  step('Jonas: the tool run form gives memory and disk in GiB', main.includes('2 GiB') && main.includes('10 GiB') && !/\bGB\b/.test(main), main.match(/RAM.{0,40}/)?.[0] ?? '')
}
parts.push(['a file of another node in the tool run form', toolPlace, 'jonas'])

// Finding 4 reached from the Workbench: a file of Frankfurt chosen on the Desk and run from Start.
async function deskPlace(session) {
  const { page } = session
  const before = (await misdirected()).length
  await go(session, '/app/workbench')
  const desk = page.locator('[data-desk]')
  const files = desk.locator('[data-window][data-kind="files"]')
  const start = desk.locator('[data-window][data-kind="start"]')
  await start.locator('[data-start-find]').waitFor()
  await files.getByRole('button', { name: 'Add files' }).first().click()
  await session.settle()
  const add = page.locator('[data-files-add]')
  await add.locator('[data-files-bucket="plant-genomics-images-2"]').click()
  await session.settle()
  await add.getByRole('checkbox', { name: /^Select (folder )?raw$/ }).check()
  await add.getByRole('button', { name: /^Add \d+ selected$/ }).click()
  await session.settle()
  await add.getByRole('button', { name: 'Done' }).click()
  await session.settle()
  await files.locator('[data-files-row="raw/"]').getByRole('button', { name: 'raw/', exact: true }).click()
  await session.settle()
  const read = (await files.locator('[data-files-row]').evaluateAll((rows) => rows.map((row) => row.dataset.filesRow))).find((name) => name.endsWith('.fastq'))
  await files.locator(`[data-files-row="${read}"]`).getByRole('checkbox').check()
  await session.settle()
  await start.locator('[data-start-row="Read quality"] [data-start-act]').click()
  await page.waitForURL(/\/compute\/workflows\/[^/]+\/run/)
  await session.settle()
  await page.locator('main').getByText(read).first().waitFor()
  await session.settle()
  await shot(session, 'lena-launch-from-desk')
  const main = await text(page.locator('main'))
  const after = await misdirected()
  step('Lena: a Frankfurt file run from the Desk shows no error under it', !main.includes('cannot say where files are stored'), read)
  step('Lena: its place is asked from Frankfurt', after.length === before, after.slice(before).map((entry) => `${entry.path} on ${entry.node}`).join(', '))
}
parts.push(['a file of another node from the Desk', deskPlace, { person: 'Lena Fischer' }])

// Finding 9: Run again opens the version that ran, with that run's values, and its settings.
async function againVersion(session, world, token) {
  const { page } = session
  const runs = (await api(token, '/compute/workflow-runs?limit=100', {}, 'n3')).items
  const old = runs.find((run) => run.workflow_name === 'RNA-seq counts' && String(run.version) === '1' && run.state === 'succeeded')
    ?? runs.find((run) => run.workflow_name === 'RNA-seq counts' && String(run.version) === '1')
  await go(session, `/app/compute/workflow-runs/${old.run_id}?node=${old.node_id}`)
  await page.getByRole('button', { name: 'Run again' }).click()
  await page.waitForURL(/\/run\?again=/)
  await session.settle()
  await page.locator('[data-again]').waitFor()
  await shot(session, 'jonas-run-again-version-1')
  const chosen = await text(page.getByRole('combobox', { name: 'Version' }))
  step('Jonas: Run again on a version 1 run opens version 1', chosen === 'Version 1', chosen)
  await page.getByRole('combobox', { name: 'Version' }).click()
  await page.getByRole('option', { name: 'Version 2 (latest)' }).click()
  await session.settle()
  await page.locator('[data-settings]').waitFor()
  const closed = page.locator('[data-settings] details:not([open]) > summary')
  while (await closed.count()) await closed.first().click()
  step('Jonas: the newest version chosen after it shows its settings', (await text(page.locator('[data-settings]'))).includes('Strandedness') && (await text(page.getByRole('combobox', { name: 'Version' }))) === 'Version 2 (latest)')
}
parts.push(['Run again', againVersion, 'jonas'])

// Finding 24: one line under a sample sheet input says how to fill it.
async function sheetHint(session, world) {
  const { page } = session
  await go(session, `/app/compute/workflows/${world.rnaseq.workflow_id}/run`)
  const field = page.locator('[data-pointer]').filter({ has: page.locator('[data-sheet-hint]') }).first()
  const said = await text(field)
  // The empty input shows the author's words, the line under it says how to fill it; each once.
  const times = (words) => said.split(words).length - 1
  step('Jonas: the sample sheet input says once how to fill it', times('Pick a sample sheet, or pick FASTQ files to build one.') === 1 && times('A sample sheet with one row per sample.') === 1, said.slice(0, 160))
}
parts.push(['the sample sheet input', sheetHint, 'jonas'])

// Finding 20: the summary, the bar and the tables of the Timeline give one wait.
async function waitTimes(session, world, token) {
  const { page } = session
  const runs = (await api(token, '/compute/workflow-runs?limit=100', {}, 'n3')).items
  const failed = runs.find((run) => run.state === 'failed' && run.workflow_name === 'RNA-seq counts')
  await go(session, `/app/compute/workflow-runs/${failed.run_id}?node=${failed.node_id}`)
  await page.getByRole('tab', { name: 'Timeline' }).click()
  await session.settle()
  await page.locator('[data-critical-path]').waitFor()
  await shot(session, 'jonas-run-timeline')
  const seconds = (value) => [...String(value).matchAll(/(\d+)\s*(h|m|s)/g)].reduce((sum, [, n, unit]) => sum + Number(n) * { h: 3600, m: 60, s: 1 }[unit], 0)
  const main = await text(page.locator('main'))
  const tile = seconds(main.match(/Start delay\s+([\dhms ]+?)\s+Idle time/)?.[1] ?? '')
  const bar = seconds((await page.locator('[data-critical-path]').getAttribute('aria-label')).match(/Waited to start ([^,]+)/)?.[1] ?? '0s')
  const steps = await page.locator('table').last().locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.innerText))
  const header = await page.locator('table').last().locator('thead th').allInnerTexts()
  const at = header.findIndex((name) => name.trim() === 'Waited')
  const stepSum = (await page.locator('table').last().locator('tbody tr').evaluateAll((rows, index) => rows.map((row) => row.children[index]?.textContent ?? ''), at)).reduce((sum, value) => sum + seconds(value), 0)
  step('Jonas: the summary, the bar and the steps of the Timeline give one wait', at >= 0 && tile === stepSum && bar <= tile, JSON.stringify({ tile, bar, stepSum, steps: steps.length }))
}
parts.push(['the Timeline', waitTimes, 'jonas'])

// Finding 13: at 390 px no page and no table runs off the side, and every action stays reachable.
async function narrowPages(session, world, token) {
  const { page } = session
  const runs = (await api(token, '/compute/workflow-runs?limit=100', {}, 'n3')).items
  const failed = runs.find((run) => run.state === 'failed' && run.workflow_name === 'RNA-seq counts')
  const pages = {
    'run page': `/app/compute/workflow-runs/${failed.run_id}?node=${failed.node_id}`,
    'start page': `/app/compute/workflow-starts/${world.attention}?node=${world.n3}`,
    'events page': `/app/compute/workflow-events/${world.ingest.automation_id}?node=${world.n3}`,
    'launch page': `/app/compute/workflows/${world.rnaseq.workflow_id}/run`,
    'Workflows list': '/app/compute?tab=monitor#monitor-workflows',
    'Studio': `/app/compute/automations/${world.ingest.automation_id}/edit?node=${world.n3}`,
    'new workflow in the Studio': '/app/compute/workflows/new',
  }
  for (const [name, path] of Object.entries(pages)) {
    await go(session, path)
    await page.locator('main h1').first().waitFor()
    await session.settle()
    // On the Monitor only its Workflows section is measured; the other sections belong to other pages.
    const found = await page.evaluate((scope) => {
      const width = document.documentElement.clientWidth
      const all = [...document.querySelectorAll(`${scope} *`)].filter((el) => !el.closest('.vue-flow'))
      const outside = all.filter((el) => el.getBoundingClientRect().width && el.getBoundingClientRect().right > width + 1)
      const sideways = all.filter((el) => el.scrollWidth > el.clientWidth + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowX))
      const header = document.querySelector('main header')
      const buttons = header ? [...header.querySelectorAll('button, a')].filter((el) => el.getBoundingClientRect().height && !el.closest('nav')) : []
      const middles = buttons.map((el) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2)
      const rows = middles.length ? Math.round((Math.max(...middles) - Math.min(...middles)) / 24) + 1 : 0
      return { page: document.documentElement.scrollWidth - width, outside: outside.length, sideways: sideways.length, rows }
    }, name === 'Workflows list' ? '#monitor-workflows' : 'main')
    if (name === 'Workflows list' || name === 'new workflow in the Studio' || name === 'launch page') await shot(session, `jonas-390-${name.replace(/ /g, '-')}`)
    step(`Jonas at 390 px: the ${name} fits, its tables too, and its header actions keep one row`, found.page <= 0 && found.outside === 0 && found.sideways === 0 && found.rows <= 1, JSON.stringify(found))
  }
  await go(session, pages['run page'])
  await page.getByRole('tab', { name: 'Timeline' }).click()
  await page.locator('[data-critical-path]').waitFor()
  await session.settle()
  const tables = await page.evaluate(() => [...document.querySelectorAll('main table')].map((table) => table.scrollWidth - table.parentElement.clientWidth))
  step('Jonas at 390 px: the tables of the Timeline fit without a sideways scrollbar', tables.length >= 1 && tables.every((over) => over <= 1), JSON.stringify(tables))
  await go(session, pages['events page'])
  const ends = await page.evaluate(() => [...document.querySelectorAll('main td span[title]')].filter((el) => /\.fastq$/.test(el.title)).map((el) => {
    const range = document.createRange()
    range.selectNodeContents(el.lastChild)
    const tail = range.getBoundingClientRect()
    return el.lastChild.textContent.length > 4 && el.title.endsWith(el.lastChild.textContent) && tail.right <= el.getBoundingClientRect().right + 1
  }))
  step('Jonas at 390 px: each path on the events page keeps its file name in view', ends.length > 0 && ends.every(Boolean), JSON.stringify(ends))
  await go(session, '/app/compute/new')
  const clash = await page.evaluate(() => {
    const run = [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === 'Run' && getComputedStyle(el.closest('div')).position === 'fixed')
    const help = document.querySelector('button[data-assistant-layer]')
    if (!run || !help) return 'missing'
    const a = run.getBoundingClientRect()
    const b = help.getBoundingClientRect()
    return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom ? 'covered' : 'clear'
  })
  step('Jonas at 390 px: the Run button of the tool run form is clear of the assistant button', clash === 'clear', clash)
  await go(session, pages['run page'])
  await page.getByRole('button', { name: 'More actions' }).click()
  const items = await page.getByRole('menuitem').allInnerTexts()
  await page.keyboard.press('Escape')
  step('Jonas at 390 px: Compare, the exports and Delete stay in the menu of the run page', ['Compare', 'Delete run'].every((word) => items.some((item) => item.trim() === word)) && items.filter((item) => item.includes('Export')).length === 2, items.join(', '))
  await go(session, pages.Studio)
  await page.locator('main header').getByRole('button', { name: 'More', exact: true }).click()
  const studio = await page.getByRole('menuitem').allInnerTexts()
  await page.keyboard.press('Escape')
  step('Jonas at 390 px: Check and Run stay in the menu of the Studio', studio.some((item) => item.trim() === 'Check'), studio.join(', '))
}
parts.push(['pages at 390 px', narrowPages, { person: 'Jonas Weber', view: { width: 390, height: 844 } }])

// Finding 14: a step resolved as "It happened" shows how it was resolved, not that it failed.
async function resolvedStep(session, world) {
  const { page } = session
  await go(session, `/app/compute/workflow-starts/${world.attention}?node=${world.n3}`)
  const card = page.locator('[data-step]').filter({ has: page.getByRole('button', { name: 'Resolve' }) }).first()
  const name = await card.getAttribute('data-step')
  await card.getByRole('button', { name: 'Resolve' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(/It happened/).check()
  await dialog.getByLabel('Note').fill('The files are in the shared folder.')
  await dialog.getByRole('button', { name: 'Resolve' }).click()
  await dialog.waitFor({ state: 'detached' })
  await session.settle()
  const after = page.locator(`[data-step="${name}"]`)
  await after.locator('[data-step-resolved]').waitFor()
  await shot(session, 'jonas-start-resolved')
  const said = await text(after)
  step('Jonas: a step resolved as It happened says how it was resolved and not that it failed', !said.includes('This step failed.') && said.includes('Resolved It happened'), said.slice(0, 200))
  const decisions = await text(page.locator('section').filter({ has: page.getByRole('heading', { name: 'Decisions' }) }))
  const main = await text(page.locator('main'))
  step('Jonas: who resolved the step, when and the note show once, in the Decisions table', decisions.includes('Jonas Weber') && decisions.includes('The files are in the shared folder.') && main.split('The files are in the shared folder.').length === 2 && !said.includes('Jonas Weber'), decisions.slice(0, 160))
}
parts.push(['a resolved step', resolvedStep, 'jonas'])

// Findings 16, 37 and groups 1: one group's runs of every kind, filters in the address, and runs
// that stay listed while Workflows is off for the group.
async function runsOfGroup(session, world) {
  const { page } = session
  const look = async () => {
    await go(session, '/app/compute?tab=monitor#monitor-runs')
    const section = page.locator('#monitor-runs')
    await section.getByRole('button', { name: /^Kind/ }).click()
    await page.getByRole('menuitemcheckbox', { name: /^Workflows/ }).click()
    await page.keyboard.press('Escape')
    await session.settle()
    return {
      url: page.url(),
      flows: await section.locator('tr[data-workflow-run]').count(),
      starts: await section.locator('tr[data-start-run]').count(),
      again: await section.locator('tr[data-workflow-run] [aria-label="Run again"]').count(),
      soil: (await section.innerText()).includes('Soil microbiome'),
      workflowsSection: await page.locator('#monitor-workflows').count(),
    }
  }
  const before = await look()
  step('Jonas: the runs list shows workflow runs and starts of his group only', before.flows > 0 && before.starts > 0 && !before.soil, JSON.stringify(before))
  step('Jonas: the Kind filter is kept in the address under a key of the runs', before.url.includes('run-kind=workflow') && !/[?&]state=/.test(before.url), before.url.replace(base, ''))
  const maria = await signIn(session.browser, 'Maria Keller')
  const realm = await tokenOf(maria)
  const put = (features) => fetch(`${base}/api/v1/system/realm/features`, { method: 'PUT', headers: { Authorization: realm, 'Content-Type': 'application/json' }, body: JSON.stringify({ features }) })
  const kept = (await (await fetch(`${base}/api/v1/system/realm/features`, { headers: { Authorization: realm } })).json()).features ?? {}
  const answer = await put({ ...kept, workflows: { mode: 'scoped', default: true, groups: { [world.plant]: false } } })
  step('Maria turns Workflows off for Plant genomics', answer.ok, String(answer.status))
  const after = await look()
  await shot(session, 'jonas-runs-workflows-off')
  await put(kept)
  await maria.context.close()
  step('Jonas: with Workflows off for his group the runs that exist stay listed, without Run again', after.workflowsSection === 0 && after.flows === before.flows && after.starts === before.starts && after.again === 0, JSON.stringify(after))
}
parts.push(['the runs of a group', runsOfGroup, 'jonas'])

// Finding 22: the run page while its node does not answer says so in words.
async function silentNode(session, world, token) {
  const { page } = session
  const runs = (await api(token, '/compute/workflow-runs?limit=100', {}, 'n3')).items
  const held = runs.find((run) => run.node_id === world.n3) ?? runs[0]
  await control('offline', { value: 'n3' })
  try {
    await go(session, `/app/compute/workflow-runs/${held.run_id}?node=${held.node_id}`)
    await page.getByRole('button', { name: /Try again|Retry/ }).first().waitFor().catch(() => {})
    await shot(session, 'jonas-run-node-offline')
    const main = await text(page.locator('main'))
    step('Jonas: a run page whose node does not answer says so in words', main.includes('did not answer') && !/Failed to fetch|TypeError/.test(main), main.slice(0, 160))
  } finally {
    await control('offline', { value: '' })
  }
}
parts.push(['a run on a silent node', silentNode, 'jonas'])

// Finding 23: a person who may only read gets no import form and no call to act on a start.
async function readerPages(session, world) {
  const { page } = session
  await go(session, '/app/compute/workflows/import')
  const main = await text(page.locator('main'))
  step('Paul: the import page shows no check card and no fields to fill', !main.includes('Node check') && (await page.locator('main input, main textarea').count()) === 0, main.slice(0, 160))
  await go(session, `/app/compute/workflow-starts/${world.attention}?node=${world.n3}`)
  await shot(session, 'paul-start-attention')
  const start = await text(page.locator('main'))
  step('Paul: a step that needs attention says who resolves it and does not ask him to act', start.includes('who may change its workflows says whether it happened') && !start.includes('Look at its target, then say') && (await page.getByRole('button', { name: 'Resolve' }).count()) === 0, start.match(/The node could not confirm[^.]*\.[^.]*\./)?.[0] ?? '')
}
parts.push(['pages for a reader', readerPages, { person: 'Paul Schneider', early: true }])

// Finding 37: a workflow Tom may not see leads back to the Workflows section.
async function hiddenWorkflow(session, world) {
  const { page } = session
  await go(session, `/app/compute/workflows/${world.rnaseq.workflow_id}`)
  const back = page.locator('main').getByRole('link', { name: 'All workflows' })
  await shot(session, 'tom-hidden-workflow')
  step('Tom: a workflow of another group leads back to all workflows', (await back.count()) === 1 && (await back.getAttribute('href')).includes('tab=monitor'), await text(page.locator('main')))
}
parts.push(['a workflow of another group', hiddenWorkflow, { person: 'Tom Becker' }])

// The runs list opened with `workflow=` shows only that workflow's runs.
async function oneWorkflow(session, world) {
  const { page } = session
  await go(session, `/app/compute?tab=monitor&workflow=${world.share.automation_id}#monitor-runs`)
  const section = page.locator('#monitor-runs')
  const names = await section.locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.innerText.replace(/\s+/g, ' ').trim()))
  step('Jonas: the runs list opened for one workflow shows only its runs', names.length > 0 && names.every((name) => name.includes('Share checked reads')), names.join(' | ').slice(0, 200))
}
parts.push(['the runs of one workflow', oneWorkflow, 'jonas'])

// Long names stay readable and the tables of a run stay inside their frame, at each width.
async function fitNames(session, world, token) {
  const { page } = session
  const { width } = page.viewportSize()
  const ends = (selector, named = false) => page.locator(selector).evaluateAll((all, named) => all.map((el) => {
    const range = document.createRange()
    range.selectNodeContents(el.lastChild)
    const end = el.lastChild.textContent
    const whole = !named || end.includes(el.title.split('/').pop())
    return end.length > 3 && whole && el.title.endsWith(end) && range.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1 ? '' : el.title
  }), named)
  await go(session, '/app/compute?tab=monitor#monitor-runs')
  await page.locator('#monitor-runs tbody tr').filter({ has: page.getByRole('img', { name: 'Tool run' }) }).first().getByRole('link').first().click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  await session.settle()
  await dialog.locator('details').evaluateAll((all) => all.forEach((el) => (el.open = true)))
  await dialog.locator('[data-output-table] tbody tr').first().waitFor()
  const over = await dialog.locator('[data-output-table], section[data-tutorial="run-executors"] > div').evaluateAll((all) => all.map((el) => el.querySelector('table').scrollWidth - el.clientWidth))
  step(`Jonas at ${width} px: the outputs and Execution tables of a tool run fit its dialog`, over.length === 2 && over.every((value) => value <= 1), JSON.stringify(over))
  await page.keyboard.press('Escape')
  const runs = (await api(token, '/compute/workflow-runs?limit=100', {}, 'n3')).items
  const failed = runs.find((run) => run.state === 'failed' && run.workflow_name === 'RNA-seq counts')
  await go(session, `/app/compute/workflow-runs/${failed.run_id}?node=${failed.node_id}`)
  const sizes = await page.locator('[data-placement-node] > span').first().evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el.closest('dd')).fontSize])
  step(`Jonas at ${width} px: the node under Placement has the size of the other values of the run`, sizes[0] === sizes[1], JSON.stringify(sizes))
  if (width > 400) return
  await page.getByRole('tab', { name: 'Timeline' }).click()
  await page.locator('[data-path-task]').first().waitFor()
  const names = await ends('[data-path-task]')
  step('Jonas at 390 px: each task of the critical path keeps the end of its name in view', names.length > 0 && names.every((name) => !name), JSON.stringify(names))
  await go(session, `/app/compute/workflows/${world.quality.workflow_id}/run`)
  await page.locator('main button', { hasText: 'Browse data' }).first().click()
  const browse = page.getByRole('dialog')
  await browse.getByRole('button', { name: /plant-genomics-images-2/ }).first().click()
  await session.settle()
  await browse.getByRole('button', { name: 'raw/', exact: true }).click()
  await session.settle()
  await browse.locator('[data-pick-reads]').click()
  await browse.getByRole('button', { name: /^Add \d+ selected$/ }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' }).catch(() => {})
  await session.settle()
  const files = await ends('main li span[title^="s3://"]', true)
  step('Jonas at 390 px: each chosen file keeps its file name in view', files.length > 0 && files.every((name) => !name), JSON.stringify(files))
}
for (const view of [{ width: 1440, height: 1200 }, { width: 1280, height: 800 }, { width: 390, height: 844 }]) parts.push([`long names at ${view.width} px`, fitNames, { person: 'Jonas Weber', view }])

// Verify entry 15: a rejected start is counted apart from failed ones; the overview names only what asks for attention.
async function rejectedApart(session) {
  const { page } = session
  await go(session, '/app/compute?tab=monitor')
  const cell = await text(page.locator('[data-monitor-cell="runs"]'))
  await page.locator('#monitor-runs').getByRole('button', { name: /^State/ }).click()
  const states = (await page.getByRole('menuitemcheckbox').allInnerTexts()).map((name) => name.replace(/\s+/g, ' ').trim())
  await page.keyboard.press('Escape')
  step('Jonas: a rejected start has its own state in the filter and is no failed run in the overview', states.some((name) => /^Rejected \d+$/.test(name)) && Number(cell.match(/(\d+) failed/)?.[1] ?? 0) === Number(states.find((name) => name.startsWith('Failed '))?.split(' ')[1] ?? 0), `${states.join(', ')} | ${cell}`)
}
parts.push(['rejected starts', rejectedApart, 'jonas'])

// Verify entry 33: Delete of a run sits in the header's "..." menu as a red entry, never as a borderless button.
async function deleteLook(session, world, token) {
  const { page } = session
  const runs = (await api(token, '/compute/workflow-runs?limit=100', {}, 'n3')).items
  const failed = runs.find((run) => run.state === 'failed' && run.workflow_name === 'RNA-seq counts')
  await go(session, `/app/compute/workflow-runs/${failed.run_id}?node=${failed.node_id}`)
  const header = page.locator('main header')
  const loose = await header.getByRole('button', { name: /^Delete/ }).count()
  await header.getByRole('button', { name: 'More actions' }).click()
  const entry = page.getByRole('menuitem', { name: 'Delete run' })
  const red = (await entry.count()) === 1 && (await entry.getAttribute('class')).includes('text-destructive')
  await page.keyboard.press('Escape')
  step('Jonas: Delete of a run is a red entry of the header menu, no borderless button', loose === 0 && red, `loose ${loose}, red ${red}`)
}
parts.push(['the Delete of a run', deleteLook, 'jonas'])

// Verify entry 35: IDs shorten in the middle on Compare and its picker; the task dialog fits its content.
async function shortIds(session, world, token) {
  const { page } = session
  const ulid = /\b[0-9A-HJKMNP-TV-Z]{26}\b/
  const runs = (await api(token, '/compute/workflow-runs?limit=100', {}, 'n3')).items
  const done = runs.find((run) => run.state === 'succeeded' && run.workflow_name === 'RNA-seq counts')
  await go(session, `/app/compute/workflow-runs/${done.run_id}?node=${done.node_id}`)
  await page.getByRole('tab', { name: 'Tasks' }).click()
  await page.locator('tbody tr').first().locator('button').first().click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  await session.settle()
  const height = (await dialog.boundingBox())?.height ?? 0
  await shot(session, 'jonas-task-dialog')
  step('Jonas: the task dialog is as high as its content', height > 0 && height < 900, `${Math.round(height)} px`)
  await page.keyboard.press('Escape')
  await page.locator('main header').getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Compare' }).click()
  const picker = page.getByRole('dialog')
  await picker.locator('[data-run]').first().waitFor()
  const listed = await picker.innerText()
  step('Jonas: the compare picker shortens run IDs in the middle', !ulid.test(listed), listed.match(ulid)?.[0] ?? '')
  await picker.locator('[data-run]').first().click()
  await page.waitForURL(/workflow-runs\/compare\//)
  await session.settle()
  const compared = await text(page.locator('main'))
  await shot(session, 'jonas-compare')
  step('Jonas: the compare page shortens run IDs in the middle', !ulid.test(compared), compared.match(ulid)?.[0] ?? '')
}
parts.push(['short IDs and a fitting dialog', shortIds, 'jonas'])

// Verify entry 36: one word Run on both launch pages, Run now on a skipped start, a plain font in Description.
async function plainWords(session, world, token) {
  const { page } = session
  await go(session, `/app/compute/automations/${world.share.automation_id}/run?node=${world.n3}`)
  const main = (await text(page.locator('[data-start]'))) || '(no button)'
  step('Jonas: the launch page of a workflow with triggers says Run', main === 'Run', main)
  const plant = world.plant
  const skipped = ((await api(token, `/compute/automation-runs?group_id=${plant}`, {}, 'n3')).items ?? []).find((run) => run.state === 'skipped')
  await go(session, `/app/compute/workflow-starts/${skipped.firing_id}?node=${world.n3}`)
  const again = await text(page.locator('[data-run-again]'))
  step('Jonas: a skipped start offers Run now, not Run again', again === 'Run now', again || '(none)')
  await go(session, '/app/compute/workflows/import')
  await page.getByRole('tab', { name: /Upload files/ }).click()
  // The details show once there is a source.
  await page.locator('input[type=file]').setInputFiles({ name: 'main.nf', mimeType: 'text/plain', buffer: Buffer.from('workflow {}\n') })
  const box = page.getByRole('textbox', { name: 'Description' })
  await box.waitFor().catch(() => {})
  const font = (await box.count()) ? await box.evaluate((el) => getComputedStyle(el).fontFamily) : '(no field)'
  step('Jonas: the Description field of the import page uses the normal font', !/mono/i.test(font) && font !== '(no field)', font)
}
parts.push(['plain words on the launch and start pages', plainWords, 'jonas'])

async function worldOf(token) {
  const groups = (await api(token, '/access/groups')).groups ?? []
  const plant = groups.find((entry) => entry.display_name === 'Plant genomics').group_id
  const workflows = (await api(token, `/compute/workflows?group_id=${plant}`)).items
  const automations = (await api(token, `/compute/automations?group_id=${plant}`, {}, 'n3')).items
  const starts = (await api(token, `/compute/automation-runs?group_id=${plant}`, {}, 'n3')).items ?? []
  const share = automations.find((entry) => entry.name === 'Share checked reads')
  return {
    plant,
    quality: workflows.find((entry) => entry.name === 'Read quality'),
    rnaseq: workflows.find((entry) => entry.name === 'RNA-seq counts'),
    share,
    ingest: automations.find((entry) => entry.name === 'Ingest new reads'),
    n3: share?.host_node,
    attention: starts.find((entry) => entry.state === 'failed' && entry.stages?.some((stage) => stage.state === 'needs_attention'))?.firing_id
      ?? starts.find((entry) => entry.stages?.some((stage) => stage.state === 'needs_attention'))?.firing_id,
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined })
try {
  const jonas = await signIn(browser, 'Jonas Weber')
  const token = await tokenOf(jonas)
  const world = await worldOf(token)
  step('the walk found its workflows and starts', Boolean(world.quality && world.rnaseq && world.share && world.ingest && world.n3 && world.attention), JSON.stringify({ n3: Boolean(world.n3), attention: Boolean(world.attention) }))
  const others = async (early) => {
    for (const [name, part, who] of parts.filter((entry) => entry[2] !== 'jonas' && Boolean(entry[2].early) === early)) {
      const session = await signIn(browser, who.person, who.view ?? {})
      await attempt(`${who.person}: ${name} went on`, () => part(session, world, token))
      step(`${who.person} saw no page errors and no 5xx answers in ${name}`, session.problems.length === 0, session.problems.slice(0, 4).join(' | '))
      await session.context.close()
    }
  }
  // A reader sees the start that needs attention before Jonas resolves it.
  await others(true)
  for (const [name, part] of [['links keep their node', crumbNode], ['files on another node', filePlace], ...parts.filter((entry) => entry[2] === 'jonas')]) {
    await attempt(`Jonas: ${name} went on`, () => part(jonas, world, token))
  }
  step('Jonas saw no page errors and no 5xx answers', jonas.problems.length === 0, jonas.problems.slice(0, 4).join(' | '))
  await jonas.context.close()
  await others(false)
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
await control('reset')
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
const failed = results.filter((entry) => !entry.ok)
console.log(`${results.length - failed.length} of ${results.length} steps passed`)
process.exit(failed.length || state.misdirected.length ? 1 : 0)
