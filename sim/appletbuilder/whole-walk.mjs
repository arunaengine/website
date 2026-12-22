// Walks an applet the builder made through its workspace on `npm run sim`: its files under applet/
// on the Source tab, a commit, a second version released from the proposed folder (never the top,
// where the Dataset's metadata files lie), the request, the approval and the live page.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/appletbuilder/whole-walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { choose as pick } from '../choose.mjs'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const sim = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams({ action, value }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
await sim('reset')
let world = await (await fetch(`${base}/__sim/state.json`)).json()
const plant = world.buckets.find((bucket) => bucket.name.startsWith('plant-genomics'))?.group

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })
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
  if (response.status() >= 500 && response.status() !== 501) problems.push(`${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`)
})

const shot = async (name) => shots && page.screenshot({ path: resolve(shots, `whole-${name}.png`), fullPage: true })
const text = async (locator) => ((await locator.count()) ? (await locator.first().innerText()).replace(/\s+/g, ' ') : '')
const dialog = () => page.getByRole('dialog')
const said = (words) => page.locator('[data-applet-said]', { hasText: words }).first().waitFor().then(() => true, () => false)
async function choose(label, option) {
  await page.getByRole('combobox', { name: label, exact: true }).click()
  await page.getByRole('option', { name: option }).first().click()
}
async function api(token, path) {
  const response = await fetch(`${base}/api/v1${path}`, { headers: { Authorization: token } })
  return response.json()
}
const served = async (id, version, path = '') => {
  const response = await fetch(`${base}/__sim/applets/${id}/versions/${version}/${path}`)
  return { status: response.status, body: await response.text() }
}

try {
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: /Jonas Weber/ }).click()
  await page.waitForURL(/\/app/)
  await page.evaluate((id) => window.localStorage.setItem('aruna.lastGroupId', id), plant)
  const seen = page.waitForRequest((request) => Boolean(request.headers().authorization))
  await page.goto(`${base}/app/compute?tab=catalog`)
  const token = (await seen).headers().authorization
  await settle()

  // Made by the builder, with a new Dataset for its files.
  await page.locator('[data-create="applet"]').click()
  await page.waitForURL(/\/app\/compute\/applets\/new$/)
  await settle()
  await page.getByRole('radio', { name: 'Chart' }).click()
  // The type of the applet has its own step before the data.
  await page.locator('[data-builder-continue]').click()
  await pick(page.locator('main'), page, 'Bucket', 'plant-genomics-raw')
  await choose('File', /metadata\/samples\.csv/)
  await page.locator('[data-builder-sample]').waitFor()
  for (let index = 0; index < 2; index++) await page.locator('[data-builder-continue]').click()
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Yield overview')
  await page.locator('[data-builder-save]').click()
  await page.waitForURL(/\/app\/compute\/applets\/[0-9A-Z]{26}\?node=/)
  await settle()
  const id = page.url().match(/applets\/([0-9A-Z]{26})/)[1]
  const workspace = (tab) => `${base}/app/compute/applets/${id}?node=${new URL(page.url()).searchParams.get('node')}&tab=${tab}`
  step('the builder makes the applet with a private version 1', (await api(token, `/applets/${id}`)).versions.length === 1)

  // Source: the files show under applet/, beside the Dataset's own file, and one line says so.
  await page.goto(workspace('source'))
  await settle()
  const files = await page.locator('[data-applet-file]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-applet-file')))
  step('Source lists the applet files under applet/ beside the Dataset metadata file', ['applet/index.html', 'applet/app.js', 'applet/style.css', 'applet/data.json', 'applet/applet.json', 'ro-crate-metadata.json'].every((path) => files.includes(path)), files.join(', '))
  const note = await text(page.locator('[data-applet-source-note]'))
  step('Source says once which folder is the applet\'s', note.includes("The applet's files are in applet/; its versions serve that folder."), note)
  await page.locator('[data-applet-file="applet/style.css"]').click()
  await page.locator('[data-applet-editor] .cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('h1{color:#0ea5a4}\n')
  await page.locator('[data-applet-source-commit]').click()
  await page.locator('[data-applet-commit-message]').fill('Color the title')
  await page.locator('[data-applet-commit-save]').click()
  await page.locator('[data-applet-source-commit]').waitFor({ state: 'detached' })
  await settle()
  await shot('source')
  const tree = await api(token, `/applets/${id}/source?contents=true`)
  const css = Buffer.from(tree.files.find((file) => file.path === 'applet/style.css').content, 'base64').toString()
  step('the commit lands on main', css.includes('h1{color:#0ea5a4}'))

  // Versions: the release proposes applet/, and refuses the top, which holds the metadata files.
  await page.goto(workspace('versions'))
  await settle()
  await page.locator('[data-versions-release]').click()
  const folder = page.locator('[data-release-folder]')
  await page.waitForFunction(() => document.querySelector('[data-release-folder]')?.value === 'applet').then(() => undefined, () => undefined)
  step('Release static files proposes the applet folder', (await folder.inputValue()) === 'applet', await folder.inputValue())
  await folder.fill('')
  await page.locator('[data-release-send]').click()
  await page.locator('[data-release-error]').waitFor()
  const refused = await text(page.locator('[data-release-error]'))
  step('the top is refused before anything is sent, and the folder to choose is named', refused === "A version made from this folder would serve the Dataset's metadata files, so it is not released. Choose the folder applet instead." && (await api(token, `/applets/${id}`)).versions.length === 1, refused)
  await shot('release-refused')
  await folder.fill('applet')
  await page.locator('[data-release-send]').click()
  step('version 2 is released from the applet folder', await said('Version 2 is a new private version.'))

  // The request for approval and the approval by a group admin.
  await page.locator('[data-versions-ask]').click()
  await dialog().getByRole('combobox', { name: 'Who can open it' }).click()
  await page.getByRole('option', { name: 'Anyone with the address' }).click()
  step('the request starts on version 2', (await text(dialog().getByRole('combobox', { name: 'Version' }))).includes('Version 2, private'))
  await dialog().locator('[data-request-send]').click()
  step('version 2 waits for approval', await said('Version 2 waits for approval.'))
  await page.goto(`${base}/app/groups/${plant}?tab=approvals`)
  await settle()
  await page.locator('tr[data-approval-row="Yield overview"]').getByRole('button', { name: 'Review' }).click()
  await dialog().locator('[data-version-changes]').waitFor()
  await settle()
  await shot('review')
  await dialog().getByRole('button', { name: 'Approve', exact: true }).click()
  await page.locator('[data-approvals-said]', { hasText: 'Approved Yield overview.' }).waitFor()
  const live = await api(token, `/applets/${id}`)
  step('Jonas approves it and version 2 is live', live.lifecycle === 'live' && live.live_version === 2, `${live.lifecycle}, ${live.live_version}`)

  // The live applet's stand-in serves its own files from applet/ and no metadata file.
  const top = await served(id, 2)
  const style = await served(id, 2, 'style.css')
  const crate = await served(id, 2, 'ro-crate-metadata.json')
  const aruna = await served(id, 2, 'aruna-metadata.json')
  step('the live version serves index.html with the applet\'s page', top.status === 200 && top.body.includes('<h1>Yield overview</h1>'))
  step('it serves the committed style and no metadata file', style.body.includes('h1{color:#0ea5a4}') && crate.status === 404 && aruna.status === 404, `${crate.status}, ${aruna.status}`)
} catch (error) {
  step('the whole way', false, String(error).split('\n')[0].slice(0, 240))
  await shot('failed')
} finally {
  await browser.close()
}
step('no errors on the way', !problems.length, problems.slice(0, 3).join('; '))
world = await (await fetch(`${base}/__sim/state.json`)).json()
console.log(`Calls to the wrong node: ${world.misdirected.length}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
process.exitCode = results.every((entry) => entry.ok) && !world.misdirected.length ? 0 : 1
