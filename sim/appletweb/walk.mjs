// Walks whole web apps as applets in the real portal against `npm run sim` in headless Chrome: the
// starter app, a folder of one's own, folders that cannot be served, the assistant writing files, and
// a live app and a preview opened as a person opens them.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/appletweb/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const sim = (action) => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' })
await sim('reset')
let world = await (await fetch(`${base}/__sim/state.json`)).json()
if (!world.scenario.scriptedAssistant) await sim('assistant')
const plant = world.buckets.find((bucket) => bucket.name.startsWith('plant-genomics'))?.group

const results = []
function step(name, ok, detail = '') {
  results.push(ok)
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}
async function attempt(name, run) {
  try {
    await run()
  } catch (error) {
    step(name, false, String(error).split('\n')[0].slice(0, 220))
    await shot(`failed-${results.length}`)
  }
}

const folders = mkdtempSync(join(tmpdir(), 'aruna-web-'))
function folder(name, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(folders, name, path, '..'), { recursive: true })
    writeFileSync(join(folders, name, path), text)
  }
  return join(folders, name)
}

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
const page = await context.newPage()
const settle = watchRequests(page)
page.setDefaultTimeout(20_000)
const problems = []
page.on('pageerror', (error) => problems.push(String(error).slice(0, 240)))
page.on('response', (response) => response.status() >= 500 && problems.push(`${response.status()} ${response.url().replace(base, '')}`))
const shot = async (name) => shots && page.screenshot({ path: resolve(shots, `${name}.png`), fullPage: true })
const text = async (locator) => (await locator.first().innerText()).replace(/\s+/g, ' ')
const files = () => page.getByRole('list', { name: 'Files of the app' }).getByRole('listitem').allInnerTexts()
const frame = () => page.frameLocator('[data-builder-preview] iframe')

let sequenceTools = ''
async function openBuilder() {
  await page.goto(`${base}/app/compute/applets/new`)
  await settle()
}
async function saveAs(name) {
  await page.locator('[data-builder-continue]').click()
  await page.locator('[data-builder-continue]').click()
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name)
  await page.locator('[data-builder-save]').click()
  await page.waitForURL(/\/applets\/[0-9A-Z]{26}\?.*tab=source/)
  await settle()
}

try {
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: /Jonas Weber/ }).click()
  await page.waitForURL(/\/app/)
  await page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), plant)
  await settle()

  await attempt('the starter app', async () => {
    await openBuilder()
    step('a web app leads the types and is offered as chosen', (await page.getByRole('radio', { name: /^Web app/ }).getAttribute('aria-checked')) === 'true')
    await shot('1-type')
    await page.locator('[data-builder-continue]').click()
    step('its second part is its files', (await files()).length === 3 && (await page.locator('[data-builder-part="data"]').getAttribute('aria-label')) === 'Files', (await files()).join(' | '))
    step('the preview draws the starter app in a frame without scripts', (await frame().locator('h1').first().innerText()) === 'Count a sequence' && (await page.locator('[data-builder-preview] iframe').getAttribute('sandbox')) === 'allow-same-origin')
    await shot('2-starter')
    await saveAs('Sequence tools')
    sequenceTools = page.url()
    const source = await text(page.locator('main'))
    step('it opens at its source, with every file of the app', ['applet/index.html', 'applet/app.js', 'applet/style.css', 'applet/applet.json'].every((path) => source.includes(path)))
    await shot('3-source')
  })

  await attempt('a folder of one\'s own', async () => {
    await openBuilder()
    await page.locator('[data-builder-continue]').click()
    const input = page.locator('[data-builder-web] input[type=file]')
    await input.setInputFiles(folder('source', { 'index.html': '<div id="app"></div>', 'package.json': '{}' }))
    step('source that needs a build is refused with the folder to choose', (await text(page.getByRole('alert'))).includes('Choose the folder the build made'))
    await input.setInputFiles(folder('notes', { 'readme.md': 'Notes' }))
    step('a folder without a first page is refused', (await text(page.getByRole('alert'))).includes('index.html at its top'))
    step('a refused folder leaves the starter app', (await files()).length === 3)
    await input.setInputFiles(folder('site', { 'index.html': '<title>Leaf atlas</title><link rel="stylesheet" href="css/look.css"><h1>Leaf atlas</h1>', 'css/look.css': 'h1 { color: #335dc6 }', 'js/map.js': 'show()', '.git/HEAD': 'x' }))
    await page.getByRole('heading', { name: 'Your files' }).waitFor()
    step('the folder is taken with its subfolders and without hidden files', (await files()).length === 3 && (await files()).some((line) => line.startsWith('js/map.js')), (await files()).join(' | '))
    step('the preview draws its page with its own style', (await frame().locator('h1').evaluate((node) => getComputedStyle(node).color)) === 'rgb(51, 93, 198)')
    await shot('4-folder')
    await saveAs('Leaf atlas')
    step('the saved source holds the folder', (await text(page.locator('main'))).includes('applet/js/map.js'))
  })

  await attempt('a page that only scripts draw', async () => {
    await openBuilder()
    await page.locator('[data-builder-continue]').click()
    await page.locator('[data-builder-web] input[type=file]').setInputFiles(folder('spa', { 'index.html': '<div id="app"></div><script type="module" src="assets/main.js"></script>', 'assets/main.js': 'mount()' }))
    await page.locator('[data-builder-scripted]').waitFor()
    step('the page says where its preview is instead of showing an empty frame', (await page.locator('[data-builder-preview] iframe').count()) === 0)
    await page.locator('[data-builder-starter]').click()
    step('the starter app can be taken back', (await files()).length === 3)
  })

  await attempt('the assistant writes files', async () => {
    await page.locator('[data-builder-way="guided"]').click()
    await page.getByRole('button', { name: 'Send' }).click()
    const card = () => page.locator('[data-question]').last()
    const answer = async (question, name) => {
      await page.locator('[data-question]', { hasText: question }).last().waitFor()
      await card().getByRole('button', { name }).click()
    }
    await answer('What should people see?', /^Draw the GC content/)
    const approve = page.getByRole('button', { name: 'Approve', exact: true }).filter({ visible: true }).last()
    await approve.waitFor()
    const asked = (await page.locator('body').innerText()).replace(/\s+/g, ' ')
    step('the person sees each file before it is written', asked.includes('plot.js: new') && asked.includes('index.html: changed'))
    await shot('5-assistant')
    await approve.click()
    await frame().locator('#plot').waitFor()
    step('the preview shows the app the assistant wrote', (await frame().locator('h1').first().innerText()) === 'GC content along a sequence')
  })
  await attempt('a live app opens and works', async () => {
    // A person's browser: the simulation leads the addresses of applets to its own node there.
    const own = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: await context.storageState() })
    await own.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }))
    const person = await own.newPage()
    await person.goto(`${base}/app/compute?tab=applets`)
    const [app] = await Promise.all([own.waitForEvent('page'), person.getByRole('link', { name: 'Open Genome annotation in a new tab' }).click()])
    await app.waitForLoadState()
    await app.getByRole('link', { name: 'Result' }).click()
    await app.getByRole('heading', { name: 'Result' }).waitFor()
    step('Open shows the app with its pages', app.url().includes('/__sim/applets/edge/annotation.'), app.url())
    if (shots) await app.screenshot({ path: resolve(shots, '6-live.png') })

    await person.goto(sequenceTools.replace('tab=source', 'tab=versions'))
    const [preview] = await Promise.all([own.waitForEvent('page'), person.locator('[data-version-preview]').click()])
    await preview.getByRole('button', { name: /Continue/ }).click()
    await preview.locator('#sequence').fill('GGCC')
    await preview.getByRole('button', { name: 'Count' }).click()
    step('the preview of the saved starter app runs its script', (await preview.locator('#length').innerText()) === '4' && (await preview.locator('#gc').innerText()) === '100.0%')
    await own.close()
  })
  step('no page error and no server error', problems.length === 0, problems.join(' | '))
} catch (error) {
  step('the walk', false, String(error).split('\n')[0])
  await shot('failed')
} finally {
  await browser.close()
  rmSync(folders, { recursive: true })
}
const failed = results.filter((ok) => !ok).length
console.log(`${results.length - failed} of ${results.length} steps passed`)
process.exit(failed ? 1 : 0)
