// Where the rows of a Number, Chart, Table or List come from: the named sources of a group, the files
// of one bucket or folder, the rows of one TSV or CSV file. One shared read per source, bound to the
// session, the group of the top bar and the read; a node that does not answer is named, never zero.
import { computed, onScopeDispose, shallowRef, watch, type Ref, type ShallowRef } from 'vue'
import { sessionEpoch } from '@/composables/aruna/state'
import { listCatalogPage } from '@/composables/aruna/catalog'
import { mapMetadataDoc } from '@/composables/aruna/mapping'
import { searchBuckets } from '@/composables/aruna/search'
import { listBucketObjects } from '@/composables/aruna/storage'
import { useHostNodes, askNodes, type AskedNode } from '@/components/compute/starts/nodes'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { featureEnabled } from '@/lib/config'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useTes } from '@/composables/useTes'
import { headObject, getObjectText } from '@/composables/s3/objects'
import { s3ErrorMessage } from '@/composables/s3/errors'
import { referenceForNode } from '@/composables/s3/session'
import { listApplets, type Applet } from '@/lib/api/applets'
import { listAutomationRuns, listAutomations, type Automation, type AutomationRun } from '@/lib/api/automations'
import { listWorkflowRuns, type WorkflowRun } from '@/lib/api/workflows'
import { appletBuild, buildTitle, BUILD_KIND } from '@/lib/applets/builds'
import { appletState } from '@/lib/applets/states'
import { LIST_STATES, startGroup } from '@/lib/automations/listing'
import { runRejected, workflowState } from '@/lib/automations/states'
import type { PortalFeature } from '@/lib/features'
import { sessionRuntime } from '@/lib/notebook/submit'
import { sharedPoll } from '@/lib/poll'
import { useNotifications } from '@/composables/useNotifications'
import { onPortalEvent, PORTAL_EVENT_DELAY_MS, type PortalEventTopic } from '@/composables/usePortalEvents'
import { STATE_WORDS } from '@/lib/terms'
import { runListed, TES_GROUP_TAG, TES_NODE_TAG, TES_STATE_META, type TesListTasksResponse, type TesState, type TesTask } from '@/lib/tes'
import { runStateLabel } from '@/lib/workflows/runState'
import { errorMessage, formatBytes } from '@/lib/utils'
import type { Fields, Naming, Row } from './expression'

/** Loading until the first answer; partial while a node did not answer or a read stopped early. */
export type SourceState = 'loading' | 'ready' | 'partial' | 'unavailable'

export interface SourceRead {
  rows: Row[]
  /** The columns; null while they are not known, as for a file not read yet. */
  fields: Fields | null
  state: SourceState
  /** The nodes that did not answer, by name. */
  missing: string[]
  /** Why nothing or not everything was read, or what was read ("12,345 rows read"). */
  note: string | null
}

/** What one read brings back; `failed` says why nothing could be read. */
export interface Answer {
  rows: Row[]
  fields: Fields
  missing: string[]
  /** Set when the read stopped before the end, such as after the newest 50 runs of a node. */
  cut: string | null
  note: string | null
  failed: string | null
}

/** What a read needs, handed in by the composable so the readers stay plain functions. */
export interface ReadContext {
  groupId: string
  /** The node that holds a bucket, when the settings name it. */
  node: string | null
  epoch: number
  now: number
  signal: AbortSignal
  /** The connected node first (null), then every other server of the realm. */
  nodes: AskedNode[]
  /** Peer id of the connected node, so a host_node match recognizes local answers too. */
  localNodeId?: string | null
  /** The API of a node for the TES list; undefined is the connected node. */
  apiBase: (nodeId: string | null) => string | undefined
  listTasks: (params: { view: 'BASIC'; page_size: number; page_token?: string; state?: TesState; tag_key: string; tag_value: string }, base?: string) => Promise<TesListTasksResponse>
  /** The node that holds a bucket of the group, or null when the group has no such bucket. */
  findBucket: (bucket: string) => Promise<string | null>
  /** Whether runs are on for the group, and whether the portal has workflows, whose runs stay read while off. */
  runsOn: boolean
  workflowsOn: boolean
}

interface NamedSource {
  /** The name typed after "from". */
  name: string
  label: (group: string) => string
  unit: [string, string]
  fields: Fields
  words: Record<string, string>
  /** The feature that must be on for the group; null for none. */
  feature: PortalFeature | null
  /** Seconds between two reads while a window shows it. */
  every: number
  /** The values a column can hold, where the source names them all. */
  values?: Record<string, readonly string[]>
  read: (context: ReadContext) => Promise<Answer>
}

// ---- Runs ----

const RUN_FIELDS: Fields = { name: 'text', kind: 'text', state: 'text', node: 'text', started: 'date', ended: 'date', minutes: 'minutes' }
const RUN_WORDS = { started: 'start time', ended: 'end time', minutes: 'duration' }
const PAGE = 50

// One word per state, as the runs list says it; a run that waits to start is Queued.
const TES_WORDS: Partial<Record<TesState, string>> = { QUEUED: STATE_WORDS.queued, INITIALIZING: STATE_WORDS.queued }
const tesWord = (state: TesState | undefined) => TES_WORDS[state ?? 'UNKNOWN'] ?? TES_STATE_META[state ?? 'UNKNOWN'].label
const flowWord = (state: string) => (state === 'planning' ? STATE_WORDS.queued : runStateLabel(state))
const START_WORDS: Record<ReturnType<typeof startGroup>, string> = {
  active: STATE_WORDS.running,
  done: STATE_WORDS.completed,
  failed: STATE_WORDS.failed,
  canceled: STATE_WORDS.cancelled,
  waiting: 'Waiting for approval',
  attention: 'Needs attention',
  skipped: 'Skipped',
  unknown: STATE_WORDS.unknown,
}
// A start a group admin rejected is a state of its own, as in the runs list; "Failed" is what failed.
const REJECTED = 'Rejected'
function startWord(start: Pick<AutomationRun, 'state' | 'stages'>): string {
  if (start.state === 'cancelling') return STATE_WORDS.cancelling
  return runRejected(start) ? REJECTED : START_WORDS[startGroup(start.state)]
}
// Every word a run can have as its state, from the words above.
const RUN_STATES: readonly string[] = [...new Set([
  ...Object.keys(TES_STATE_META).map((state) => tesWord(state as TesState)),
  ...['queued', 'planning', 'running', 'cancelling', 'succeeded', 'failed', 'cancelled', 'unknown'].map(flowWord),
  ...Object.values(START_WORDS),
  REJECTED,
  STATE_WORDS.cancelling,
])]

function minutesBetween(start: string | null | undefined, end: string | null | undefined, now: number, active: boolean): number | null {
  const from = start ? Date.parse(start) : NaN
  const to = end ? Date.parse(end) : active ? now : NaN
  return Number.isFinite(from) && Number.isFinite(to) && to >= from ? (to - from) / 60_000 : null
}

// ---- What a row stands for ----

/** The thing behind a row of a named source or a folder, so a List can offer its actions. */
export type RowThing =
  | { kind: 'task'; id: string; nodeId: string | null }
  | { kind: 'run'; run: WorkflowRun; nodeId: string | null }
  | { kind: 'start'; start: AutomationRun; nodeId: string | null }
  | { kind: 'workflow'; automation: Automation }
  | { kind: 'applet'; applet: Applet }
  | { kind: 'dataset'; id: string }
  | { kind: 'file'; bucket: string; key: string; nodeId: string }

// Kept beside the rows, never in them: a row holds only the values of its columns.
const things = new WeakMap<Row, RowThing>()
const tagged = (row: Row, thing: RowThing): Row => (things.set(row, thing), row)

/** The thing behind a row; null for a row of a table file, which stands for nothing. */
export function thingOf(row: Row): RowThing | null {
  return things.get(row) ?? null
}

const nodeName = (context: ReadContext, nodeId: string | null | undefined) => context.nodes.find((node) => node.nodeId === (nodeId ?? null))?.name ?? context.nodes[0]?.name ?? ''

interface Part {
  rows: Row[]
  missing: string[]
  cut: string | null
}

const WORKING_STATES: readonly TesState[] = ['QUEUED', 'INITIALIZING', 'RUNNING', 'PAUSED', 'CANCELING']

/** Your tool runs and notebook sessions of the group from every node, within the runs list's window. */
async function readTasks(context: ReadContext): Promise<Part> {
  if (!context.runsOn) return { rows: [], missing: [], cut: null }
  const answers = await Promise.all(context.nodes.map(async (node) => {
    try {
      const base = node.nodeId === null ? undefined : context.apiBase(node.nodeId)
      const tasks: TesTask[] = []
      // One state, or the newest runs of any state; `until` ends the read at a page it returns true for.
      const readAll = async (state: TesState | undefined, until: (page: TesListTasksResponse) => boolean) => {
        let token: string | undefined
        const seen = new Set<string>()
        for (;;) {
          context.signal.throwIfAborted()
          const page = await context.listTasks({ view: 'BASIC', page_size: PAGE, page_token: token, ...(state ? { state } : {}), tag_key: TES_GROUP_TAG, tag_value: context.groupId }, base)
          tasks.push(...page.tasks.filter((task) => runListed(task, context.now)))
          const next = page.next_page_token || undefined
          if (!next) return false
          if (seen.has(next)) throw new Error('The task listing repeated a page.')
          seen.add(next)
          if (until(page)) return true
          token = next
        }
      }
      // Pages run newest first, so a page that reaches past the window ends the read; the working
      // runs behind it are read by their states, so none of them is left out.
      const past = await readAll(undefined, (page) => page.tasks.some((task) => !runListed(task, context.now)))
      if (past) await Promise.all(WORKING_STATES.map((state) => readAll(state, () => false)))
      return { node, page: { tasks, next_page_token: undefined as string | undefined } }
    } catch {
      if (context.signal.aborted) throw new Error('aborted')
      return { node, page: null }
    }
  }))
  const seen = new Set<string>()
  const rows: Row[] = []
  for (const { node, page } of answers) {
    for (const task of page?.tasks ?? []) {
      const id = task.id ?? ''
      if (seen.has(id) || task.tags?.[TES_GROUP_TAG] !== context.groupId || !runListed(task, context.now)) continue
      seen.add(id)
      rows.push(tagged(taskRow(task, nodeName(context, task.tags?.[TES_NODE_TAG] ?? node.nodeId), context.now), { kind: 'task', id, nodeId: node.nodeId }))
    }
  }
  const cut = answers.filter((answer) => answer.page?.next_page_token).map((answer) => answer.node.name)
  return { rows, missing: answers.filter((answer) => !answer.page).map((answer) => answer.node.name), cut: cut.length ? `Only the newest ${PAGE} tool runs of ${cut.join(', ')} were read.` : null }
}

function taskRow(task: TesTask, node: string, now: number): Row {
  const log = task.logs?.at(-1)
  const started = log?.start_time ?? null
  const ended = log?.end_time ?? null
  const active = task.state === 'RUNNING' || task.state === 'CANCELING'
  const build = appletBuild(task)
  return {
    name: build ? buildTitle(build) : (task.name ?? task.id ?? ''),
    kind: build ? BUILD_KIND : sessionRuntime(task.tags) !== null ? 'Notebook session' : 'Tool run',
    state: tesWord(task.state),
    node,
    started: started ?? task.creation_time ?? null,
    ended,
    minutes: minutesBetween(started, ended, now, active),
  }
}

/** The group's workflow runs and starts of workflows from every node; a run a start made is part of its start. */
async function readFlows(context: ReadContext): Promise<Part> {
  if (!context.workflowsOn) return { rows: [], missing: [], cut: null }
  const options = { epoch: context.epoch, signal: context.signal }
  const [runs, starts, flows] = await Promise.all([
    askNodes<WorkflowRun>(context.nodes, (client, cursor, signal) => listWorkflowRuns({ group_id: context.groupId, cursor, limit: PAGE }, client, signal), { ...options, pages: null }),
    askNodes<AutomationRun>(context.nodes, (client, cursor, signal) => listAutomationRuns({ group_id: context.groupId, cursor, limit: PAGE }, client, signal), { ...options, pages: null }),
    askNodes<Automation>(context.nodes, (client, cursor, signal) => listAutomations({ group_id: context.groupId, cursor, limit: PAGE }, client, signal), { ...options, pages: null }),
  ])
  const names = new Map(flows.items.map(({ item }) => [item.automation_id, item.name]))
  const firings = new Set(starts.items.map(({ item }) => item.firing_id))
  const seen = new Set<string>()
  const rows: Row[] = []
  for (const { item: run, nodeId } of runs.items) {
    const firing = (run as WorkflowRun & { firing_id?: string }).firing_id
    if (seen.has(run.run_id) || run.group_id !== context.groupId || (firing && firings.has(firing))) continue
    seen.add(run.run_id)
    rows.push(tagged({
      name: run.workflow_name || 'Workflow run',
      kind: 'Workflow run',
      state: flowWord(run.state),
      node: nodeName(context, run.node_id ?? nodeId),
      started: run.started_at ?? run.created_at ?? null,
      ended: run.finished_at ?? null,
      minutes: minutesBetween(run.started_at ?? run.created_at, run.finished_at, context.now, run.state === 'running' || run.state === 'cancelling'),
    }, { kind: 'run', run, nodeId: nodeId ?? run.node_id ?? null }))
  }
  for (const { item: start, nodeId } of starts.items) {
    if (seen.has(start.firing_id) || start.group_id !== context.groupId) continue
    seen.add(start.firing_id)
    rows.push(tagged({
      name: names.get(start.automation_id) ?? 'Workflow',
      kind: 'Workflow run',
      state: startWord(start),
      node: nodeName(context, nodeId),
      started: start.created_at,
      ended: start.finished_at,
      minutes: minutesBetween(start.created_at, start.finished_at, context.now, start.state === 'running' || start.state === 'cancelling'),
    }, { kind: 'start', start, nodeId }))
  }
  const missing = [...new Set([...runs.failed, ...starts.failed, ...flows.failed].map((node) => node.name))]
  const cut = [...new Set([...runs.truncated, ...starts.truncated].map((node) => node.name))]
  return { rows, missing, cut: cut.length ? `Only the newest ${PAGE} workflow runs and ${PAGE} starts of ${cut.join(', ')} were read.` : null }
}

function joined(parts: Part[], fields: Fields): Answer {
  const rows = parts.flatMap((part) => part.rows).sort((a, b) => String(b.started ?? '').localeCompare(String(a.started ?? '')))
  const cuts = parts.map((part) => part.cut).filter((cut): cut is string => Boolean(cut))
  return { rows, fields, missing: [...new Set(parts.flatMap((part) => part.missing))], cut: cuts.join(' ') || null, note: null, failed: null }
}

// ---- The named sources ----

const RUNS: NamedSource = {
  name: 'runs',
  label: (group) => `Your runs and workflow runs in ${group}`,
  unit: ['run', 'runs'],
  fields: RUN_FIELDS,
  words: RUN_WORDS,
  feature: 'compute',
  every: 30,
  values: { state: RUN_STATES },
  // A notebook session is no run; the Monitor counts it under Notebooks only.
  read: async (context) => joined(await Promise.all([readTasks(context).then((part) => ({ ...part, rows: part.rows.filter((row) => row.kind !== 'Notebook session') })), readFlows(context)]), RUN_FIELDS),
}

const FLOW_RUNS: NamedSource = {
  name: 'workflow_runs',
  label: (group) => `Workflow runs of ${group}`,
  unit: ['workflow run', 'workflow runs'],
  fields: RUN_FIELDS,
  words: RUN_WORDS,
  feature: 'workflows',
  every: 30,
  values: { state: RUN_STATES },
  read: async (context) => joined([await readFlows(context)], RUN_FIELDS),
}

const TASK_FIELDS: Fields = { name: 'text', state: 'text', node: 'text', started: 'date', ended: 'date', minutes: 'minutes' }

function tasksOf(kind: string, context: ReadContext) {
  return readTasks(context).then((part) => ({ ...part, rows: part.rows.filter((row) => row.kind === kind).map((row) => {
    const { kind: _kind, ...rest } = row
    return tagged(rest, things.get(row)!)
  }) }))
}

const TOOL_RUNS: NamedSource = {
  name: 'tool_runs',
  label: (group) => `Your tool runs in ${group}`,
  unit: ['tool run', 'tool runs'],
  fields: TASK_FIELDS,
  words: RUN_WORDS,
  feature: 'compute',
  every: 30,
  values: { state: RUN_STATES },
  read: async (context) => joined([await tasksOf('Tool run', context)], TASK_FIELDS),
}

const SESSIONS: NamedSource = {
  name: 'sessions',
  label: (group) => `Your notebook sessions in ${group}`,
  unit: ['session', 'sessions'],
  fields: TASK_FIELDS,
  words: RUN_WORDS,
  feature: 'notebooks',
  every: 30,
  values: { state: RUN_STATES },
  read: async (context) => joined([await tasksOf('Notebook session', context)], TASK_FIELDS),
}

const APPLET_FIELDS: Fields = { name: 'text', state: 'text', address: 'text', created: 'date' }

const APPLETS: NamedSource = {
  name: 'applets',
  label: (group) => `Applets of ${group}`,
  unit: ['applet', 'applets'],
  fields: APPLET_FIELDS,
  words: { created: 'creation date' },
  feature: 'applets',
  every: 60,
  read: async (context) => {
    const found = await askNodes(context.nodes, (client, cursor, signal) => listApplets({ group_id: context.groupId, cursor, limit: PAGE }, client, signal), { epoch: context.epoch, signal: context.signal, pages: null })
    // Another node may answer a non-hosting or older copy; the host node's answer wins over it.
    const kept = new Map<string, Applet>()
    for (const { item, nodeId } of found.items) {
      if (item.group_id !== context.groupId) continue
      if (!kept.has(item.applet_id) || (nodeId ?? context.localNodeId ?? null) === item.host_node) kept.set(item.applet_id, item)
    }
    const rows = [...kept.values()].map((applet): Row => tagged({ name: applet.name, state: appletState(applet).label, address: applet.host || null, created: applet.created_at }, { kind: 'applet', applet }))
    return { rows, fields: APPLET_FIELDS, missing: found.failed.map((node) => node.name), cut: null, note: null, failed: null }
  },
}

const FLOW_FIELDS: Fields = { name: 'text', state: 'text', created: 'date', changed: 'date' }

const WORKFLOWS: NamedSource = {
  name: 'workflows',
  label: (group) => `Workflows of ${group}`,
  unit: ['workflow', 'workflows'],
  fields: FLOW_FIELDS,
  words: { created: 'creation date', changed: 'last change' },
  feature: 'workflows',
  every: 60,
  values: { state: [...LIST_STATES.map((entry) => entry.label), STATE_WORDS.unknown] },
  read: async (context) => {
    const found = await askNodes(context.nodes, (client, cursor, signal) => listAutomations({ group_id: context.groupId, cursor, limit: PAGE }, client, signal), { epoch: context.epoch, signal: context.signal, pages: null })
    const seen = new Set<string>()
    const rows = found.items
      .map(({ item }) => item)
      .filter((flow) => flow.group_id === context.groupId && flow.lifecycle !== 'removed' && !seen.has(flow.automation_id) && Boolean(seen.add(flow.automation_id)))
      .map((flow): Row => tagged({ name: flow.name, state: workflowState(flow).label, created: flow.created_at, changed: flow.updated_at }, { kind: 'workflow', automation: flow }))
    return { rows, fields: FLOW_FIELDS, missing: found.failed.map((node) => node.name), cut: null, note: null, failed: null }
  },
}

const DATASET_FIELDS: Fields = { name: 'text', type: 'text', license: 'text', created: 'date', changed: 'date' }
/** Datasets read at most for one element; a group with more says so. */
export const DATASET_LIMIT = 2000

const DATASETS: NamedSource = {
  name: 'datasets',
  label: (group) => `Datasets of ${group}`,
  unit: ['dataset', 'datasets'],
  fields: DATASET_FIELDS,
  words: { created: 'creation date', changed: 'last change' },
  feature: null,
  every: 120,
  read: async (context) => {
    const rows: Row[] = []
    let cut: string | null = null
    for (let offset = 0; ; offset += 100) {
      const page = await listCatalogPage({ groupId: context.groupId, summary: true, limit: 100, offset, signal: context.signal })
      for (const item of page.documents) {
        if (item.group_id !== context.groupId) continue
        const doc = mapMetadataDoc(item)
        rows.push(tagged({ name: doc.title, type: doc.type || null, license: doc.license || null, created: item.created_at, changed: item.updated_at }, { kind: 'dataset', id: item.document_id }))
      }
      if (page.documents.length < 100) break
      if (offset + 100 >= DATASET_LIMIT) {
        cut = `Only the first ${DATASET_LIMIT.toLocaleString('en-US')} datasets were read.`
        break
      }
    }
    return { rows, fields: DATASET_FIELDS, missing: [], cut, note: null, failed: null }
  },
}

/** Every named source, in the order the settings offer them. */
export const SOURCES: readonly NamedSource[] = [RUNS, FLOW_RUNS, TOOL_RUNS, SESSIONS, WORKFLOWS, APPLETS, DATASETS]

// ---- Files ----

const FILE_FIELDS: Fields = { name: 'text', folder: 'text', type: 'text', size: 'bytes', changed: 'date' }
/** Files listed at most for one folder; a larger folder says so. */
export const FILE_LIMIT = 10_000
/** The largest TSV or CSV file read, in bytes. */
export const TABLE_LIMIT = 16 * 1024 ** 2
const DELIMITERS: Record<string, string> = { tsv: '\t', tab: '\t', csv: ',' }

/** What a source text names: a named source, a bucket or folder (ending in "/"), a table file, or nothing readable. */
export type SourcePlace =
  | { type: 'named'; source: NamedSource }
  | { type: 'folder'; bucket: string; prefix: string }
  | { type: 'file'; bucket: string; key: string; delimiter: string }
  | { type: 'unknown'; message: string }

export function placeOf(from: string): SourcePlace {
  const named = SOURCES.find((source) => source.name === from)
  if (named) return { type: 'named', source: named }
  const slash = from.indexOf('/')
  if (slash <= 0) return { type: 'unknown', message: `There is no source "${from}". Use ${SOURCES.map((source) => source.name).join(', ')}, or a bucket, folder or file in single quotes, such as 'bucket/folder/'.` }
  const bucket = from.slice(0, slash)
  const key = from.slice(slash + 1)
  if (!key || key.endsWith('/')) return { type: 'folder', bucket, prefix: key }
  const ending = key.split('.').pop()?.toLowerCase() ?? ''
  const delimiter = DELIMITERS[ending]
  if (!delimiter) return { type: 'unknown', message: `Rows are read from TSV and CSV files. A folder ends with "/": '${bucket}/${key}/'.` }
  return { type: 'file', bucket, key, delimiter }
}

const tail = (key: string) => key.replace(/\/$/, '').split('/').pop() ?? key
const folderOf = (bucket: string, key: string) => `${bucket}/${key.slice(0, key.length - tail(key).length)}`

/** How a source is named to a person; the columns of a file keep their names, with spaces for underscores. */
export function namingOf(from: string, group: string): Naming {
  const place = placeOf(from)
  const plain = (field: string) => field.replaceAll('_', ' ')
  if (place.type === 'named') return { label: place.source.label(group), word: (field) => place.source.words[field] ?? plain(field), unit: place.source.unit }
  if (place.type === 'folder') {
    const fileWords: Record<string, string> = { type: 'file type', changed: 'last change' }
    return { label: place.prefix ? `Files in ${place.bucket}/${place.prefix}` : `Files in the bucket ${place.bucket}`, word: (field) => fileWords[field] ?? field, unit: ['file', 'files'] }
  }
  if (place.type === 'file') return { label: `Rows of ${tail(place.key)} in ${folderOf(place.bucket, place.key)}`, word: plain, unit: ['row', 'rows'] }
  return { label: from, word: plain, unit: ['row', 'rows'] }
}

/** The values the columns of a named source can hold, where it names them all. */
export function knownValues(from: string): Record<string, readonly string[]> {
  const place = placeOf(from)
  return place.type === 'named' ? (place.source.values ?? {}) : {}
}

/** The columns a source has before it is read; null for a file, whose header says them. */
export function knownFields(from: string): Fields | null {
  const place = placeOf(from)
  if (place.type === 'named') return place.source.fields
  if (place.type === 'folder') return FILE_FIELDS
  return null
}

async function readFolder(context: ReadContext, bucket: string, prefix: string): Promise<Answer> {
  const node = context.node ?? (await context.findBucket(bucket))
  if (!node) return failed(FILE_FIELDS, `There is no bucket ${bucket} in this group.`)
  const rows: Row[] = []
  let cursor: string | undefined
  let cut: string | null = null
  do {
    const page = await listBucketObjects(bucket, { prefix: prefix || undefined, cursor, limit: 1000 }, node, context.signal)
    for (const item of page.objects) {
      if (item.key.endsWith('/')) continue
      if (rows.length === FILE_LIMIT) {
        cut = `Only the first ${FILE_LIMIT.toLocaleString('en-US')} files were read.`
        break
      }
      const name = tail(item.key)
      rows.push(tagged({ name, folder: folderOf(bucket, item.key), type: name.includes('.') ? name.split('.').pop()!.toLowerCase() : null, size: item.size ?? null, changed: item.last_modified ?? null }, { kind: 'file', bucket, key: item.key, nodeId: node }))
    }
    cursor = cut ? undefined : (page.next_cursor ?? undefined)
  } while (cursor)
  return { rows, fields: FILE_FIELDS, missing: [], cut, note: null, failed: null }
}

const EMPTY = new Set(['', 'na', 'nan', 'null', 'none'])
const DECIMAL = /^[+-]?(?:(?:0|[1-9]\d*)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
const WHOLE = /^[+-]?\d+$/
function numericCell(cell: string): boolean {
  if (!DECIMAL.test(cell)) return false
  const value = Number(cell)
  return Number.isFinite(value) && (!WHOLE.test(cell) || Number.isSafeInteger(value))
}

/** The rows of a table file: the first line names the columns, a column of numbers only holds numbers. */
export function tableRows(table: string[][]): { rows: Row[]; fields: Fields } {
  const header = (table[0] ?? []).map((cell, index) => cell.trim() || `column ${index + 1}`)
  // A repeated name takes the next number no other column has, so `x,x,x 2` keeps three columns.
  const taken = new Set(header)
  const names = header.map((name, index) => {
    if (header.indexOf(name) === index) return name
    let number = index + 1
    while (taken.has(`${name} ${number}`)) number++
    taken.add(`${name} ${number}`)
    return `${name} ${number}`
  })
  const body = table.slice(1)
  const fields: Fields = {}
  names.forEach((name, index) => {
    const numeric = body.every((line) => {
      const cell = (line[index] ?? '').trim()
      return EMPTY.has(cell.toLowerCase()) || numericCell(cell)
    })
    fields[name] = numeric ? 'number' : 'text'
  })
  const rows = body.map((line) => Object.fromEntries(names.map((name, index) => {
    const cell = (line[index] ?? '').trim()
    if (fields[name] === 'number') return [name, EMPTY.has(cell.toLowerCase()) ? null : Number(cell)]
    return [name, cell === '' ? null : cell]
  })))
  return { rows, fields }
}

async function readTable(context: ReadContext, bucket: string, key: string, delimiter: string): Promise<Answer> {
  const node = context.node ?? (await context.findBucket(bucket))
  if (!node) return failed({}, `There is no bucket ${bucket} in this group.`)
  const reference = await referenceForNode(node, context.groupId)
  const head = await headObject(bucket, key, node, undefined, reference)
  if ((head.size ?? 0) > TABLE_LIMIT) return failed({}, `${tail(key)} is ${formatBytes(head.size ?? 0)}. Rows are read from files up to ${formatBytes(TABLE_LIMIT)}.`)
  const text = await getObjectText(bucket, key, node, undefined, reference)
  const { default: Papa } = await import('papaparse')
  const parsed = Papa.parse<string[]>(text, { delimiter, skipEmptyLines: 'greedy' })
  const { rows, fields } = tableRows(parsed.data)
  return { rows, fields, missing: [], cut: null, note: `${rows.length.toLocaleString('en-US')} ${rows.length === 1 ? 'row' : 'rows'} read from ${tail(key)}.`, failed: null }
}

const failed = (fields: Fields, message: string): Answer => ({ rows: [], fields, missing: [], cut: null, note: null, failed: message })

/** Reads one source once. A failure of the whole read is an unavailable answer, never an empty one. */
export async function readSource(from: string, context: ReadContext): Promise<Answer> {
  const place = placeOf(from)
  try {
    if (place.type === 'named') return await place.source.read(context)
    if (place.type === 'folder') return await readFolder(context, place.bucket, place.prefix)
    if (place.type === 'file') return await readTable(context, place.bucket, place.key, place.delimiter)
    return failed({}, place.message)
  } catch (error) {
    if (context.signal.aborted) throw error
    if (place.type === 'folder' || place.type === 'file') {
      // A node that does not answer is named; a refusal of the node is said in the portal's words.
      const named = (id: string | null) => context.nodes.find((node) => node.nodeId !== null && node.nodeId === id)?.name
      // The node list names `partition-discovery` when finding the nodes failed, which is no node.
      const silent = error instanceof BucketUnanswered ? error.nodes.filter((id) => id !== DISCOVERY) : []
      const holder = error instanceof BucketUnanswered ? listed(silent.map((id) => named(id) ?? id)) : (named(context.node) ?? `The node that holds ${place.bucket}`)
      const unanswered = [holder ? `${holder} did not answer.` : '', error instanceof BucketUnanswered && error.nodes.includes(DISCOVERY) ? 'Node discovery failed.' : ''].filter(Boolean).join(' ')
      const message = error instanceof TypeError || error instanceof BucketUnanswered ? unanswered : place.type === 'file' ? s3ErrorMessage(error, place.bucket) : errorMessage(error)
      return failed(knownFields(from) ?? {}, message)
    }
    return failed(knownFields(from) ?? {}, errorMessage(error))
  }
}

const DISCOVERY = 'partition-discovery'

/** A bucket that was not found while some nodes did not answer: it may be on one of them. */
export class BucketUnanswered extends Error {
  constructor(readonly nodes: string[]) {
    super('Some nodes did not answer.')
  }
}

const listed = (names: string[]) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** The node that holds a bucket of the group; null when the group has no bucket of that name. */
export async function findBucket(bucket: string, groupId: string): Promise<string | null> {
  // The name is searched as a substring, so the exact bucket may sit on a later page.
  const failed = new Set<string>()
  const holders = new Map<string, string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  do {
    const found = await searchBuckets(bucket, { groupId, limit: 50, cursor })
    for (const hit of found.hits) {
      if (hit.bucket !== bucket || hit.group_id !== groupId) continue
      holders.set(hit.set_id ? 'set:' + hit.set_id : hit.node_id, hit.node_id)
      if (holders.size > 1) throw new Error(`Choose a node for bucket ${bucket} in the window settings.`)
    }
    for (const id of found.failed_nodes) failed.add(id)
    cursor = found.next_cursor ?? undefined
    if (cursor && cursors.has(cursor)) throw new Error('The bucket listing repeated a page.')
    if (cursor) cursors.add(cursor)
  } while (cursor)
  if (failed.size) throw new BucketUnanswered([...failed])
  return holders.values().next().value ?? null
}

// ---- One shared read per source ----

const LOADING: SourceRead = { rows: [], fields: null, state: 'loading', missing: [], note: null }

/** Turns an answer into what a window shows: a node that did not answer makes it partial, never complete. */
export function readOf(answer: Answer): SourceRead {
  if (answer.failed) return { rows: [], fields: Object.keys(answer.fields).length ? answer.fields : null, state: 'unavailable', missing: answer.missing, note: answer.failed }
  const partial = answer.missing.length > 0 || answer.cut !== null
  return { rows: answer.rows, fields: answer.fields, state: partial ? 'partial' : 'ready', missing: answer.missing, note: answer.cut ?? answer.note }
}

export interface SourceKey {
  epoch: number
  groupId: string
  from: string
  node: string | null
}

interface Entry {
  key: string
  source: SourceKey
  read: ShallowRef<SourceRead>
  holders: number
  generation: number
  controller: AbortController | null
  poll: { start: () => void; stop: () => void } | null
}

/**
 * The shared reads: every window that shows one source of one group in one session holds one entry.
 * An answer lands only in its own entry, and only while it is the newest read of that entry.
 */
export function createStore(run: (key: SourceKey, signal: AbortSignal) => Promise<Answer>, every: (from: string) => number, currentEpoch: () => number) {
  const entries = new Map<string, Entry>()
  const name = (key: SourceKey) => JSON.stringify([key.epoch, key.groupId, key.from, key.node])

  async function refresh(entry: Entry, key: SourceKey) {
    entry.controller?.abort()
    const generation = ++entry.generation
    const controller = new AbortController()
    entry.controller = controller
    try {
      const answer = await run(key, controller.signal)
      if (generation !== entry.generation || key.epoch !== currentEpoch() || !entries.has(entry.key)) return
      entry.read.value = readOf(answer)
    } catch {
      // A newer read or a closed session took over; it decides what shows.
    }
  }

  function hold(key: SourceKey, polled = true): Entry {
    const id = name(key)
    let entry = entries.get(id)
    if (!entry) {
      const made: Entry = { key: id, source: key, read: shallowRef(LOADING), holders: 0, generation: 0, controller: null, poll: null }
      entries.set(id, made)
      if (polled) {
        made.poll = sharedPoll(() => refresh(made, key), () => every(key.from) * 1000)
        made.poll.start()
      }
      void refresh(made, key)
      entry = made
    }
    entry.holders++
    return entry
  }

  function release(entry: Entry) {
    entry.holders--
    if (entry.holders > 0) return
    entry.generation++
    entry.controller?.abort()
    entry.poll?.stop()
    entries.delete(entry.key)
  }

  /** Reads every held source that `touched` names again, as a portal signal asks. */
  function refreshWhere(touched: (key: SourceKey) => boolean) {
    for (const entry of [...entries.values()]) if (touched(entry.source)) void refresh(entry, entry.source)
  }

  return { hold, release, refresh, refreshWhere, size: () => entries.size }
}

// The named sources each portal signal touches; a folder or table follows file and bucket changes.
const TOPIC_SOURCES: Partial<Record<PortalEventTopic, readonly string[]>> = {
  runs: ['runs', 'workflow_runs', 'tool_runs'],
  workflows: ['workflows', 'workflow_runs'],
  automations: ['workflows', 'workflow_runs'],
  applets: ['applets'],
  notebooks: ['sessions'],
  datasets: ['datasets'],
}

/** Whether a signal of `topics` changes what the source `from` shows. */
export function touchedBy(topics: readonly PortalEventTopic[], from: string): boolean {
  if (topics.includes('workbench')) return true
  const place = placeOf(from)
  if (place.type === 'folder' || place.type === 'file') return topics.includes('objects') || topics.includes('buckets')
  return topics.some((topic) => TOPIC_SOURCES[topic]?.includes(from))
}

const store = createStore(
  (key, signal) => readSource(key.from, { ...contextFor(key), signal }),
  (from) => {
    const place = placeOf(from)
    return place.type === 'named' ? place.source.every : 300
  },
  () => sessionEpoch.value,
)

// The Desk follows changes made elsewhere, and the run states the node's notification stream reports.
const LIVE_TOPICS: PortalEventTopic[] = ['runs', 'workflows', 'automations', 'applets', 'notebooks', 'datasets', 'objects', 'buckets', 'workbench']
onPortalEvent(LIVE_TOPICS, (topics) => store.refreshWhere((key) => touchedBy(topics, key.from)), { delay: PORTAL_EVENT_DELAY_MS })
watch(useNotifications().dashboardRevision, () => store.refreshWhere((key) => touchedBy(['runs', 'notebooks', 'datasets'], key.from)))

/** Reads every source a window shows again, as the refresh of the page asks. */
export const refreshSources = () => store.refreshWhere(() => true)

// The parts of a read context that come from the composables of the page.
let contextFor: (key: SourceKey) => Omit<ReadContext, 'signal'> = () => {
  throw new Error('A source is read only through useSourceRows.')
}

/** The rows of a source for the group of the top bar, shared by every window that shows it. */
export function useSourceRows(from: Ref<string | null>, groupId: Ref<string | null>, node: Ref<string | null>) {
  const nodes = useHostNodes()
  const { targets, localNodeId } = useRealmNodes()
  const tes = useTes()
  const features = usePortalFeatures()
  contextFor = (key) => ({
    groupId: key.groupId,
    node: key.node,
    epoch: key.epoch,
    now: Date.now(),
    nodes: nodes.value,
    localNodeId: localNodeId.value,
    apiBase: (nodeId) => targets.value.find((target) => target.nodeId === nodeId)?.apiBase ?? undefined,
    listTasks: (params, base) => tes.listTasks(params, base),
    findBucket: (bucket) => findBucket(bucket, key.groupId),
    runsOn: features.shown('compute'),
    workflowsOn: featureEnabled('workflows'),
  })

  const held = shallowRef<Entry | null>(null)
  const off = computed(() => {
    const place = from.value ? placeOf(from.value) : null
    return place?.type === 'named' && place.source.feature !== null && !features.shown(place.source.feature)
  })
  watch(
    [from, groupId, node, sessionEpoch, off],
    () => {
      const before = held.value
      held.value = from.value && groupId.value && !off.value ? store.hold({ epoch: sessionEpoch.value, groupId: groupId.value, from: from.value, node: node.value }) : null
      if (before) store.release(before)
    },
    { immediate: true },
  )
  // The servers of the realm may be known only after the first read.
  watch(() => nodes.value.map((entry) => entry.nodeId).join(), () => {
    const entry = held.value
    if (entry && placeOf(entry.source.from).type === 'named') void store.refresh(entry, entry.source)
  })
  onScopeDispose(() => {
    if (held.value) store.release(held.value)
    held.value = null
  })

  const read = computed<SourceRead>(() => {
    if (off.value) return { ...LOADING, state: 'unavailable', note: 'This source is off for the group.' }
    if (!groupId.value) return { ...LOADING, state: 'unavailable', note: 'Choose a group in the top bar.' }
    return held.value?.read.value ?? LOADING
  })
  return {
    rows: computed(() => read.value.rows),
    fields: computed(() => read.value.fields),
    state: computed(() => read.value.state),
    missing: computed(() => read.value.missing),
    note: computed(() => read.value.note),
  }
}
