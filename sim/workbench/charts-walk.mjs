// Walks the Chart and List windows of the Workbench against `npm run sim` in headless Chrome: the default
// Lists with their chips and row actions, a Chart of runs by state against the Monitor, points and back,
// a volcano plot of a TSV file, a small List, a reload, a node offline, another group, dark and a phone.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workbench/charts-walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const control = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action, value }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
// Fresh example data, so no layout of an earlier walk is stored.
await control('reset')
const simState = async () => (await fetch(`${base}/__sim/state.json`)).json()

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person, viewport = { width: 1440, height: 1200 }, scheme = 'light') {
  const context = await browser.newContext({ viewport })
  await context.addInitScript((mode) => window.localStorage.setItem('aruna.theme', mode), scheme)
  const page = await context.newPage()
  const settle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    if (response.status() >= 500) problems.push(`${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`)
  })
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await settle()
  return { context, page, problems, settle, label: `${person.split(' ')[0].toLowerCase()}-${viewport.width}-${scheme}` }
}

async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage: true })
}

// Waits until no window and no preview shows "Loading" any more and every request answered.
async function calm(session) {
  await session.settle()
  await session.page.waitForFunction(() => !document.querySelector('[data-chart] [role="status"], [data-list] [role="status"], [data-preview] [role="status"]'), null, { timeout: 20_000 }).catch(() => {})
  await session.settle()
}

async function openDesk(session) {
  await session.page.goto(`${base}/app/workbench`)
  await session.settle()
  await session.page.locator('[data-desk] [data-window]').first().waitFor()
  await calm(session)
}

async function choose(page, label, option) {
  await page.getByRole('combobox', { name: label }).click()
  await page.getByRole('option', { name: option, exact: typeof option === 'string' }).first().click()
}

async function expression(page, text) {
  const field = page.locator('[data-field="expression"]')
  if (!(await field.isVisible())) await page.locator('[data-more] summary').click()
  await field.fill(text)
}

const win = (page, id) => page.locator(`[data-desk] [data-window="${id}"]`)
const windowOf = (page, kind, title) => page.locator(`[data-desk] [data-window][data-kind="${kind}"]`).filter({ has: page.locator('h2', { hasText: title }) })
// "3 of 6 runs" beside a title: the rows shown and all rows; without it every row shows.
async function rowsOf(list) {
  const head = await list.locator('header').innerText()
  const shown = await list.locator('[data-list-row]').count()
  const said = head.match(/([\d,]+) of ([\d,]+) \w+/)
  return { shown, total: said ? Number(said[2].replace(/,/g, '')) : shown, said: said?.[0] ?? '' }
}
async function chipsOf(list) {
  const texts = await list.locator('[data-chips] button[aria-pressed]').allInnerTexts()
  return Object.fromEntries(texts.map((text) => {
    const found = text.trim().match(/^(.*?)\s*([\d,]+)?$/)
    return [found[1].trim(), found[2] === undefined ? null : Number(found[2].replace(/,/g, ''))]
  }))
}
async function barsOf(chart) {
  const labels = await chart.locator('[data-bar-label]').allTextContents()
  const values = await chart.locator('[data-bar-value]').allTextContents()
  return Object.fromEntries(labels.map((label, index) => [label, Number(values[index].replace(/,/g, ''))]))
}
async function addReady(session, name) {
  await session.page.getByRole('button', { name: 'Add to Desk' }).first().click()
  const entry = session.page.locator('[data-add^="ready:"]').filter({ hasText: name }).first()
  await entry.getByRole('button').click()
  await calm(session)
}
// Content that is cut at the right or scrolls sideways inside the Desk, and a page wider than the screen.
const cutOrWide = (page) => page.evaluate(() => {
  const found = []
  for (const node of document.querySelectorAll('[data-desk] [data-window]')) {
    const edge = node.getBoundingClientRect().right
    for (const inner of node.querySelectorAll('[data-list-row], svg, [data-chips], [data-legend]')) if (inner.getBoundingClientRect().right > edge + 1) found.push(`${node.dataset.window}: ${inner.tagName}`)
    for (const svg of node.querySelectorAll('svg[role="img"]')) {
      const box = svg.getBoundingClientRect()
      for (const text of svg.querySelectorAll('text')) {
        const at = text.getBoundingClientRect()
        if (at.width && (at.left < box.left - 1 || at.right > box.right + 1)) found.push(`${node.dataset.window}: text "${text.textContent}"`)
      }
    }
  }
  for (const node of document.querySelectorAll('[data-desk] *')) {
    const style = getComputedStyle(node)
    if (node.scrollWidth > node.clientWidth + 1 && (style.overflowX === 'auto' || style.overflowX === 'scroll')) found.push(`sideways: ${node.className}`.slice(0, 80))
  }
  if (document.documentElement.scrollWidth > window.innerWidth) found.push('the page scrolls sideways')
  return found
})

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable' })
try {
  const sim = await simState()
  const plantGroup = sim.buckets.find((entry) => entry.name.startsWith('plant-genomics'))?.group
  const resultsBucket = sim.buckets.find((entry) => entry.group === plantGroup && entry.node === 'n3')?.name
  step('the simulated node has a Plant genomics bucket with results.tsv on Frankfurt compute', Boolean(resultsBucket), resultsBucket)

  // ---- The default Desk: "Runs" and "Latest results" ----
  const lena = await signIn(browser, 'Lena Fischer')
  const { page } = lena
  await openDesk(lena)
  const runs = win(page, 'runs')
  const latest = win(page, 'latest')
  const latestStates = await latest.locator('[data-list-row]').evaluateAll((rows) => rows.map((row) => row.dataset.state))
  const runRows = await rowsOf(runs)
  step('the default Desk\'s Lists show rows of Plant genomics', runRows.shown > 0 && latestStates.length > 0 && latestStates.every((state) => state === 'Completed') && (await page.locator('[data-tour="context-switcher"]').innerText()).includes('Plant genomics'), `Runs ${runRows.shown}, Latest results ${latestStates.join(' ')}`)
  await shot(lena, 'desk')

  const chips = await chipsOf(runs)
  const named = Object.entries(chips).filter(([label]) => label !== 'All')
  const sum = named.reduce((total, [, count]) => total + count, 0)
  step('the chips of Runs add up to all its rows', chips.All === sum && sum > 0, JSON.stringify(chips))
  const wrong = []
  for (const [label, count] of named) {
    await runs.locator('[data-chips] button[aria-pressed]').filter({ hasText: new RegExp(`^${label}`) }).click()
    await calm(lena)
    const listed = await rowsOf(runs)
    if (listed.total !== count || (count > 0 && !listed.shown)) wrong.push(`${label}: chip ${count}, list ${listed.total}`)
  }
  await runs.locator('[data-chips] button[aria-pressed]').filter({ hasText: /^All/ }).click()
  await calm(lena)
  const all = await rowsOf(runs)
  if (all.total !== sum) wrong.push(`All: chips ${sum}, list ${all.total}`)
  step('each chip filters Runs to as many rows as it counts', !wrong.length, wrong.join(', '))

  // A failed run opens its details: a tool run in a centered dialog, a workflow run on its page.
  await runs.locator('[data-chips] button[aria-pressed]').filter({ hasText: /^Failed/ }).click()
  await calm(lena)
  const failedTask = runs.locator('[data-list-row][data-thing="task"][data-state="Failed"]').first()
  const failedAny = runs.locator('[data-list-row][data-state="Failed"]').first()
  const target = (await failedTask.count()) ? failedTask : failedAny
  const thing = await target.getAttribute('data-thing')
  const failedName = await target.locator('[data-row-open]').innerText()
  await target.locator('[data-row-open]').click()
  let opened = ''
  if (thing === 'task') {
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    await lena.settle()
    const box = await dialog.boundingBox()
    const viewport = page.viewportSize()
    const centered = box && Math.abs(box.x + box.width / 2 - viewport.width / 2) < 4
    opened = centered && (await dialog.innerText()).includes(failedName) ? 'dialog' : `dialog ${JSON.stringify(box)}`
    await shot(lena, 'failed-run')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  } else {
    await page.waitForURL(/workflow-(runs|starts)\//)
    opened = 'page'
    await openDesk(lena)
  }
  step('a failed run opens its details', opened === 'dialog' || opened === 'page', `${thing} ${failedName}: ${opened}`)
  await runs.locator('[data-chips] button[aria-pressed]').filter({ hasText: /^In progress/ }).click()
  await calm(lena)

  // ---- A List of workflows: Run opens the launch page ----
  await addReady(lena, 'Workflows')
  const flows = windowOf(page, 'list', 'Workflows')
  const runLink = flows.getByRole('link', { name: 'Run', exact: true }).first()
  const runnable = await runLink.count()
  if (runnable) {
    await runLink.click()
    await page.waitForURL(/\/compute\/workflows\/[^/]+\/run/)
  }
  step('a workflow row\'s Run opens its launch page', runnable > 0 && /\/compute\/workflows\/[^/]+\/run/.test(page.url()), page.url().replace(base, ''))
  await openDesk(lena)

  // ---- Runs by state as bars, against the Monitor ----
  await addReady(lena, 'Runs by state')
  const chart = windowOf(page, 'chart', 'Runs by state')
  await chart.locator('[data-bars]').waitFor()
  await chart.getByRole('button', { name: 'Show on the full screen' }).first().click()
  const bars = await barsOf(page.locator('[data-window][data-kind="chart"]').filter({ has: page.locator('h2', { hasText: 'Runs by state' }) }))
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Leave full screen' }).click().catch(() => {})
  await shot(lena, 'runs-by-state')
  await page.goto(`${base}/app/workbench?tab=monitor`)
  await lena.settle()
  await page.locator('[data-monitor]').waitFor()
  await page.waitForFunction(() => [...document.querySelectorAll('[data-monitor-cell]')].every((cell) => !cell.textContent.includes('Loading')))
  const cell = await page.locator('[data-monitor-cell="runs"]').innerText()
  const monitor = { Failed: Number(cell.match(/([\d,]+)\s+failed/)?.[1] ?? 0) }
  step('Runs by state draws bars that equal the Monitor\'s counts', bars.Failed === monitor.Failed && bars.Completed > 0, `bars ${JSON.stringify(bars)}, Monitor ${JSON.stringify(monitor)}`)
  await openDesk(lena)

  // ---- To points and back ----
  async function settings(window) {
    await window.getByRole('button', { name: /^Menu of / }).click()
    await page.getByRole('menuitem', { name: 'All settings' }).click()
    await page.locator('[data-save]').waitFor()
    await calm(lena)
  }
  // Points from the panel at the window, which the window shows at once; back to bars in All settings.
  await chart.getByRole('button', { name: /^Menu of / }).click()
  await page.getByRole('menuitem', { name: 'Configure' }).click()
  await page.locator('[data-configure]').waitFor()
  await choose(page, 'Kind of chart', 'Points')
  await calm(lena)
  const pointsSaid = await page.locator('[data-configure] [data-say]').innerText()
  const pointLabels = await page.locator('[data-configure] [data-chart-fields]').innerText()
  const shownAtOnce = await chart.locator('[data-points]').count()
  await page.locator('[data-configure] [data-done]').click()
  await calm(lena)
  // After Done: a picture of the whole page resizes it, and a moved window closes its panel.
  await shot(lena, 'chart-points')
  const asPoints = await chart.locator('[data-points]').count()
  step('the chart switches to a clean chart of points', shownAtOnce === 1 && asPoints === 1 && /against/.test(pointsSaid) && /Across/.test(pointLabels) && /Upward/.test(pointLabels) && !/Length|Bar length/.test(pointLabels), pointsSaid)
  await settings(chart)
  await choose(page, 'Kind of chart', 'Bars')
  await calm(lena)
  await page.locator('[data-save]').click()
  await calm(lena)
  await chart.getByRole('button', { name: 'Show on the full screen' }).first().click()
  const again = await barsOf(page.locator('[data-window][data-kind="chart"]').filter({ has: page.locator('h2', { hasText: 'Runs by state' }) }))
  await page.getByRole('button', { name: 'Leave full screen' }).first().click()
  step('and back to bars of the same counts', JSON.stringify(Object.entries(again).sort()) === JSON.stringify(Object.entries(bars).sort()), JSON.stringify(again))

  // ---- A volcano plot of results.tsv ----
  await page.getByRole('button', { name: 'Add to Desk' }).first().click()
  await page.getByRole('button', { name: 'Add a Chart' }).click()
  await page.locator('[data-add-step="2"]').waitFor()
  await calm(lena)
  // The file is chosen in the form, as a person does, so the window keeps the node that holds it.
  await choose(page, 'Source', 'Files in bucket')
  await calm(lena)
  await choose(page, 'Bucket', resultsBucket)
  await calm(lena)
  const bucketBars = await page.locator('[data-preview] [data-bars]').count()
  for (const place of ['runs/', 'deseq2/', 'Rows of results.tsv']) {
    await choose(page, 'Folder or file', place)
    await calm(lena)
  }
  await choose(page, 'Kind of chart', 'Points')
  await calm(lena)
  await expression(page, `select log2FoldChange, -log10(padj), padj < 0.05\nfrom '${resultsBucket}/runs/deseq2/results.tsv'`)
  await calm(lena)
  step('a Chart takes a bucket and then a file of it as its source in the form', bucketBars === 1 && (await page.locator('[data-preview] [data-points]').count()) === 1)
  await page.locator('[data-field="title"]').fill('Volcano plot')
  const volcanoSaid = await page.locator('[data-say]').innerText()
  await shot(lena, 'volcano-settings')
  await page.locator('[data-add-go]').click()
  await calm(lena)
  const volcano = windowOf(page, 'chart', 'Volcano plot')
  await volcano.locator('[data-points]').waitFor()
  const drawn = await volcano.locator('[data-point]').count()
  const colored = await volcano.locator('[data-point][data-tone="0"]').count()
  const note = await volcano.locator('[data-legend]').innerText()
  const left = Number(note.match(/([\d,]+) rows? without a value/)?.[1]?.replace(/,/g, '') ?? 0)
  const axes = await volcano.locator('[data-axis]').allTextContents()
  step('a volcano plot of results.tsv draws its points, colored by the condition, and says how many rows it leaves out', drawn + left === 400 && left > 0 && colored > 0 && colored < drawn && axes.join('|') === 'log2FoldChange|-log10 of padj' && /padj is below 0\.05/.test(note), `${drawn} points, ${colored} colored, ${left} left out; ${axes.join(', ')}; ${volcanoSaid}`)
  await volcano.getByRole('button', { name: /^Menu of / }).click()
  await page.getByRole('menuitem', { name: 'Show the values' }).click()
  const values = page.getByRole('dialog')
  await values.locator('[data-values]').waitFor()
  const valuesText = await values.innerText()
  step('the values of the chart read without a pointer', /1-10 of [\d,]+/.test(valuesText) && valuesText.includes('-log10 of padj'), valuesText.slice(0, 80).replace(/\s+/g, ' '))
  await page.keyboard.press('Escape')
  await values.waitFor({ state: 'hidden' })
  await shot(lena, 'volcano')

  // ---- A List made small shows fewer rows and says so ----
  await runs.locator('[data-chips] button[aria-pressed]').filter({ hasText: /^All/ }).click()
  await calm(lena)
  const before = await rowsOf(runs)
  for (const [label, key] of [['Resize', 'ArrowUp']]) {
    await runs.getByRole('button', { name: /^Menu of / }).focus()
    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: label, exact: true }).focus()
    await page.keyboard.press('Enter')
    await page.getByText('Resize with the arrow keys').waitFor()
    for (let n = 0; n < 5; n++) await page.keyboard.press(key)
    await page.keyboard.press('Enter')
  }
  await calm(lena)
  const after = await rowsOf(runs)
  await shot(lena, 'small-list')
  step('a List made small shows fewer rows and says so beside its title', after.shown < before.shown && after.said === `${after.shown} of ${before.total} runs`, `${before.shown} of ${before.total}, then "${after.said}"`)

  // ---- A reload keeps every window ----
  const kinds = async () => (await page.locator('[data-desk] [data-window]').evaluateAll((nodes) => nodes.map((node) => `${node.dataset.window}:${node.dataset.kind}:${node.querySelector('[data-chart-type]')?.dataset.chartType ?? ''}`))).sort().join()
  const kept = await kinds()
  await page.reload()
  await lena.settle()
  await calm(lena)
  const reloaded = await kinds()
  const afterReload = await rowsOf(runs)
  step('a reload keeps every window and its settings', kept === reloaded && afterReload.total === before.total && (await volcano.locator('[data-point]').count()) === drawn, reloaded)

  // ---- A node taken offline on the tool page ----
  const tool = await lena.context.newPage()
  await tool.goto(`${base}/__sim`)
  await tool.getByRole('button', { name: 'Take Frankfurt compute offline' }).click()
  await tool.waitForLoadState()
  await page.reload()
  await lena.settle()
  await calm(lena)
  const volcanoOff = (await volcano.innerText()).replace(/\s+/g, ' ')
  const runsOff = (await runs.innerText()).replace(/\s+/g, ' ')
  const chartOff = (await chart.innerText()).replace(/\s+/g, ' ')
  await shot(lena, 'offline')
  step('with Frankfurt compute offline the volcano plot says it is not known and names the node', /Not known right now/.test(volcanoOff) && /Frankfurt compute did not answer/.test(volcanoOff) && !(await volcano.locator('[data-point]').count()), volcanoOff.slice(0, 120))
  step('and Runs and Runs by state say which node is missing, with no counts on the chips', /Frankfurt compute did not answer/.test(runsOff) && /Frankfurt compute did not answer/.test(chartOff) && !/\d/.test(await runs.locator('[data-chips]').innerText().catch(() => '')), `${runsOff.slice(0, 90)} | ${chartOff.slice(0, 90)}`)
  await tool.getByRole('button', { name: 'Frankfurt compute is offline' }).click()
  await tool.close()

  const state = await simState()
  step('Calls to the wrong node: 0', state.misdirected.length === 0, JSON.stringify(state.misdirected.slice(0, 3)))
  step('no unanswered route', state.missed.length === 0, JSON.stringify(state.missed.slice(0, 3)))
  step('no page error as Lena', lena.problems.length === 0, lena.problems.slice(0, 3).join(' | '))

  // ---- Dark, 1280 by 800, and a phone ----
  // The realm admin and the group admin see the default Desk of their own account.
  for (const [person, width, height, scheme] of [['Lena Fischer', 1440, 1200, 'dark'], ['Lena Fischer', 1280, 800, 'light'], ['Lena Fischer', 1280, 800, 'dark'], ['Lena Fischer', 390, 844, 'light'], ['Lena Fischer', 390, 844, 'dark'], ['Maria Keller', 1440, 1200, 'light'], ['Jonas Weber', 1280, 800, 'dark']]) {
    const other = await signIn(browser, person, { width, height }, scheme)
    await openDesk(other)
    const found = await cutOrWide(other.page)
    await shot(other, 'desk')
    step(`as ${person} at ${width} px, ${scheme}, nothing is cut and nothing scrolls sideways`, found.length === 0, found.slice(0, 4).join(' | '))
    step(`no page error as ${person} at ${width} px, ${scheme}`, other.problems.length === 0, other.problems.slice(0, 2).join(' | '))
    await other.context.close()
  }

  // ---- Tom Becker in Soil microbiome: nothing of Plant genomics ----
  const tom = await signIn(browser, 'Tom Becker')
  await openDesk(tom)
  const tomHead = await tom.page.getByText('Soil microbiome', { exact: true }).first().innerText()
  const tomRows = await tom.page.locator('[data-desk] [data-list-row] [data-row-open]').allInnerTexts()
  await shot(tom, 'desk')
  await tom.page.getByRole('button', { name: 'Add to Desk' }).first().click()
  await tom.page.getByRole('button', { name: 'Add a Chart' }).click()
  await tom.page.locator('[data-add-step="2"]').waitFor()
  await calm(tom)
  await tom.page.getByRole('combobox', { name: 'Source' }).click()
  const sources = await tom.page.getByRole('option').allInnerTexts()
  await tom.page.keyboard.press('Escape')
  // The buckets stand in a list of their own, which holds those of the person's group only.
  await choose(tom.page, 'Source', 'Files in bucket')
  await calm(tom)
  await tom.page.getByRole('combobox', { name: 'Bucket' }).click()
  sources.push(...(await tom.page.getByRole('option').allInnerTexts()))
  await tom.page.keyboard.press('Escape')
  await choose(tom.page, 'Kind of chart', 'Points')
  await expression(tom.page, `select log2FoldChange, -log10(padj)\nfrom '${resultsBucket}/runs/deseq2/results.tsv'`)
  await calm(tom)
  const refused = (await tom.page.locator('[data-preview]').innerText()).replace(/\s+/g, ' ')
  step('as Tom Becker in Soil microbiome nothing of Plant genomics is offered or read', tomHead.includes('Soil microbiome') && !sources.some((entry) => /plant/i.test(entry)) && sources.some((entry) => entry.includes('soil-microbiome')) && refused.includes(`There is no bucket ${resultsBucket} in this group.`) && !tomRows.includes(failedName), `${sources.length} sources, ${tomRows.length} rows; ${refused.slice(0, 100)}`)
  step('no page error as Tom', tom.problems.length === 0, tom.problems.slice(0, 3).join(' | '))
} finally {
  await browser.close()
}

const failed = results.filter((result) => !result.ok)
console.log(`\n${results.length - failed.length} of ${results.length} steps passed`)
process.exit(failed.length ? 1 : 0)
