// Walks "Mount as folder", the file server lists of Settings, Access, the keys and sign-ins of every node and
// the retained writes of a bucket against `npm run sim`. No secret the node hands out is ever printed.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/mounts/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { webcrypto } from 'node:crypto'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
// A 501 of these areas fails the walk; other areas are another builder's and are only listed.
const AREAS = new Set(['data', 'account', 'realm'])
const results = []
const control = (action, value = '') => fetch(`${base}/__sim`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `action=${action}&value=${value}` })
for (const action of ['reset', 'clear']) await control(action)
const world = await (await fetch(`${base}/__sim/state.json`)).json()
const patterns = world.table.map((route) => {
  const [method, path] = route.key.split(' ')
  return { method, area: route.area, pattern: new RegExp(`^${path.replace(/\{\w+\}/g, '[^/]+')}$`) }
})
const realmNodes = (await (await fetch(`${base}/api/v1/system/realm`)).json()).nodes
const nodeIds = Object.fromEntries(realmNodes.map((node, index) => [`n${index + 1}`, node.node_id]))

function areaOf(method, url) {
  const path = new URL(url).pathname.replace(/^(\/__sim\/nodes\/n\d+)?\/api\/v1/, '')
  return patterns.find((entry) => entry.method === method && entry.pattern.test(path))?.area ?? 'not in the table'
}

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36' })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const problems = []
  const calls = []
  const session = { context, page, problems, calls, settle: watchRequests(page) }
  page.on('request', (request) => calls.push(`${request.method()} ${request.url().replace(base, '')}`))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    const method = response.request().method()
    if (response.status() === 501 && !AREAS.has(areaOf(method, response.url()))) return
    // A node taken offline on purpose drops its answers; the screens must name it, not fail.
    if (response.status() >= 500 && response.status() !== 503) problems.push(`${response.status()} ${method} ${response.url().replace(base, '')}`)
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

/** Runs one interaction; a timeout or a problem it caused fails the step instead of the walk. */
async function act(session, label, name, work) {
  const before = session.problems.length
  const ok = await work().then((value) => value !== false, (error) => (session.problems.push(String(error).split('\n')[0].slice(0, 240)), false))
  await session.settle()
  await look(session, label, name.replace(/[^a-z0-9]+/gi, '-'))
  const found = session.problems.slice(before)
  step(`${label} ${name}`, ok && found.length === 0, found.slice(0, 6).join(' | '))
}

const seen = async (locator) => locator.first().waitFor().then(() => true, () => false)
const dialog = (session, name) => session.page.getByRole('dialog', { name })

async function openBucket(session, bucket) {
  await session.page.goto(`${base}/app/buckets/${bucket.name}?node=${nodeIds[bucket.node]}&group=${bucket.group}`)
  await session.settle()
}

async function openMount(session, bucket) {
  await openBucket(session, bucket)
  await session.page.getByRole('button', { name: 'More for this bucket' }).click()
  await session.page.getByRole('menuitem', { name: 'Mount as folder' }).click()
  await session.settle()
  return dialog(session, /Mount as folder/)
}

/** A key of the bucket's node made from the dialog, by its access key id; its secret shows once and is not printed here. */
async function createKey(session, name) {
  await session.page.getByRole('button', { name: /^New key$/ }).first().click()
  const made = dialog(session, /New key/)
  await made.getByLabel('Key name').fill(name)
  const answer = session.page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/access/credentials'))
  await made.getByRole('button', { name: /^Create key$/ }).click()
  const { access_key_id: id } = await (await answer).json()
  await made.waitFor({ state: 'detached' })
  await session.settle()
  return id
}

/** An Ed25519 key of a pretend computer, signed over the enrollment text the dialog shows. */
async function computerKey(text) {
  const user = /aruna-nfs-host-enroll-v1:([^:]+@[^:]+):%s/.exec(text)?.[1]
  if (!user) throw new Error('The enrollment text names no user')
  const pair = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const spki = new Uint8Array(await webcrypto.subtle.exportKey('spki', pair.publicKey))
  const fingerprint = Buffer.from(await webcrypto.subtle.digest('SHA-256', spki)).toString('hex')
  const signature = await webcrypto.subtle.sign('Ed25519', pair.privateKey, new TextEncoder().encode(`aruna-nfs-host-enroll-v1:${user}:${fingerprint}`))
  return { pem: `-----BEGIN PUBLIC KEY-----\n${Buffer.from(spki).toString('base64')}\n-----END PUBLIC KEY-----`, proof: Buffer.from(signature).toString('base64') }
}

async function mountsAsMember(session, bucket) {
  const label = 'member'
  const mount = await openMount(session, bucket)
  await act(session, label, 'sees the SMB steps on Windows after making a key of the bucket node', async () => {
    await mount.getByRole('button', { name: 'Windows', exact: true }).click()
    // Windows can use aruna-cli with every node; this step is about the way with a key.
    await mount.getByRole('button', { name: 'Direct SMB' }).click()
    session.keyId = await createKey(session, 'Walk laptop')
    const text = await mount.innerText()
    return text.includes('Direct SMB') && text.includes('Copy the secret now') && /net use \* '\\\\.+\\/.test(text)
  })
  await act(session, label, 'sees the SMB steps on macOS', async () => {
    await mount.getByRole('button', { name: 'macOS', exact: true }).click()
    return (await mount.innerText()).includes('smb://')
  })
  await act(session, label, 'enrolls a Linux computer from the dialog', async () => {
    await mount.getByRole('button', { name: 'Linux', exact: true }).click()
    await mount.getByRole('button', { name: /Enroll (a )?computer/ }).click()
    const enroll = dialog(session, /Enroll (a )?computer/)
    const key = await computerKey(await enroll.innerText())
    await enroll.getByLabel('Certificate').fill(key.pem)
    await enroll.getByLabel('Signature').fill(key.proof)
    await enroll.getByLabel('Networks the computer connects from').fill('10.20.0.0/16')
    await enroll.getByRole('button', { name: /^Enroll$/ }).click()
    const done = await seen(dialog(session, /Computer enrolled/).getByText(/Computer enrolled on/))
    await dialog(session, /Computer enrolled/).getByRole('button', { name: /^Close$/ }).first().click()
    return done
  })
  await act(session, label, 'creates an NFS mount and sees its steps', async () => {
    await mount.getByRole('button', { name: /^Create mount$/ }).click()
    return (await seen(mount.getByText(/Mount created on/))) && /:\/m\/[0-9A-Z]{26}/.test(await mount.innerText())
  })
  await act(session, label, 'opens the Jupyter choices', async () => {
    await mount.getByRole('button', { name: 'Jupyter', exact: true }).click()
    await mount.getByRole('button', { name: 'A JupyterHub server' }).click()
    const text = await mount.innerText()
    return text.includes('An administrator of the hub does steps 1 and 2 once') && text.includes('c.DockerSpawner.volumes')
  })
  await session.page.keyboard.press('Escape')
}

async function accessAsMember(session, bucket) {
  const label = 'member'
  const { page } = session
  await page.goto(`${base}/app/settings?tab=access`)
  await session.settle()
  const nodeName = realmNodes.find((node) => node.node_id === nodeIds[bucket.node]).display_name
  await act(session, label, 'lists the mount on the bucket node in Settings, Access', async () => {
    await page.getByRole('combobox', { name: 'Node' }).click()
    await page.getByRole('option', { name: nodeName }).click()
    await session.settle()
    const mounts = page.locator('section[aria-labelledby="file-mounts-heading"]')
    return seen(mounts.getByText(bucket.name))
  })
  await act(session, label, 'deletes the mount', async () => {
    await page.getByRole('button', { name: new RegExp(`Actions for ${bucket.name}`) }).click()
    await page.getByRole('menuitem', { name: /Delete/ }).click()
    await dialog(session, /Delete this mount/).getByRole('button', { name: /^Delete$/ }).click()
    return seen(page.locator('section[aria-labelledby="file-mounts-heading"]').getByText('None', { exact: true }))
  })
  await act(session, label, 'revokes the enrolled computer', async () => {
    await page.getByRole('button', { name: /Actions for computer/ }).first().click()
    await page.getByRole('menuitem', { name: /Revoke/ }).click()
    await dialog(session, /Revoke this computer/).getByRole('button', { name: /^Revoke$/ }).click()
    await page.getByRole('button', { name: /Show revoked/ }).click()
    return seen(page.locator('section[aria-labelledby="computers-heading"]').getByText('Revoked', { exact: true }))
  })
  await act(session, label, 'sees the key of the bucket node with its Node column and revokes it there', async () => {
    const keys = page.locator('section[aria-labelledby="s3-keys-heading"]')
    // The key this walk made; the node's other rows of this person, like expired keys, are not it.
    // A named key shows its name and a shortened ID; the full ID stays in the cell's title.
    const row = keys.getByRole('row').filter({ hasText: session.keyId }).or(keys.getByRole('row').filter({ has: page.locator(`td[title="${session.keyId}"]`) })).filter({ hasText: nodeName })
    if (!session.keyId || !(await seen(keys.getByRole('columnheader', { name: 'Node' }))) || !(await seen(row))) return false
    const before = session.calls.length
    await row.getByRole('button', { name: /Revoke/ }).click()
    await dialog(session, /Revoke the key/).getByRole('button', { name: /^Revoke$/ }).click()
    await session.settle()
    return session.calls.slice(before).some((call) => call.startsWith(`DELETE /__sim/nodes/${bucket.node}/api/v1/access/credentials/`))
  })
  await act(session, label, 'sees the sign-ins with their Node column', () => seen(page.locator('section[aria-labelledby="sign-ins-heading"]').getByRole('columnheader', { name: 'Node' })))
  await control('offline', 'n3')
  const offline = realmNodes[2].display_name
  await act(session, label, 'names a node that does not answer above the keys and sign-ins', async () => {
    await page.reload()
    await session.settle()
    const signIns = await seen(page.getByText(`${offline} did not answer. Your sign-ins there are unknown.`))
    const keys = await seen(page.getByText(`${offline} did not answer. Your keys there are unknown.`))
    return signIns && keys
  })
  await control('offline', '')
}

async function retainedAsAdmin(session, bucket) {
  const label = 'group-admin'
  const { page } = session
  const mount = await openMount(session, bucket)
  await mount.getByRole('button', { name: /^Retained writes$/ }).click()
  const retained = dialog(session, /Retained writes/)
  await act(session, label, 'reads the retained writes through a new key of the bucket node', async () => {
    await createKey(session, 'Walk recovery')
    return seen(retained.getByRole('row').filter({ hasText: 'README.txt' }))
  })
  await act(session, label, 'publishes one under another name after the check for a file there', async () => {
    await retained.getByRole('button', { name: 'Publish README.txt' }).click()
    const publish = dialog(session, /Publish as a new version/)
    const name = publish.getByRole('textbox', { name: 'Separate name' })
    await name.fill('README.txt')
    const taken = await seen(publish.getByText('A file is at this name. Publishing writes a new version over it.'))
    await name.fill('recovered/README.txt')
    const free = await seen(publish.getByText('Nothing is at this name now.'))
    await publish.getByRole('button', { name: /^Publish$/ }).click()
    return taken && free && (await seen(retained.getByText('Published recovered/README.txt as a new version.')))
  })
  await act(session, label, 'discards one', async () => {
    const row = retained.getByRole('row').filter({ hasText: 'notes/draft.txt' })
    await row.getByRole('button', { name: /^Discard/ }).click()
    await dialog(session, /Discard this write/).getByRole('button', { name: /^Discard$/ }).click()
    return (await seen(retained.getByText('Discarded 1 of 1 retained write.'))) && (await retained.getByRole('row').filter({ hasText: 'notes/draft.txt' }).count()) === 0
  })
  await page.keyboard.press('Escape')
}

async function blockedAsMember(session, distributed, locked) {
  const label = 'soil-member'
  await act(session, label, 'is told why a distributed bucket cannot be mounted', async () => {
    const mount = await openMount(session, distributed)
    // Windows reaches such a bucket with aruna-cli; the ways over the file server do not.
    await mount.getByRole('button', { name: 'macOS', exact: true }).click()
    const said = await seen(mount.getByText(/is spread over several nodes/))
    await session.page.keyboard.press('Escape')
    return said && (await mount.getByRole('button', { name: /^Create mount$/ }).count()) === 0
  })
  await act(session, label, 'is told why a bucket locked by the vault cannot be mounted', async () => {
    const mount = await openMount(session, locked)
    const said = await seen(mount.getByText(/is locked by the vault/))
    await session.page.keyboard.press('Escape')
    return said
  })
}

const plant = world.buckets.filter((bucket) => bucket.name.startsWith('plant-genomics-'))
const soil = world.buckets.filter((bucket) => bucket.name.startsWith('soil-microbiome-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  const member = await signIn(browser, 'Lena Fischer')
  const onTwo = plant.find((bucket) => bucket.node === 'n2')
  await mountsAsMember(member, onTwo)
  await accessAsMember(member, onTwo)
  await member.context.close()

  const admin = await signIn(browser, 'Jonas Weber')
  await retainedAsAdmin(admin, plant[0])
  await admin.context.close()

  const soilMember = await signIn(browser, 'Tom Becker')
  await blockedAsMember(soilMember, soil[1], soil[2])
  await soilMember.context.close()
} finally {
  await browser.close()
  await control('offline', '')
}
const state = await (await fetch(`${base}/__sim/state.json`)).json()
console.log(`501 answers: ${state.missed.length} distinct calls`)
for (const entry of state.missed) console.log(`  ${entry.count}x ${entry.method} ${entry.path}, ${entry.key ? areaOf(entry.method, `${base}/api/v1${entry.path}`) : 'not in the route table'}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected.slice(0, 20)) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
