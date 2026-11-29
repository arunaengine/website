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
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useTes } from '@/composables/useTes'
import { headObject, getObjectText } from '@/composables/s3/objects'
import { referenceForNode } from '@/composables/s3/session'
import { listApplets } from '@/lib/api/applets'
import { listAutomationRuns, listAutomations, type Automation, type AutomationRun } from '@/lib/api/automations'
import { listWorkflowRuns, type WorkflowRun } from '@/lib/api/workflows'
import { appletState } from '@/lib/applets/states'
import { startGroup } from '@/lib/automations/listing'
import { workflowState } from '@/lib/automations/states'
import type { PortalFeature } from '@/lib/features'
import { sessionRuntime } from '@/lib/notebook/submit'
import { sharedPoll } from '@/lib/poll'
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
  /** The API of a node for the TES list; undefined is the connected node. */
  apiBase: (nodeId: string | null) => string | undefined
  listTasks: (params: { view: 'BASIC'; page_size: number; tag_key: string; tag_value: string }, base?: string) => Promise<TesListTasksResponse>
  /** The node that holds a bucket of the group, or null when the group has no such bucket. */
  findBucket: (bucket: string) => Promise<string | null>
  /** Whether runs and workflows are on for the group. */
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
const startWord = (state: string) => (state === 'cancelling' ? STATE_WORDS.cancelling : START_WORDS[startGroup(state)])

function minutesBetween(start: string | null | undefined, end: string | null | undefined, now: number, active: boolean): number | null {
  const from = start ? Date.parse(start) : NaN
  const to = end ? Date.parse(end) : active ? now : NaN
  return Number.isFinite(from) && Number.isFinite(to) && to >= from ? (to - from) / 60_000 : null
}

const nodeName = (context: ReadContext, nodeId: string | null | undefined) => context.nodes.find((node) => node.nodeId === (nodeId ?? null))?.name ?? context.nodes[0]?.name ?? ''

interface Part {
  rows: Row[]
  missing: string[]
  cut: string | null
}

/** Your tool runs and notebook sessions of the group from every node, within the runs list's window. */
async function readTasks(context: ReadContext): Promise<Part> {
  if (!context.runsOn) return { rows: [], missing: [], cut: null }
  const answers = await Promise.all(context.nodes.map(async (node) => {
    try {
      const page = await context.listTasks({ view: 'BASIC', page_size: PAGE, tag_key: TES_GROUP_TAG, tag_value: context.groupId }, node.nodeId === null ? undefined : context.apiBase(node.nodeId))
      return { node, page }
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
      rows.push(taskRow(task, nodeName(context, task.tags?.[TES_NODE_TAG] ?? node.nodeId), context.now))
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
  return {
    name: task.name ?? task.id ?? '',
    kind: sessionRuntime(task.tags) !== null ? 'Notebook session' : 'Tool run',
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
    askNodes<WorkflowRun>(context.nodes, (client, cursor, signal) => listWorkflowRuns({ group_id: context.groupId, cursor, limit: PAGE }, client, signal), { ...options, pages: 1 }),
    askNodes<AutomationRun>(context.nodes, (client, cursor, signal) => listAutomationRuns({ group_id: context.groupId, cursor, limit: PAGE }, client, signal), { ...options, pages: 1 }),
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
    rows.push({
      name: run.workflow_name || 'Workflow run',
      kind: 'Workflow run',
      state: flowWord(run.state),
      node: nodeName(context, run.node_id ?? nodeId),
      started: run.started_at ?? run.created_at ?? null,
      ended: run.finished_at ?? null,
      minutes: minutesBetween(run.started_at ?? run.created_at, run.finished_at, context.now, run.state === 'running' || run.state === 'cancelling'),
    })
  }
  for (const { item: start, nodeId } of starts.items) {
    if (seen.has(start.firing_id) || start.group_id !== context.groupId) continue
    seen.add(start.firing_id)
    rows.push({
      name: names.get(start.automation_id) ?? 'Workflow',
      kind: 'Workflow run',
      state: startWord(start.state),
      node: nodeName(context, nodeId),
      started: start.created_at,
      ended: start.finished_at,
      minutes: minutesBetween(start.created_at, start.finished_at, context.now, start.state === 'running' || start.state === 'cancelling'),
    })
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
  read: async (context) => joined(await Promise.all([readTasks(context), readFlows(context)]), RUN_FIELDS),
}

const FLOW_RUNS: NamedSource = {
  name: 'workflow_runs',
  label: (group) => `Workflow runs of ${group}`,
  unit: ['workflow run', 'workflow runs'],
  fields: RUN_FIELDS,
  words: RUN_WORDS,
  feature: 'workflows',
  every: 30,
  read: async (context) => joined([await readFlows(context)], RUN_FIELDS),
}

const TASK_FIELDS: Fields = { name: 'text', state: 'text', node: 'text', started: 'date', ended: 'date', minutes: 'minutes' }

function tasksOf(kind: string, context: ReadContext) {
  return readTasks(context).then((part) => ({ ...part, rows: part.rows.filter((row) => row.kind === kind).map(({ kind: _kind, ...row }) => row) }))
}

const TOOL_RUNS: NamedSource = {
  name: 'tool_runs',
  label: (group) => `Your tool runs in ${group}`,
  unit: ['tool run', 'tool runs'],
  fields: TASK_FIELDS,
  words: RUN_WORDS,
  feature: 'compute',
  every: 30,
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
    const seen = new Set<string>()
    const rows = found.items
      .map(({ item }) => item)
      .filter((applet) => applet.group_id === context.groupId && !seen.has(applet.applet_id) && Boolean(seen.add(applet.applet_id)))
      .map((applet): Row => ({ name: applet.name, state: appletState(applet).label, address: applet.host || null, created: applet.created_at }))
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
  read: async (context) => {
    const found = await askNodes(context.nodes, (client, cursor, signal) => listAutomations({ group_id: context.groupId, cursor, limit: PAGE }, client, signal), { epoch: context.epoch, signal: context.signal, pages: null })
    const seen = new Set<string>()
    const rows = found.items
      .map(({ item }) => item)
      .filter((flow) => flow.group_id === context.groupId && flow.lifecycle !== 'removed' && !seen.has(flow.automation_id) && Boolean(seen.add(flow.automation_id)))
      .map((flow): Row => ({ name: flow.name, state: workflowState(flow).label, created: flow.created_at, changed: flow.updated_at }))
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
        rows.push({ name: doc.title, type: doc.type || null, license: doc.license || null, created: item.created_at, changed: item.updated_at })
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

