// Walks the Data, bucket settings, group, Settings and Status pages against `npm run sim`.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/data/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { choose } from '../choose.mjs'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
// A 501 of these areas fails the walk; other areas are another builder's and are only listed.
const AREAS = new Set(['data', 'account', 'groups', 'realm', 'notifications'])
const results = []
for (const action of ['reset', 'clear']) await fetch(`${base}/__sim`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `action=${action}` })
const world = await (await fetch(`${base}/__sim/state.json`)).json()
const patterns = world.table.map((route) => {
  const [method, path] = route.key.split(' ')
  return { method, area: route.area, pattern: new RegExp(`^${path.replace(/\{\w+\}/g, '[^/]+')}$`) }
})

function areaOf(method, url) {
  const path = new URL(url).pathname.replace(/^(\/__sim\/nodes\/n\d+)?\/api\/v1/, '')
  return patterns.find((entry) => entry.method === method && entry.pattern.test(path))?.area ?? 'not in the table'
}

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, acceptDownloads: true })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const problems = []
  const session = { context, page, problems, token: '', settle: watchRequests(page), cdp: await context.newCDPSession(page) }
  page.on('request', (request) => {
    const header = request.headers().authorization
    if (header?.startsWith('Bearer ') && request.url().includes('/api/v1/')) session.token = header.slice(7)
  })
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    const method = response.request().method()
    if (response.status() === 501 && !AREAS.has(areaOf(method, response.url()))) return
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

async function look(session, label, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${label}-${name}.png`), fullPage: true })
}

async function visit(session, path, label, name) {
  const before = session.problems.length
  await session.page.goto(`${base}${path}`)
  await session.settle()
  // A person pauses between pages and the browser frees the old ones then. Hundreds of loads in a row
  // without that pause grow the tab past a gigabyte, until Chrome moves it to a new process mid-load.
  await session.cdp.send('HeapProfiler.collectGarbage')
  await look(session, label, name)
  const found = session.problems.slice(before)
  step(`${label} opens ${name}`, found.length === 0, found.slice(0, 6).join(' | '))
}

/** Runs one interaction; a timeout or a problem it caused fails the step instead of the walk. */
async function act(session, label, name, work) {
  const before = session.problems.length
  const ok = await work().then((value) => value !== false, (error) => (session.problems.push(String(error).split('\n')[0].slice(0, 240)), false))
  await look(session, label, name)
  const found = session.problems.slice(before)
  step(`${label} ${name}`, ok && found.length === 0, found.slice(0, 6).join(' | '))
}

const realmNodes = (await (await fetch(`${base}/api/v1/system/realm`)).json()).nodes
const nodeIds = Object.fromEntries(realmNodes.map((node, index) => [`n${index + 1}`, node.node_id]))
const nodeNames = Object.fromEntries(realmNodes.map((node, index) => [`n${index + 1}`, node.display_name]))
const groupsOf = (prefix) => world.buckets.filter((bucket) => bucket.name.startsWith(prefix))
const plant = groupsOf('plant-genomics-')
const soil = groupsOf('soil-microbiome-')
const climate = groupsOf('climate-models-')
// Each kind of bucket the example realm holds, in the order the model gives them their settings.
const KINDS = [
  ['encrypted', plant[0]], ['compressed', plant[1]], ['database', plant[2]], ['synced', plant[3]], ['sync-failed', plant[4]],
  ['own-storage', soil[0]], ['distributed', soil[1]], ['waiting-for-key', soil[2]], ['staged', climate[0]], ['plain', climate[1]],
].filter(([, bucket]) => bucket)
const TABS = ['overview', 'nodes', 'storage', 'access', 'encryption', 'transfers']
const SETTINGS = ['profile', 'access', 'devices', 'links', 'assistant', 'keys', 'appearance']
const GROUP_TABS = ['stats', 'members', 'roles', 'sources', 'storage', 'policies', 'audit']
const ROLES = [['Lena Fischer', 'member'], ['Jonas Weber', 'group-admin'], ['Maria Keller', 'realm-admin']]

function member(person, bucket) {
  const name = person.split(' ')[0]
  if (name === 'Lena') return bucket.group === plant[0]?.group || bucket.group === climate[0]?.group
  if (name === 'Jonas') return bucket.group === plant[0]?.group || bucket.group === soil[0]?.group
  return bucket.group !== plant[0]?.group
}

async function createBucket(session, label, group) {
  const { page } = session
  const name = `walk-${label}-${Date.now().toString(36)}`
  await page.goto(`${base}/app/buckets?group=${group}`)
  await session.settle()
  await page.getByRole('button', { name: /New bucket/ }).first().click()
  await page.getByPlaceholder('my-results').fill(name)
  await page.getByRole('dialog').getByRole('button', { name: /Create bucket/ }).click()
  await page.waitForURL(new RegExp(`/app/buckets/${name}`))
  await session.settle()
  return (await (await fetch(`${base}/__sim/state.json`)).json()).buckets.some((bucket) => bucket.name === name)
}

async function createSync(session, source, target) {
  const { page } = session
  await page.goto(`${base}/app/buckets/${source.name}/storage?node=${nodeIds[source.node]}&group=${source.group}&tab=transfers`)
  await session.settle()
  // The top bar has its own Add menu; the transfers tab's one comes last.
  await page.getByRole('button', { name: /^Add$/ }).last().click()
  await page.getByRole('menuitem', { name: /Sync between nodes/ }).click()
  const dialog = page.getByRole('dialog')
  // A bucket of another node is followed from the connected node, which then is the fixed target.
  const node = dialog.getByRole('combobox', { name: 'Target node' })
  if (await node.count()) {
    await node.click()
    await page.getByRole('option', { name: new RegExp(nodeNames[target.node]) }).first().click()
  }
  await dialog.getByPlaceholder('bucket-name').fill(target.name)
  // Escape would close the dialog, so a click on its title folds the suggestions away.
  await dialog.getByRole('heading').first().click()
  await dialog.getByRole('button', { name: /Sync now|Create sync/ }).click()
  await session.settle()
  const listed = await fetch(`${base}${source.node === 'n1' ? '' : `/__sim/nodes/${source.node}`}/api/v1/data/sync/relationships?bucket=${source.name}&direction=out`, { headers: { Authorization: `Bearer ${session.token}` } })
  return (await listed.json()).outgoing.some((sync) => sync.target.endsWith(`s3/${target.name}`))
}

async function exportCrate(session) {
  const { page } = session
  const list = await (await fetch(`${base}/api/v1/metadata?limit=50`, { headers: { Authorization: `Bearer ${session.token}` } })).json()
  // A Profile imports only under profiles/, so the walk carries an ordinary dataset across.
  const id = list.documents.find((entry) => !entry.document_path.startsWith('profiles/')).document_id
  await page.goto(`${base}/app/datasets/${id}`)
  await session.settle()
  const [provenance] = await Promise.all([page.waitForEvent('download'), (async () => {
    await page.locator('main').getByRole('button', { name: /^More/ }).first().click()
    await page.getByRole('menuitem', { name: /^Dataset with provenance/ }).click()
  })()])
  if (!(await provenance.suggestedFilename()).endsWith('.zip')) return false
  await page.getByRole('button', { name: /^More$/ }).first().click()
  await page.getByRole('menuitem', { name: /Dataset ZIP/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Start export/ }).click()
  const ready = page.getByRole('dialog').getByRole('button', { name: /Download archive/ })
  await ready.waitFor({ timeout: 20_000 })
  const [download] = await Promise.all([page.waitForEvent('download'), ready.click()])
  const chunks = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk)
  const bytes = Buffer.concat(chunks)
  session.archive = bytes
  return bytes.subarray(0, 2).toString('hex') === '504b'
}

async function importCrate(session, bucket, groupName) {
  const { page } = session
  await page.goto(`${base}/app/datasets`)
  await session.settle()
  // The import takes the group of the top bar; the dialog says which.
  await page.getByRole('button', { name: 'Switch group or realm' }).click()
  await page.getByRole('menuitem', { name: new RegExp(groupName) }).click()
  await page.getByRole('button', { name: /^Import$/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('RO-Crate archive', { exact: true }).click()
  await dialog.locator('input[type=file]').setInputFiles({ name: 'walk-export.zip', mimeType: 'application/zip', buffer: session.archive })
  await dialog.locator('p:visible', { hasText: `Group${groupName}` }).first().waitFor()
  // The bucket used last may stand there already.
  const change = dialog.getByRole('group', { name: 'Target bucket' }).getByRole('button', { name: 'Change' })
  await session.settle()
  if (await change.isVisible()) await change.click()
  await choose(dialog, page, 'Target bucket', bucket.name)
  await dialog.getByRole('textbox', { name: 'Bucket folder' }).fill('imported/')
  await dialog.locator('input[placeholder="datasets/my-dataset"]:visible').fill(`datasets/walk-import-${Date.now().toString(36)}`)
  await dialog.getByRole('button', { name: /Import/ }).click()
  await dialog.getByRole('link', { name: /Open dataset/ }).waitFor({ timeout: 20_000 })
  return true
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  for (const [person, label] of ROLES) {
    const session = await signIn(browser, person)
    step(`${label} signs in`, session.page.url().includes('/app'))
    await visit(session, '/app/buckets', label, 'data')
    await visit(session, '/app/status', label, 'status')
    for (const tab of SETTINGS) await visit(session, `/app/settings?tab=${tab}`, label, `settings-${tab}`)
    await visit(session, '/app/groups', label, 'groups')
    for (const group of [...new Set(world.buckets.map((bucket) => bucket.group))].slice(0, 4)) {
      const kind = world.buckets.find((bucket) => bucket.group === group).name.split('-').slice(0, -1).join('-')
      if (!member(person, { group })) continue
      for (const tab of GROUP_TABS) await visit(session, `/app/groups/${group}?tab=${tab}`, label, `group-${kind}-${tab}`)
    }
    for (const [kind, bucket] of KINDS) {
      if (!member(person, bucket)) continue
      const query = `node=${nodeIds[bucket.node]}&group=${bucket.group}`
      await visit(session, `/app/buckets/${bucket.name}?${query}`, label, `bucket-${kind}`)
      for (const tab of TABS) await visit(session, `/app/buckets/${bucket.name}/storage?${query}&tab=${tab}`, label, `bucket-${kind}-${tab}`)
    }
    if (label === 'group-admin') {
      await act(session, label, 'creates a bucket', () => createBucket(session, label, plant[0].group))
      await act(session, label, 'creates a sync', () => createSync(session, plant[1], plant[0]))
    }
    if (label === 'member') {
      await act(session, label, 'exports a dataset as an RO-Crate', () => exportCrate(session))
      if (session.archive) await act(session, label, 'imports the RO-Crate', () => importCrate(session, plant.find((bucket) => bucket.node === 'n1') ?? plant[0], 'Plant genomics'))
    }
    await session.context.close()
  }
} finally {
  await browser.close()
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
console.log(`501 answers: ${state.missed.length} distinct calls`)
for (const entry of state.missed) console.log(`  ${entry.count}x ${entry.method} ${entry.path}, ${entry.key ? areaOf(entry.method, `${base}/api/v1${entry.path}`) : 'not in the route table'}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected.slice(0, 20)) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
