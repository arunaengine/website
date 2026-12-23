// The scripted requests that answer with cards: charts, tables, figures, a listing, a run with its
// history and its log, a dataset, a comparison and a diagram. Every number comes from the node's tools.
import { formatBytes, formatDate, formatDateTime, formatDuration, formatNumber } from '../../src/lib/utils'
import { Plan, plain, say, stopped, type Input, type Step, type ToolUse, type Turn } from './plan'

type Show = 'largest' | 'storage' | 'months' | 'bucket' | 'recent' | 'explain' | 'failed' | 'dataset' | 'compare' | 'workflow'

/** The words of each request, checked in this order. */
const ASKED: Array<[RegExp, Show]> = [
  [/\b(largest|biggest)\b.*\bbuckets?\b/i, 'largest'],
  [/\bstorage\b.*\bgroups?\b/i, 'storage'],
  [/\bfiles?\b.*\bper month\b/i, 'months'],
  [/\bwhat is in (this|the|my) bucket\b|\bwhat is in the bucket\b/i, 'bucket'],
  [/\bwhat ran\b|\b(ran|runs?)\b.*\b(lately|recently)\b/i, 'recent'],
  [/\bexplain\b.*\brun\b/i, 'explain'],
  [/\bwhy\b.*\brun\b.*\bfail/i, 'failed'],
  [/\bsummari[sz]e\b.*\bdataset\b/i, 'dataset'],
  [/\bcompare\b.*\bversions?\b/i, 'compare'],
  [/\bdraw\b.*\bworkflow\b/i, 'workflow'],
]

const NEEDS: Record<Show, string[]> = {
  largest: ['list_buckets', 'get_bucket_usage', 'show_chart'],
  storage: ['list_groups', 'get_group_usage', 'show_chart', 'show_stats'],
  months: ['list_groups', 'list_buckets', 'aggregate_objects', 'show_chart'],
  bucket: ['list_groups', 'list_buckets', 'get_bucket_usage', 'list_objects', 'show_stats', 'show_tree'],
  recent: ['list_jobs', 'show_table'],
  explain: ['list_jobs', 'get_job', 'show_job', 'show_timeline'],
  failed: ['list_jobs', 'get_job', 'show_job', 'show_code', 'recommend_actions'],
  dataset: ['list_groups', 'search_datasets', 'get_dataset', 'show_crate'],
  compare: ['list_workflows', 'inspect_workflow', 'show_diff'],
  workflow: ['list_workflows', 'inspect_workflow'],
}

const PLANS: Record<Show, (plan: Plan) => Step> = {
  largest: largestBuckets, storage: storagePerGroup, months: filesPerMonth, bucket: bucketGlance, recent: latestRuns,
  explain: explainRun, failed: failedRun, dataset: datasetGlance, compare: compareVersions, workflow: drawWorkflow,
}

const wanted = (turn: Turn): Show | null => ASKED.find(([words]) => words.test(turn.asked))?.[1] ?? null

/** Whether this request answers with cards here: it is one of them, and the chat has its tools. */
export function cardTurn(turn: Turn): boolean {
  const show = wanted(turn)
  return show !== null && NEEDS[show].every((name) => turn.tools.has(name))
}

export const cardStep = (turn: Turn): Step => PLANS[wanted(turn)!](new Plan(turn))

const many = (count: number, one: string, more = `${one}s`) => `${formatNumber(count)} ${count === 1 ? one : more}`
const cards = (...calls: ToolUse[]): Step => ({ text: '', calls })
const use = (name: string, input: Input): ToolUse => ({ name, input })
/** The id in the address of the open page, such as `/app/buckets/<name>`. */
const openId = (plan: Plan, place: string) => decodeURIComponent(new RegExp(`^/app/${place}/([^/?#]+)`).exec(plan.turn.page?.route ?? '')?.[1] ?? '')

// ---- Storage ----

function largestBuckets(plan: Plan): Step {
  const buckets = plan.buckets()
  if (!Array.isArray(buckets)) return buckets
  if (!buckets.length) return say('There is no bucket you can read yet.')
  const usage = plan.each('get_bucket_usage', buckets.map(({ bucket, node_id }) => ({ bucket, node_id })))
  if (!Array.isArray(usage)) return usage
  const sized = buckets.map((entry, index) => ({ name: String(entry.bucket), bytes: Number(usage[index]?.current_bytes ?? NaN) })).filter((entry) => entry.bytes > 0).sort((a, b) => b.bytes - a.bytes)
  if (!sized.length) return say('None of your buckets holds a file yet.')
  const top = sized.slice(0, 10)
  if (!plan.shown('show_chart')) return cards(use('show_chart', { title: 'Largest buckets', kind: 'bar', labels: top.map((entry) => entry.name), series: [{ name: 'Stored', values: top.map((entry) => entry.bytes) }], unit: 'bytes' }))
  const total = sized.reduce((sum, entry) => sum + entry.bytes, 0)
  return say(`**${plain(top[0]!.name)}** holds the most: ${Math.round((top[0]!.bytes / total) * 100)}% of the ${formatBytes(total)} in your ${many(sized.length, 'bucket')}.`)
}

function storagePerGroup(plan: Plan): Step {
  const groups = plan.groups('')
  if (!Array.isArray(groups)) return groups
  if (!groups.length) return say('You are not a member of any group yet.')
  const usage = plan.each('get_group_usage', groups.map(({ group_id }) => ({ group_id })))
  if (!Array.isArray(usage)) return usage
  const stored = groups.map((group, index) => ({ name: String(group.display_name), ...(usage[index]?.realm ?? {}) })).filter((entry) => typeof entry.logical_bytes === 'number').sort((a, b) => b.logical_bytes - a.logical_bytes)
  const sum = (field: string) => stored.reduce((total, entry) => total + Number(entry[field] ?? 0), 0)
  if (!sum('logical_bytes')) return say('Your groups hold no files yet.')
  if (!plan.shown('show_chart')) {
    return cards(
      use('show_stats', { title: 'Storage of your groups', items: [{ label: 'Stored', value: formatBytes(sum('logical_bytes')) }, { label: 'Buckets', value: formatNumber(sum('buckets')) }, { label: 'Files', value: formatNumber(sum('objects')) }] }),
      use('show_chart', { title: 'Storage per group', kind: 'pie', labels: stored.map((entry) => entry.name), series: [{ name: 'Stored', values: stored.map((entry) => entry.logical_bytes) }], unit: 'bytes' }),
    )
  }
  return say(`**${plain(stored[0]!.name)}** uses the most.`)
}

function filesPerMonth(plan: Plan): Step {
  const groups = plan.groups('')
  if (!Array.isArray(groups)) return groups
  const buckets = plan.buckets()
  if (!Array.isArray(buckets)) return buckets
  const own = buckets.filter((entry) => groups.some((group) => group.group_id === entry.group_id))
  if (!own.length) return say('None of your groups has a bucket yet.')
  const counts = plan.each('aggregate_objects', own.map(({ bucket, node_id }) => ({ bucket, bucket_by: 'month', node_id })))
  if (!Array.isArray(counts)) return counts
  // The node answers only months with files; the months between them hold none.
  const found = counts.flatMap((entry, index) => (entry?.buckets ?? []).map((month: any) => ({ group: own[index].group_id, month: String(month.start).slice(0, 7), count: Number(month.count) })))
  if (!found.length) return say('Your buckets hold no files yet.')
  const months = monthsBetween(found.map((entry) => entry.month).sort())
  const series = groups.map((group) => ({ name: String(group.display_name), values: months.map((month) => found.filter((entry) => entry.group === group.group_id && entry.month === month).reduce((sum, entry) => sum + entry.count, 0)) })).filter((entry) => entry.values.some(Boolean))
  if (!plan.shown('show_chart')) return cards(use('show_chart', { title: 'Files per month', kind: 'line', labels: months, series, unit: 'count' }))
  const totals = months.map((_, index) => series.reduce((sum, entry) => sum + entry.values[index]!, 0))
  const best = totals.indexOf(Math.max(...totals))
  return say(`Most files were written in ${formatDate(`${months[best]}-01`, true).replace(/^\d+ /, '')}: ${formatNumber(totals[best]!)} of ${formatNumber(totals.reduce((sum, value) => sum + value, 0))}. Files are counted by their last change.`)
}

function monthsBetween(sorted: string[]): string[] {
  const months: string[] = []
  const last = sorted.at(-1)!
  for (let [year, month] = sorted[0]!.split('-').map(Number) as [number, number]; months.length < 200; month === 12 ? (year++, (month = 1)) : month++) {
    months.push(`${year}-${String(month).padStart(2, '0')}`)
    if (months.at(-1) === last) break
  }
  return months
}

function bucketGlance(plan: Plan): Step {
  const named = plan.turn.page?.['page bucket'] || openId(plan, 'buckets')
  const target = named ? { bucket: { bucket: named }, group: null } : plan.target('')
  if (!('bucket' in target)) return target
  const bucket = String(target.bucket.bucket)
  const usage = plan.result('get_bucket_usage', { bucket })
  const listing = plan.result('list_objects', { bucket, limit: 200 })
  if (usage === undefined || listing === undefined) return cards(use('get_bucket_usage', { bucket }), use('list_objects', { bucket, limit: 200 }))
  const stop = stopped('get_bucket_usage', usage) ?? stopped('list_objects', listing)
  if (stop) return stop
  const files: any[] = (listing.objects ?? []).filter((entry: any) => !String(entry.key).startsWith('.aruna/'))
  if (!files.length) return say(`**${plain(bucket)}** is empty.`)
  const folders = new Set(files.map((entry) => String(entry.key).split('/')).filter((parts) => parts.length > 1).map((parts) => parts[0]))
  const newest = files.reduce((last, entry) => (entry.last_modified > last ? entry.last_modified : last), '')
  if (!plan.shown('show_tree')) {
    return cards(
      use('show_stats', { title: 'Bucket at a glance', scope: bucket, items: [{ label: 'Files', value: formatNumber(usage.objects) }, { label: 'Stored', value: formatBytes(usage.current_bytes) }, { label: 'Folders', value: formatNumber(folders.size) }, { label: 'Last change', value: formatDate(newest) }] }),
      use('show_tree', { title: 'Files', bucket, entries: files.map((entry) => ({ path: entry.key, kind: 'file', size: entry.size })) }),
    )
  }
  const largest = files.reduce((most, entry) => (entry.size > most.size ? entry : most), files[0])
  return say(`Its largest file is ${plain(largest.key)} with ${formatBytes(largest.size)}.${listing.next_cursor ? ' The listing shows the first 200 files.' : ''}`)
}

// ---- Runs ----

const KINDS: Record<string, string> = { execution: 'Tool run', session: 'Notebook', staging: 'Import of files', copy_object: 'Copy', workflow_run: 'Workflow run', import_rocrate: 'Dataset import', export_rocrate: 'Dataset export', harvest: 'Harvest', storage_purge: 'Clean-up' }
const kindOf = (job: any) => KINDS[job.kind] ?? plain(String(job.kind).replace(/_/g, ' '))
const took = (job: any) => (job.started_at && job.finished_at ? formatDuration(Date.parse(job.finished_at) - Date.parse(job.started_at)) : '')
const ENDED = new Set(['succeeded', 'failed', 'cancelled'])
/** A run by what it is and when it was sent, as the node keeps no name with a job. */
const runName = (job: any) => `${kindOf(job)} of ${formatDateTime(job.created_at)}`

function jobsOf(plan: Plan, input: Input): any[] | Step {
  const page = plan.result('list_jobs', input)
  if (page === undefined) return cards(use('list_jobs', input))
  // Newest first by the time they were sent, whatever order the node lists them in.
  return stopped('list_jobs', page) ?? (Array.isArray(page.jobs) ? [...page.jobs].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)) : [])
}

function latestRuns(plan: Plan): Step {
  const jobs = jobsOf(plan, { limit: 25 })
  if (!Array.isArray(jobs)) return jobs
  if (!jobs.length) return say('You have no runs on this node yet.')
  if (!plan.shown('show_table')) {
    return cards(use('show_table', {
      title: 'Your latest runs',
      columns: ['Run', 'State', 'Sent', 'Took'],
      rows: jobs.map((job) => [kindOf(job), job.state, job.created_at, took(job)]),
      links: jobs.map((job) => ({ kind: job.kind === 'execution' ? 'run' : 'job', id: job.job_id })),
    }))
  }
  const count = (fits: (job: any) => boolean) => jobs.filter(fits).length
  const [failed, going] = [count((job) => job.state === 'failed'), count((job) => !ENDED.has(job.state))]
  return say(`${going ? `${many(going, 'run is', 'runs are')} still going` : 'Nothing is running'}, and ${failed ? formatNumber(failed) : 'none'} failed.`)
}

/** The run of the open page, else the newest one that fits. */
function runOf(plan: Plan, pick: (jobs: any[]) => any, input: Input): any {
  // The details of a run and of a system job open on the Monitor, which names them in its address.
  const open = /[?&](?:run|job)=([0-9A-HJKMNP-TV-Z]{26})\b/i.exec(plan.turn.page?.route ?? '')?.[1]
  let id = input.state === undefined ? (open ?? '') : ''
  if (!id) {
    const jobs = jobsOf(plan, input)
    if (!Array.isArray(jobs)) return jobs
    const job = pick(jobs)
    if (!job) return null
    id = String(job.job_id)
  }
  const view = plan.result('get_job', { id })
  if (view === undefined) return cards(use('get_job', { id }))
  return stopped('get_job', view) ?? view
}

function jobCard(job: any): ToolUse {
  const outputs = (job.result?.outputs ?? []).map(({ bucket, key, size }: any) => ({ bucket, key, size }))
  return use('show_job', {
    job_id: job.job_id, state: job.state, kind: job.kind, title: runName(job), submitted_at: job.created_at, started_at: job.started_at, finished_at: job.finished_at,
    node_id: job.node_id, attempts: job.attempts, ...(job.error?.message ? { error: job.error.message } : {}), ...(outputs.length ? { outputs } : {}),
  })
}

function explainRun(plan: Plan): Step {
  const job = runOf(plan, (jobs) => jobs.find((entry) => entry.kind === 'execution' && entry.started_at) ?? jobs[0], { limit: 25 })
  if (job === null) return say('You have no runs on this node yet.')
  if (!('job_id' in job)) return job
  const code = job.result?.exit_code
  if (!plan.shown('show_timeline')) {
    const files = job.result?.outputs?.length ?? 0
    const events = [
      { at: job.created_at, label: 'Sent', state: 'queued' },
      ...(job.started_at ? [{ at: job.started_at, label: 'Started', state: 'running' }] : []),
      ...(job.finished_at ? [{ at: job.finished_at, label: 'Finished', state: job.state, detail: [typeof code === 'number' ? `Exit code ${code}` : '', files ? `Wrote ${many(files, 'file')}` : ''].filter(Boolean).join(', ') || undefined }] : []),
    ]
    return cards(jobCard(job), use('show_timeline', { title: 'What happened', events }))
  }
  if (!job.started_at) return say('It still waits for a node to take it.')
  if (!job.finished_at) return say('It is still at work.')
  return say(job.state === 'succeeded' ? 'It did all of its work.' : job.state === 'cancelled' ? 'It was stopped before its work was done.' : `It ended early${typeof code === 'number' ? ` with exit code ${code}` : ''}. Ask "Why did my last run fail?" for its log.`)
}

const STAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})\s?/

function failedRun(plan: Plan): Step {
  const job = runOf(plan, (jobs) => jobs.find((entry) => entry.kind === 'execution') ?? jobs[0], { state: 'failed', limit: 20 })
  if (job === null) return say('None of your runs on this node failed.')
  if (!('job_id' in job)) return job
  const log = [job.result?.stderr, job.result?.stdout].find((entry) => typeof entry === 'string' && entry.trim()) as string | undefined
  const lines = (log ?? '').split('\n').map((line) => line.replace(STAMP, '')).filter((line) => line.trim()).slice(-12)
  const reason = lines.at(-1) ?? job.error?.message ?? ''
  if (!plan.shown('show_job')) {
    const memory = /needs? ([\d.]+ ?[GM]i?B)/i.exec(reason)?.[1]
    return cards(
      jobCard(job),
      ...(lines.length ? [use('show_code', { title: 'End of the log', language: 'text', code: lines.join('\n') })] : []),
      use('recommend_actions', {
        title: 'Next steps',
        actions: [
          ...(job.kind === 'execution' ? [{ label: memory ? 'Repeat the run with more memory' : 'Repeat the run', route: 'compute-new', query: { rerun: job.job_id }, ...(memory ? { hint: `It needs ${memory}` } : {}) }] : []),
          { label: 'See all runs', route: 'compute', query: { tab: 'monitor' } },
        ],
      }),
    )
  }
  return say(reason ? `It stopped with this message: "${plain(reason, 300)}"` : 'The run left no log and no reason.')
}

// ---- Datasets and workflows ----

function datasetGlance(plan: Plan): Step {
  let id = plan.turn.page?.['page document id'] || openId(plan, 'datasets')
  if (!id) {
    const groups = plan.groups('')
    if (!Array.isArray(groups)) return groups
    const found = plan.each('search_datasets', groups.map(({ group_id }) => ({ q: 'data', group_id, limit: 100 })))
    if (!Array.isArray(found)) return found
    // A document id starts with the time it was made, so the last one in order is the newest.
    const hits = found.flatMap((page) => page?.hits ?? []).filter((hit) => !(hit.subject_types ?? []).some((type: string) => /Profile$/.test(type)))
    id = String(hits.map((hit) => String(hit.document_id)).sort().at(-1) ?? '')
    if (!id) return say('The search found no dataset in your groups.')
  }
  const stored = plan.result('get_dataset', { id })
  if (stored === undefined) return cards(use('get_dataset', { id }))
  const stop = stopped('get_dataset', stored)
  if (stop) return stop
  if (!plan.shown('show_crate')) return cards(use('show_crate', { document_id: id }))
  const graph: any[] = stored.raw?.['@graph'] ?? []
  const byId = new Map(graph.map((entity) => [entity['@id'], entity]))
  const about = byId.get('ro-crate-metadata.json')?.about?.['@id'] ?? './'
  const root = byId.get(about) ?? byId.get('./') ?? {}
  const people = [root.author ?? root.creator ?? []].flat().map((entry: any) => byId.get(entry?.['@id'])?.name).filter(Boolean).map((name) => plain(name))
  const license = byId.get(root.license?.['@id'])?.name ?? (typeof root.license === 'string' ? root.license : root.license?.['@id'])
  const words = [root.keywords ?? []].flat().flatMap((word) => String(word).split(',')).map((word) => plain(word)).filter(Boolean).slice(0, 5)
  const facts = [people.length ? `**By:** ${people.slice(0, 3).join(', ')}` : '', license ? `**License:** ${plain(license)}` : '', words.length ? `**Keywords:** ${words.join(', ')}` : ''].filter(Boolean)
  return say(facts.length ? facts.join('\n\n') : 'It names no author, no license and no keywords yet.')
}

/** The workflows the person may read, or a Step while they are missing. */
function workflowsOf(plan: Plan): any[] | Step {
  const page = plan.result('list_workflows', {})
  if (page === undefined) return cards(use('list_workflows', {}))
  return stopped('list_workflows', page) ?? (Array.isArray(page.items) ? page.items : [])
}

const versionOf = (workflow: any) => Number(workflow.latest_version ?? 1)

function compareVersions(plan: Plan): Step {
  const workflows = workflowsOf(plan)
  if (!Array.isArray(workflows)) return workflows
  const workflow = workflows.find((entry) => entry.workflow_id === openId(plan, 'compute/workflows') && versionOf(entry) > 1) ?? workflows.find((entry) => entry.language === 'uwe' && versionOf(entry) > 1)
  if (!workflow) return say('No file you can read here has two versions to compare.')
  const newest = versionOf(workflow)
  const versions = plan.each('inspect_workflow', [newest - 1, newest].map((version) => ({ workflow_id: workflow.workflow_id, version: String(version) })))
  if (!Array.isArray(versions)) return versions
  const [before, after] = versions.map((entry) => entry?.version)
  if (typeof before?.uwe_yaml !== 'string' || typeof after?.uwe_yaml !== 'string') return say('The two versions could not be read.')
  if (!plan.shown('show_diff')) return cards(use('show_diff', { title: `Workflow file of ${workflow.name}`, before: before.uwe_yaml, after: after.uwe_yaml, before_label: `Version ${newest - 1}`, after_label: `Version ${newest}` }))
  return say(`These are the two newest versions of the file behind the workflow **${plain(workflow.name)}**.${after.message ? ` The note of version ${newest} says: "${plain(after.message)}"` : ''}`)
}

function drawWorkflow(plan: Plan): Step {
  const workflows = workflowsOf(plan)
  if (!Array.isArray(workflows)) return workflows
  const workflow = workflows.find((entry) => entry.workflow_id === openId(plan, 'compute/workflows')) ?? workflows.find((entry) => entry.language === 'uwe') ?? workflows[0]
  if (!workflow) return say('You have no workflow yet.')
  const input = { workflow_id: workflow.workflow_id, version: String(versionOf(workflow)) }
  const read = plan.result('inspect_workflow', input)
  if (read === undefined) return cards(use('inspect_workflow', input))
  const stop = stopped('inspect_workflow', read)
  if (stop) return stop
  const nodes: any[] = read.graph?.nodes ?? []
  if (!nodes.length) return say(`The node could not read the steps of **${plain(workflow.name)}**.`)
  // Ids and words of the graph are data: every node gets an id of its own and a quoted label.
  const ids = new Map(nodes.map((node, index) => [node.id, `n${index}`]))
  const label = (node: any) => plain([node.label, node.kind === 'step' && node.version ? node.version : ''].filter(Boolean).join(' '), 60).replace(/["{}]/g, '')
  const shape = (node: any) => (node.kind === 'input' ? `[("${label(node)}")]` : node.kind === 'output' ? `(["${label(node)}"])` : `["${label(node)}"]`)
  const edges = new Set((read.graph.edges ?? []).filter((edge: any) => ids.has(edge.from?.node) && ids.has(edge.to?.node)).map((edge: any) => `  ${ids.get(edge.from.node)} --> ${ids.get(edge.to.node)}`))
  const steps = nodes.filter((node) => node.kind === 'step').length
  return say(`**${plain(workflow.name)}** has ${many(steps, 'step')}.\n\n\`\`\`mermaid\nflowchart LR\n${nodes.map((node) => `  ${ids.get(node.id)}${shape(node)}`).join('\n')}\n${[...edges].join('\n')}\n\`\`\``)
}
