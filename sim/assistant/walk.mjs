// Walks the real assistant against `npm run sim` with the scripted example: read, approve, decline,
// an unknown request, then the switch on /__sim. Usage: node sim/assistant/walk.mjs <base> [shots]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const NOTE = 'This is a scripted example, not a language model.'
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
    step(name, false, String(error).split('\n')[0].slice(0, 240))
  }
}

async function shot(page, name) {
  if (shots) await page.screenshot({ path: resolve(shots, `${name}.png`), fullPage: true, animations: 'disabled' })
}

async function control(action) {
  const response = await fetch(`${base}/__sim`, { method: 'POST', body: `action=${action}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' })
  if (response.status !== 303) throw new Error(`the tool page answered ${response.status}`)
}

// A fresh example realm with the example assistant on, so the walk can run again on the same server.
await control('reset')
if (!(await (await fetch(`${base}/__sim/state.json`)).json()).scenario.scriptedAssistant) await control('assistant')

const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
const page = await context.newPage()
page.setDefaultTimeout(20_000)
page.on('console', (message) => {
  if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
})
page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
page.on('response', (response) => {
  if (response.status() === 501 || response.status() >= 502) problems.push(`${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`)
})

const reply = (text) => page.locator('.assistant-markdown').filter({ hasText: text }).last()
const composer = () => page.getByRole('textbox', { name: 'Message' })
async function ask(text) {
  await composer().fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

await check('sign in as a member', async () => {
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: /Lena Fischer/ }).click()
  await page.waitForURL(/\/app/)
})

await check('open the assistant', async () => {
  await page.goto(`${base}/app/assistant`)
  await composer().waitFor()
  await shot(page, '1-open')
})

await check('answer a reading question from the realm', async () => {
  await ask('What is in my group?')
  await reply('You are a member of').waitFor()
  const text = await page.locator('[data-list-card]').last().innerText()
  if (!(await page.getByText(NOTE).first().isVisible())) throw new Error('the scripted note is missing')
  const world = await (await fetch(`${base}/__sim/state.json`)).json()
  const named = world.buckets.filter((bucket) => text.includes(bucket.name)).length
  if (!named) throw new Error('no bucket of the realm is named')
  await shot(page, '2-reading')
  return `${named} buckets named`
})

let dataset = ''
await check('approve a change and see it in the portal', async () => {
  await ask('Create a dataset for my files')
  const approve = page.getByRole('button', { name: 'Approve' })
  await approve.waitFor()
  await shot(page, '3-approval')
  await approve.click()
  const done = reply('was created')
  await done.waitFor()
  await page.getByRole('link', { name: 'Open the dataset' }).last().waitFor()
  dataset = /The dataset ["“]([^"”]+)["”] was created/.exec(await done.innerText())?.[1] ?? ''
  if (!dataset) throw new Error('the reply names no dataset')
  await shot(page, '4-approved')
  await page.goto(`${base}/app/datasets`)
  await page.getByText(dataset).first().waitFor()
  await shot(page, '5-datasets')
  return dataset
})

await check('decline a change', async () => {
  await page.goto(`${base}/app/assistant`)
  await composer().waitFor()
  await ask('Create a dataset for my files')
  const decline = page.getByRole('button', { name: 'Decline' })
  await decline.waitFor()
  await decline.click()
  await reply('You declined the change').waitFor()
  await shot(page, '6-declined')
})

await check('answer an unknown request with the list', async () => {
  await ask('Write me a poem')
  await reply('answers only prepared requests').waitFor()
  await shot(page, '7-unknown')
})

await check('turn the example off on /__sim', async () => {
  await control('assistant')
  try {
    await page.goto(`${base}/app/assistant`)
    await page.getByText('No provider ready').waitFor()
    await shot(page, '8-off')
  } finally {
    await control('assistant')
  }
})

step('no console errors and no unanswered route', problems.length === 0, problems.slice(0, 8).join('; '))
await browser.close()
const failed = results.filter((entry) => !entry.ok).length
console.log(`${results.length - failed} of ${results.length} steps passed`)
process.exit(failed ? 1 : 0)
