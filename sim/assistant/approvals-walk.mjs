// Walks the approvals of the assistant against `npm run sim` with the scripted example: what the card
// says, approve, decline, say what to change, several at once, a delete in the dataset editor, closing
// and opening the window while one waits, the full page and the Desk window. Where the example has no
// request for it, one prepared answer stands in for the model; the tools and the gate are the real ones.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/assistant/approvals-walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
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
    step(name, false, String(error).split('\n')[0].slice(0, 400))
    await shot(`failed-${results.length}`).catch(() => {})
  }
}
function must(ok, words) {
  if (!ok) throw new Error(words)
}

const control = (action) => fetch(`${base}/__sim`, { method: 'POST', body: `action=${action}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' })
await control('reset')
if (!(await (await fetch(`${base}/__sim/state.json`)).json()).scenario.scriptedAssistant) await control('assistant')

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable' })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
const page = await context.newPage()
page.setDefaultTimeout(15_000)
const settle = watchRequests(page)
page.on('console', (message) => {
  if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
})
page.on('pageerror', (error) => !/Failed to fetch dynamically imported module/.test(String(error)) && problems.push(`page error: ${String(error).slice(0, 240)}`))

// What the model was sent, and prepared answers that take its place for the next requests.
const sent = []
let prepared = []
await page.route('**/chat/completions', async (route) => {
  const body = JSON.parse(route.request().postData() ?? '{}')
  sent.push(body)
  const answer = prepared.shift()
  if (!answer) return route.continue()
  const frame = (delta, finish = null) => `data: ${JSON.stringify({ id: 'prepared', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
  const calls = answer.calls ?? []
  const frames = [
    frame({ role: 'assistant', content: answer.text ?? '' }),
    ...calls.map((call, index) => frame({ tool_calls: [{ index, id: `prepared_${sent.length}_${index}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.input) } }] })),
    frame({}, calls.length ? 'tool_calls' : 'stop'),
    'data: [DONE]\n\n',
  ]
  await route.fulfill({ status: 200, contentType: 'text/event-stream', body: frames.join('') })
})
// The tools that really ran on the node, by name.
const ran = []
page.on('request', (request) => {
  if (request.method() !== 'POST' || !request.url().endsWith('/mcp')) return
  const message = JSON.parse(request.postData() ?? 'null')
  if (message?.method === 'tools/call') ran.push(message.params.name)
})
const writes = (name) => ran.filter((entry) => entry === name).length
/** What the model last read as the results of its calls. */
const toolAnswers = () => sent.at(-1).messages.filter((message) => message.role === 'tool').map((message) => JSON.parse(message.content))

const launcher = page.locator('button[data-tour="top-assistant"]')
const panel = page.getByRole('dialog', { name: 'Aruna assistant' })
const card = (scope = panel) => scope.locator('[data-approval]')
const button = (name, scope = panel) => scope.getByRole('button', { name, exact: true })
/** Chooses an access mode beside the message box. */
async function access(name) {
  await panel.getByRole('button', { name: /^Access mode/ }).click()
  await page.getByRole('menuitemradio', { name: new RegExp(`^${name}`) }).click()
  await panel.getByRole('button', { name: `Access mode, ${name}` }).waitFor()
}
const line = (words, scope = panel) => scope.locator('[data-change]', { hasText: words }).last()
const reply = (words, scope = panel) => scope.locator('.assistant-markdown', { hasText: words }).last()
const flat = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim()

async function shot(name) {
  if (shots) await page.screenshot({ path: resolve(shots, `${name}.png`) })
}
async function go(path) {
  await page.goto(`${base}${path}`)
  await settle()
}
async function openWindow() {
  if (await panel.count()) return
  await launcher.click()
  await panel.waitFor()
}
async function ask(words, scope = panel) {
  await scope.getByRole('textbox', { name: 'Message' }).fill(words)
  await button('Send', scope).click()
}
/** Presses a button of the open card, which Playwright does once the card takes presses. */
async function decide(name, scope = panel) {
  await button(name, scope).click()
}
await check('sign in and open the window on the Data page', async () => {
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: /Lena Fischer/ }).click()
  await page.waitForURL(/\/app/)
  await go('/app/buckets')
  await openWindow()
})

await check('the card says what will happen, with names in place of ids and without the raw call', async () => {
  await ask('Create a dataset for my files')
  await card().waitFor()
  await settle()
  const words = await flat(card())
  must(/Needs your approval Create dataset “Files from [^”]+”/.test(words), words)
  must(words.includes('Group Plant genomics') && words.includes('Access Group only') && /Files 3 files, [\d.]+ [KMG]iB/.test(words), words)
  must(!/create_dataset|group_id|01[0-9A-Z]{20}/.test(words), `raw data shows: ${words}`)
  must((await flat(line('Create dataset'))).includes('Waiting'), 'the conversation keeps no line for it')
  // It stands between the conversation and the message box.
  const [at, box] = [await card().boundingBox(), await panel.locator('[data-composer]').boundingBox()]
  must(at.y + at.height <= box.y + 1 && box.y - at.y - at.height < 20, 'the card is not right above the message box')
  must((await panel.getByRole('textbox', { name: 'Message' }).getAttribute('placeholder')) === 'Tell the assistant what to change', 'the message box does not ask for changes')
  await shot('waiting')
  return words.slice(0, 120)
})

await check('Enter in the empty message box and Escape in the details decide nothing', async () => {
  await panel.getByRole('textbox', { name: 'Message' }).press('Enter')
  await panel.getByRole('button', { name: /^(All details|Details)$/ }).click()
  const details = page.locator('[data-approval-details]')
  await details.waitFor()
  must((await details.innerText()).includes('create_dataset'), 'the raw call is not under the details')
  await shot('details')
  await page.keyboard.press('Escape')
  await details.waitFor({ state: 'detached' })
  must(await card().isVisible(), 'the approval is gone')
})

await check('closing the window keeps it waiting, and the button says so', async () => {
  await panel.getByRole('button', { name: 'Close the assistant' }).click()
  await launcher.waitFor()
  must((await launcher.getAttribute('aria-label')) === 'Assistant, your approval is needed', await launcher.getAttribute('aria-label'))
  await openWindow()
  await card().waitFor()
})

await check('a card that just came up takes no press', async () => {
  // Pressed in the same moment as it appears, as by a click meant for what stood there before.
  await panel.getByRole('button', { name: 'Close the assistant' }).click()
  await launcher.waitFor()
  await page.evaluate(() => new Promise((done) => {
    const watcher = new MutationObserver(() => {
      const approve = [...document.querySelectorAll('[data-approval] button')].find((node) => node.textContent.trim() === 'Approve')
      if (!approve) return
      watcher.disconnect()
      approve.click()
      done()
    })
    watcher.observe(document.body, { childList: true, subtree: true })
    document.querySelector('button[data-tour="top-assistant"]').click()
  }))
  await page.waitForTimeout(300)
  must(await card().isVisible(), 'the press decided')
})

await check('Approve runs it; the line says so and leads to the dataset', async () => {
  must(writes('create_dataset') === 0, 'it ran before the go')
  await decide('Approve')
  await reply('was created').waitFor()
  must(!(await card().count()), 'the card stays')
  must(writes('create_dataset') === 1, `it ran ${writes('create_dataset')} times`)
  const words = await flat(line('Created dataset'))
  must(words.includes('Approved') && words.includes('Open dataset'), words)
  must(/^Read your groups, your buckets and the files of “/.test(await flat(panel.locator('[data-steps]').last())), await flat(panel.locator('[data-steps]').last()))
  await shot('approved')
  await line('Created dataset').getByRole('link', { name: 'Open dataset' }).click()
  await page.waitForURL(/\/app\/datasets\/01/)
  await settle()
  must((await page.locator('h1').first().innerText()).startsWith('Files from'), 'the link leads to another page')
  return words
})

await check('Decline runs nothing and the line says so', async () => {
  await go('/app/buckets')
  await openWindow()
  await ask('Create a dataset for my files')
  await decide('Decline')
  await reply('You declined the change').waitFor()
  must((await flat(line('Create dataset'))).includes('Declined'), await flat(line('Create dataset')))
  must(writes('create_dataset') === 1, 'a declined call ran')
  must(JSON.stringify(toolAnswers().at(-1)) === JSON.stringify({ error: 'The user has denied this operation' }), JSON.stringify(toolAnswers().at(-1)))
})

await check('words in place of an approval decline the call and reach the assistant as they are', async () => {
  await ask('Count the lines of files')
  await card().waitFor()
  await settle()
  const words = await flat(card())
  must(words.includes('Start run “Count lines in 3 files”') && words.includes('Runs with Bash') && words.includes('wc -l'), words)
  await ask('Only the first file')
  await panel.locator('[data-note]', { hasText: 'Only the first file' }).waitFor()
  await reply('You declined').waitFor()
  const answer = toolAnswers().at(-1)
  must(answer.error === 'The user has denied this operation' && answer.person_says === 'Only the first file' && /propose it again/.test(answer.next), JSON.stringify(answer))
  must(writes('run_script') === 0, 'a call declined with words ran')
  must((await flat(line('Start run'))).includes('Declined'), 'the line does not say Declined')
  await shot('note')
})

await check('several calls are asked about one after the other', async () => {
  const write = (key) => ({ name: 'write_object', input: { bucket: 'plant-genomics-raw', key, text: `# ${key}\n` } })
  prepared = [{ text: 'Three notes.', calls: [write('walk/a.md'), write('walk/b.md'), write('walk/c.md')] }, { text: 'All said.' }]
  await ask('Write three notes')
  for (const [at, name] of [['1 of 3', 'Approve'], ['2 of 3', 'Decline'], ['3 of 3', 'Approve']]) {
    await card().locator('[data-place]', { hasText: at }).waitFor()
    await decide(name)
  }
  await reply('All said.').waitFor()
  const lines = (await panel.locator('[data-change]').allInnerTexts()).slice(-3).map((entry) => entry.replace(/\s+/g, ' ').trim())
  must(lines[0].includes('Wrote file “a.md”') && lines[1].includes('Declined') && lines[2].includes('Wrote file “c.md”'), lines.join(' | '))
  must(toolAnswers().slice(-3).map((entry) => Boolean(entry.version_id)).join() === 'true,false,true', JSON.stringify(toolAnswers().slice(-3)))
  return lines.join(' | ')
})

await check('a write over a stored file shows what changes', async () => {
  prepared = [{ calls: [{ name: 'write_object', input: { bucket: 'plant-genomics-raw', key: 'walk/a.md', text: '# walk/a.md\nOne more line\n' } }] }, { text: 'Left as it was.' }]
  await ask('Add a line')
  await card().locator('[data-line="add"]').waitFor()
  const words = await flat(card())
  must(words.includes('Replaces The stored file') && (await flat(card().locator('[data-line="add"]'))).includes('One more line') && !(await card().locator('[data-line="remove"]').count()), words)
  await decide('Decline')
  await reply('Left as it was.').waitFor()
})

const entries = () => page.locator('main').getByText('README.txt').count()
await check('a delete in the dataset editor asks in red, also when nothing else asks', async () => {
  await go('/app/datasets')
  await page.locator('main').getByText('Wheat drought response RNA-seq').first().click()
  await page.waitForURL(/\/app\/datasets\/01/)
  await settle()
  await page.goto(`${page.url().split(/[?#]/)[0]}/edit`)
  await settle()
  await openWindow()
  await access('Auto')
  must((await entries()) > 0, 'the entry is not in the editor')
  const remove = { calls: [{ name: 'delete_entity', input: { id: 's3://plant-genomics-raw/README.txt' } }] }
  prepared = [remove, { text: 'It stays.' }]
  await ask('Remove the README from this dataset')
  await card().waitFor()
  const words = await flat(card())
  must(words.includes('Delete dataset item “README.txt”') && words.includes('cannot be undone here') && words.includes('Used in'), words)
  await shot('delete')
  const before = await entries()
  await decide('Decline')
  await reply('It stays.').waitFor()
  must((await entries()) === before, 'declining removed the entry')
  prepared = [remove, { text: 'It is out.' }]
  await ask('Remove it')
  await decide('Approve')
  await reply('It is out.').waitFor()
  must((await entries()) < before, 'approving did not remove the entry')
  must((await flat(line('Deleted dataset item'))).includes('“README.txt” Approved'), await flat(line('Deleted dataset item')))
  return words.slice(0, 140)
})

await check('under Auto a write runs at once and claims no approval, and Full access does not ask before a delete', async () => {
  prepared = [{ calls: [{ name: 'write_object', input: { bucket: 'plant-genomics-raw', key: 'walk/d.md', text: 'd' } }] }, { text: 'Written.' }]
  await ask('Write a fourth note')
  await reply('Written.').waitFor()
  const words = await flat(line('Wrote file “d.md”'))
  must(!words.includes('Approved') && words.includes('Open file'), words)
  await access('Full access')
  await shot('full')
  prepared = [
    { calls: [{ name: 'create_entity', input: { types: ['Organization'], id: '#walk-lab', properties: { name: 'Walk lab' } } }] },
    { calls: [{ name: 'delete_entity', input: { id: '#walk-lab' } }] },
    { text: 'Gone at once.' },
  ]
  await ask('Add the lab and take it out again')
  await reply('Gone at once.').waitFor()
  const gone = await flat(line('Deleted dataset item'))
  must(gone.includes('Walk lab') || gone.includes('walk-lab'), gone)
  must(!gone.includes('Approved') && !(await card().count()), `Full access asked before a delete: ${gone}`)
  await access('Supervised')
})

await check('a failed change and a failed step say why without being opened', async () => {
  prepared = [{ calls: [{ name: 'write_object', input: { bucket: 'no-such-bucket', key: 'x.txt', text: 'x' } }] }, { calls: [{ name: 'get_job', input: { id: 'none' } }] }, { text: 'Neither worked.' }]
  await ask('Try the impossible')
  await decide('Approve')
  await reply('Neither worked.').waitFor()
  const words = await flat(line('Could not write file “x.txt”'))
  must(words.includes('Failed') && words.includes('Not found') && words.includes('Check its name'), words)
  must((await flat(panel.locator('[data-step-failed]').last())).startsWith('Failed: reading a run.'), await flat(panel.locator('[data-step-failed]').last()))
  await shot('failed')
  return words
})

await check('Stop ends a waiting call without running it or calling it declined', async () => {
  prepared = [{ calls: [{ name: 'write_object', input: { bucket: 'plant-genomics-raw', key: 'walk/stopped.md', text: 'x' } }] }]
  await ask('Write one more')
  await card().waitFor()
  await button('Stop').click()
  await card().waitFor({ state: 'detached' })
  must((await flat(line('Write file “stopped.md”'))).includes('Not run'), await flat(line('Write file “stopped.md”')))
})

await check('a reload while a call waits runs nothing and keeps the question', async () => {
  const before = writes('write_object')
  prepared = [{ calls: [{ name: 'write_object', input: { bucket: 'plant-genomics-raw', key: 'walk/reload.md', text: 'x' } }] }]
  await ask('Write one more')
  await card().waitFor()
  await page.reload()
  await settle()
  await openWindow()
  const words = await flat(line('Write file “reload.md”'))
  must(words.includes('Not run') && !(await card().count()) && writes('write_object') === before, words)
  must(await panel.getByText('Leaving the page stopped this answer.').isVisible(), 'the answer does not say why it ended')
})

await check('an asked text goes back into the message box and an answer can be copied', async () => {
  await panel.getByRole('button', { name: 'Put it back into the message box' }).click()
  must((await panel.getByRole('textbox', { name: 'Message' }).inputValue()) === 'Write one more', 'another text came back')
  await panel.getByRole('textbox', { name: 'Message' }).fill('')
  must((await panel.getByRole('button', { name: 'Copy the answer' }).count()) > 0, 'no answer can be copied')
})

await check('the full page asks at the same place, and a reload finds the lines again', async () => {
  await go('/app/assistant')
  const main = page.locator('main')
  await ask('Create a folder called walks', main)
  await card(main).waitFor()
  await settle()
  must((await flat(card(main))).includes('Create folder “walks”'), await flat(card(main)))
  await shot('page')
  await decide('Approve', main)
  await reply('was created', main).waitFor()
  await settle()
  await page.reload()
  await settle()
  const words = await flat(line('Created folder “walks”', main))
  must(words.includes('Approved') && words.includes('Open folder'), words)
  must(!(await card(main).count()), 'a decided call asks again after the reload')
})

await check('the Desk window asks the same way', async () => {
  await go('/app/workbench')
  await page.locator('[data-desk] [data-window]').first().waitFor()
  await page.getByRole('button', { name: 'Add to Desk' }).first().click()
  await page.getByRole('dialog', { name: 'Add to Desk' }).getByRole('button', { name: 'Add an Assistant' }).click()
  const win = page.locator('[data-desk] [data-window][data-kind="assistant"]')
  await win.waitFor()
  await settle()
  await ask('count the failed runs', win)
  await card(win).waitFor()
  await settle()
  const words = await flat(card(win))
  must(words.includes('Add a Number to the Desk') && words.includes('Title: Failed runs'), words)
  await win.scrollIntoViewIfNeeded()
  await shot('desk')
  await decide('Approve', win)
  await page.locator('[data-desk] [data-window][data-kind="number"]').waitFor()
  must((await flat(line('Added a Number', win))).includes('Approved'), await flat(line('Added a Number', win)))
})

step('no console errors', problems.length === 0, problems.slice(0, 6).join('; '))
await browser.close()
const failed = results.filter((entry) => !entry.ok).length
console.log(`${results.length - failed} of ${results.length} steps passed`)
process.exit(failed ? 1 : 0)
