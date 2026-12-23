// Walks the real portal as Paul Schneider, who only reads Plant genomics, against `npm run sim`: the
// changes the node refuses him are left out, what a reader may do stays, and members keep their actions.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/reader/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const control = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `action=${action}&value=${value}` })
for (const action of ['reset', 'clear']) await control(action)
const world = await (await fetch(`${base}/__sim/state.json`)).json()
const plant = world.buckets.find((bucket) => bucket.name === 'plant-genomics-raw')

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const problems = []
  const answers = []
  const session = { context, page, problems, answers, settle: watchRequests(page) }
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    const method = response.request().method()
    answers.push(`${response.status()} ${method} ${new URL(response.url()).pathname}`)
    if (response.status() >= 500) problems.push(`${response.status()} ${method} ${response.url().replace(base, '')}`)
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

/** Runs one check; a timeout or a problem it caused fails the step instead of the walk. */
async function act(session, label, name, work) {
  const before = session.problems.length
  const ok = await work().then((value) => value !== false, (error) => (session.problems.push(String(error).split('\n')[0].slice(0, 240)), false))
  await session.settle()
  if (shots) await session.page.screenshot({ path: resolve(shots, `${label}-${name.replace(/[^a-z0-9]+/gi, '-')}.png`), fullPage: true })
  const found = session.problems.slice(before)
  step(`${label} ${name}`, ok && found.length === 0, found.slice(0, 6).join(' | '))
}

async function open(session, path) {
  await session.page.goto(`${base}${path}`)
  await session.settle()
  // On a busy machine a page can still load its code after its last request.
  await session.page.locator('main').getByText('Loading', { exact: true }).first().waitFor({ state: 'hidden' })
  await session.settle()
}

const main = (session) => session.page.locator('main')
const seen = async (locator) => locator.first().waitFor().then(() => true, () => false)
// Absent once the page settled: an action that would show did so before the last answer.
const absent = async (locator) => (await locator.count()) === 0
const button = (session, name) => main(session).getByRole('button', { name, exact: true })

/** Every one of `shown` is offered and none of `hidden`, as buttons or links of the page. */
async function offers(session, shown, hidden) {
  for (const name of shown) if (!(await seen(main(session).getByRole('button', { name }).or(main(session).getByRole('link', { name }))))) return false
  for (const name of hidden) if (!(await absent(main(session).getByRole('button', { name }).or(main(session).getByRole('link', { name }))))) return false
  return true
}

async function datasetLink(session) {
  await open(session, '/app/datasets')
  return main(session).getByRole('link', { name: 'Greenhouse batch 3 notes' }).first().getAttribute('href')
}

async function asReader(session) {
  const label = 'reader'
  const { page } = session
  const dataset = await datasetLink(session)
  await act(session, label, 'reads a dataset without Edit or Change, with the Git commands to clone', async () => {
    await open(session, dataset)
    if (!(await offers(session, ['Watch', /^More/], [/^Edit( dataset)?$/, /^Change$/]))) return false
    await page.locator('summary', { hasText: 'Git repository' }).click()
    if (!(await seen(main(session).getByRole('button', { name: /^Copy the Git commands$/ })))) return false
    const git = await main(session).locator('pre, code').allInnerTexts()
    return git.some((text) => text.includes('git clone')) && !git.some((text) => text.includes('git push'))
  })
  await act(session, label, 'opens the dataset editor by its address without Save', async () => {
    await open(session, `${dataset}/edit`)
    return (await seen(main(session).getByText('You may only read datasets of Plant genomics.'))) && (await absent(page.getByRole('button', { name: /Save changes|Create dataset/ })))
  })
  await act(session, label, 'reads a bucket with Mount as folder and Share bucket, without Upload, New folder and Settings', async () => {
    await open(session, `/app/buckets/${plant.name}?group=${plant.group}`)
    return offers(session, [/^More for this bucket$/, /^Share bucket$/, /^Watch$/], [/^Upload$/, /^New folder$/, /^Bucket settings$/, /^New bucket$/])
  })
  await act(session, label, 'gets a file menu without Rename, Move, Copy, Delete', async () => {
    await main(session).getByRole('button', { name: 'Actions for README.txt' }).click()
    const items = (await page.getByRole('menuitem').allInnerTexts()).map((text) => text.trim())
    await page.keyboard.press('Escape')
    return items.includes('Preview') && items.includes('Share') && !items.some((text) => /^(Rename|Move to|Copy to|Delete|Delete permanently…)$/.test(text))
  })
  await act(session, label, 'opens the preview of a file', async () => {
    await main(session).getByRole('row', { name: /README\.txt/ }).getByRole('button', { name: 'Preview' }).click()
    return seen(page.getByRole('dialog').getByText(/README\.txt/))
  })
  await page.keyboard.press('Escape')
  await act(session, label, 'makes a read share of the bucket', async () => {
    await main(session).getByRole('button', { name: /^Share bucket$/ }).click()
    const dialog = page.getByRole('dialog')
    const before = session.answers.length
    await dialog.getByRole('button', { name: /^Create link$/ }).click()
    await session.settle()
    return session.answers.slice(before).some((answer) => /^201 POST .*\/api\/v1\/shares$/.test(answer))
  })
  await page.keyboard.press('Escape')
  await act(session, label, 'opens Mount as folder', async () => {
    await main(session).getByRole('button', { name: /^More for this bucket$/ }).click()
    await page.getByRole('menuitem', { name: /^Mount as folder$/ }).click()
    return seen(page.getByRole('dialog', { name: /Mount as folder/ }))
  })
  await page.keyboard.press('Escape')
  await act(session, label, 'opens the bucket settings by their address read only, without Delete bucket and Add', async () => {
    await open(session, `/app/buckets/${plant.name}/storage?group=${plant.group}`)
    if (!(await seen(main(session).getByText('You may only read the buckets of Plant genomics.')))) return false
    if (!(await absent(page.getByText('Delete bucket')))) return false
    await page.getByRole('tab', { name: 'Sources and transfers' }).click()
    await session.settle()
    return absent(main(session).getByRole('button', { name: /^Add\b/ }))
  })
  await act(session, label, 'finds no New bucket in Data', async () => {
    await open(session, '/app/buckets')
    return offers(session, [], [/^New bucket$/])
  })
  await act(session, label, 'finds no New dataset or Import in Datasets', async () => {
    await open(session, '/app/datasets')
    return offers(session, [/^More actions$/], [/^New dataset$/, /^Import$/])
  })
  await act(session, label, 'reads a group profile without Edit, Make public, Delete or New profile', async () => {
    await open(session, '/app/profiles')
    await main(session).getByRole('button', { name: /^Plant field study/ }).first().click()
    await session.settle()
    return offers(session, [/^Download$/, /^Set default$/], [/^Edit$/, /^Make public$/, /^Delete$/, /^New profile$/])
  })
  await act(session, label, 'finds no New menu in Compute and no New notebook', async () => {
    await open(session, '/app/compute?tab=catalog')
    if (!(await offers(session, [], [/^Create notebook/]))) return false
    await open(session, '/app/compute?tab=catalog&kind=notebook')
    return offers(session, [/^More for the Catalog$/], [/^Create notebook/])
  })
  await act(session, label, 'opens a notebook read only', async () => {
    await open(session, `/app/notebooks/${plant.name}/notebooks/expression-check.ipynb?group=${plant.group}`)
    return (await seen(main(session).getByText('You may only read notebooks of Plant genomics.'))) && offers(session, [], [/^Save$/, /^Add cell$/, /^Start kernel$/, /^Delete the cell$/])
  })
  await act(session, label, 'plans a run without being offered to start it', async () => {
    await open(session, '/app/compute?tab=workflows')
    const links = [...new Set(await main(session).locator('a[href*="/compute/workflows/"]').evaluateAll((all) => all.map((link) => link.getAttribute('href'))))].filter((href) => !href.endsWith('/run'))
    let read = false
    for (const href of links) {
      await page.goto(`${base}${href}/run`)
      // A workflow without required values is planned at once; the others ask for values first.
      const planned = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/compute/workflow-runs/plan')).then((response) => response.status() === 200, () => false)
      const waits = main(session).getByText('Fill in the required values to see where the run would go.').waitFor().then(() => false, () => false)
      const ready = await Promise.race([planned, waits])
      await session.settle()
      read = (await seen(main(session).getByText(/You may read this workflow but not start runs/))) && (await absent(main(session).getByRole('button', { name: /^Run$/ }))) && (await absent(page.getByText('Ready to start')))
      if (ready || !read) return read
    }
    return read
  })
  await act(session, label, 'sees the group with the role Viewer and the tabs a viewer may read', async () => {
    await open(session, `/app/groups/${plant.group}`)
    const words = (all) => all.map((text) => text.replace(/\s*\d+$/, '').trim())
    const daily = words(await main(session).getByRole('tab').allInnerTexts())
    await main(session).getByRole('button', { name: /^More$/ }).click()
    const tabs = [...daily, ...words(await page.getByRole('menuitem').allInnerTexts())]
    await page.keyboard.press('Escape')
    const header = await page.locator('header, main').first().innerText()
    return header.includes('Viewer') && ['Overview', 'Members', 'Roles', 'Data sources', 'Approvals', 'Features', 'Plugins'].every((name) => tabs.includes(name)) && !tabs.includes('Audit trail')
  })
  await act(session, label, 'gets only New group from Add', async () => {
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    const items = (await page.getByRole('menuitem').allInnerTexts()).map((text) => text.trim())
    await page.keyboard.press('Escape')
    return items.length === 1 && items[0] === 'New group'
  })
}

async function asWriter(session, label) {
  const { page } = session
  const dataset = await datasetLink(session)
  await act(session, label, 'keeps Edit on a dataset and the Git commands to push', async () => {
    await open(session, dataset)
    if (!(await offers(session, [/^Edit$/], []))) return false
    await page.locator('summary', { hasText: 'Git repository' }).click()
    return (await main(session).locator('pre, code').allInnerTexts()).some((text) => text.includes('git push'))
  })
  await act(session, label, 'keeps Upload, New folder, Bucket settings and New bucket', async () => {
    await open(session, `/app/buckets/${plant.name}?group=${plant.group}`)
    return offers(session, [/^Upload$/, /^New folder$/, /^Bucket settings$/, /^New bucket$/, /^More for this bucket$/], [])
  })
  await act(session, label, 'keeps Rename, Copy to and Delete in a file menu', async () => {
    await main(session).getByRole('button', { name: 'Actions for README.txt' }).click()
    const items = (await page.getByRole('menuitem').allInnerTexts()).map((text) => text.trim())
    await page.keyboard.press('Escape')
    return ['Rename', 'Copy to', 'Move to', 'Delete'].every((name) => items.includes(name))
  })
  await act(session, label, 'keeps New dataset, Import and New profile', async () => {
    await open(session, '/app/datasets')
    if (!(await offers(session, [/^New dataset$/, /^Import$/], []))) return false
    await open(session, '/app/profiles')
    return offers(session, [/^New profile$/], [])
  })
  await act(session, label, 'keeps the New menu of Compute and New notebook', async () => {
    await open(session, '/app/compute?tab=catalog&kind=notebook')
    return offers(session, [/^Create notebook/], [])
  })
  await act(session, label, 'keeps a notebook editable', async () => {
    await open(session, `/app/notebooks/${plant.name}/notebooks/expression-check.ipynb?group=${plant.group}`)
    return (await offers(session, [/^Save$/, /^Add cell$/], [])) && absent(main(session).getByText(/You may only read notebooks/))
  })
  await act(session, label, `sees the group as ${label === 'member' ? 'Member' : 'Admin'}`, async () => {
    await open(session, `/app/groups/${plant.group}`)
    const header = await page.locator('header, main').first().innerText()
    return header.includes(label === 'member' ? 'Member' : 'Admin') && !header.includes('Viewer')
  })
  await act(session, label, 'keeps Upload files, New bucket and New dataset in Add', async () => {
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    const items = (await page.getByRole('menuitem').allInnerTexts()).map((text) => text.trim())
    await page.keyboard.press('Escape')
    return ['Upload files', 'New bucket', 'New dataset', 'New group'].every((name) => items.includes(name))
  })
}

// A workflow run lives on one node; an address without ?node= still finds it, for any person.
let runId = ''
async function runWithoutNode(session, label) {
  const { page } = session
  await act(session, label, 'opens a workflow run by an address without its node', async () => {
    if (!runId) {
      await open(session, '/app/compute?tab=monitor')
      await main(session).getByRole('button', { name: 'RNA-seq counts', exact: true }).first().click()
      await page.waitForURL(/\/compute\/workflow-runs\/[^?]+\?node=/)
      runId = new URL(page.url()).pathname.split('/').pop()
    }
    await open(session, `/app/compute/workflow-runs/${runId}`)
    await page.waitForURL(/\?node=/)
    await session.settle()
    return (await seen(main(session).getByRole('tab', { name: 'Tasks' }))) && (await absent(page.getByText('Not found')))
  })
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  const reader = await signIn(browser, 'Paul Schneider')
  await asReader(reader)
  await runWithoutNode(reader, 'reader')
  await reader.context.close()
  for (const [person, label] of [['Lena Fischer', 'member'], ['Jonas Weber', 'group-admin']]) {
    const writer = await signIn(browser, person)
    await asWriter(writer, label)
    if (label === 'member') await runWithoutNode(writer, label)
    await writer.context.close()
  }
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
console.log(`501 answers: ${state.missed.length} distinct calls`)
for (const entry of state.missed) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected.slice(0, 20)) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
