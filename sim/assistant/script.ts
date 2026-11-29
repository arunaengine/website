// The scripted example assistant: it reads the last request and the tool results of this turn,
// then answers with one prepared step. Tool results are data: only fields are read from them.
import { DENIAL_MESSAGE } from '../../src/lib/assistant/types'
import { studioStep, studioTurn } from './studio'
import { appletStep, appletTurn } from './applet'
import { deskStep, deskTurn } from './desk'

type Input = Record<string, unknown>

export interface Done {
  name: string
  input: Input
  output: any
}

export interface Step {
  text: string
  call?: { name: string; input: Input }
}

export interface Turn {
  asked: string
  done: Done[]
  /** No assistant message came before, so this is the first reply of the chat. */
  first: boolean
  /** What the assistant said last before this request. */
  previous?: string
  tools: Set<string>
  now: number
}

export const NOTE = 'This is a scripted example, not a language model.'
export const ABILITIES = [
  'what is in my groups',
  'find something by a word, for example "find soil"',
  'what ran lately',
  'why did my last run fail',
  'create a dataset for files of a bucket',
  'start a run that counts the lines of files',
  'create a folder in a bucket',
  'how do I create a bucket',
  'how do I show this table to others',
  'how do I check my reads',
  'in the Workflow Studio: check new reads every night',
  'in the applet builder: help me build this applet',
  'on the Desk of the Workbench: count the failed runs',
]
const STOP = new Set(['the', 'and', 'for', 'from', 'with', 'files', 'file', 'dataset', 'datasets', 'create', 'make', 'new', 'start', 'run', 'tool', 'on', 'my', 'all', 'some', 'please', 'bucket', 'folder', 'called', 'named', 'find', 'search', 'about', 'what', 'where', 'can', 'you', 'count', 'lines', 'of', 'in', 'a', 'an'])

/** A realm value shown in prose: one line, no Markdown control characters, bounded. */
export function plain(value: unknown, limit = 120): string {
  const text = String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[`*_[\]()<>#|\\]/g, '').trim()
  return text.length > limit ? `${text.slice(0, limit - 3)}...` : text
}

function when(iso: unknown): string {
  const date = new Date(String(iso))
  if (Number.isNaN(date.getTime())) return 'an unknown time'
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

function same(left: Input, right: Input): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

const call = (name: string, input: Input, text = ''): Step => ({ text, call: { name, input } })
const say = (text: string): Step => ({ text })

function failure(output: any): string | null {
  if (!output || typeof output !== 'object' || typeof output.error !== 'string') return null
  return output.error
}

function stopped(name: string, output: any): Step | null {
  const error = failure(output)
  if (error === null) return null
  if (error === DENIAL_MESSAGE) return say('You declined the change, so nothing was changed.')
  return say(`The tool ${name} did not succeed. Its answer, as data: "${plain(error, 300)}"`)
}

/** The word to search for: quoted text, or the first word that is not a request word. */
export function termOf(asked: string): string {
  const quoted = /["“']([^"”']{2,60})["”']/.exec(asked)?.[1]
  if (quoted) return quoted.trim()
  const named = /\b(?:called|named|about|for)\s+([\w.-]{2,60})/i.exec(asked)?.[1]
  if (named && !STOP.has(named.toLowerCase())) return named
  return asked.toLowerCase().split(/[^\w.-]+/).find((word) => word.length > 2 && !STOP.has(word)) ?? ''
}

class Plan {
  constructor(readonly turn: Turn) {}

  /** The output of a call made in this turn, or undefined while it has not run. */
  result(name: string, input: Input): any {
    return this.turn.done.find((entry) => entry.name === name && same(entry.input, input))?.output
  }

  /** Every bucket page, following `next_cursor`; a Step while a page is missing. */
  buckets(): any[] | Step {
    const all: any[] = []
    let input: Input = {}
    for (;;) {
      const page = this.result('list_buckets', input)
      if (page === undefined) return call('list_buckets', input)
      const stop = stopped('list_buckets', page)
      if (stop) return stop
      all.push(...(Array.isArray(page.buckets) ? page.buckets : []))
      if (typeof page.next_cursor !== 'string' || !page.next_cursor) return all
      input = { cursor: page.next_cursor }
    }
  }

  groups(lead: string): any[] | Step {
    const groups = this.result('list_groups', {})
    if (groups === undefined) return call('list_groups', {}, lead)
    return stopped('list_groups', groups) ?? (Array.isArray(groups.groups) ? groups.groups : [])
  }

  /** A bucket named in the request, else the first bucket of one of the person's groups. */
  target(lead: string): { group: any; bucket: any } | Step {
    const groups = this.groups(lead)
    if (!Array.isArray(groups)) return groups
    const buckets = this.buckets()
    if (!Array.isArray(buckets)) return buckets
    const own = buckets.filter((entry) => groups.some((group) => group.group_id === entry.group_id))
    const asked = this.turn.asked.toLowerCase()
    const bucket = own.find((entry) => asked.includes(String(entry.bucket).toLowerCase())) ?? own[0]
    if (!bucket) return say('None of your groups has a bucket yet, so there is nothing to work on.')
    return { group: groups.find((group) => group.group_id === bucket.group_id), bucket }
  }

  /** The files a request names in the bucket, else its first three files. */
  files(bucket: string): { files: any[]; named: boolean } | Step {
    const input = { bucket, limit: 200 }
    const page = this.result('list_objects', input)
    if (page === undefined) return call('list_objects', input)
    const stop = stopped('list_objects', page)
    if (stop) return stop
    const all = (Array.isArray(page.objects) ? page.objects : []).filter((entry: any) => typeof entry.key === 'string' && !entry.key.endsWith('/') && !entry.key.startsWith('.aruna/'))
    const words = this.turn.asked.toLowerCase().split(/[^\w.-]+/).filter((word) => word.length > 2 && !STOP.has(word) && word !== bucket)
    const named = all.filter((entry: any) => words.some((word) => entry.key.toLowerCase().includes(word)))
    return named.length ? { files: named.slice(0, 10), named: true } : { files: all.slice(0, 3), named: false }
  }
}

function groupsPlan(plan: Plan): Step {
  const groups = plan.groups('Reading your groups and buckets.')
  if (!Array.isArray(groups)) return groups
  const buckets = plan.buckets()
  if (!Array.isArray(buckets)) return buckets
  if (!groups.length) return say('You are not a member of any group yet.')
  const lines = groups.map((group) => {
    const roles = (group.roles ?? []).map((role: any) => plain(role.name)).join(', ') || 'none'
    const own = buckets.filter((entry) => entry.group_id === group.group_id).map((entry) => plain(entry.bucket))
    const list = own.map((name) => `\n  - ${name}`).join('')
    return `- **${plain(group.display_name)}** (your roles: ${roles}): ${own.length ? `${own.length} ${own.length === 1 ? 'bucket' : 'buckets'}${list}` : 'no buckets'}`
  })
  return say(`You are a member of ${groups.length} ${groups.length === 1 ? 'group' : 'groups'}.\n\n${lines.join('\n')}`)
}

function findPlan(plan: Plan): Step {
  const q = termOf(plan.turn.asked)
  if (q.length < 2) return say('Tell me a word to search for, for example: find soil.')
  const found = plan.result('search', { q })
  if (found === undefined) return call('search', { q }, `Searching for "${plain(q)}".`)
  const stop = stopped('search', found)
  if (stop) return stop
  const results = found.results ?? {}
  const parts: string[] = []
  const documents = results.documents?.hits ?? []
  if (documents.length) parts.push(`Datasets and the files they describe:\n${documents.map((hit: any) => `- [${plain(hit.title) || 'Untitled'}](/app/datasets/${encodeURIComponent(String(hit.document_id))})${(hit.subject_types ?? []).some((type: string) => type.endsWith('File')) ? ', a file entry' : ''}`).join('\n')}`)
  const buckets = results.buckets?.hits ?? []
  if (buckets.length) parts.push(`Buckets: ${buckets.map((hit: any) => plain(hit.bucket)).join(', ')}`)
  const groups = results.groups?.hits ?? []
  if (groups.length) parts.push(`Groups: ${groups.map((hit: any) => plain(hit.display_name)).join(', ')}`)
  const scope = 'The search covers datasets, buckets, groups and people. To find a file by its name inside a bucket, use the search on the [Data](/app/buckets) page.'
  if (!parts.length) return say(`Nothing matched "${plain(q)}". ${scope}`)
  return say(`For "${plain(q)}" the search found:\n\n${parts.join('\n\n')}\n\n${scope}`)
}

function recentPlan(plan: Plan): Step {
  const input = { limit: 10 }
  const page = plan.result('list_jobs', input)
  if (page === undefined) return call('list_jobs', input, 'Reading your newest runs.')
  const stop = stopped('list_jobs', page)
  if (stop) return stop
  const jobs: any[] = Array.isArray(page.jobs) ? page.jobs : []
  if (!jobs.length) return say('You have no runs on this node yet.')
  const lines = jobs.map((job) => `- [Run from ${when(job.created_at)}](/app/runs/${encodeURIComponent(String(job.job_id))}): ${plain(job.state)}`)
  const more = page.next_cursor ? '\n\nMore runs exist; the [Runs](/app/compute?tab=runs) page lists all of them.' : ''
  return say(`Your ${jobs.length} newest ${jobs.length === 1 ? 'run' : 'runs'} on this node:\n\n${lines.join('\n')}${more}`)
}

function failedPlan(plan: Plan): Step {
  const input = { state: 'failed', limit: 1 }
  const page = plan.result('list_jobs', input)
  if (page === undefined) return call('list_jobs', input, 'Looking for your newest failed run.')
  const stop = stopped('list_jobs', page)
  if (stop) return stop
  const job = (Array.isArray(page.jobs) ? page.jobs : [])[0]
  if (!job) return say('None of your runs on this node failed.')
  const id = String(job.job_id)
  const view = plan.result('get_job', { id })
  if (view === undefined) return call('get_job', { id })
  const failed = stopped('get_job', view)
  if (failed) return failed
  const log = [view.result?.stderr, view.result?.stdout].find((entry) => typeof entry === 'string' && entry.trim()) as string | undefined
  const lines = (log ?? '').split('\n').filter((line) => line.trim()).slice(-4).map((line) => line.replace(/`{3,}/g, "'''").slice(0, 200))
  const exit = typeof view.result?.exit_code === 'number' ? ` with exit code ${view.result.exit_code}` : ''
  const parts = [`Your newest failed run on this node started ${when(view.started_at ?? view.created_at)} and failed${exit}.`]
  if (typeof view.error?.message === 'string') parts.push(`The node gave this reason: "${plain(view.error.message, 300)}"`)
  if (lines.length) parts.push(`The last lines of its log:\n\n\`\`\`text\n${lines.join('\n')}\n\`\`\``)
  if (!lines.length && typeof view.error?.message !== 'string') parts.push('The run left no log and no reason.')
  parts.push(`[Open the run](/app/runs/${encodeURIComponent(id)})`)
  return say(parts.join('\n\n'))
}

function nameOf(asked: string, fallback: string): string {
  const named = /\b(?:called|named)\s+["“']?([^"”'\n]{2,60}?)["”']?(?:$|[.,!?])/i.exec(asked)?.[1] ?? /["“']([^"”']{2,60})["”']/.exec(asked)?.[1]
  return named ? plain(named.trim(), 60) : fallback
}

function stamp(now: number): string {
  return new Date(now).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
}

function datasetPlan(plan: Plan): Step {
  const target = plan.target('Looking at your groups and buckets first.')
  if (!('bucket' in target)) return target
  const bucket = String(target.bucket.bucket)
  const picked = plan.files(bucket)
  if (!('files' in picked)) return picked
  if (!picked.files.length) return say(`The bucket ${plain(bucket)} holds no files yet, so there is nothing to describe.`)
  const name = nameOf(plan.turn.asked, `Files from ${plain(bucket)}`)
  const done = plan.turn.done.find((entry) => entry.name === 'create_dataset')
  if (!done) {
    const files = picked.files.map((entry: any) => ({ '@id': `s3://${bucket}/${entry.key}`, '@type': 'File', name: String(entry.key).split('/').pop(), contentUrl: `s3://${bucket}/${entry.key}`, contentSize: String(entry.size), encodingFormat: entry.content_type }))
    const rocrate = {
      '@context': 'https://w3id.org/ro/crate/1.3/context',
      '@graph': [
        { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', conformsTo: { '@id': 'https://w3id.org/ro/crate/1.3' }, about: { '@id': './' } },
        { '@id': './', '@type': 'Dataset', name, description: `${files.length} ${files.length === 1 ? 'file' : 'files'} of the bucket ${bucket}.`, datePublished: new Date(plan.turn.now).toISOString().slice(0, 10), hasPart: files.map((file: any) => ({ '@id': file['@id'] })) },
        ...files,
      ],
    }
    const which = picked.named ? 'the files you named' : `the first ${files.length} files`
    return call('create_dataset', { group_id: target.bucket.group_id, path: `assistant/${bucket}-${stamp(plan.turn.now)}`, rocrate }, `I prepared the dataset "${name}" with ${which} of ${plain(bucket)}. It is created only after you approve it.`)
  }
  const stop = stopped('create_dataset', done.output)
  if (stop) return stop
  const id = String(done.output?.document_id ?? '')
  return say(`The dataset "${name}" was created in ${plain(target.group?.display_name ?? 'your group')} with ${picked.files.length} ${picked.files.length === 1 ? 'file' : 'files'}. [Open the dataset](/app/datasets/${encodeURIComponent(id)})`)
}

function runPlan(plan: Plan): Step {
  const target = plan.target('Looking at your groups and buckets first.')
  if (!('bucket' in target)) return target
  const bucket = String(target.bucket.bucket)
  const picked = plan.files(bucket)
  if (!('files' in picked)) return picked
  if (!picked.files.length) return say(`The bucket ${plain(bucket)} holds no files yet, so there is nothing to run on.`)
  const done = plan.turn.done.find((entry) => entry.name === 'run_script')
  const count = `${picked.files.length} ${picked.files.length === 1 ? 'file' : 'files'}`
  if (!done) {
    const inputs = picked.files.map((entry: any, index: number) => {
      const file = `${index + 1}-${String(entry.key).split('/').pop()}`
      return { bucket, key: entry.key, dest_key: file, container_path: `/work/inputs/${file}`, mode: 'snapshot' }
    })
    const input = { group_id: target.bucket.group_id, name: `Count lines in ${count}`, bucket, runtime: 'bash', script: 'wc -l /work/inputs/*', inputs }
    return call('run_script', input, `I prepared a run that counts the lines of ${count} in ${plain(bucket)}. It starts only after you approve it.`)
  }
  const stop = stopped('run_script', done.output)
  if (stop) return stop
  const id = String(done.output?.job_id ?? '')
  return say(`The run started and is ${plain(done.output?.state ?? 'queued')}. [Follow the run](/app/runs/${encodeURIComponent(id)})`)
}

function folderPlan(plan: Plan): Step {
  const target = plan.target('Looking at your groups and buckets first.')
  if (!('bucket' in target)) return target
  const bucket = String(target.bucket.bucket)
  const asked = nameOf(plan.turn.asked, '')
  const folder = asked.toLowerCase().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'notes'
  const done = plan.turn.done.find((entry) => entry.name === 'write_object')
  if (!done) {
    const why = asked ? '' : ' You gave no name, so I chose "notes".'
    return call('write_object', { bucket, key: `${folder}/`, text: '' }, `I prepared the folder ${folder} in ${plain(bucket)}.${why} It is created only after you approve it.`)
  }
  const stop = stopped('write_object', done.output)
  if (stop) return stop
  return say(`The folder ${folder} now exists in ${plain(bucket)}. [Open the bucket](/app/buckets/${encodeURIComponent(bucket)})`)
}

const GUIDES = {
  bucket: 'The assistant has no tool that makes buckets, so here are the steps:\n\n1. Open [New bucket](/app/buckets?create=bucket) on the Data page.\n2. Choose the group and a name.\n3. Choose **Create bucket**.',
  share: 'To show a table to others:\n\n1. Open the bucket that holds the table on the [Data](/app/buckets) page.\n2. Open the menu of the table\'s row.\n3. Choose **Copy link for members** for people in your group, or **Share** for a share link to people outside it, where the bucket allows it.\n4. **Make public** opens the file to everyone; use it only for data that may be public.',
  reads: 'To check your reads:\n\n1. Open the [Workflows](/app/compute?tab=workflows) tab of Compute.\n2. Choose a read quality workflow; this example realm offers FastQC.\n3. Pick your read files as input and start the run.\n4. Open its report from the [Runs](/app/compute?tab=runs) tab once it finishes.\n\nOn the Data page, the menu of a reads file also offers **Run workflow** where it applies.',
}

type Intent = 'failed' | 'folder' | 'bucket' | 'dataset' | 'run' | 'recent' | 'share' | 'reads' | 'find' | 'groups'

export function intentOf(asked: string): Intent | null {
  const text = asked.toLowerCase()
  const create = /\b(create|make|new|add|set up)\b/.test(text)
  if (/\bfail(ed|ure|s)?\b/.test(text)) return 'failed'
  if (create && /\bfolders?\b/.test(text)) return 'folder'
  if (/\bbuckets?\b/.test(text) && (create || /\bhow\b/.test(text))) return 'bucket'
  if (create && /\bdatasets?\b/.test(text)) return 'dataset'
  if (/\b(start|launch)\b.*\brun\b|\brun\b.*\bon\b.*\bfiles?\b|\bcount\b.*\blines\b/.test(text)) return 'run'
  if (/\b(ran|runs|jobs?|lately|recently)\b/.test(text)) return 'recent'
  if (/\b(show|share|send)\b/.test(text) && /\b(table|others|colleagues|people)\b/.test(text)) return 'share'
  if (/\breads?\b/.test(text) && /\b(check|quality|qc)\b/.test(text)) return 'reads'
  if (/\b(find|search|look for|where is)\b/.test(text)) return 'find'
  if (/\bgroups?\b|\bwhat is in\b|\bwhat do i have\b/.test(text)) return 'groups'
  return null
}

const NEEDS: Record<Intent, string[]> = {
  failed: ['list_jobs', 'get_job'],
  folder: ['list_groups', 'list_buckets', 'write_object'],
  bucket: [],
  dataset: ['list_groups', 'list_buckets', 'list_objects', 'create_dataset'],
  run: ['list_groups', 'list_buckets', 'list_objects', 'run_script'],
  recent: ['list_jobs'],
  share: [],
  reads: [],
  find: ['search'],
  groups: ['list_groups', 'list_buckets'],
}
const PLANS: Record<Intent, (plan: Plan) => Step> = {
  failed: failedPlan,
  folder: folderPlan,
  bucket: () => say(GUIDES.bucket),
  dataset: datasetPlan,
  run: runPlan,
  recent: recentPlan,
  share: () => say(GUIDES.share),
  reads: () => say(GUIDES.reads),
  find: findPlan,
  groups: groupsPlan,
}

/** The next step of the script for this turn, with the scripted note on the chat's first reply. */
export function nextStep(turn: Turn): Step {
  const intent = intentOf(turn.asked)
  let step: Step
  if (studioTurn(turn)) step = studioStep(turn)
  else if (appletTurn(turn)) step = appletStep(turn)
  else if (deskTurn(turn)) step = deskStep(turn)
  else if (!intent) step = say(`This example assistant answers only prepared requests. It can answer:\n\n${ABILITIES.map((entry) => `- ${entry}`).join('\n')}`)
  else if (NEEDS[intent].some((name) => !turn.tools.has(name))) step = say('The node tools are not available in this chat, so this example cannot read or change the realm.')
  else step = PLANS[intent](new Plan(turn))
  if (!turn.first) return step
  return { ...step, text: step.text ? `${NOTE} ${step.text}` : NOTE }
}
