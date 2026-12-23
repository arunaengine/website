// Walks the workflow import page of the real portal against `npm run sim` in headless Chrome. The node
// fetches Git sources itself; the releases the portal reads from GitHub are answered here, and any
// other request that leaves 127.0.0.1 fails the walk.
// Usage: CHROME=/usr/bin/google-chrome-stable node sim/import/walk.mjs http://127.0.0.1:<port> [shots folder]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { watchRequests } from '../settle.mjs'

const require = createRequire(new URL('../../package.json', import.meta.url))
const { chromium } = require('playwright-core')
const [base = 'http://127.0.0.1:5173', shots = ''] = process.argv.slice(2)
if (shots) mkdirSync(resolve(shots), { recursive: true })
const results = []
const outside = []
const github = []
const fonts = new Set()
// GitHub and other outside requests made while a Git source is checked and imported: must stay 0.
let gitPhase = false
const duringGit = []

function step(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'ok' : 'FAILED'}: ${name}${detail ? `, ${detail}` : ''}`)
}

// ---- The made-up GitHub: two repositories of a lab, one too large, one behind the hourly limit. ----
const HELLO = 'process HELLO {\n  script:\n  "echo hello"\n}\nworkflow {\n  HELLO()\n}\n'
const REPOS = {
  'lab/count-reads': { commit: '1'.repeat(40), files: { 'main.nf': HELLO, 'nextflow.config': 'process.cpus = 2\n', 'README.md': '# Count reads\n', 'docs/logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]) } },
  'nf-core/demo': { commit: '2'.repeat(40), files: { 'main.nf': HELLO, 'nextflow.config': 'params.input = null\n' } },
  'lab/huge': { commit: '3'.repeat(40), files: { 'main.nf': HELLO }, sizes: { 'assets/reference.fa': 70 << 20 } },
}
const ORG = [
  { name: 'demo', full_name: 'nf-core/demo', description: 'A small made-up pipeline of this walk.', archived: false, fork: false, topics: ['pipeline'], license: { spdx_id: 'MIT' }, default_branch: 'master' },
  { name: 'tools', full_name: 'nf-core/tools', description: 'Not a pipeline.', archived: false, fork: false, topics: ['python'], license: { spdx_id: 'MIT' }, default_branch: 'main' },
]
const CORS = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'X-RateLimit-Remaining, X-RateLimit-Reset' }

function githubAnswer(url) {
  const reply = (status, body, type = 'application/json', extra = {}) => ({ status, body, contentType: type, headers: { ...CORS, ...extra } })
  if (url.hostname === 'api.github.com') {
    if (url.pathname === '/orgs/nf-core/repos') return reply(200, JSON.stringify(url.searchParams.get('page') === '1' ? ORG : []))
    // nf-core/demo has two releases; the releases of lab/count-reads cannot be read; others have none.
    const releases = /^\/repos\/([^/]+\/[^/]+)\/releases$/.exec(url.pathname)
    if (releases) {
      if (releases[1] === 'nf-core/demo') return reply(200, JSON.stringify([{ tag_name: '1.2.0', prerelease: false }, { tag_name: '1.1.0', prerelease: false }]))
      if (releases[1] === 'lab/count-reads') return reply(502, '{"message":"Server Error"}')
      return reply(200, '[]')
    }
    const commit = /^\/repos\/([^/]+\/[^/]+)\/commits\/([^/]+)$/.exec(url.pathname)
    if (commit) {
      if (commit[1] === 'lab/limited') return reply(403, '{"message":"API rate limit exceeded"}', 'application/json', { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.UTC(2026, 10, 29, 15, 0) / 1000)) })
      const repo = REPOS[commit[1]]
      return repo ? reply(200, repo.commit, 'text/plain') : reply(404, '{"message":"Not Found"}')
    }
    const tree = /^\/repos\/([^/]+\/[^/]+)\/git\/trees\/([0-9a-f]{40})$/.exec(url.pathname)
    const repo = tree && REPOS[tree[1]]
    if (repo && repo.commit === tree[2]) {
      const entries = Object.entries(repo.files).map(([path, body]) => ({ path, mode: '100644', type: 'blob', size: Buffer.byteLength(body) }))
      for (const [path, size] of Object.entries(repo.sizes ?? {})) entries.push({ path, mode: '100644', type: 'blob', size })
      return reply(200, JSON.stringify({ sha: 'tree', truncated: false, tree: entries }))
    }
    return reply(404, '{"message":"Not Found"}')
  }
  const raw = /^\/([^/]+\/[^/]+)\/([0-9a-f]{40})\/(.+)$/.exec(url.pathname)
  const repo = raw && REPOS[raw[1]]
  const body = repo && repo.commit === raw[2] ? repo.files[decodeURIComponent(raw[3])] : undefined
  return body === undefined ? reply(404, '404: Not Found', 'text/plain') : reply(200, body, 'application/octet-stream')
}

async function guard(context) {
  await context.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.protocol === 'data:' || url.protocol === 'blob:' || url.hostname === '127.0.0.1') return route.continue()
    if (gitPhase && !url.hostname.startsWith('fonts.')) duringGit.push(url.href)
    if (url.hostname === 'api.github.com' || url.hostname === 'raw.githubusercontent.com') {
      const headers = request.headers()
      github.push({ url: url.href, method: request.method(), credentials: Boolean(headers.authorization || headers.cookie), referer: headers.referer ?? '' })
      return route.fulfill(githubAnswer(url))
    }
    // index.html loads its fonts from Google; blocked here and listed apart, as the portal's own request.
    if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') fonts.add(url.hostname)
    else outside.push(url.href)
    return route.abort()
  })
}

// ---- Signing in and pages, in the form of the other walks. ----
async function signIn(browser, person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } })
  await guard(context)
  const page = await context.newPage()
  const idle = watchRequests(page)
  page.setDefaultTimeout(20_000)
  const problems = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text().slice(0, 240)}`)
  })
  page.on('pageerror', (error) => problems.push(`page error: ${String(error).slice(0, 240)}`))
  page.on('response', (response) => {
    if (response.status() >= 500) problems.push(`${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`)
  })
  await page.goto(`${base}/`)
  await page.getByRole('button', { name: /^Sign in$/ }).first().click()
  await page.getByRole('button', { name: /Realm account/ }).click()
  await page.waitForURL(/__sim\/idp\/authorize/)
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await page.waitForURL(/\/app/)
  await idle()
  return { context, page, problems, idle }
}

async function shot(session, name) {
  if (shots) await session.page.screenshot({ path: resolve(shots, `${name}.png`), fullPage: true })
}

async function attempt(name, part) {
  try {
    await part()
  } catch (error) {
    step(name, false, String(error.message ?? error).split('\n')[0].slice(0, 200))
  }
}

async function open(session, name, query = '') {
  const before = session.problems.length
  await session.page.goto(`${base}/app/compute/workflows/import${query}`)
  await session.page.getByRole('heading', { name: 'Import workflow' }).waitFor()
  await session.idle()
  await shot(session, name)
  const found = session.problems.slice(before)
  step(`${name} opens the import page`, found.length === 0, found.slice(0, 4).join(' | '))
}

const source = (page, label) => page.getByRole('tablist', { name: 'Source' }).getByRole('tab', { name: label })

async function checkAndImport(session, label, name) {
  gitPhase = true
  try {
    return await checkThenImport(session, label, name)
  } finally {
    gitPhase = false
  }
}

async function checkThenImport(session, label, name) {
  const { page } = session
  await page.getByRole('button', { name: /^Check$/ }).click()
  await page.getByText('Ready to import').waitFor()
  await session.idle()
  await shot(session, `${label}-checked`)
  if (name) await page.getByRole('textbox', { name: 'Workflow name' }).fill(name)
  const created = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/compute/workflows') && response.request().method() === 'POST')
  await page.getByRole('button', { name: /^Import$/ }).click()
  const answer = await created
  await page.getByText(/is imported\./).waitFor()
  await session.idle()
  await shot(session, `${label}-imported`)
  return answer
}

async function importFiles(session, label) {
  await open(session, `${label}-files`, '?source=files')
  const { page } = session
  await page.locator('input[type=file]').setInputFiles([
    { name: 'main.nf', mimeType: 'text/plain', buffer: Buffer.from(HELLO) },
    { name: 'nextflow.config', mimeType: 'text/plain', buffer: Buffer.from('process.cpus = 2\n') },
  ])
  const answer = await checkAndImport(session, `${label}-files`, 'Hello from files')
  step(`${label} imports uploaded files`, answer.status() === 201, String(answer.status()))
}

const isPost = (path) => (response) => new URL(response.url()).pathname.endsWith(path) && response.request().method() === 'POST'

async function importBucket(session, label) {
  await open(session, `${label}-bucket`, '?source=bucket')
  const { page } = session
  await page.getByRole('button', { name: 'Choose bucket' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /plant-genomics-raw/ }).first().click()
  await page.getByPlaceholder('workflows/rnaseq/').fill('workflows/rnaseq-quant/')
  await session.idle()
  // No language and no entry file: the node finds both and checks the files when it imports.
  const told = await page.getByText('The node reads the files and checks them when you import.', { exact: false }).isVisible()
  await shot(session, `${label}-bucket-chosen`)
  const created = page.waitForResponse(isPost('/compute/workflows'))
  await page.getByRole('button', { name: /^Import$/ }).click()
  const answer = await created
  const body = JSON.parse(answer.request().postData() ?? '{}')
  // The seeded main.nf of the bucket defines no process, so the node stores it with problems.
  if (answer.status() === 201) await page.getByText(/is imported\.|Imported with problems/).waitFor()
  await session.idle()
  await shot(session, `${label}-bucket-imported`)
  const holder = answer.url().includes('/__sim/nodes/') ? answer.url().split('/__sim/nodes/')[1].split('/')[0] : 'n1'
  step(`${label} imports from a bucket through the node that holds it`, told && answer.status() === 201 && body.objects?.node_id && !body.upload, `${answer.status()}, sent to ${holder}, node_id ${body.objects?.node_id}`)

  // With an entry file the language is known: the holder of the bucket reads and checks the files first.
  await open(session, `${label}-bucket-check`, '?source=bucket')
  await page.getByRole('button', { name: 'Choose bucket' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /plant-genomics-raw/ }).first().click()
  await page.getByPlaceholder('workflows/rnaseq/').fill('workflows/rnaseq-quant/')
  await page.getByPlaceholder('Detected from files').fill('main.nf')
  const checked = page.waitForResponse(isPost('/compute/workflows/validate'))
  await page.getByRole('button', { name: /^Check$/ }).click()
  const check = await checked
  const sent = JSON.parse(check.request().postData() ?? '{}')
  await page.getByText(/^(Ready to import|Cannot be imported)$/).waitFor()
  await session.idle()
  await shot(session, `${label}-bucket-checked`)
  const same = check.url().includes(`/__sim/nodes/${holder}/`) || (holder === 'n1' && !check.url().includes('/__sim/nodes/'))
  step(`${label} has the bucket's node read and check the files`, check.status() === 200 && same && sent.objects?.entrypoint === 'main.nf' && !sent.files, `${check.status()}, ${JSON.stringify(sent.objects)}`)
}

// The whole bucket, with the folder left empty: the node answers at once with its limit, in plain words.
async function wholeBucket(session, label) {
  await open(session, `${label}-bucket-whole`, '?source=bucket')
  const { page } = session
  await page.getByRole('button', { name: 'Choose bucket' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /plant-genomics-raw/ }).first().click()
  await page.getByRole('textbox', { name: 'Workflow name' }).fill('Whole bucket import')
  const help = await page.getByText('Empty takes the whole bucket, at most 64\u00a0MiB and 1,024 files.').isVisible()
  const created = page.waitForResponse(isPost('/compute/workflows'))
  await page.getByRole('button', { name: /^Import$/ }).click()
  const answer = await created
  const said = await page.locator('[data-save-error]').filter({ hasText: 'Name the folder that holds only the workflow.' }).waitFor().then(() => true, () => false)
  await session.idle()
  const spinning = await page.getByRole('button', { name: /^Import$/ }).locator('svg').count()
  await shot(session, `${label}-bucket-whole`)
  step(`${label} imports a whole bucket: the node answers with its limit, nothing spins`, help && answer.status() === 400 && said && spinning === 0, `${answer.status()}, ${spinning} spinners`)
}

// A page that is no JSON list in place of the nf-core list: plain words and Retry, no parser text.
async function nfcoreUnread(session, label) {
  const { page } = session
  await page.route('https://api.github.com/orgs/nf-core/repos**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Sign in to the network</title>' }))
  await open(session, `${label}-nfcore-unread`)
  const said = await page.getByText('The list of nf-core pipelines could not be read: GitHub sent another page. Try again later, or give the Git address or upload the files.').waitFor().then(() => true, () => false)
  const raw = await page.getByText(/Unexpected token|is not valid JSON|Failed to fetch/).count()
  const retry = await page.getByRole('button', { name: 'Retry' }).isVisible()
  await shot(session, `${label}-nfcore-unread`)
  await page.unroute('https://api.github.com/orgs/nf-core/repos**')
  step(`${label} is told in plain words that the nf-core list could not be read`, said && raw === 0 && retry, `${raw} raw texts`)
}

async function importGithub(session, label) {
  await open(session, `${label}-git`, '?source=git')
  const { page } = session
  const before = github.length
  await page.getByPlaceholder('https://github.com/nf-core/rnaseq').fill('https://github.com/lab/count-reads')
  const unread = await page.getByText('The releases could not be read. GitHub did not answer as expected (502).').waitFor().then(() => true, () => false)
  const field = await page.getByPlaceholder('Default branch').isVisible()
  await session.idle()
  await shot(session, `${label}-git-releases-unread`)
  step(`${label} says the releases of a repository could not be read, with the text field left`, unread && field)
  const early = github.slice(before).filter((entry) => !entry.url.endsWith('/releases?per_page=100'))
  step(`${label} reads only the releases from GitHub before the check`, early.length === 0, `${early.length} other requests`)
  const told = await page.getByText(/^The node fetches the repository and checks it when you import\./).isVisible()
  await shot(session, `${label}-git-typed`)
  const fetches = github.length
  gitPhase = true
  const posted = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/compute/workflows') && response.request().method() === 'POST')
  await page.getByRole('button', { name: /^Import$/ }).click()
  const answer = await posted
  await page.getByText(/is imported\.|Imported with problems/).waitFor()
  gitPhase = false
  await session.idle()
  await shot(session, `${label}-git-imported`)
  const body = JSON.parse(answer.request().postData() ?? '{}')
  const created = await answer.json()
  step(`${label} says the node fetches and checks the repository when it imports`, told)
  step(`${label} imports a Git address that the node fetches`, answer.status() === 201 && body.git?.url === 'https://github.com/lab/count-reads' && !body.upload, `${answer.status()}, ${JSON.stringify(body.git)}`)
  step(`${label} reads nothing from GitHub for the check and the import`, github.length === fetches, `${github.length - fetches} requests`)
  step(`${label} shows the commit the node read`, Boolean(created.commit) && (await page.getByText(`commit ${created.commit.slice(0, 12)}`).isVisible()))
  return created
}

// The workflow's page reads the stored files of the version from the node, the entry file marked.
async function storedFiles(session, label, created) {
  const { page } = session
  const filesRead = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/compute/workflows/${created.workflow_id}/versions/${created.version}/files`))
  await page.goto(`${base}/app/compute/workflows/${created.workflow_id}`)
  const answer = await filesRead
  const code = page.locator('[data-version-files]')
  await code.getByRole('button', { name: /^main\.nf/ }).click()
  await code.getByText('process HELLO').first().waitFor()
  await session.idle()
  await code.scrollIntoViewIfNeeded()
  await shot(session, `${label}-version-files`)
  const rows = (await code.locator('ul > li').allTextContents()).map((text) => text.replace(/\s+/g, ' ').trim())
  const entry = rows.find((row) => row.startsWith('main.nf'))?.includes('Entry file')
  const picture = rows.find((row) => row.startsWith('docs/logo.png'))?.includes('Not text, not shown')
  const editable = await code.locator('[contenteditable="true"]').count()
  step(`${label} sees the stored files of the imported version, the entry file marked, a picture not shown`, answer.status() === 200 && rows.length === 4 && entry && picture && editable === 0, rows.join(' | '))
  await code.getByRole('button', { name: /^nextflow\.config/ }).click()
  const config = await code.getByText('process.cpus = 2').first().waitFor().then(() => true, () => false)
  step(`${label} opens one stored file's text, read only`, config)
}

async function importNfcore(session, label) {
  const { page } = session
  await open(session, `${label}-nfcore`)
  // A row shows the name without its source, which only a screen reader still hears.
  const listed = await page.getByRole('button', { name: /^nf-core\/ ?demo$/ }).isVisible()
  const tools = await page.getByText('nf-core/tools').count()
  step(`${label} lists the nf-core pipelines without other repositories`, listed && tools === 0)
  await page.getByRole('button', { name: 'Choose nf-core/demo' }).click()
  const release = page.getByRole('combobox', { name: 'Release of nf-core/demo' })
  await release.waitFor()
  await session.idle()
  await shot(session, `${label}-nfcore-chosen`)
  const shown = (await release.textContent())?.trim() ?? ''
  step(`${label} sees the releases of an nf-core pipeline, the newest chosen`, shown.startsWith('1.2.0, newest'), shown)
  const commits = github.length
  const answer = await checkAndImport(session, `${label}-nfcore`)
  const body = JSON.parse(answer.request().postData() ?? '{}')
  step(`${label} sends the chosen release to the node, which fetches it`, body.git?.url === 'https://github.com/nf-core/demo' && body.git?.revision === '1.2.0' && github.length === commits, JSON.stringify(body.git))
  step(`${label} imports an nf-core pipeline`, answer.status() === 201 && body.name === 'nf-core/demo' && body.description === 'A small made-up pipeline of this walk.', `${answer.status()}, ${body.name}`)
}

// Types an address, checks it and waits for the node's refusal in plain words.
async function refusedAddress(session, label, url, words) {
  const { page } = session
  // The portal reads a GitHub repository's releases for the choice once typing pauses; then Check.
  const named = url.startsWith('https://github.com/') ? `/repos/${new URL(url).pathname.slice(1)}/releases?` : null
  const releases = named ? page.waitForResponse((response) => response.url().includes(named)) : null
  await page.getByPlaceholder('https://github.com/nf-core/rnaseq').fill(url)
  if (releases) await releases
  await session.idle()
  gitPhase = true
  await page.getByRole('button', { name: /^Check$/ }).click()
  const said = await page.locator('[data-check-error]').filter({ hasText: words }).waitFor().then(() => true, () => false)
  gitPhase = false
  await session.idle()
  await shot(session, label)
  return said
}

async function refusals(session, label) {
  const { page } = session
  await open(session, `${label}-huge`, '?source=git')
  await page.getByRole('combobox', { name: 'Language' }).click()
  await page.getByRole('option', { name: 'Nextflow' }).click()
  step(`${label} sees the node refuse a repository above its limit`, await refusedAddress(session, `${label}-huge`, 'https://github.com/lab/huge', /larger than the node takes, at most 64\u00a0MiB/))
  step(`${label} sees the node refuse an address that is not public`, await refusedAddress(session, `${label}-private`, 'https://github.com/lab/private', 'The repository is not public. The node fetches public repositories only.'))
  step(`${label} sees the node refuse a host it may not fetch from`, await refusedAddress(session, `${label}-blocked`, 'https://git.lab.internal/flows/count-reads', 'The node may not fetch from this address.'))
  step(`${label} sees the node find no repository at an unknown address`, await refusedAddress(session, `${label}-unknown`, 'https://github.com/lab/unknown', 'The node found no repository at this address.'))

  // A node that does not answer: the check is not confirmed and not sent again by itself.
  let asked = 0
  await page.route('**/compute/workflows/validate', (route) => {
    asked++
    return route.abort('connectionreset')
  })
  const silent = await refusedAddress(session, `${label}-silent`, 'https://github.com/lab/count-reads', /check (is )?(un|not )confirmed/i)
  await session.idle()
  await page.unroute('**/compute/workflows/validate')
  const importable = await page.getByRole('button', { name: /^Import$/ }).isEnabled()
  step(`${label} is told a silent node did not confirm the check, sent once`, silent && asked === 1 && !importable, `${asked} checks sent`)

  await page.getByPlaceholder('https://github.com/nf-core/rnaseq').fill('https://git.example.org/plant/count-reads')
  await page.getByRole('combobox', { name: 'Language' }).click()
  await page.getByRole('option', { name: 'Snakemake' }).click()
  gitPhase = true
  await page.getByRole('button', { name: /^Check$/ }).click()
  const ready = await page.getByText('Ready to import').waitFor().then(() => true, () => false)
  gitPhase = false
  await session.idle()
  await shot(session, `${label}-other-host`)
  step(`${label} checks a repository on another Git host through the node`, ready)
  await source(page, 'WorkflowHub').click()
  const hub = await page.locator('[data-needs-node]').getByText(/WorkflowHub.*Git URL/).isVisible()
  await shot(session, `${label}-workflowhub`)
  step(`${label} is told how a WorkflowHub entry with a Git repository is imported`, hub)
}

/** The realm token the page sends, to look up workflow ids as the page does. */
async function tokenOf(session) {
  const seen = session.page.waitForRequest((request) => Boolean(request.headers().authorization))
  await session.page.goto(`${base}/app/compute?tab=workflows`)
  return (await seen).headers().authorization
}

async function workflowNamed(session, name) {
  const answer = await fetch(`${base}/api/v1/compute/workflows`, { headers: { Authorization: await tokenOf(session) } })
  return (await answer.json()).items.find((entry) => entry.name === name)
}

async function newVersion(session, label) {
  const { page } = session
  const counts = await workflowNamed(session, 'RNA-seq counts')
  await page.goto(`${base}/app/compute/workflows/${counts.workflow_id}`)
  await page.getByRole('link', { name: 'Import a newer version' }).click()
  await page.getByRole('heading', { name: 'Import a new version' }).waitFor()
  await session.idle()
  await shot(session, `${label}-version`)
  const next = String(Number(counts.latest_version) + 1)
  await page.getByRole('button', { name: 'Choose nf-core/demo' }).click()
  await page.getByRole('combobox', { name: 'Release of nf-core/demo' }).waitFor()
  await session.idle()
  gitPhase = true
  await page.getByRole('button', { name: /^Check$/ }).click()
  await page.getByText('Ready to import').waitFor()
  await session.idle()
  await shot(session, `${label}-version-checked`)
  const added = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/compute/workflows/${counts.workflow_id}/versions`) && response.request().method() === 'POST')
  await page.getByRole('button', { name: `Import version ${next}` }).click()
  const answer = await added
  await page.getByText(`Version ${next} of RNA-seq counts is imported.`).waitFor()
  gitPhase = false
  await session.idle()
  await shot(session, `${label}-version-imported`)
  const body = JSON.parse(answer.request().postData() ?? '{}')
  step(`${label} imports version ${next} into an existing workflow from a Git source`, answer.status() === 201 && body.message === 'Imported from release 1.2.0' && body.git?.url === 'https://github.com/nf-core/demo' && !body.upload, `${answer.status()}, ${body.message}`)
}

async function versionRefused(session, label) {
  const { page } = session
  const quality = await workflowNamed(session, 'Read quality')
  await page.goto(`${base}/app/compute/workflows/${quality.workflow_id}`)
  await page.getByRole('heading', { name: 'Read quality' }).first().waitFor()
  await session.idle()
  const offered = await page.getByRole('link', { name: 'Import a newer version' }).count()
  await open(session, `${label}-version-refused`, `?into=${quality.workflow_id}`)
  const said = await page.getByText('You may not add versions to Read quality. This imports a new workflow.').isVisible()
  step(`${label} may not add a version to a workflow of another group, and is told so`, offered === 0 && said)
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  const member = await signIn(browser, 'Lena Fischer')
  step('member signs in', member.page.url().includes('/app'))
  await attempt('member imports uploaded files', () => importFiles(member, 'member'))
  await attempt('member imports from a bucket', () => importBucket(member, 'member'))
  await attempt('member imports a whole bucket', () => wholeBucket(member, 'member'))
  await attempt('member reads an nf-core list that is no list', () => nfcoreUnread(member, 'member'))
  await attempt('member imports from a GitHub address', async () => {
    const created = await importGithub(member, 'member')
    if (created?.workflow_id) await storedFiles(member, 'member', created)
  })
  await attempt('member imports from the nf-core list', () => importNfcore(member, 'member'))
  await attempt('member sees the refusals', () => refusals(member, 'member'))
  await attempt('member imports a new version', () => newVersion(member, 'member'))
  await attempt('member opens the import from the Workflows tab', async () => {
    await member.page.goto(`${base}/app/compute?tab=catalog`)
    await member.page.locator('[data-create="import"]').click()
    await member.page.waitForURL(/\/compute\/workflows\/import$/)
    step('member opens the import from the Workflows tab', true)
  })
  await member.context.close()
  const reader = await signIn(browser, 'Tom Becker')
  await attempt('reader is refused a new version', () => versionRefused(reader, 'reader'))
  await reader.context.close()
  const viewer = await signIn(browser, 'Paul Schneider')
  await attempt('viewer is offered no import', async () => {
    await open(viewer, 'viewer-git', '?source=git')
    const told = await viewer.page.getByText(/You need write access in .* to import workflows\./).isVisible()
    const offered = (await viewer.page.getByRole('button', { name: /^(Check|Import)$/ }).count()) + (await viewer.page.getByPlaceholder('https://github.com/nf-core/rnaseq').count())
    step('viewer who may only read is offered no import', told && offered === 0, `${offered} controls`)
  })
  await viewer.context.close()
  for (const [person, label] of [['Jonas Weber', 'group-admin'], ['Maria Keller', 'realm-admin']]) {
    const session = await signIn(browser, person)
    await open(session, `${label}-nfcore`)
    await open(session, `${label}-files`, '?source=files')
    await session.context.close()
  }
} finally {
  await browser.close()
}
step('no request leaves 127.0.0.1 except the answered GitHub ones', outside.length === 0, outside.slice(0, 4).join(' | '))
if (fonts.size) console.log(`Blocked font requests of index.html: ${[...fonts].join(', ')}`)
console.log(`Requests to GitHub or another outside host while a Git source is checked and imported: ${duringGit.length}`)
step('the node fetches every Git source: no outside request during Git checks and imports', duringGit.length === 0, duringGit.slice(0, 4).join(' | '))
step('GitHub gets no credentials and no referrer', github.every((entry) => !entry.credentials && !entry.referer), `${github.length} GitHub requests`)
const state = await (await fetch(`${base}/__sim/state.json`)).json()
const ours = state.missed.filter((entry) => /^\/compute\/workflows/.test(entry.path))
console.log(`501 answers of the workflow routes: ${ours.length}`)
for (const entry of ours) console.log(`  ${entry.count}x ${entry.method} ${entry.path}`)
console.log(`Calls to the wrong node: ${state.misdirected.length}`)
for (const entry of state.misdirected) console.log(`  ${entry.path} asked ${entry.node}, held by ${entry.owner}`)
console.log(`${results.filter((entry) => !entry.ok).length} of ${results.length} steps failed`)
