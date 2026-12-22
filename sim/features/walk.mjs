// Walks the feature switches: a realm admin turns features off and on and sets a group exception,
// members of two groups see different menus, a page whose feature is off says why, a node that does
// not answer stays unknown, and a person hides a feature. Leaves the realm policy as it found it.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/features/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const sim = (body) => fetch(`${base}/__sim`, { method: 'POST', body: new URLSearchParams(body), redirect: 'manual' })
await sim({ action: 'reset' })
const world = await (await fetch(`${base}/__sim/state.json`)).json()
const patterns = world.table.map((route) => {
  const [method, path] = route.key.split(' ')
  return { method, area: route.area, pattern: new RegExp(`^${path.replace(/\{\w+\}/g, '[^/]+')}$`) }
})
const areaOf = (method, url) => {
  const path = new URL(url).pathname.replace(/^(\/__sim\/nodes\/n\d+)?\/api\/v1/, '')
  return patterns.find((entry) => entry.method === method && entry.pattern.test(path))?.area ?? 'not in the table'
}

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

async function signIn(browser, person, scheme = 'light') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, colorScheme: scheme })
  // An address outside the simulated node gets a small local page; nothing leaves the machine.
  await context.route((url) => url.origin !== new URL(base).origin, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Outside address, answered by the walk.</p>' }))
  const page = await context.newPage()
  const settle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    const method = response.request().method()
    if (response.status() >= 500 && response.status() !== 502 && areaOf(method, response.url()) === 'realm') problems.push(`${response.status()} ${method} ${response.url().replace(base, '')}`)
  })
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await settle()
  return { context, page, problems, settle, person }
}

async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${session.person.split(' ')[0].toLowerCase()}-${name}.png`), fullPage: true })
}

async function open(session, path, name) {
  await session.page.goto(`${base}${path}`)
  await session.settle()
  if (name) await shot(session, name)
}

const text = (session) => session.page.locator('main').innerText()
const has = async (session, words) => (await text(session)).includes(words)

async function check(name, test) {
  try {
    // A test returns nothing or true when it passed, and a string that says what it found otherwise.
    const outcome = await test()
    step(name, outcome === undefined || outcome === true, typeof outcome === 'string' ? outcome : '')
  } catch (error) {
    step(name, false, String(error).split('\n')[0].slice(0, 240))
  }
}

// Saves the draft through the review dialog and waits for the node's answer.
async function savePolicy(session, expect = '') {
  const page = session.page
  await page.getByRole('main').getByRole('button', { name: 'Save', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Save the feature policy' })
  await dialog.waitFor()
  const review = await dialog.innerText()
  await dialog.getByRole('button', { name: 'Save policy' }).click()
  await page.getByText('The feature policy was saved.').waitFor()
  await session.settle()
  return !expect || review.includes(expect) ? true : `review said: ${review.slice(0, 200)}`
}

// Returns a key to its built-in default through its dialog, so the realm ends as it started.
async function useBuiltIn(session, label) {
  const page = session.page
  await page.getByRole('button', { name: `More for ${label}` }).click()
  await page.getByRole('menuitem', { name: 'Groups and nodes' }).click()
  const dialog = page.getByRole('dialog', { name: `${label} by group and node` })
  await dialog.getByRole('button', { name: 'Use the built-in default' }).click()
  await dialog.getByRole('button', { name: 'Apply' }).click()
}

// The draft lives in the page, so Admin and the group tab are reached by links and Back, not reloads.
const groupRow = (session, label) => session.page.getByRole('listitem').filter({ has: session.page.getByRole('button', { name: label, exact: true }) })
const groupSwitch = (session, label) => session.page.getByRole('switch', { name: `${label} on for Plant genomics` })
const rowMenu = async (session, label, item) => {
  await session.page.getByRole('button', { name: `More for ${label}` }).click()
  await session.page.getByRole('menuitem', { name: item }).click()
}
// The switch sets the group's own value; "Use realm value" in the row menu takes it away again.
const groupSetting = async (session, label, option) => {
  if (option === 'Inherit') return rowMenu(session, label, 'Use realm value')
  const control = groupSwitch(session, label)
  await control.waitFor()
  if ((await control.getAttribute('aria-checked')) !== String(option === 'On')) await control.click()
  else await rowMenu(session, label, 'Set for this group')
}
const perNode = (session, label) => rowMenu(session, label, 'Per node')
const realmSwitch = (session, label) => session.page.getByRole('switch', { name: `${label} on for the realm` })
const browser = await chromium.launch({ executablePath: process.env.CHROME })
const maria = await signIn(browser, 'Maria Keller')
const lena = await signIn(browser, 'Lena Fischer')
const tom = await signIn(browser, 'Tom Becker')

await check('Maria opens Admin, Features with a switch for every feature', async () => {
  await open(maria, '/app/admin?tab=portal-features', 'admin-features')
  const count = await maria.page.getByRole('switch', { name: / on for the realm$/ }).count()
  return count === 16 || `${count} switches`
})

await check('a realm switch flipped off and on again leaves nothing to save', async () => {
  await realmSwitch(maria, 'Vault').click()
  if (!(await has(maria, '1 change not saved'))) return 'no pending change after the first flip'
  await realmSwitch(maria, 'Vault').click()
  const discard = await maria.page.getByRole('main').getByRole('button', { name: 'Discard', exact: true }).count()
  return (!(await has(maria, 'not saved')) && discard === 0) || 'a change stays after flipping back'
})

await check('Admin, Features offers Discard beside Save with its icon', async () => {
  await realmSwitch(maria, 'Vault').click()
  const list = maria.page.getByRole('main')
  const icons = await list.getByRole('button', { name: 'Save', exact: true }).locator('svg').count()
  const discard = await list.getByRole('button', { name: 'Discard', exact: true }).count()
  await realmSwitch(maria, 'Vault').click()
  return (icons === 1 && discard === 1) || `icon on Save: ${icons}, Discard buttons: ${discard}`
})

await check('Maria turns Workflows off and sees what follows for its dependents', async () => {
  await realmSwitch(maria, 'Workflows').click()
  const pending = await text(maria)
  if (!pending.includes('1 change not saved')) return 'no pending change'
  if (!pending.includes('Off, needs Workflows') || !pending.includes('Changes with Workflows')) return 'the dependent row did not follow'
  await shot(maria, 'admin-features-draft')
  return savePolicy(maria, 'Automatic workflow starts (needs Workflows)')
})

await check('the Compute page of Lena and Tom offers no Workflows tab', async () => {
  for (const session of [lena, tom]) {
    await open(session, '/app/compute?tab=monitor')
    if (await session.page.locator('#monitor-workflows').count()) return `${session.person} still sees it`
  }
})

await check('the address of the workflow studio says why it is off and who can turn it on', async () => {
  await open(tom, '/app/compute/workflows/new', 'workflows-off')
  const words = await text(tom)
  return (words.includes('Workflows are off') && words.includes('Ask a realm admin to turn Workflows on.') && words.includes('Running work continues.')) || words.slice(0, 300)
})

let plant = ''
await check('Maria sets Workflows on for Plant genomics on the group page', async () => {
  await open(maria, '/app/groups')
  await maria.page.getByRole('link', { name: /Plant genomics/ }).first().click()
  await maria.page.waitForURL(/\/app\/groups\/[0-9A-Z]{26}/)
  plant = maria.page.url().match(/groups\/([0-9A-Z]{26})/)[1]
  await open(maria, `/app/groups/${plant}?tab=features`)
  await groupSetting(maria, 'Workflows', 'On')
  if (!(await has(maria, '1 change not saved.'))) return 'no pending change on the group page'
  await shot(maria, 'group-features-draft')
  return savePolicy(maria, 'Plant genomics')
})

await check('on the group tab Off and then Inherit leaves nothing to save', async () => {
  await open(maria, `/app/groups/${plant}?tab=features`)
  await groupSetting(maria, 'Vault', 'Off')
  if (!(await has(maria, '1 change not saved.'))) return 'no pending change after Off'
  await groupSetting(maria, 'Vault', 'Inherit')
  return (!(await has(maria, 'not saved')) && !(await groupRow(maria, 'Vault').innerText()).includes('Not saved')) || 'a change stays after Inherit'
})

await check('a realm change marks only the rows it changes, and the node dialog says what holds after saving', async () => {
  await groupSetting(maria, 'Vault', 'Off')
  await maria.page.getByRole('link', { name: 'Admin, Features' }).click()
  await maria.settle()
  await realmSwitch(maria, 'Workflows').click()
  await maria.page.goBack()
  await maria.settle()
  if (!(await has(maria, '2 changes not saved.'))) return 'the shared draft did not hold both changes'
  const workflows = await groupRow(maria, 'Workflows').innerText()
  const vault = await groupRow(maria, 'Vault').innerText()
  if (workflows.includes('Not saved')) return 'the group\'s own On is marked Not saved'
  if (!vault.includes('Not saved')) return 'the changed row is not marked'
  await perNode(maria, 'Vault')
  const each = await maria.page.getByRole('dialog').innerText()
  await shot(maria, 'group-features-after-saving')
  await maria.page.keyboard.press('Escape')
  if (!each.includes('In effect for Plant genomics') || !each.includes('After saving: Off for this group.')) return each.slice(0, 300)
  await groupSetting(maria, 'Vault', 'Inherit')
  await maria.page.getByRole('link', { name: 'Admin, Features' }).click()
  await maria.settle()
  await realmSwitch(maria, 'Workflows').click()
  return !(await has(maria, 'not saved')) || 'a change stays after both went back'
})

await check('Lena of Plant genomics gets the Workflows tab, Tom of Soil microbiome does not', async () => {
  await open(lena, '/app/compute?tab=monitor', 'compute-with-workflows')
  await open(tom, '/app/compute?tab=monitor', 'compute-without-workflows')
  const lenaSees = await lena.page.locator('#monitor-workflows').count()
  const tomSees = await tom.page.locator('#monitor-workflows').count()
  return (lenaSees === 1 && tomSees === 0) || `Lena ${lenaSees}, Tom ${tomSees}`
})

await check('Maria turns Applets and Automatic workflow starts off and on again', async () => {
  await open(maria, '/app/admin?tab=portal-features')
  for (const label of ['Applets', 'Automatic workflow starts']) await realmSwitch(maria, label).click()
  const off = await savePolicy(maria)
  if (off !== true) return off
  await open(lena, '/app/settings?tab=appearance', 'settings-applets-off')
  const offWords = await text(lena)
  if (!offWords.includes('Why Applets are off') && !(await lena.page.getByRole('button', { name: 'Why Applets are off' }).count())) return 'Lena still has an Applets switch'
  if (await lena.page.getByRole('switch', { name: 'Automatic workflow starts', exact: true }).count()) return 'Lena still has a switch for automatic starts'
  await open(maria, '/app/admin?tab=portal-features')
  for (const label of ['Applets', 'Automatic workflow starts']) await realmSwitch(maria, label).click()
  const on = await savePolicy(maria)
  if (on !== true) return on
  await open(lena, '/app/settings?tab=appearance')
  return (await lena.page.getByRole('switch', { name: 'Applets', exact: true }).count()) === 1 || 'Applets did not come back'
})

await check('the assistant button and menu entry follow the assistant feature', async () => {
  const offered = async () => [await lena.page.locator('button[data-assistant-layer]').count(), await lena.page.getByRole('navigation').getByRole('link', { name: 'Assistant' }).count()]
  await open(lena, '/app/datasets')
  const before = await offered()
  if (before[0] !== 1 || before[1] < 1) return `at the start: button ${before[0]}, entry ${before[1]}`
  await open(maria, '/app/admin?tab=portal-features')
  await realmSwitch(maria, 'Assistant').click()
  const off = await savePolicy(maria)
  if (off !== true) return off
  await open(lena, '/app/datasets', 'assistant-off')
  const during = await offered()
  await open(maria, '/app/admin?tab=portal-features')
  await useBuiltIn(maria, 'Assistant')
  const on = await savePolicy(maria)
  if (on !== true) return on
  await open(lena, '/app/datasets')
  const after = await offered()
  return (during.join() === '0,0' && after[0] === 1) || `while off ${during.join()}, after ${after.join()}`
})

await check('a node that does not answer stays unknown on the group page', async () => {
  await sim({ action: 'offline', value: 'n3' })
  await open(lena, '/app/settings?tab=appearance')
  await open(lena, `/app/groups/${plant}?tab=features`, 'group-features-node-silent')
  const words = await text(lena)
  await perNode(lena, 'Runs')
  const each = await lena.page.getByRole('dialog').innerText()
  await lena.page.keyboard.press('Escape')
  await sim({ action: 'offline', value: '' })
  if (!words.includes('did not answer.')) return words.slice(0, 300)
  if (!each.includes('Not known. The node did not answer.') || !each.includes('not known for 1 node')) return each.slice(0, 300)
  await lena.page.getByRole('button', { name: 'Ask again' }).click()
  await lena.settle()
  return !(await has(lena, 'did not answer.')) || 'the node stays silent after it came back'
})

await check('Lena opens the realm settings and sees her group read-only', async () => {
  await open(lena, '/app/admin?tab=portal-features', 'admin-features-member')
  if (!(await has(lena, 'Realm admin policy'))) return 'no read-only note'
  await lena.page.getByRole('link', { name: /Features of / }).click()
  await lena.settle()
  await shot(lena, 'group-features-member')
  const switches = await lena.page.getByRole('switch', { name: / on for Plant genomics$/ }).count()
  const saves = await lena.page.getByRole('main').getByRole('button', { name: 'Save', exact: true }).count()
  // Each row says what holds; only the value the group set itself is marked.
  const realm = (await groupRow(lena, 'Vault').innerText()).replace(/\s+/g, ' ')
  const own = (await groupRow(lena, 'Workflows').innerText()).replace(/\s+/g, ' ')
  const said = /\bOn\b/.test(realm) && !realm.includes('Set here') && /\bOn\b/.test(own) && own.includes('Set here')
  return (switches === 0 && saves === 0 && said) || `switches ${switches}, saves ${saves}, ${realm} | ${own}`
})

await check('each Features page names itself, and the system theme says what it follows', async () => {
  // The tab names the admin and group pages; the personal list has its own heading.
  await open(maria, '/app/admin?tab=portal-features')
  const admin = await maria.page.getByRole('tab', { name: 'Features', selected: true }).count()
  await open(maria, `/app/groups/${plant}?tab=features`)
  const group = await maria.page.getByRole('tab', { name: 'Features', selected: true }).count()
  await open(lena, '/app/settings?tab=appearance')
  const mine = await lena.page.getByRole('heading', { name: 'My features' }).count()
  if (!(admin === 1 && group === 1 && mine === 1)) return `admin tab ${admin}, group tab ${group}, settings heading ${mine}`
  await lena.page.getByRole('button', { name: /^System/ }).click()
  const line = await has(lena, 'Follows your system setting, now light.')
  await shot(lena, 'settings-system-theme')
  // Lena starts on the portal's default, dark; the walk leaves it so.
  await lena.page.getByRole('button', { name: /^Dark/ }).click()
  return line || 'no line under System'
})

await check('Lena hides Profiles for herself and shows it again', async () => {
  await open(lena, '/app/settings?tab=appearance', 'settings-appearance')
  const nav = () => lena.page.getByRole('navigation').getByRole('link', { name: 'Profiles' })
  if (!(await nav().count())) return 'no Profiles entry at the start'
  await lena.page.getByRole('switch', { name: 'Profiles', exact: true }).click()
  await lena.settle()
  if (await nav().count()) return 'the menu still offers Profiles'
  await open(lena, '/app/profiles', 'profiles-hidden')
  if (!(await has(lena, 'Profiles are hidden'))) return 'the page does not say it is hidden'
  await lena.page.getByRole('button', { name: 'Show Profiles' }).click()
  await lena.settle()
  return (await nav().count()) > 0 || 'the menu did not offer Profiles again'
})

// The older flat map is set through the node's own route, as a deployment set it before the policy.
async function setOlder(features) {
  const token = await maria.page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith('aruna.authToken:'))?.[1])
  const answer = await fetch(`${base}/api/v1/system/realm/portal-features`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ features }) })
  if (!answer.ok) throw new Error(`the older map was not stored: ${answer.status}`)
}

await check('an older portal switch keeps Watches from Lena while the policy says nothing, and not from Maria', async () => {
  await setOlder({ watches: false })
  await open(lena, '/app/settings?tab=appearance', 'settings-older-switch')
  if (!(await has(lena, 'Off by an older portal switch'))) return 'Lena still has a Watches switch'
  await open(lena, '/app/settings/watches', 'watches-older-switch')
  const words = await text(lena)
  if (!words.includes('A realm admin hid Watches from members with an older portal switch.') || !words.includes('Ask a realm admin to turn Watches on.')) return words.slice(0, 300)
  await open(maria, '/app/settings/watches')
  if (await has(maria, 'older portal switch')) return 'Maria is kept out too'
  await open(maria, '/app/admin?tab=portal-features', 'admin-older-switch')
  return (await has(maria, 'Hidden from members by an older portal switch.')) || 'the row does not say it'
})

await check('Maria takes the older switch over into the policy with one save', async () => {
  await maria.page.getByRole('button', { name: 'More for Watches' }).click()
  await maria.page.getByRole('menuitem', { name: 'Take over the older switch' }).click()
  const dialog = maria.page.getByRole('dialog', { name: 'Save the feature policy' })
  await dialog.getByRole('button', { name: 'Save policy' }).click()
  await maria.page.getByText('The feature policy was saved.').waitFor()
  await maria.settle()
  if (await has(maria, 'Hidden from members by an older portal switch.')) return 'the row still names the older switch'
  await open(lena, '/app/settings?tab=appearance')
  return (await has(lena, 'Off in the realm')) || 'Lena does not see Watches off by the policy'
})

await check('Maria leaves the realm policy as the walk found it', async () => {
  await open(maria, '/app/admin?tab=portal-features')
  await useBuiltIn(maria, 'Workflows')
  await useBuiltIn(maria, 'Watches')
  const result = await savePolicy(maria)
  await setOlder({})
  if (result !== true) return result
  const on = async (label) => (await realmSwitch(maria, label).getAttribute('aria-checked')) === 'true'
  const row = maria.page.getByRole('listitem').filter({ has: maria.page.getByRole('button', { name: 'Workflows', exact: true }) })
  const all = (await on('Workflows')) && (await on('Applets')) && (await on('Automatic workflow starts'))
  return (all && !(await row.innerText()).includes('Older portal switch') && !(await has(maria, 'Not saved'))) || 'a feature stays changed'
})

const state = await (await fetch(`${base}/__sim/state.json`)).json()
const missed = (state.missed ?? []).filter((entry) => String(entry.key ?? entry).includes('/system/realm/features'))
step('no unanswered route of the feature switches', missed.length === 0, missed.slice(0, 4).map((entry) => JSON.stringify(entry)).join(' | '))
console.log(`Calls to the wrong node: ${(state.misdirected ?? []).length}`)
for (const session of [maria, lena, tom]) step(`${session.person} had no page errors`, session.problems.length === 0, session.problems.slice(0, 4).join(' | '))
await browser.close()
const failed = results.filter((entry) => !entry.ok).length
console.log(`${results.length - failed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
