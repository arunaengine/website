// Walks the simulated Aruna Desktop in headless Chrome: the first start with its sign-in window,
// a linked folder with a decision, and every state the shell can be in.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/desktop/walk.mjs http://127.0.0.1:<port>
import { createRequire } from 'node:module'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [web = 'http://127.0.0.1:5173'] = process.argv.slice(2)
const base = `http://desktop.localhost:${new URL(web).port}`
const results = []

function step(name, ok, detail = '') {
  results.push(Boolean(ok))
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

const setScene = (scene) => fetch(`${web}/__sim/desktop/set_scene`, { method: 'POST', body: JSON.stringify({ scene }) })

const browser = await chromium.launch({ executablePath: process.env.CHROME })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
const page = await context.newPage()
page.setDefaultTimeout(20_000)
const settle = watchRequests(page)
const problems = []
page.on('pageerror', (error) => problems.push(String(error).slice(0, 240)))
const heading = (name) => page.getByRole('heading', { name, level: 1 }).waitFor().then(() => true, () => false)

try {
  await setScene('first')
  await page.goto(base)
  step('the first start asks for a realm', await heading('Connect to your realm'))
  await page.getByRole('textbox').first().fill('aruna.example.org')
  await page.getByRole('button', { name: /^Connect/ }).click()
  await page.waitForURL(/\/welcome\/sign-in/)
  await page.getByRole('button', { name: /^Sign in$/ }).click()
  const [login] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: /Realm account/ }).click()])
  await login.getByRole('button', { name: /Lena Fischer/ }).click()
  step('the sign-in window hands its answer to the app', await heading('Set up this device'))
  await page.getByRole('button', { name: 'Set up this device' }).click()
  step('the computer joins the realm', await page.waitForURL(/\/app$/, { timeout: 30_000 }).then(() => true, () => false))
  step('the sidebar offers This computer', await page.getByRole('link', { name: 'This computer', exact: true }).first().isVisible())

  await page.goto(`${base}/app/device`)
  const folder = page.getByRole('link', { name: 'sample-sheets', exact: true })
  step('the linked folders show after a reload', await folder.waitFor().then(() => true, () => false))
  step('no empty card shows beside them', (await page.getByText('No folder is linked yet').count()) === 0)
  await folder.click()
  await page.waitForURL(/\/app\/folders\//)
  await page.reload()
  const waiting = page.getByText('3 files wait for your decision')
  step('a folder lists what waits for its owner', await waiting.waitFor().then(() => true, () => false))
  await page.getByRole('button', { name: 'Keep mine' }).first().click()
  step('a decision takes one file off the list', await page.getByText('2 files wait for your decision').waitFor().then(() => true, () => false))

  await page.goto(`${base}/app/device`)
  await page.getByRole('button', { name: 'Pause', exact: true }).first().click()
  await page.getByText('Aruna is paused.').waitFor()
  await page.goto(`${base}/app`)
  step('a paused computer says so', await heading("This computer's node is not running."))
  await page.getByRole('button', { name: 'Start the node' }).click()
  step('it starts again from there', await heading('Home'))

  const states = { failed: "This computer's node failed.", update: 'Aruna Desktop needs an update', recreated: 'The realm was recreated', unreachable: 'Realm unreachable' }
  for (const [scene, title] of Object.entries(states)) {
    await setScene(scene)
    // An open window starts over by itself; the visit below only waits for that.
    await page.waitForTimeout(1_500)
    await page.goto(`${base}/app`).catch(() => undefined)
    step(`the ${scene} state shows "${title}"`, await heading(title))
    if (scene !== 'update') continue
    await page.getByRole('button', { name: /^Update to/ }).click()
    await page.getByRole('button', { name: /Restart/ }).click()
    step('the update installs and the app starts again', await heading('Home'))
  }
  await settle()
  step('no page error', problems.length === 0, [...new Set(problems)].join(' | '))
} finally {
  await setScene('ready')
  await browser.close()
}
console.log(`${results.filter((ok) => !ok).length} of ${results.length} steps failed`)
