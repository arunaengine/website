// The scripted requests that answer with things of the portal as rows: the groups and their buckets,
// what a search found and the latest runs, and the buckets as a table. Every fact comes from the node.
import { formatDuration, formatNumber } from '../../src/lib/utils'
import { bucketPath, many, Plan, plain, say, stopped, use, type Input, type Step, type ToolUse } from './plan'

const KINDS: Record<string, string> = { execution: 'Tool run', session: 'Notebook', staging: 'Import of files', copy_object: 'Copy', workflow_run: 'Workflow run', import_rocrate: 'Dataset import', export_rocrate: 'Dataset export', harvest: 'Harvest', storage_purge: 'Clean-up' }
const ENDED = new Set(['succeeded', 'failed', 'cancelled'])
const FILES = use('recommend_actions', { title: 'Look for a file', actions: [{ label: 'Search the files of your buckets', route: 'buckets', hint: 'By name, inside every bucket' }] })

export const kindOf = (job: any) => KINDS[job.kind] ?? plain(String(job.kind).replace(/_/g, ' '))
export const took = (job: any) => (job.started_at && job.finished_at ? formatDuration(Date.parse(job.finished_at) - Date.parse(job.started_at)) : '')

/** The person's groups, their buckets and the stored size of each, or a Step while one is missing. */
function owned(plan: Plan): { groups: any[]; buckets: any[] } | Step {
  const groups = plan.groups('')
  if (!Array.isArray(groups)) return groups
  const listed = plan.buckets()
  if (!Array.isArray(listed)) return listed
  const own = listed.filter((entry) => groups.some((group) => group.group_id === entry.group_id))
  const usage = plan.each('get_bucket_usage', own.map(({ bucket, node_id }) => ({ bucket, node_id })))
  if (!Array.isArray(usage)) return usage
  const name = new Map(groups.map((group) => [group.group_id, String(group.display_name)]))
  const buckets = own.map((entry, index) => ({ ...entry, group: name.get(entry.group_id), files: usage[index]?.objects, bytes: usage[index]?.current_bytes }))
    .sort((a, b) => String(a.group).localeCompare(String(b.group)) || Number(b.bytes ?? 0) - Number(a.bytes ?? 0))
  return { groups, buckets }
}

export function groupsList(plan: Plan): Step {
  const own = owned(plan)
  if (!('groups' in own)) return own
  const { groups, buckets } = own
  if (!groups.length) return say('You are not a member of any group yet.')
  const cards: ToolUse[] = [use('show_list', {
    title: 'Your groups',
    items: [...groups].sort((a, b) => String(a.display_name).localeCompare(String(b.display_name))).map((group) => {
      const inside = buckets.filter((entry) => entry.group_id === group.group_id)
      const roles = (group.roles ?? []).map((role: any) => role.name).join(', ')
      return { kind: 'group', id: group.group_id, name: group.display_name, facts: [roles ? `Your role: ${roles}` : '', inside.length ? many(inside.length, 'bucket') : 'No buckets yet'].filter(Boolean), value: inside.reduce((sum, entry) => sum + Number(entry.bytes ?? 0), 0) }
    }),
    unit: 'bytes',
  })]
  if (buckets.length) {
    cards.push(use('show_list', {
      title: 'Their buckets',
      items: buckets.map((entry) => ({ kind: 'bucket', id: entry.bucket, name: entry.bucket, facts: typeof entry.files === 'number' ? [many(entry.files, 'file')] : [], value: entry.bytes, section: entry.group })),
      unit: 'bytes',
    }))
  }
  return plan.answer(`You are a member of ${many(groups.length, 'group')}${buckets.length ? ` with ${many(buckets.length, 'bucket')}` : ''}.`, ...cards)
}

export function bucketTable(plan: Plan): Step {
  const own = owned(plan)
  if (!('groups' in own)) return own
  const buckets = [...own.buckets].sort((a, b) => Number(b.files ?? 0) - Number(a.files ?? 0))
  if (!buckets.length) return say('None of your groups has a bucket yet.')
  const most = buckets[0]!
  return plan.answer(`[${plain(most.bucket)}](${bucketPath(most.bucket)}) holds the most files.`, use('show_table', {
    title: 'Your buckets',
    columns: ['Bucket', 'Files', 'Size', 'Group', 'Created'],
    rows: buckets.map((entry) => [entry.bucket, entry.files ?? null, entry.bytes ?? null, entry.group, entry.created_at]),
    links: buckets.map((entry) => ({ kind: 'bucket', id: entry.bucket })),
  }))
}

const cut = (text: unknown, limit = 90) => {
  const words = plain(text, 400)
  return words.length > limit ? `${words.slice(0, words.lastIndexOf(' ', limit))}…` : words
}

export function findThings(plan: Plan, q: string): Step {
  if (q.length < 2) return say('Tell me a word to search for, for example: find soil.')
  const found = plan.result('search', { q })
  if (found === undefined) return { text: '', calls: [use('search', { q })] }
  const stop = stopped('search', found)
  if (stop) return stop
  const hits = (section: string): any[] => found.results?.[section]?.hits ?? []
  // A file a dataset describes opens itself where it lies in a bucket, else the dataset that names it.
  const inDataset = (hit: any) => (hit.subject_types ?? []).some((type: string) => /File$|MediaObject$/.test(type))
  const items: Input[] = [
    ...hits('documents').filter((hit) => !inDataset(hit)).map((hit) => ({ kind: 'dataset', id: hit.document_id, name: hit.title || 'Untitled', facts: hit.snippet ? [cut(hit.snippet)] : [], section: 'Datasets' })),
    ...hits('documents').filter(inDataset).map((hit) => {
      const stored = /^s3:\/\/(.+)$/.exec(String(hit.subject_iri))?.[1]
      return { kind: stored ? 'file' : 'dataset', id: stored ?? hit.document_id, name: hit.title || 'Untitled', facts: hit.snippet ? [cut(hit.snippet)] : [], section: 'Files of datasets' }
    }),
    ...hits('buckets').map((hit) => ({ kind: 'bucket', id: hit.bucket, name: hit.bucket, facts: [hit.group_name ?? '', hit.created_at ? `Created ${hit.created_at}` : ''].filter(Boolean), section: 'Buckets' })),
    ...hits('groups').map((hit) => ({ kind: 'group', id: hit.group_id, name: hit.display_name, section: 'Groups' })),
    ...hits('users').map((hit) => ({ kind: 'person', id: hit.user_id, name: hit.name, section: 'People' })),
  ]
  if (!items.length) return plan.answer(`Nothing matched "${plain(q)}" in datasets, buckets, groups and people.`, FILES)
  return plan.answer(`I found ${many(items.length, 'match', 'matches')} for "${plain(q)}".`, use('show_list', { title: `Matches for ${plain(q, 40)}`, items }), FILES)
}

export function jobsOf(plan: Plan, input: Input): any[] | Step {
  const page = plan.result('list_jobs', input)
  if (page === undefined) return { text: '', calls: [use('list_jobs', input)] }
  // Newest first by the time they were sent, whatever order the node lists them in.
  return stopped('list_jobs', page) ?? (Array.isArray(page.jobs) ? [...page.jobs].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)) : [])
}

export function latestRuns(plan: Plan): Step {
  const jobs = jobsOf(plan, { limit: 25 })
  if (!Array.isArray(jobs)) return jobs
  if (!jobs.length) return say('You have no runs on this node yet.')
  const count = (fits: (job: any) => boolean) => jobs.filter(fits).length
  const [failed, going] = [count((job) => job.state === 'failed'), count((job) => !ENDED.has(job.state))]
  return plan.answer(`${going ? `${many(going, 'run is', 'runs are')} still going` : 'Nothing is running'}, and ${failed ? formatNumber(failed) : 'none'} failed.`, use('show_list', {
    title: 'Your latest runs',
    items: jobs.map((job) => ({ kind: job.kind === 'execution' ? 'run' : 'job', id: job.job_id, name: kindOf(job), facts: [`Sent ${job.created_at}`, took(job) ? `Took ${took(job)}` : ''].filter(Boolean), state: job.state })),
  }))
}
