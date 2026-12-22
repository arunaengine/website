// Takes the pictures of the docs from `npm run sim`, 1200 px wide, so they always show the portal as
// it is now: once dark as <name>.jpg and once with THEME=light as <name>-light.jpg. Reset the example
// data first. Usage: CHROME=<path> THEME=light node sim/pictures.mjs http://127.0.0.1:<port> [folder] [names]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { watchRequests } from './settle.mjs'

const require = createRequire(new URL('../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', folder = fileURLToPath(new URL('../public/docs/v1', import.meta.url)), only = ''] = process.argv.slice(2)
const theme = process.env.THEME === 'light' ? 'light' : 'dark'
mkdirSync(folder, { recursive: true })

const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true })
const context = await browser.newContext({ viewport: { width: 1200, height: 660 }, colorScheme: theme })
await context.addInitScript((value) => localStorage.setItem('aruna.theme', value), theme)
const page = await context.newPage()
page.setDefaultTimeout(20_000)
const settle = watchRequests(page)
const main = page.locator('main')
const dialog = page.getByRole('dialog').first()

/** Opens an address at the height its picture gets. */
async function open(path, height = 660) {
  await page.setViewportSize({ width: 1200, height })
  await page.goto(`${base}${path}`)
  await settle()
}

/** The part of the page a picture shows: everything, or a box around what `parts` cover. A dialog ends
 *  at its own edge, so none of the dimmed page shows. A part outside the window fails the picture. */
async function area(parts) {
  if (!parts.length) return undefined
  const pad = parts.includes(dialog) ? 0 : 16
  const boxes = await Promise.all(parts.map((part) => part.boundingBox()))
  const { width, height } = page.viewportSize()
  if (boxes.some((box) => !box || box.y < 0 || box.y + box.height > height)) throw new Error('the window cuts what the picture shows')
  const left = Math.max(0, Math.min(...boxes.map((box) => box.x)) - pad)
  const top = Math.max(0, Math.min(...boxes.map((box) => box.y)) - pad)
  const right = Math.min(width, Math.max(...boxes.map((box) => box.x + box.width)) + pad)
  const bottom = Math.min(height, Math.max(...boxes.map((box) => box.y + box.height)) + pad)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

const pictures = {
  dashboard: () => open('/app', 700),
  'quick-search': async () => {
    await open('/app/datasets', 700)
    await page.getByRole('combobox', { name: /search/i }).or(page.getByPlaceholder(/^Search data, datasets/)).first().fill('soil')
    await settle()
  },
  'group-create': async () => {
    await open('/app/groups?create=group', 560)
    return [dialog]
  },
  'group-detail': async () => {
    await open('/app/groups', 700)
    await main.getByText('Soil microbiome', { exact: true }).first().click()
  },
  'data-browser': () => open('/app/buckets/soil-microbiome-raw', 640),
  'dataset-editor': async () => {
    await openDataset(700)
    await main.getByRole('button', { name: 'Edit', exact: true }).or(main.getByRole('link', { name: 'Edit', exact: true })).first().click()
  },
  'dataset-addfiles': async () => {
    await pictures['dataset-editor']()
    await settle()
    await main.getByRole('button', { name: 'Add files' }).first().click()
    await settle()
    await dialog.getByRole('button', { name: /soil-microbiome-raw/ }).first().click()
    await settle()
    for (const box of (await dialog.getByRole('checkbox').all()).slice(1, 3)) await box.click()
    return [dialog]
  },
  'dataset-detail': () => openDataset(700),
  'datasets-catalog': () => open('/app/datasets', 640),
  'quick-run-script': async () => {
    await openRun()
    return [main.locator('#section-script')]
  },
  'quick-run-review': async () => {
    await openRun()
    return [main.locator('aside').filter({ has: page.getByRole('button', { name: 'Show request' }) })]
  },
  'run-detail': async () => {
    await open('/app', 1100)
    await main.getByText('Segment root images').first().click()
    await dialog.getByText('Finished').first().waitFor()
    return [dialog]
  },
  'group-storage': async () => {
    await pictures['group-detail']()
    await page.waitForURL(/groups\/\w+/)
    await open(`${new URL(page.url()).pathname}?tab=storage`, 700)
  },
  'settings-access': () => open('/app/settings?tab=access', 700),
  'assistant-add': async () => {
    await open('/app/settings?tab=assistant', 760)
    await main.getByRole('button', { name: 'Add provider' }).click()
    await settle()
    return [dialog]
  },
  'assistant-providers': async () => {
    await open('/app/settings?tab=assistant', 1400)
    await main.getByRole('button', { name: 'Set up' }).first().click()
    await settle()
    // The heading with its tile, and the first row of the card below it.
    return [main.getByRole('heading', { name: 'Connect MCP client' }).locator('xpath=..'), main.getByText('MCP endpoint').first().locator('xpath=../..')]
  },
  'assistant-chat': async () => {
    await open('/app/assistant', 760)
    await page.getByRole('textbox', { name: 'Message' }).fill('What is in my group?')
    await page.getByRole('button', { name: 'Send' }).click()
    await page.getByRole('button', { name: 'Send' }).waitFor()
    await page.waitForTimeout(3000)
  },
  status: () => open('/app/status', 760),
  profiles: () => open('/app/profiles/process-run-crate', 700),
}

async function openDataset(height) {
  await open('/app/datasets', height)
  await main.getByText('Soil carbon reference set').first().click()
  await settle()
}

// The window is tall enough for the whole form, so no picture needs to scroll.
async function openRun() {
  await open('/app/compute/new', 1900)
  await main.getByRole('button', { name: 'Script runtime' }).click()
  await main.getByText('Bash', { exact: true }).first().click()
  await main.locator('.cm-content').first().fill('# Count the reads of one sample\nzcat /work/in/S01_R1.fastq.gz | wc -l')
}

await page.goto(`${base}/`)
await page.getByRole('button', { name: 'Sign in' }).first().click()
await page.getByRole('button', { name: /Realm account/ }).click()
await page.getByRole('button', { name: /Maria Keller/ }).click()
await page.waitForURL(/\/app/)
await settle()
let failed = 0
for (const [name, take] of Object.entries(pictures)) {
  if (only && !only.split(',').includes(name)) continue
  try {
    const parts = (await take()) ?? []
    await settle()
    await page.mouse.move(0, 0)
    await page.screenshot({ path: resolve(folder, `${name}${theme === 'light' ? '-light' : ''}.jpg`), type: 'jpeg', quality: 86, animations: 'disabled', clip: await area(parts) })
    console.log(`ok: ${name}`)
  } catch (error) {
    failed += 1
    console.log(`FAILED: ${name}, ${String(error.message ?? error).split('\n')[0]}`)
  }
}
await browser.close()
process.exitCode = failed ? 1 : 0
