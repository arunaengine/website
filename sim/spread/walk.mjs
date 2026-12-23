// Walks the S3 buckets of a bucket against `npm run sim`: their list, a limit set, reached by an upload
// and removed, a next one that does not open, the group's Storage tab and the limits of new buckets.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/spread/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
await fetch(`${base}/__sim`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'action=reset' })
const world = await (await fetch(`${base}/__sim/state.json`)).json()
const bucket = world.buckets.find((entry) => entry.name === 'climate-models-raw')
const settings = (name) => `${base}/app/buckets/${name}/storage?group=${bucket.group}&tab=storage`

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  const problems = []
  const settle = watchRequests(page)
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type()) && !message.text().startsWith('Failed to load resource')) problems.push(message.text().slice(0, 240))
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => response.status() >= 500 && problems.push(`${response.status()} ${response.url().replace(base, '')}`))
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await settle()
  return { context, page, problems, settle }
}

/** One interaction; what it throws and every problem it caused fail the step. */
async function act(session, name, work) {
  const before = session.problems.length
  const detail = await work().then((value) => (value === false ? 'not as expected' : ''), (error) => String(error).split('\n')[0].slice(0, 240))
  const found = [detail, ...session.problems.slice(before)].filter(Boolean)
  step(name, !found.length, found.slice(0, 4).join(' | '))
}

/** The same screen in light and dark, for the check by eye. */
async function look(session, name) {
  if (!shots) return
  for (const theme of ['light', 'dark']) {
    await session.page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), theme === 'dark')
    await session.page.waitForTimeout(250)
    await session.page.screenshot({ path: resolve(shots, `${name}-${theme}.png`) })
  }
  await session.page.evaluate(() => document.documentElement.classList.remove('dark'))
}

const rowsOf = async (page) => (await page.getByTestId('store-row').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim())
const dialogOf = (page) => page.getByRole('dialog')
async function limit(session, files, size) {
  const { page } = session
  await page.getByRole('button', { name: /^(Set|Change) limit$/ }).click()
  await dialogOf(page).getByLabel('Files', { exact: true }).fill(files)
  if (size !== undefined) await dialogOf(page).getByLabel('Size', { exact: true }).fill(size)
}
async function save(session) {
  await dialogOf(session.page).getByRole('button', { name: 'Save' }).click()
  await dialogOf(session.page).waitFor({ state: 'detached' })
  await session.settle()
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
/** The settings of the bucket itself, one step after the other. */
async function bucketSteps() {
  const maria = await signIn(browser, 'Maria Keller')
  const { page } = maria
  await act(maria, 'lists the S3 buckets with the one for new files first', async () => {
    await page.goto(settings(bucket.name))
    await page.getByTestId('store-row').first().waitFor()
    await maria.settle()
    await look(maria, 'section')
    const rows = await rowsOf(page)
    return rows.length === 3 && /^aruna-climate-models-raw-3 New files 60 .*60%$/.test(rows[0]) && rows.slice(1).every((row) => row.endsWith('100%'))
  })
  await act(maria, 'says before saving that the next one opens, and opens it', async () => {
    await limit(maria, '50')
    await page.getByTestId('after-saving').filter({ hasText: 'new files go to a new S3 bucket' }).waitFor()
    await look(maria, 'dialog-new')
    await save(maria)
    return (await rowsOf(page))[0].startsWith('aruna-climate-models-raw-4 New files 0 ')
  })
  await act(maria, 'opens the next one when an upload fills the open one', async () => {
    await limit(maria, '1', '')
    await save(maria)
    await page.goto(`${base}/app/buckets/${bucket.name}?group=${bucket.group}`)
    await page.locator('input[type=file]').first().setInputFiles({ name: 'walk.txt', mimeType: 'text/plain', buffer: Buffer.from('one') })
    await page.getByText('walk.txt').first().waitFor()
    await maria.settle()
    await page.goto(settings(bucket.name))
    await page.getByTestId('store-row').filter({ hasText: 'raw-5' }).waitFor()
    return (await rowsOf(page))[0].startsWith('aruna-climate-models-raw-5 New files 0 ')
  })
  await act(maria, 'removes the limit and keeps every S3 bucket', async () => {
    await limit(maria, '', '')
    await page.getByTestId('after-saving').filter({ hasText: 'no new one opens' }).waitFor()
    await save(maria)
    await page.getByRole('button', { name: 'Set limit' }).waitFor()
    return (await rowsOf(page)).length === 5
  })
  await act(maria, 'counts the files again for the first limit', async () => {
    await limit(maria, '100')
    await dialogOf(page).getByText(/^0.files, 0.B$/).waitFor()
    await page.getByTestId('after-saving').filter({ hasText: 'New files stay here' }).waitFor()
    await save(maria)
    await page.getByRole('button', { name: 'Change limit' }).waitFor()
  })
  await act(maria, 'says why the next one did not open', async () => {
    const route = `**/data/buckets/${bucket.name}/storage/overflow`
    await page.route(route, async (call) => {
      const answer = await (await call.fetch()).json()
      await call.fulfill({ json: { ...answer, failure: { reason: 'No access to bucket `aruna-climate-models-raw-6`. Check that the key may use it.', at_ms: Date.now() - 300_000 } } })
    })
    await page.reload()
    await page.getByText('The next S3 bucket could not be opened').waitFor()
    await maria.settle()
    await look(maria, 'failure')
    await page.unroute(route)
  })
  await act(maria, 'says in the file list that several S3 buckets hold the files', async () => {
    await page.goto(`${base}/app/buckets/${bucket.name}?group=${bucket.group}`)
    await page.getByText('Stored in 5 S3 buckets').waitFor()
    await maria.settle()
    await look(maria, 'files')
  })
  await act(maria, 'names one storage location in the overview', async () => {
    await page.goto(`${settings(bucket.name).replace('tab=storage', 'tab=overview')}`)
    await page.getByRole('link', { name: '5 S3 buckets' }).waitFor()
    await maria.settle()
    return (await page.getByRole('heading', { name: 'Storage location' }).count()) === 1
  })
  await maria.context.close()
}

async function groupSteps() {
  const admin = await signIn(browser, 'Maria Keller')
  const { page } = admin
  await act(admin, 'shows one row in the group storage and lets each S3 bucket be edited', async () => {
    await page.goto(`${base}/app/groups/${bucket.group}?tab=storage`)
    const row = page.getByTestId('bucket-row').filter({ has: page.getByRole('link', { name: bucket.name, exact: true }) })
    await row.getByRole('link', { name: /^\d S3 buckets$/ }).waitFor()
    await admin.settle()
    await look(admin, 'group')
    if ((await row.count()) !== 1) return false
    await row.getByRole('button', { name: new RegExp(bucket.name) }).last().click()
    await page.getByRole('menuitem', { name: 'Settings and organize' }).click()
    await dialogOf(page).getByText('New uploads are named').waitFor()
    await admin.settle()
    await look(admin, 'edit')
    await dialogOf(page).getByRole('combobox', { name: 'S3 bucket' }).click()
    await page.getByRole('option', { name: 'aruna-climate-models-raw-2' }).click()
    await dialogOf(page).getByText('Look for new files').waitFor()
    await admin.settle()
    const named = await dialogOf(page).getByText('New uploads are named').count()
    await page.keyboard.press('Escape')
    return named === 0
  })
  await act(admin, 'gives new buckets a limit', async () => {
    await page.getByRole('button', { name: 'Change where new buckets are stored' }).click()
    await dialogOf(page).getByLabel('Files', { exact: true }).fill('250')
    await look(admin, 'new-buckets')
    await save(admin)
    const name = `walk-spread-${Date.now().toString(36)}`
    await page.goto(`${base}/app/buckets?group=${bucket.group}`)
    await page.getByRole('button', { name: /New bucket/ }).first().click()
    await page.getByPlaceholder('my-results').fill(name)
    await dialogOf(page).getByRole('button', { name: /Create bucket/ }).click()
    await page.waitForURL(new RegExp(`/app/buckets/${name}`))
    await page.goto(settings(name))
    await page.getByTestId('store-row').first().waitFor()
    await page.getByText(/^About 250.files or 50.GiB$/).waitFor()
    return (await rowsOf(page)).join() === `aruna-${name} New files 0 0 B 0%`
  })
  await admin.context.close()
}

async function memberSteps() {
  const lena = await signIn(browser, 'Lena Fischer')
  await act(lena, 'shows a member nothing of it', async () => {
    await lena.page.goto(settings(bucket.name))
    await lena.settle()
    return (await lena.page.getByTestId('bucket-stores').count()) === 0
  })
}

try {
  await Promise.all([bucketSteps(), groupSteps(), memberSteps()])
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
for (const entry of [...state.missed, ...state.misdirected]) step('asks only what the node serves', false, entry.path)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
