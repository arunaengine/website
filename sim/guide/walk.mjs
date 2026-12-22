// Walks "Build with the assistant" in the Workflow Studio against `npm run sim` with the scripted
// example assistant: the sentence, each question with its approval and the canvas after it, a
// declined change, a change of an earlier part, a reload, Save with the name asked last, and the
// entry without an assistant. The example assistant is turned on for the walk and left as found.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/guide/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { startExample } from '../choose.mjs'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const problems = []

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function check(name, run) {
  try {
    step(name, true, (await run()) ?? '')
  } catch (error) {
    await shot(`failed-${name.replace(/[^a-z]+/gi, '-').slice(0, 40)}`).catch(() => {})
    step(name, false, String(error.message ?? error).split('\n')[0].slice(0, 240))
  }
}

async function control(action) {
  const response = await fetch(`${base}/__sim`, { method: 'POST', body: `action=${action}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' })
  if (response.status !== 303) throw new Error(`the tool page answered ${response.status}`)
}
const scripted = async () => (await (await fetch(`${base}/__sim/state.json`)).json()).scenario.scriptedAssistant

const found = await scripted()
await control('reset')
if (!(await scripted())) await control('assistant')

const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } })
const page = await context.newPage()
page.setDefaultTimeout(20_000)
const idle = watchRequests(page)
page.on('console', (message) => {
  if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
})
page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
page.on('response', (response) => {
  if (response.status() === 501 || response.status() >= 502) problems.push(`${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`)
})

async function shot(name) {
  if (shots) await page.screenshot({ path: resolve(shots, `${name}.png`), fullPage: true, animations: 'disabled' })
}

const panel = () => page.getByRole('dialog', { name: 'Aruna assistant' })
const reply = (text) => panel().locator('.assistant-markdown').filter({ hasText: text }).last()
const composer = () => panel().getByRole('textbox', { name: 'Message' })
const canvas = (selector) => page.locator(selector).first().innerText()
const title = () => page.locator('h1').first().innerText()

async function send(text) {
  await composer().fill(text)
  await panel().getByRole('button', { name: 'Send' }).click()
}

const PARTS = '[data-trigger], [data-conditions], [data-stage], [data-step]'
const question = (text) => panel().locator('[data-question]', { hasText: text }).last()
const ENGINE = /set_workflow|add_workflow|remove_workflow|ask_question|"applied"/

/** Waits for the change card, checks the canvas did not change before the go and the card shows no tool name, then decides. */
async function decide(before, words, approve) {
  await panel().locator('li', { hasText: words }).first().waitFor()
  if (JSON.stringify(await page.locator(PARTS).allInnerTexts()) !== JSON.stringify(before)) throw new Error('the canvas changed before the go')
  if (ENGINE.test(await panel().innerText())) throw new Error('a tool name shows in the panel')
  await panel().getByRole('button', { name: approve ? 'Approve' : 'Abort' }).click()
  await idle()
}

/** Clicks a proposed answer of the open question and decides on the change it brings. */
async function pick(asked, answer, words, approve = true) {
  const card = question(asked)
  await card.getByRole('button', { name: answer, exact: true }).waitFor()
  const before = await page.locator(PARTS).allInnerTexts()
  await card.getByRole('button', { name: answer, exact: true }).click()
  await decide(before, words, approve)
}

/** Types an answer or a request and decides on the change it brings. */
async function type(text, words, approve = true) {
  const before = await page.locator(PARTS).allInnerTexts()
  await send(text)
  await decide(before, words, approve)
}

// Every request to the model, so the walk can see which tools it was offered.
const offered = []
page.on('request', (request) => {
  if (request.method() !== 'POST' || !/\/chat\/completions$/.test(new URL(request.url()).pathname)) return
  try {
    offered.push({ studio: page.url().includes('/compute/workflows/'), tools: (JSON.parse(request.postData() ?? '{}').tools ?? []).map((tool) => tool.function?.name ?? tool.name) })
  } catch {
    offered.push({ studio: false, tools: [] })
  }
})
const WRITES = ['automation_create', 'automation_update', 'automation_request_approval', 'automation_pause']

await check('sign in as a member', async () => {
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: /Lena Fischer/ }).click()
  await page.waitForURL(/\/app/)
  await idle()
})

await check('a new workflow offers Build with the assistant and a few starts', async () => {
  await page.goto(`${base}/app/compute/workflows/new`)
  await idle()
  await page.getByRole('button', { name: 'Build with the assistant' }).waitFor()
  await page.getByRole('button', { name: 'Examples' }).click()
  const starts = await page.locator('[data-start]').allInnerTexts()
  await shot('1-entry')
  await page.keyboard.press('Escape')
  if (!starts.includes('Check new reads every night')) throw new Error(`starts: ${starts.join(', ')}`)
  return starts.join(', ')
})

await check('a start opens the assistant with the sentence, and the first question comes with answers to click', async () => {
  await startExample(page, 'Check new reads every night')
  await composer().waitFor()
  const seeded = await composer().inputValue()
  if (seeded !== 'Check new reads every night') throw new Error(`the message box holds "${seeded}"`)
  await panel().getByRole('button', { name: 'Send' }).click()
  const card = question('When at night should it start?')
  await card.locator('[data-answer]').first().waitFor()
  await idle()
  await shot('2-first-question')
  const answers = await card.locator('[data-answer]').allInnerTexts()
  if (answers.join('|') !== 'Every day at 02:00|Every day at 23:00|Every day at 04:00') throw new Error(`answers: ${answers.join('|')}`)
  if ((await composer().getAttribute('placeholder')) !== 'Answer the assistant') throw new Error('the message box does not take the answer')
  if (ENGINE.test(await panel().innerText())) throw new Error('a tool name shows while the question waits')
  if (!(await canvas('[data-trigger]')).includes('Manual')) throw new Error('the trigger changed without a go')
})

await check('a clicked answer proposes the schedule under a plain title, and it stands on the canvas after the go', async () => {
  await pick('When at night should it start?', 'Every day at 02:00', 'Every day at 02:00')
  await question('Which check should run on the new reads?').locator('[data-answer]').first().waitFor()
  await shot('3-schedule')
  const trigger = await canvas('[data-trigger]')
  if (!trigger.includes('02:00')) throw new Error(`trigger card: ${trigger}`)
  if (!(await reply('Added: Every day at 02:00').count())) throw new Error('the reply does not name what was added')
  const answered = question('When at night should it start?')
  if (await answered.locator('[data-answer]').count()) throw new Error('an answered question still takes a click')
  if (!(await answered.innerText()).includes('Answer: Every day at 02:00')) throw new Error('the answered question does not show its answer')
})

await check('the quality check tool becomes a step', async () => {
  await pick('Which check should run on the new reads?', 'FastQC 0.12.1', 'Adds the tool FastQC')
  await question('On which days should it run?').locator('[data-answer]').first().waitFor()
  await shot('4-tool')
  if (!(await page.locator('[data-step]').count())) throw new Error('no tool step on the canvas')
})

await check('a declined change leaves the canvas as it was, and the question comes again', async () => {
  const before = await canvas('[data-conditions]')
  await pick('On which days should it run?', 'Monday to Friday', 'Monday to Friday', false)
  await reply('You declined the change, so nothing changed.').waitFor()
  await question('On which days should it run?').locator('[data-answer]').first().waitFor()
  await shot('5-declined')
  const after = await canvas('[data-conditions]')
  if (after !== before || after.includes('Monday to Friday')) throw new Error(`conditions: ${after}`)
  if ((await panel().locator('[data-question]', { hasText: 'On which days should it run?' }).count()) !== 2) throw new Error('the asked again question is not a new card')
})

await check('working days, the copy of the report and a limit, each after its go', async () => {
  await pick('On which days should it run?', 'Monday to Friday', 'Monday to Friday')
  const copy = question('Where should a copy of the report go?')
  await copy.locator('[data-answer]').first().waitFor()
  if (!(await canvas('[data-conditions]')).includes('Monday to Friday')) throw new Error('no working days on the canvas')
  const bucket = await copy.locator('[data-answer]').first().innerText()
  await pick('Where should a copy of the report go?', bucket, 'Copies *.html of its tools')
  await question('How many runs may go on at once?').locator('[data-answer]').first().waitFor()
  if (!(await page.locator('[data-stage]').count())) throw new Error('no copy step on the canvas')
  await pick('How many runs may go on at once?', 'One at a time', 'Runs at once')
  await question('What should it be called?').locator('[data-answer]').first().waitFor()
  await shot('6-limit')
  if (!(await canvas('[data-conditions]')).includes('one run at a time')) throw new Error('no limit on the canvas')
  return bucket
})

await check('the name is typed as a free answer and asked last, and nothing is saved', async () => {
  await type('Nightly read check', 'Named Nightly read check')
  await reply('The workflow is ready: Nightly read check. Nothing is saved yet.').waitFor()
  await shot('7-ready')
  if (!(await question('What should it be called?').innerText()).includes('Answer: Nightly read check')) throw new Error('the typed answer is not on the question')
  if ((await title()) !== 'Nightly read check') throw new Error(`title: ${await title()}`)
  if (!page.url().includes('/workflows/new')) throw new Error('the page left the new workflow')
})

await check('an earlier part changes and the later parts stay, as one undo step', async () => {
  await type('Change the schedule to 23:00', 'Every day at 23:00')
  await reply('Changed: Every day at 23:00').waitFor()
  await shot('8-changed')
  const parts = async () => ({ trigger: await canvas('[data-trigger]'), conditions: await canvas('[data-conditions]'), stages: await page.locator('[data-stage]').count(), steps: await page.locator('[data-step]').count() })
  const changed = await parts()
  if (!changed.trigger.includes('23:00') || !changed.conditions.includes('Monday to Friday') || !changed.stages || !changed.steps) throw new Error(JSON.stringify(changed))
  await page.getByRole('button', { name: 'Undo' }).click()
  const undone = await parts()
  if (!undone.trigger.includes('02:00') || !undone.conditions.includes('Monday to Friday') || undone.stages !== changed.stages) throw new Error(`after Undo: ${JSON.stringify(undone)}`)
  await page.getByRole('button', { name: 'Redo' }).click()
  if (!(await canvas('[data-trigger]')).includes('23:00')) throw new Error('Redo did not bring the change back')
})

await check('a removal is named before the go and is one undo step', async () => {
  await type('Remove the limit', 'Removes: One run at a time')
  await reply('Removed: One run at a time').waitFor()
  await shot('8b-removed')
  if ((await canvas('[data-conditions]')).includes('one run at a time')) throw new Error('the limit is still on the canvas')
  if (!(await canvas('[data-conditions]')).includes('Monday to Friday')) throw new Error('the working days went with it')
  await page.getByRole('button', { name: 'Undo' }).click()
  if (!(await canvas('[data-conditions]')).includes('one run at a time')) throw new Error('Undo did not bring the limit back')
})

await check('the model is offered no tool that writes an automation while the Studio is open', async () => {
  const studio = offered.filter((entry) => entry.studio)
  const leaked = studio.flatMap((entry) => entry.tools.filter((name) => WRITES.includes(name)))
  if (!studio.length || leaked.length) throw new Error(`${studio.length} requests, offered: ${[...new Set(leaked)].join(', ')}`)
  if (!studio.every((entry) => entry.tools.includes('automation_get') && entry.tools.includes('ask_question'))) throw new Error('a reading tool or the question tool is missing')
  return `${studio.length} requests`
})

await check('a reload keeps the parts, the conversation and the change lines of each applied change', async () => {
  // The Studio writes its draft a moment after the last change; the reload waits for it.
  await page.waitForFunction(() => Object.keys(sessionStorage).some((key) => key.startsWith('aruna.workflow.draft') && /"23:00"[\s\S]*one_at_a_time/.test(sessionStorage.getItem(key) ?? '')))
  await page.reload()
  await idle()
  await page.getByText('Your unsaved changes from this session are back.').waitFor()
  if (!(await canvas('[data-trigger]')).includes('23:00') || !(await page.locator('[data-stage]').count())) throw new Error('the parts are gone')
  await page.getByRole('button', { name: 'Build with the assistant' }).click()
  await reply('Changed: Every day at 23:00').waitFor()
  await idle()
  if (await composer().inputValue()) throw new Error('the message box was filled again')
  await panel().getByRole('button', { name: /changes, starting with trigger/ }).first().click()
  await panel().getByRole('button', { name: /^Trigger/ }).first().click()
  await panel().locator('li', { hasText: 'Every day at 02:00' }).first().waitFor()
  await shot('9-reloaded')
  if (ENGINE.test(await panel().innerText())) throw new Error('a tool name or raw input shows after the reload')
  if (!(await question('When at night should it start?').innerText()).includes('Answer: Every day at 02:00')) throw new Error('the answered question lost its answer')
})

let saved = null
await check('Save asks the name, filled, and saves the parts', async () => {
  await panel().getByRole('button', { name: 'Close the assistant' }).click()
  await page.getByRole('button', { name: /Save version/ }).click()
  const box = page.getByRole('dialog')
  const name = await box.getByLabel('Name').inputValue()
  if (name !== 'Nightly read check') throw new Error(`the name field holds "${name}"`)
  await shot('10-name')
  const answer = page.waitForResponse((response) => /\/compute\/automations\/save$/.test(new URL(response.url()).pathname) && response.request().method() === 'POST')
  await box.getByRole('button', { name: 'Save', exact: true }).click()
  const response = await answer
  saved = await response.json()
  await idle()
  await shot('11-saved')
  const spec = saved.automation?.spec
  const copy = spec?.stages?.find((stage) => stage.kind === 'copy')
  const facts = {
    status: response.status(),
    schedule: spec?.triggers?.[0]?.at,
    days: spec?.conditions?.items?.[0]?.days?.join(','),
    atOnce: spec?.scope?.limits?.max_active_firings,
    copy: copy?.dest_bucket,
    tools: spec?.stages?.some((stage) => stage.kind === 'run' && stage.workflow_id === saved.workflow?.workflow_id),
    name: saved.automation?.name,
  }
  if (facts.status !== 200 || facts.schedule !== '23:00' || facts.days !== 'mon,tue,wed,thu,fri' || facts.atOnce !== 1 || !facts.copy || !facts.tools || facts.name !== 'Nightly read check') throw new Error(JSON.stringify(facts))
  return JSON.stringify(facts)
})

await check('outside the Studio the node offers its automation tools as before', async () => {
  const before = offered.length
  await page.goto(`${base}/app/assistant`)
  await idle()
  await page.getByRole('textbox', { name: 'Message' }).fill('What is in my group?')
  await page.getByRole('button', { name: 'Send' }).click()
  await page.locator('.assistant-markdown').filter({ hasText: 'You are a member of' }).last().waitFor()
  const outside = offered.slice(before)
  if (!outside.length || !outside.every((entry) => !entry.studio && entry.tools.includes('automation_create'))) throw new Error(JSON.stringify(outside.map((entry) => entry.tools.filter((name) => name.startsWith('automation_')))))
})

await check('at 1280 by 800 the open panel covers nothing of the entry before the first message', async () => {
  const small = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const other = await small.newPage()
  const settled = watchRequests(other)
  other.setDefaultTimeout(20_000)
  try {
    await other.goto(`${base}/`)
    await other.getByRole('button', { name: /^Sign in$/ }).first().click()
    await other.getByRole('button', { name: /Realm account/ }).click()
    await other.waitForURL(/__sim\/idp\/authorize/)
    await other.getByRole('button', { name: /Lena Fischer/ }).click()
    await other.waitForURL(/\/app/)
    await other.goto(`${base}/app/compute/workflows/new`)
    await settled()
    await startExample(other, 'Check new reads every night')
    const box = await other.getByRole('dialog', { name: 'Aruna assistant' }).boundingBox()
    await settled()
    if (shots) await other.screenshot({ path: resolve(shots, '13-entry-1280.png'), animations: 'disabled' })
    const parts = await other.locator('[data-assistant-entry] button, [data-assistant-entry] a').evaluateAll((items) => items.map((item) => { const rect = item.getBoundingClientRect(); return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, text: item.textContent?.trim() } }))
    const covered = parts.filter((part) => box && part.right > box.x && part.x < box.x + box.width && part.bottom > box.y && part.y < box.y + box.height)
    if (!parts.length || covered.length) throw new Error(`covered: ${covered.map((part) => part.text).join(', ') || 'no entry'}`)
    return parts.map((part) => part.text).join(', ')
  } finally {
    await small.close()
  }
})

await check('without an assistant the entry says so and links to the settings', async () => {
  await control('assistant')
  try {
    await page.goto(`${base}/app/compute/workflows/new`)
    await idle()
    const line = page.locator('[data-assistant-entry]')
    await line.getByText('No AI provider is ready yet.').waitFor()
    await shot('12-no-assistant')
    if (await page.getByRole('button', { name: 'Build with the assistant' }).count()) throw new Error('the entry is still a button')
    await line.getByRole('link', { name: 'Open the assistant settings' }).click()
    await page.waitForURL(/settings\?tab=assistant/)
  } finally {
    if ((await scripted()) !== true) await control('assistant')
  }
})

await browser.close()
if ((await scripted()) !== found) await control('assistant')
step('no console errors and no unanswered route', problems.length === 0, problems.slice(0, 8).join('; '))
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const ours = state.missed.filter((entry) => /^\/(compute|system\/assistant)/.test(entry.path))
console.log(`501 answers of the routes of this part: ${ours.length}`)
for (const entry of ours) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
const failed = results.filter((entry) => !entry.ok).length
console.log(`${results.length - failed} of ${results.length} steps passed`)
process.exit(failed || ours.length || state.misdirected.length ? 1 : 0)
