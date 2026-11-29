// Walks the fixes of the Desk, the Monitor and the applet pages against `npm run sim` in headless Chrome:
// the keyboard on the Desk, nodes that do not answer, counts, small windows, phones and the applet pages.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/workbench/fixes-walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const control = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', body: `action=${action}&value=${value}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
await control('reset')

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function check(name, run) {
  try {
    const answer = await run()
    step(name, answer === undefined || answer === true, typeof answer === 'string' ? answer : '')
  } catch (error) {
    step(name, false, String(error).split('\n')[0].slice(0, 300))
  }
}

async function signIn(browser, person, viewport = { width: 1440, height: 1200 }) {
  const context = await browser.newContext({ viewport })
  // Every address outside the simulated node is answered here, so the browser never leaves the machine.
  await context.route((url) => !url.href.startsWith(base), (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>An address outside the simulated node.</p>' }))
  const page = await context.newPage()
  const settle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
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
  return { context, page, problems, settle, person, label: person.split(' ')[0].toLowerCase() }
}

async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${session.label}-${name}.png`), fullPage: true })
}

async function openDesk(session, query = '') {
  await session.page.goto(`${base}/app/compute${query}`)
  await session.settle()
  await session.page.locator('[data-desk] [data-window]').first().waitFor()
  await session.settle()
}

async function openMonitor(session) {
  await session.page.goto(`${base}/app/compute?tab=monitor`)
  await session.settle()
  await session.page.locator('[data-monitor]').waitFor()
  await session.page.waitForFunction(() => [...document.querySelectorAll('[data-monitor-cell]')].every((cell) => !cell.textContent.includes('Loading')))
  await session.settle()
}

// Every window's place in grid steps, read from its px place (24 px steps, 6 px inside its cells).
const places = (page) =>
  page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-desk] [data-window]')].map((node) => {
    const style = node.style
    const step = (value, inset) => Math.round((parseFloat(value) - inset) / 24)
    return [node.dataset.window, { x: step(style.left, 6), y: step(style.top, 6), w: step(style.width, -12), h: step(style.height, -12) }]
  })))

// Opens a window's "..." menu with the keyboard and starts Move or Resize; the menu has closed after it.
async function keyMode(page, title, mode) {
  await page.getByRole('button', { name: `Menu of ${title}` }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('menuitem', { name: mode, exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.getByText(`${mode} with the arrow keys`).waitFor()
  await page.getByRole('menu').waitFor({ state: 'detached' })
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable', headless: true })
const sessions = []
try {
  const lena = await signIn(browser, 'Lena Fischer')
  sessions.push(lena)

  // Findings 3 and 4: the arrow keys never open the menu again, Escape puts every window back.
  await check('the keyboard moves a window down without opening its menu', async () => {
    await openDesk(lena)
    const before = await places(lena.page)
    await keyMode(lena.page, 'Runs', 'Move')
    await lena.page.keyboard.press('ArrowDown')
    await lena.page.keyboard.press('Shift+ArrowDown')
    const menus = await lena.page.getByRole('menu').count()
    const moving = await places(lena.page)
    const hint = await lena.page.getByRole('status').filter({ hasText: 'arrow keys' }).innerText()
    await lena.page.keyboard.press('Enter')
    const after = await places(lena.page)
    return (menus === 0 && moving.runs.y === before.runs.y + 5 && after.runs.y === before.runs.y + 5 && /Escape/.test(hint)) || `menus ${menus}, ${before.runs.y} to ${after.runs.y}, hint ${hint}`
  })
  await check('Escape puts a resized window and its neighbors back', async () => {
    const before = await places(lena.page)
    await keyMode(lena.page, 'Runs', 'Resize')
    await lena.page.keyboard.press('Shift+ArrowRight')
    await lena.page.keyboard.press('Shift+ArrowDown')
    const sizing = await places(lena.page)
    await lena.page.keyboard.press('Escape')
    await lena.settle()
    const after = await places(lena.page)
    return (sizing.runs.w !== before.runs.w && JSON.stringify(after) === JSON.stringify(before)) || `${before.runs.w} to ${sizing.runs.w} back to ${after.runs.w}`
  })
  await shot(lena, 'desk')

  // Finding 9: one definition of a run and of in progress on the Desk, the Monitor tab and its overview.
  await check('the Desk Runs, the Monitor tab and the overview count the same runs and runs in progress', async () => {
    await control('reset')
    await openDesk(lena)
    const list = lena.page.locator('[data-desk] [data-window="runs"]')
    await list.locator('[data-chips]').waitFor()
    const chips = Object.fromEntries((await list.locator('[data-chips] button').allInnerTexts()).map((text) => {
      const found = text.trim().match(/^(.*?)\s*([\d,]+)?$/)
      return [found[1].trim(), Number((found[2] ?? '0').replace(/,/g, ''))]
    }))
    await openMonitor(lena)
    const cell = await lena.page.locator('[data-monitor-cell="runs"]').innerText()
    const total = Number(cell.match(/Runs\s+([\d,]+)/)?.[1]?.replace(/,/g, '') ?? NaN)
    const active = Number(cell.match(/([\d,]+)\s+in progress/)?.[1] ?? NaN)
    const parts = [...cell.matchAll(/([\d,]+)\s+[a-z]/g)].reduce((sum, found) => sum + Number(found[1].replace(/,/g, '')), 0)
    const tab = Number(await lena.page.locator('[data-in-progress]').innerText())
    const said = `desk all ${chips.All}, in progress ${chips['In progress']}; overview ${total}, in progress ${active}, parts ${parts}; tab ${tab}`
    return (chips.All === total && chips['In progress'] === active && active === tab && parts === total) || said
  })

  // Finding 5: a chart of a file on a node that does not answer names the node, never a missing bucket.
  await check('a chart of a file on Frankfurt compute names the node while it does not answer', async () => {
    const sim = await (await fetch(`${base}/__sim/state.json`)).json()
    const plant = sim.buckets.find((entry) => entry.name.startsWith('plant-genomics'))?.group
    const bucket = sim.buckets.find((entry) => entry.group === plant && entry.node === 'n3')?.name
    await openDesk(lena)
    await lena.page.getByRole('button', { name: 'Add to Desk' }).first().click()
    await lena.page.getByRole('button', { name: 'Add a Chart' }).click()
    await lena.page.locator('[data-add-step="2"]').waitFor()
    await lena.settle()
    const field = lena.page.locator('[data-field="expression"]')
    if (!(await field.isVisible())) await lena.page.locator('[data-more] summary').click()
    await field.fill(`select log2FoldChange, -log10(padj), padj < 0.05\nfrom '${bucket}/runs/deseq2/results.tsv'`)
    await lena.settle()
    await lena.page.getByRole('combobox', { name: 'Kind of chart' }).click()
    await lena.page.getByRole('option', { name: 'Points', exact: true }).click()
    await lena.settle()
    await lena.page.locator('[data-field="title"]').fill('Volcano plot')
    await lena.page.locator('[data-add-go]').click()
    await lena.settle()
    await control('offline', 'n3')
    await openDesk(lena)
    const chart = lena.page.locator('[data-desk] [data-window][data-kind="chart"]').filter({ has: lena.page.locator('h2', { hasText: 'Volcano plot' }) })
    await chart.getByText('did not answer').waitFor()
    const said = await chart.innerText()
    await shot(lena, 'volcano-offline')
    await control('offline', '')
    return (/Frankfurt compute did not answer/.test(said) && !/There is no bucket/.test(said)) || said.replace(/\s+/g, ' ').slice(0, 200)
  })

  // Finding 6: a chart of points made as small as it goes keeps its plot above its legend.
  await check('a chart of points at its least size never overlaps its legend', async () => {
    await openDesk(lena)
    const chart = lena.page.locator('[data-desk] [data-window][data-kind="chart"]').filter({ has: lena.page.locator('h2', { hasText: 'Volcano plot' }) })
    await chart.locator('[data-points]').waitFor()
    await keyMode(lena.page, 'Volcano plot', 'Resize')
    for (let i = 0; i < 12; i += 1) await lena.page.keyboard.press('Shift+ArrowLeft')
    for (let i = 0; i < 12; i += 1) await lena.page.keyboard.press('Shift+ArrowUp')
    await lena.page.keyboard.press('Enter')
    await lena.settle()
    await lena.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    const found = await chart.evaluate((node) => {
      const svg = node.querySelector('svg[data-points]').getBoundingClientRect()
      const legend = node.querySelector('[data-legend]')?.getBoundingClientRect()
      const body = node.querySelector('[data-chart]').parentElement
      return { svgBottom: svg.bottom, legendTop: legend?.top ?? null, inner: body.scrollHeight - body.clientHeight, legend: Boolean(legend), ticks: node.querySelectorAll('svg[data-points] text.tabular-nums').length }
    })
    await shot(lena, 'volcano-small')
    return ((found.legendTop === null || found.svgBottom <= found.legendTop + 1) && found.inner <= 0) || JSON.stringify(found)
  })

  // Finding 11: a List that changes its source from runs to workflows leaves the runs' state condition out.
  await check('a List moved from runs to workflows drops the state condition, says so and lists workflows', async () => {
    await openDesk(lena)
    await lena.page.getByRole('button', { name: 'Add to Desk' }).first().click()
    await lena.page.getByRole('button', { name: 'Add a List' }).click()
    await lena.page.locator('[data-add-step="2"]').waitFor()
    await lena.settle()
    await lena.page.getByRole('combobox', { name: 'Source' }).click()
    await lena.page.getByRole('option', { name: 'Workflows of Plant genomics', exact: true }).click()
    await lena.settle()
    const said = await lena.page.locator('[data-dropped]').innerText()
    await lena.page.locator('[data-field="title"]').fill('Group workflows')
    await lena.page.locator('[data-add-go]').click()
    await lena.settle()
    const list = lena.page.locator('[data-desk] [data-window][data-kind="list"]').filter({ has: lena.page.locator('h2', { hasText: 'Group workflows' }) })
    await list.locator('[data-list-row]').first().waitFor()
    const rows = await list.locator('[data-list-row]').count()
    await shot(lena, 'list-workflows')
    return (/left out/.test(said) && /state/.test(said) && rows > 0) || `${said}; ${rows} rows`
  })

  // Finding 12: a new Note opens with room for its editor and Save, and the editor has the focus.
  await check('a new Note shows its editor and Save without scrolling and takes the focus', async () => {
    await openDesk(lena)
    await lena.page.getByRole('button', { name: 'Add to Desk' }).first().click()
    await lena.page.getByRole('button', { name: 'Add a Note' }).click()
    await lena.page.getByRole('dialog').waitFor({ state: 'detached' })
    const note = lena.page.locator('[data-desk] [data-window][data-kind="note"]').last()
    await note.locator('[data-note-text]').waitFor()
    await lena.page.waitForFunction(() => document.activeElement?.matches?.('[data-note-text]'))
    const found = await note.evaluate((node) => {
      const body = node.querySelector('[data-note]').parentElement
      const save = [...node.querySelectorAll('button')].find((button) => button.innerText.trim() === 'Save')
      return { inner: body.scrollHeight - body.clientHeight, save: Boolean(save) && save.getBoundingClientRect().bottom <= body.getBoundingClientRect().bottom + 1 }
    })
    return (found.inner <= 0 && found.save) || JSON.stringify(found)
  })
  await check('the ready-made entries of Add to Desk have plain names for screen readers', async () => {
    await lena.page.getByRole('button', { name: 'Add to Desk' }).first().click()
    const labels = await lena.page.locator('[data-add^="ready:"] button').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
    await lena.page.keyboard.press('Escape')
    const odd = labels.filter((label) => /^Add an? [A-Z][a-z]+s\b/.test(label) || /^Add an? /.test(label))
    return (labels.length > 0 && !odd.length) || `${labels.length} entries, odd: ${odd.join(', ')}`
  })

  // Finding 14: the taken address error goes as soon as the address is edited.
  await check('the error of a taken applet address goes once the address is edited', async () => {
    await lena.page.goto(`${base}/app/compute/applets/new`)
    await lena.settle()
    await lena.page.locator('[data-builder-continue]').first().waitFor()
    const pickOption = async (label, option) => {
      await lena.page.getByRole('combobox', { name: label }).click()
      await lena.page.getByRole('option', { name: option }).first().click()
      await lena.settle()
    }
    await pickOption('What it does', 'Takes uploads')
    await pickOption('Uploads go to', 'plant-genomics-raw')
    for (let index = 0; index < 3; index++) await lena.page.locator('[data-builder-continue]').click()
    await lena.page.getByRole('textbox', { name: 'Name', exact: true }).fill('Field upload review')
    await lena.page.getByRole('textbox', { name: 'Address' }).fill('submit-reads')
    await lena.page.locator('[data-builder-save]').click()
    await lena.page.getByText('This address is taken. Choose another one.').first().waitFor()
    await lena.page.getByRole('textbox', { name: 'Address' }).fill('field-upload-review')
    const left = await lena.page.getByText('This address is taken').count()
    return left === 0 || `${left} lines still say the address is taken`
  })

  // Finding 13: the failed draft of an applet opens its build job on the Monitor.
  await check('a failed applet build opens its job in the Monitor', async () => {
    await openMonitor(lena)
    await lena.page.locator('#monitor-applets').getByRole('link', { name: 'Isolate assembly table' }).click()
    await lena.page.waitForURL(/\/applets\//)
    const at = new URL(lena.page.url())
    at.searchParams.set('tab', 'drafts')
    await lena.page.goto(at.href)
    await lena.settle()
    const row = lena.page.locator('[data-applet-draft="failed"]').first()
    await row.waitFor()
    const said = await row.locator('[data-applet-draft-reason]').innerText()
    await row.locator('[data-applet-draft-job-link]').click()
    await lena.page.waitForURL(/tab=monitor/)
    const dialog = lena.page.getByRole('dialog')
    await dialog.waitFor()
    await lena.settle()
    const words = await dialog.innerText()
    await shot(lena, 'draft-job')
    await lena.page.keyboard.press('Escape')
    return (/job log/.test(said) && !/could not|not found/i.test(words)) || `${said} | ${words.slice(0, 160)}`
  })

  // Groups finding 6: an address of a section or kind whose feature is off says so and who turned it off.
  await check('the address of the Workflows section and kind says Workflows are off for the group', async () => {
    const maria = await signIn(browser, 'Maria Keller')
    sessions.push(maria)
    const token = await maria.page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith('aruna.authToken:'))?.[1])
    const call = async (path, init = {}) => {
      const response = await fetch(`${base}/api/v1${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } })
      return { status: response.status, body: await response.json().catch(() => null) }
    }
    const groupId = ((await call('/access/groups')).body?.groups ?? []).find((entry) => entry.display_name === 'Plant genomics')?.group_id
    if (!groupId) return 'Plant genomics is not found'
    const current = (await call('/system/realm/features')).body.features
    const stored = await call('/system/realm/features', { method: 'PUT', body: JSON.stringify({ features: { ...current, workflows: { mode: 'scoped', default: true, groups: { [groupId]: false } } } }) })
    if (stored.status !== 200) return `the policy was not stored: ${stored.status}`
    try {
      await lena.page.goto(`${base}/app/compute?tab=workflows`)
      await lena.settle()
      const monitor = await lena.page.locator('[data-feature-off]').innerText()
      await shot(lena, 'workflows-off-monitor')
      await lena.page.goto(`${base}/app/compute?tab=catalog&kind=workflow`)
      await lena.settle()
      const catalog = await lena.page.locator('[data-feature-off]').innerText()
      return (/Workflows are off\. A realm admin set Workflows off for Plant genomics/.test(monitor) && /Workflows are off/.test(catalog)) || `${monitor} | ${catalog}`
    } finally {
      await call('/system/realm/features', { method: 'PUT', body: JSON.stringify({ features: current }) })
    }
  })

  // Finding 15: on a phone the Runs list fits with its foot, a small Create window scrolls nothing inside.
  const innerScroll = (page) => page.evaluate(() => [...document.querySelectorAll('[data-desk] [data-window]')].flatMap((node) => [...node.querySelectorAll('*')]
    .filter((inner) => ['auto', 'scroll'].includes(getComputedStyle(inner).overflowY) && inner.scrollHeight > inner.clientHeight + 1)
    .map((inner) => `${node.dataset.window} ${inner.scrollHeight}/${inner.clientHeight}`)))
  await check('a small Create window leaves cards out and says how many, with nothing that scrolls inside', async () => {
    await openDesk(lena)
    await lena.page.getByRole('button', { name: 'Add to Desk' }).first().click()
    await lena.page.getByRole('button', { name: 'Add a Create' }).click()
    await lena.page.getByRole('dialog').waitFor({ state: 'detached' })
    await lena.page.locator('[data-desk] [data-window][data-kind="create"] [data-create]').first().waitFor()
    await keyMode(lena.page, 'Create', 'Resize')
    for (let i = 0; i < 10; i += 1) await lena.page.keyboard.press('Shift+ArrowUp')
    for (let i = 0; i < 10; i += 1) await lena.page.keyboard.press('Shift+ArrowLeft')
    await lena.page.keyboard.press('Enter')
    await lena.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    const create = lena.page.locator('[data-desk] [data-window][data-kind="create"]')
    const more = await create.locator('[data-create-more]').count() ? await create.locator('[data-create-more]').innerText() : ''
    const id = await create.getAttribute('data-window')
    const inner = (await innerScroll(lena.page)).filter((entry) => entry.startsWith(id))
    await shot(lena, 'create-small')
    return (/\d+ more in the Catalog/.test(more) && !inner.length) || `${more} | ${inner.join(', ')}`
  })
  await check('the Runs list on a phone fits its rows and its foot without scrolling inside', async () => {
    const small = await signIn(browser, 'Lena Fischer', { width: 390, height: 844 })
    small.label = 'lena-phone-desk'
    sessions.push(small)
    await openDesk(small)
    await small.page.locator('[data-desk] [data-window="runs"] [data-list-row]').first().waitFor()
    const inner = (await innerScroll(small.page)).filter((entry) => entry.startsWith('runs'))
    await shot(small, 'desk')
    await small.context.close()
    return !inner.length || inner.join(', ')
  })

  // Finding 7: the Applets section fits a phone, with no sideways scrolling inside or on the page.
  const phone = await signIn(browser, 'Lena Fischer', { width: 390, height: 844 })
  phone.label = 'lena-phone'
  sessions.push(phone)
  await check('the Applets section fits a phone without scrolling sideways', async () => {
    await openMonitor(phone)
    const found = await phone.page.evaluate(() => ({
      page: document.documentElement.scrollWidth - window.innerWidth,
      applets: [...document.querySelectorAll('#monitor-applets .overflow-x-auto')].map((node) => node.scrollWidth - node.clientWidth),
    }))
    await shot(phone, 'monitor')
    return (found.page <= 0 && found.applets.every((extra) => extra <= 0)) || JSON.stringify(found)
  })

  // Finding 16: Review is a button on the row of a waiting applet, as on a waiting workflow.
  const jonas = await signIn(browser, 'Jonas Weber')
  sessions.push(jonas)
  await check('a waiting applet has Review on its row for a reviewer', async () => {
    await openMonitor(jonas)
    const waiting = jonas.page.locator('#monitor-applets tbody tr').filter({ hasText: 'Waiting for approval' }).first()
    const name = await waiting.getAttribute('data-applet-row')
    await waiting.getByRole('button', { name: `Review ${name}` }).click()
    const dialog = jonas.page.getByRole('dialog')
    await dialog.waitFor()
    await jonas.settle()
    const words = await dialog.innerText()
    await jonas.page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    return words.includes(name) || words.slice(0, 200)
  })

  // Finding 8: with a node offline no section turns the unknown into empty or into solid counts.
  await check('with Frankfurt compute offline the Monitor names it and shows no empty state or solid count', async () => {
    await control('offline', 'n3')
    await openMonitor(lena)
    await lena.page.locator('#monitor-jobs').getByText('did not answer').waitFor()
    const found = await lena.page.evaluate(() => {
      const text = (id) => document.querySelector(`#${id}`)?.innerText ?? ''
      const chipNumbers = (id) => [...document.querySelectorAll(`#${id} [role="group"][aria-label^="Filter"] button`)].filter((node) => /\d/.test(node.innerText)).map((node) => node.innerText.replace(/\s+/g, ' '))
      return {
        notebooks: text('monitor-notebooks'),
        workflowChips: chipNumbers('monitor-workflows'),
        jobs: text('monitor-jobs'),
        jobChips: chipNumbers('monitor-jobs'),
        chips: document.querySelectorAll('#monitor-jobs [role="group"][aria-label^="Filter"] button, #monitor-workflows [role="group"][aria-label^="Filter"] button').length,
      }
    })
    await shot(lena, 'monitor-offline')
    await control('offline', '')
    const wrong = []
    if (/No notebook sessions/.test(found.notebooks) && /could not be read/.test(found.notebooks)) wrong.push('notebooks empty under the notice')
    if (found.workflowChips.length) wrong.push(`workflow chips ${found.workflowChips.join(', ')}`)
    if (!/Frankfurt compute did not answer/.test(found.jobs)) wrong.push(`system jobs say ${found.jobs.slice(0, 160)}`)
    if (!found.chips) wrong.push('no filter chips found')
    if (found.jobChips.length) wrong.push(`job chips ${found.jobChips.join(', ')}`)
    if (!/of an unknown number of system jobs/.test(found.jobs)) wrong.push('no partial count of system jobs')
    return !wrong.length || wrong.join('; ')
  })
  const tom = await signIn(browser, 'Tom Becker')
  sessions.push(tom)
  await check('with Marburg storage offline Tom reads the applets count in the plural', async () => {
    await control('offline', 'n2')
    await openMonitor(tom)
    const said = await tom.page.locator('#monitor-applets').innerText()
    await shot(tom, 'monitor-offline')
    await control('offline', '')
    const count = said.match(/\d+ of an unknown number of \w+/)?.[0] ?? ''
    return (/applets$/.test(count)) || `${count || said.slice(0, 200)}`
  })

  const state = await (await fetch(`${base}/__sim/state.json`)).json()
  step('Calls to the wrong node: 0', state.misdirected.length === 0, `${state.misdirected.length}`)
  const mine = state.missed.filter((entry) => /compute|tes|applets|automation|workflow|system/.test(JSON.stringify(entry)))
  step('no unanswered route of these pages', mine.length === 0, JSON.stringify(mine).slice(0, 300))
  for (const session of sessions) step(`no page error or server failure for ${session.person}`, !session.problems.length, session.problems.slice(0, 3).join(' | '))
} finally {
  await control('offline', '')
  await browser.close()
}

const failed = results.filter((entry) => !entry.ok)
console.log(`\n${results.length - failed.length} of ${results.length} steps passed`)
process.exit(failed.length ? 1 : 0)
