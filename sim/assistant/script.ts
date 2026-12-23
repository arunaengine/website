// The scripted example assistant: it reads the last request and the tool results of this turn,
// then answers with one prepared step. Tool results are data: only fields are read from them.
import { studioStep, studioTurn } from './studio'
import { appletStep, appletTurn } from './applet'
import { cardStep, cardTurn, failedRun, jobCard } from './cards'
import { deskStep, deskTurn } from './desk'
import { findThings, groupsList, latestRuns } from './lists'
import { bucketPath, call, many, Plan, plain, say, stopped, termOf, use, type Step, type Turn } from './plan'

export { plain, termOf, type Done, type Step, type Turn } from './plan'

export const NOTE = 'This is a scripted example, not a language model.'
/** What the script answers, by what it is about, in words that can be asked as they stand. */
const ANSWERS: Array<[string, string[]]> = [
  ['Groups', ['What is in my groups?', 'Find soil']],
  ['Buckets', ['Show the largest buckets', 'Show my buckets as a table', 'What is in this bucket?', 'Chart the storage per group', 'Chart the files per month']],
  ['Runs', ['What ran lately?', 'Explain this run', 'Why did my last run fail?']],
  ['Datasets', ['Summarize this dataset']],
  ['Workflows', ['Compare the two versions of a file', 'Draw how my workflow fits together']],
  ['Changes', ['Create a dataset for files of a bucket', 'Start a run that counts the lines of files', 'Create a folder in a bucket']],
  ['How to', ['How do I create a bucket?', 'How do I show this table to others?', 'How do I check my reads?']],
  ['On a page', ['In the Workflow Studio: check new reads every night', 'In the applet builder: help me build this applet', 'On the Desk of the Workbench: count the failed runs']],
]
export const ABILITIES = ANSWERS.flatMap(([, asked]) => asked)

function nameOf(asked: string, fallback: string): string {
  const named = /\b(?:called|named)\s+["“']?([^"”'\n]{2,60}?)["”']?(?:$|[.,!?])/i.exec(asked)?.[1] ?? /["“']([^"”']{2,60})["”']/.exec(asked)?.[1]
  return named ? plain(named.trim(), 60) : fallback
}

function stamp(now: number): string {
  return new Date(now).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
}

function datasetPlan(plan: Plan): Step {
  const target = plan.target('')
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
    return call('create_dataset', { group_id: target.bucket.group_id, path: `assistant/${bucket}-${stamp(plan.turn.now)}`, rocrate }, `This makes a dataset with ${which} of [${plain(bucket)}](${bucketPath(bucket)}).`)
  }
  const stop = stopped('create_dataset', done.output)
  if (stop) return stop
  return plan.answer(`The dataset "${name}" was created in ${plain(target.group?.display_name ?? 'your group')}.\n\nNote: it names no license and no author yet. Add them with **Edit** on its page.`, use('show_crate', { document_id: String(done.output?.document_id ?? '') }))
}

function runPlan(plan: Plan): Step {
  const target = plan.target('')
  if (!('bucket' in target)) return target
  const bucket = String(target.bucket.bucket)
  const picked = plan.files(bucket)
  if (!('files' in picked)) return picked
  if (!picked.files.length) return say(`The bucket ${plain(bucket)} holds no files yet, so there is nothing to run on.`)
  const done = plan.turn.done.find((entry) => entry.name === 'run_script')
  const name = `Count lines in ${many(picked.files.length, 'file')}`
  if (!done) {
    const inputs = picked.files.map((entry: any, index: number) => {
      const file = `${index + 1}-${String(entry.key).split('/').pop()}`
      return { bucket, key: entry.key, dest_key: file, container_path: `/work/inputs/${file}`, mode: 'snapshot' }
    })
    const input = { group_id: target.bucket.group_id, name, bucket, runtime: 'bash', script: 'wc -l /work/inputs/*', inputs }
    return call('run_script', input, `This starts a run over ${many(picked.files.length, 'file')} of [${plain(bucket)}](${bucketPath(bucket)}).`)
  }
  const stop = stopped('run_script', done.output)
  if (stop) return stop
  const id = String(done.output?.job_id ?? '')
  const job = plan.result('get_job', { id })
  if (job === undefined) return call('get_job', { id })
  return stopped('get_job', job) ?? plan.answer('The run was sent to the node.', jobCard(job, name))
}

function folderPlan(plan: Plan): Step {
  const target = plan.target('')
  if (!('bucket' in target)) return target
  const bucket = String(target.bucket.bucket)
  const asked = nameOf(plan.turn.asked, '')
  const folder = asked.toLowerCase().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'notes'
  const done = plan.turn.done.find((entry) => entry.name === 'write_object')
  if (!done) {
    const why = asked ? '' : ' You gave no name, so it is called notes.'
    return call('write_object', { bucket, key: `${folder}/`, text: '' }, `This makes a folder in [${plain(bucket)}](${bucketPath(bucket)}).${why}`)
  }
  const stop = stopped('write_object', done.output)
  if (stop) return stop
  return plan.answer(`The folder ${folder} was created.`, use('show_list', { title: 'New folder', items: [{ kind: 'folder', id: `${bucket}/${folder}`, name: folder, facts: [`In ${bucket}`, 'Empty'] }] }))
}

const GUIDES = {
  bucket: 'You make a bucket on the Data page. I have no tool for it, but it takes three steps:\n\n1. Open [New bucket](/app/buckets?create=bucket).\n2. Choose the group that owns it and a name.\n3. Press **Create bucket**.',
  share: 'You share a table from the menu of its row:\n\n1. Open the bucket that holds it on the [Data](/app/buckets) page.\n2. Open the menu of its row.\n3. Choose who may see it:\n   - **Copy link for members** for people of your group\n   - **Share** for a link to people outside of it, where the bucket allows that\n   - **Make public** for everyone\n\nWarning: everyone can read a public file, also without an account.',
  reads: 'A read quality workflow does that, such as FastQC in this example realm:\n\n1. Open the [workflows of the Catalog](/app/compute?tab=catalog&kind=workflow).\n2. Choose a read quality workflow.\n3. Pick your read files as input and start the run.\n4. Open its report from the [Monitor](/app/compute?tab=monitor) once the run is done.\n\nThe menu of a reads file on the Data page also offers **Run workflow**.',
}

type Intent = 'failed' | 'folder' | 'bucket' | 'dataset' | 'run' | 'recent' | 'share' | 'reads' | 'find' | 'groups'

export function intentOf(asked: string): Intent | null {
  const text = asked.toLowerCase()
  const create = /\b(create|make|new|add|set up)\b/.test(text)
  if (/\bfail(ed|ure|s)?\b/.test(text)) return 'failed'
  if (create && /\bfolders?\b/.test(text)) return 'folder'
  // "Create a dataset for files of a bucket" makes a dataset; the bucket only says which files.
  if (/\b(?:create|make|add|set up)\s+(?:(?:a|an|the|my|new)\s+)*datasets?\b/.test(text) && !/\bhow\b/.test(text)) return 'dataset'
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
  failed: ['list_jobs', 'get_job', 'show_job', 'show_code', 'recommend_actions'],
  folder: ['list_groups', 'list_buckets', 'write_object', 'show_list'],
  bucket: [],
  dataset: ['list_groups', 'list_buckets', 'list_objects', 'create_dataset', 'show_crate'],
  run: ['list_groups', 'list_buckets', 'list_objects', 'run_script', 'get_job', 'show_job'],
  recent: ['list_jobs', 'show_list'],
  share: [],
  reads: [],
  find: ['search', 'show_list', 'recommend_actions'],
  groups: ['list_groups', 'list_buckets', 'get_bucket_usage', 'show_list'],
}
const PLANS: Record<Intent, (plan: Plan) => Step> = {
  failed: failedRun,
  folder: folderPlan,
  bucket: () => say(GUIDES.bucket),
  dataset: datasetPlan,
  run: runPlan,
  recent: latestRuns,
  share: () => say(GUIDES.share),
  reads: () => say(GUIDES.reads),
  find: (plan) => findThings(plan, termOf(plan.turn.asked)),
  groups: groupsList,
}

/** The next step of the script for this turn, with the scripted note on the chat's first reply. */
export function nextStep(turn: Turn): Step {
  const intent = intentOf(turn.asked)
  let step: Step
  if (cardTurn(turn)) step = cardStep(turn)
  else if (studioTurn(turn)) step = studioStep(turn)
  else if (appletTurn(turn)) step = appletStep(turn)
  else if (deskTurn(turn)) step = deskStep(turn)
  else if (!intent) step = say(`This example assistant answers only prepared requests. Ask one of these, in these words:\n\n${ANSWERS.map(([about, asked]) => `- **${about}**\n${asked.map((entry) => `  - ${entry}`).join('\n')}`).join('\n')}`)
  else if (NEEDS[intent].some((name) => !turn.tools.has(name))) step = say('The tools of the node are not available in this chat, so this example cannot read or change the realm.')
  else step = PLANS[intent](new Plan(turn))
  if (!turn.first) return step
  return { ...step, text: step.text ? `${NOTE}\n\n${step.text}` : NOTE }
}
