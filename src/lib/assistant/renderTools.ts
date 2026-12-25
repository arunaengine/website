// Tools that draw in the conversation: a table, a chart, a row of numbers or
// a dataset card. They answer the model with a short acknowledgement and hand
// the card to the message, so the model moves on instead of echoing data.
import { jsonSchema, tool, type JSONSchema7, type ToolSet } from 'ai'
import type { PreviewKind } from '@/composables/useObjectPreview'
import { crateGraph, crateRootId, stringProp } from '@/lib/dataEntities'
import { ACTION_ROUTES, checkAction, type PortalAction } from './actions'
import { cardNote } from './cardNote'
import { cleanValue, failedWith, quoted } from './untrusted'
import type { ContentPreview } from './contentPreview'
import { THING_KINDS, thingKind, thingRef, type ThingRef } from './thingLinks'
import type {
  ChartKind,
  ChartView,
  DatasetSummary,
  JobOutputRef,
  JobView,
  ListItem,
  ObjectView,
  RenderView,
  TimelineEvent,
  TreeEntry,
} from './types'

export const RENDER_TOOL_NAMES = [
  'show_list',
  'show_table',
  'show_chart',
  'show_stats',
  'show_crate',
  'show_artifact',
  'show_html_figure',
  'show_job',
  'show_object',
  'show_tree',
  'show_timeline',
  'show_code',
  'show_diff',
  'recommend_actions',
] as const

/** One stored object to show, as a job output or a stat_object result names it. */
export interface ArtifactRef {
  bucket: string
  key: string
  versionId?: string
  nodeId?: string
  endpointUrl?: string
  contentType?: string
  filename?: string
  size?: number
}

/** What the host fetched: a URL the browser can show and how to show it. */
export interface LoadedArtifact {
  url: string
  contentType: string
  kind: PreviewKind
  name: string
  size?: number
  /** The text of a readable file, so the card needs no second fetch. */
  text?: string
  /** True when the text is only the start of the file. */
  truncated?: boolean
}

export interface RenderHost {
  /** Keeps the card beside the tool call so the message can draw it; answers
   *  true when it updated a card the conversation already shows. */
  keep: (toolCallId: string, view: RenderView) => boolean | void
  /** Fetches a stored dataset's RO-Crate by document id. */
  loadCrate: (documentId: string) => Promise<unknown>
  /** Reads the registry facts of a stored dataset; null when they cannot be read. */
  loadSummary?: (documentId: string) => Promise<DatasetSummary | null>
  /** Fetches one stored object for a card; bytes never reach the model. */
  loadArtifact: (ref: ArtifactRef) => Promise<LoadedArtifact>
  /** Reads the first lines of a stored text file for its card; null for other files. */
  loadPreview?: (ref: ArtifactRef) => Promise<ContentPreview | null>
  /** Reads one stored HTML file as text, so a figure inside it can be shown. */
  loadHtml: (ref: ArtifactRef) => Promise<string>
}

interface ListInput {
  title: string
  items: Array<{ kind?: string; id?: string; name?: string; facts?: unknown; state?: string; value?: unknown; section?: string }>
  unit?: string
}

interface TableInput {
  title: string
  columns: string[]
  rows: unknown[][]
  bucket?: string
  links?: unknown[]
}

interface ChartInput {
  title: string
  kind: string
  labels: string[]
  series: Array<{ name?: string; values: unknown[] }>
  unit?: string
  stacked?: boolean
  x_label?: string
  y_label?: string
}

interface StatsInput {
  title: string
  scope?: string
  items: Array<{ label: string; value: string | number; hint?: string }>
}

interface CrateInput {
  document_id?: string
  rocrate?: unknown
}

interface JobInput {
  job_id: string
  state: string
  title?: string
  kind?: string
  submitted_at?: string
  started_at?: string
  finished_at?: string
  node_id?: string
  attempts?: number
  error?: string
  outputs?: Array<{ bucket?: string; key?: string; size?: number }>
}

interface ObjectInput {
  bucket: string
  key: string
  caption?: string
  content_type?: string
  version_id?: string
  last_modified?: string
  node_id?: string
  size?: number
}

interface ArtifactInput {
  bucket: string
  key: string
  version_id?: string
  node_id?: string
  endpoint_url?: string
  content_type?: string
  filename?: string
  size?: number
  job_id?: string
  caption?: string
}

interface FigureInput {
  bucket: string
  key: string
  figure?: string
  version_id?: string
  node_id?: string
  endpoint_url?: string
  caption?: string
}

interface TreeInput {
  title: string
  bucket?: string
  entries: Array<{ path?: string; kind?: string; size?: number }>
}

interface TimelineInput {
  title: string
  events: Array<{ at?: string | number; label?: string; detail?: string; state?: string }>
}

interface CodeInput {
  title: string
  language: string
  code: string
  caption?: string
}

interface DiffInput {
  title: string
  before: string
  after: string
  before_label?: string
  after_label?: string
}

const MAX_ROWS = 500
const MAX_POINTS = 200
const MAX_SERIES = 12
const MAX_AXIS_CHARS = 60
const MAX_OUTPUTS = 50
const MAX_ENTRIES = 500
const MAX_EVENTS = 200
const MAX_TEXT_CHARS = 20_000
const MAX_DIFF_LINES = 300
const MAX_ACTIONS = 8
const MAX_FACTS = 4
const MAX_FACT_CHARS = 160

function schema<INPUT>(properties: Record<string, unknown>, required: string[]) {
  return jsonSchema<INPUT>({ type: 'object', properties, required } as JSONSchema7)
}

const STRING = { type: 'string' } as const
const STRINGS = { type: 'array', items: STRING } as const

function strings(values: unknown[]): string[] {
  return values.map((value) => (typeof value === 'string' ? value : String(value ?? '')))
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function count(value: unknown): number | undefined {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
}

/** An ISO instant from an ISO string or epoch milliseconds; '' when unusable. */
function instant(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : value
  const at = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw
  if (typeof at !== 'string' && typeof at !== 'number') return ''
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}

/** The first `limit` lines of a text, so a comparison stays cheap to compute. */
function firstLines(value: unknown, limit: number): string {
  if (typeof value !== 'string') return ''
  return value.slice(0, MAX_TEXT_CHARS).split('\n').slice(0, limit).join('\n')
}

// The names models know a kind of chart by, each drawn as one of the portal's five.
const CHART_NAMES: Record<string, ChartKind> = {
  bar: 'bar', bars: 'bar', column: 'bar', columns: 'bar', histogram: 'bar',
  line: 'line', lines: 'line', area: 'area',
  points: 'points', point: 'points', scatter: 'points',
  pie: 'pie', donut: 'pie', doughnut: 'pie', ring: 'pie',
}

/** The chart as the card draws it, or why it cannot be drawn. */
function chartView(input: ChartInput): ChartView | string {
  const labels = strings(input.labels ?? []).slice(0, MAX_POINTS)
  const series = (input.series ?? []).slice(0, MAX_SERIES).map((entry, index) => ({
    name: entry.name?.trim() || `Series ${index + 1}`,
    // A missing value stays missing: read as zero it would draw a number nobody measured.
    values: (entry.values ?? []).slice(0, labels.length).map((value) => (value === null || value === undefined || value === '' ? null : Number(value))),
  })).filter((entry) => entry.values.some((value) => value !== null))
  if (!labels.length || !series.length) return 'A chart needs labels and at least one series of numbers.'
  if (series.some((entry) => entry.values.some((value) => value !== null && !Number.isFinite(value)))) return 'Every value in a series must be a finite number, or null where there is none.'
  const kind = CHART_NAMES[text(input.kind).toLowerCase()] ?? 'bar'
  // A ring shows the parts of one whole; the parts of several wholes stand on each other as bars, and
  // so does a value below zero, which no ring can show.
  const split = kind === 'pie' && series.length > 1
  const below = kind === 'pie' && series.some((entry) => entry.values.some((value) => value !== null && value < 0))
  return {
    kind: 'chart',
    title: text(input.title) || 'Chart',
    chart: split || below ? 'bar' : kind,
    labels,
    series,
    ...(text(input.unit) ? { unit: text(input.unit).slice(0, MAX_AXIS_CHARS) } : {}),
    ...(split || input.stacked === true ? { stacked: true } : {}),
    ...(text(input.x_label) ? { xLabel: text(input.x_label).slice(0, MAX_AXIS_CHARS) } : {}),
    ...(text(input.y_label) ? { yLabel: text(input.y_label).slice(0, MAX_AXIS_CHARS) } : {}),
  }
}

/** One row of a list, or null for one without a kind the portal knows or without a name. */
function listItem(input: ListInput['items'][number]): ListItem | null {
  const kind = thingKind(input?.kind)
  const id = text(input?.id)
  const name = cleanValue(text(input?.name) || id, MAX_FACT_CHARS)
  if (!kind || !name) return null
  const facts = strings(Array.isArray(input.facts) ? input.facts : [input.facts ?? '']).map((fact) => cleanValue(fact, MAX_FACT_CHARS)).filter(Boolean).slice(0, MAX_FACTS)
  const value = typeof input.value === 'number' && Number.isFinite(input.value) ? input.value : cleanValue(text(input.value), 24)
  return {
    kind,
    ...(thingRef({ kind, id }) ? { id } : {}),
    name,
    facts,
    ...(text(input.state) ? { state: cleanValue(text(input.state), 40) } : {}),
    ...(value !== '' ? { value } : {}),
    ...(text(input.section) ? { section: cleanValue(text(input.section), MAX_AXIS_CHARS) } : {}),
  }
}

/** The page behind each row of a table, for the rows about a thing the portal has a page for. */
function rowLinks(links: unknown[] | undefined, count: number): { links?: Array<ThingRef | null> } {
  if (!Array.isArray(links)) return {}
  const refs = Array.from({ length: count }, (_, index) => thingRef(links[index]))
  return refs.some(Boolean) ? { links: refs } : {}
}

function crateTitle(crate: unknown): string {
  const graph = crateGraph(crate)
  const rootId = crateRootId(crate)
  const root = graph.find((entity) => entity['@id'] === rootId) ?? graph.find((entity) => entity['@id'] === './')
  return stringProp(root?.name) ?? 'Dataset'
}

export function renderTools(host: RenderHost): ToolSet {
  return {
    show_list: tool({
      description:
        'Shows things of this portal as rows, each with its icon and a link to its page. Use it whenever an answer names '
        + `more than two things instead of bullets. Each item has a kind (${THING_KINDS.join(', ')}), its id (a file, folder or notebook as `
        + 'bucket/path; leave the id out when no tool gave one), its name and up to four short facts, such as "27 files" or "Changed '
        + '2026-03-14T09:00:00Z"; the portal writes the times in its own words. Pass a run state in state and never in the '
        + 'facts. Pass one figure per row as value where it matters, with the unit of all of them in unit, such as bytes or files. '
        + 'section puts items under a heading, such as their group; keep the items of a section together. Compare several numbers '
        + 'per row with show_table instead.',
      inputSchema: schema<ListInput>({
        title: STRING,
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { kind: { type: 'string', enum: [...THING_KINDS] }, id: STRING, name: STRING, facts: STRINGS, state: STRING, value: { type: ['number', 'string'] }, section: STRING },
            required: ['kind', 'name'],
          },
        },
        unit: STRING,
      }, ['title', 'items']),
      execute: (input, { toolCallId }) => {
        const given = Array.isArray(input.items) ? input.items : []
        const items = given.map(listItem).filter((item): item is ListItem => item !== null)
        if (!items.length) return { error: `A list needs items with a name and one of these kinds: ${THING_KINDS.join(', ')}.` }
        const shown = items.slice(0, MAX_ROWS)
        const unit = text(input.unit).slice(0, MAX_AXIS_CHARS)
        const view: RenderView = { kind: 'list', title: text(input.title) || 'List', items: shown, ...(unit ? { unit } : {}) }
        host.keep(toolCallId, view)
        const left = given.length - shown.length
        return { shown: true, card: cardNote(view), items: shown.length, ...(left ? { left_out: left } : {}) }
      },
    }),

    show_table: tool({
      description:
        'Shows a table in the conversation that is sorted, searched and paged by the person. Use it for any tabular '
        + 'data instead of writing it out. Pass numbers as numbers, sizes in bytes under a column named Size, times as '
        + 'ISO strings and run states under a column named State; the portal writes them in its own words. When the rows '
        + 'are about stored objects, pass the bucket they are in so every file name links. When the rows are '
        + `runs, datasets, buckets, groups or workflows, pass links with one kind and id per row (${THING_KINDS.join(', ')}), `
        + 'null where there is none, and the first column opens that page.',
      inputSchema: schema<TableInput>({
        title: STRING,
        columns: STRINGS,
        rows: { type: 'array', items: { type: 'array', items: {} } },
        bucket: STRING,
        links: { type: 'array', items: { type: ['object', 'null'], properties: { kind: { type: 'string', enum: [...THING_KINDS] }, id: STRING }, required: ['kind', 'id'] } },
      }, ['title', 'columns', 'rows']),
      execute: (input, { toolCallId }) => {
        const columns = strings(input.columns ?? [])
        if (!columns.length) return { error: 'A table needs at least one column.' }
        const rows = (input.rows ?? []).slice(0, MAX_ROWS).map((row) => (Array.isArray(row) ? row : [row]))
        const view: RenderView = { kind: 'table', title: input.title, columns, rows, bucket: text(input.bucket) || undefined, ...rowLinks(input.links, rows.length) }
        host.keep(toolCallId, view)
        return { shown: true, card: cardNote(view), rows: rows.length, truncated: (input.rows?.length ?? 0) > MAX_ROWS }
      },
    }),

    show_chart: tool({
      description:
        'Shows a chart in the conversation. Choose the kind by the question: bar compares things, largest first, and '
        + 'with stacked true it splits each one into parts; line follows values over time; area shows one amount over '
        + 'time, or parts that add up with stacked true; points sets two numbers against each other, the ones across as '
        + 'labels; pie shows the shares of one whole. Every series has one value per label, null where there is none. '
        + 'Pass exact numbers and say what they are in unit: bytes, percent (0 to 100), minutes, seconds, count, or a '
        + 'short unit such as g or mg/L; the portal scales and rounds them. Write months and days as 2026-03 or '
        + '2026-03-14. Name an axis with x_label or y_label only where the title does not say it. A single number '
        + 'belongs to show_stats, and more than about 40 rows with names to show_table.',
      inputSchema: schema<ChartInput>({
        title: STRING,
        kind: { type: 'string', enum: ['bar', 'line', 'area', 'points', 'pie'] },
        labels: STRINGS,
        series: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: STRING, values: { type: 'array', items: { type: ['number', 'null'] } } },
            required: ['values'],
          },
        },
        unit: STRING,
        stacked: { type: 'boolean' },
        x_label: STRING,
        y_label: STRING,
      }, ['title', 'kind', 'labels', 'series']),
      execute: (input, { toolCallId }) => {
        const view = chartView(input)
        if (typeof view === 'string') return { error: view }
        host.keep(toolCallId, view)
        const cut = input.labels.length > MAX_POINTS || input.series.length > MAX_SERIES
        return { shown: true, card: cardNote(view), ...(cut ? { truncated: true, labels: view.labels.length, series: view.series.length } : {}) }
      },
    }),

    show_stats: tool({
      description:
        'Shows one number, or a row of labelled numbers, in the conversation. Pass the scope the numbers '
        + 'cover, such as "Whole realm" or "Group Marine Genomics Lab", so the reader knows what was counted.',
      inputSchema: schema<StatsInput>({
        title: STRING,
        scope: STRING,
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { label: STRING, value: {}, hint: STRING },
            required: ['label', 'value'],
          },
        },
      }, ['title', 'items']),
      execute: (input, { toolCallId }) => {
        const items = (input.items ?? []).map((item) => ({
          label: String(item.label ?? ''),
          value: String(item.value ?? '').trim() || 'Unknown',
          ...(item.hint ? { hint: String(item.hint) } : {}),
        })).filter((item) => item.label)
        if (!items.length) return { error: 'Stats need at least one labelled value.' }
        const scope = text(input.scope)
        const view: RenderView = { kind: 'stats', title: input.title, ...(scope ? { scope } : {}), items }
        host.keep(toolCallId, view)
        return { shown: true, card: cardNote(view) }
      },
    }),

    show_crate: tool({
      description:
        'Shows a dataset card in the conversation: pass a stored document_id, or an RO-Crate JSON-LD object.',
      inputSchema: schema<CrateInput>({ document_id: STRING, rocrate: { type: 'object' } }, []),
      execute: async (input, { toolCallId }) => {
        try {
          const crate = input.document_id ? await host.loadCrate(input.document_id) : input.rocrate
          if (!crate || typeof crate !== 'object') return { error: 'Pass a document_id or an RO-Crate object.' }
          const title = crateTitle(crate)
          const summary = input.document_id ? await host.loadSummary?.(input.document_id).catch(() => null) : null
          const view: RenderView = {
            kind: 'crate',
            title,
            ...(input.document_id ? { documentId: input.document_id } : {}),
            crate,
            ...(summary ? { summary } : {}),
          }
          host.keep(toolCallId, view)
          return {
            shown: true,
            card: cardNote(view),
            name: title,
            ...(input.document_id ? { document_id: input.document_id } : {}),
          }
        } catch (cause) {
          return { error: failedWith(cause) }
        }
      },
    }),

    show_job: tool({
      description:
        'Shows a job card in the conversation: its state, when it ran, the node that ran it and links to the '
        + 'files it wrote. Use it for every job submission and every job status answer instead of writing the '
        + 'status as text. Pass the job id and the fields get_job returned, including kind, so the card links to '
        + 'the right page. Calling it again with the same job id updates that card in place, so a run has one '
        + 'card from submission to result; the card also follows a watched job on its own.',
      inputSchema: schema<JobInput>({
        job_id: STRING,
        state: STRING,
        title: STRING,
        kind: STRING,
        submitted_at: STRING,
        started_at: STRING,
        finished_at: STRING,
        node_id: STRING,
        attempts: { type: 'number' },
        error: STRING,
        outputs: {
          type: 'array',
          items: {
            type: 'object',
            properties: { bucket: STRING, key: STRING, size: { type: 'number' } },
            required: ['bucket', 'key'],
          },
        },
      }, ['job_id', 'state']),
      execute: (input, { toolCallId }) => {
        const jobId = text(input.job_id)
        const state = text(input.state)
        if (!jobId || !state) return { error: 'A job card needs a job id and its state; call get_job first.' }
        const outputs: JobOutputRef[] = (input.outputs ?? [])
          .slice(0, MAX_OUTPUTS)
          .flatMap((output) => {
            const bucket = text(output.bucket)
            const key = text(output.key)
            return bucket && key ? [{ bucket, key, ...(count(output.size) !== undefined ? { size: count(output.size) } : {}) }] : []
          })
        const view: JobView = {
          kind: 'job',
          title: text(input.title) || `Job ${jobId}`,
          jobId,
          state,
          ...(text(input.kind) ? { jobKind: text(input.kind) } : {}),
          ...(text(input.submitted_at) ? { submittedAt: text(input.submitted_at) } : {}),
          ...(text(input.started_at) ? { startedAt: text(input.started_at) } : {}),
          ...(text(input.finished_at) ? { finishedAt: text(input.finished_at) } : {}),
          ...(text(input.node_id) ? { nodeId: text(input.node_id) } : {}),
          ...(count(input.attempts) !== undefined ? { attempts: count(input.attempts) } : {}),
          ...(text(input.error) ? { error: text(input.error) } : {}),
          outputs,
        }
        const updated = host.keep(toolCallId, view) === true
        return { shown: true, card: cardNote(view), updated, state, outputs: outputs.length }
      },
    }),

    show_object: tool({
      description:
        'Shows one stored object as a card: where it lives, its size, type, version and when it changed, linked '
        + 'into the data browser. Use it after writing, copying or looking up a single object instead of listing '
        + 'those facts as text. Pass only the facts you know.',
      inputSchema: schema<ObjectInput>({
        bucket: STRING,
        key: STRING,
        caption: STRING,
        content_type: STRING,
        version_id: STRING,
        last_modified: STRING,
        node_id: STRING,
        size: { type: 'number' },
      }, ['bucket', 'key']),
      execute: async (input, { toolCallId }) => {
        const bucket = text(input.bucket)
        const key = text(input.key)
        if (!bucket || !key) return { error: 'An object card needs a bucket and a key.' }
        const preview = await host.loadPreview?.({
          bucket,
          key,
          versionId: text(input.version_id) || undefined,
          nodeId: text(input.node_id) || undefined,
          contentType: text(input.content_type) || undefined,
          size: count(input.size),
        }).catch(() => null)
        const view: ObjectView = {
          kind: 'object',
          bucket,
          key,
          ...(text(input.caption) ? { caption: text(input.caption) } : {}),
          ...(text(input.content_type) ? { contentType: text(input.content_type) } : {}),
          ...(text(input.version_id) ? { versionId: text(input.version_id) } : {}),
          ...(text(input.last_modified) ? { lastModified: text(input.last_modified) } : {}),
          ...(text(input.node_id) ? { nodeId: text(input.node_id) } : {}),
          ...(count(input.size) !== undefined ? { size: count(input.size) } : {}),
          ...(preview ? { preview } : {}),
        }
        host.keep(toolCallId, view)
        return { shown: true, card: cardNote(view) }
      },
    }),

    show_tree: tool({
      description:
        'Shows a bucket or folder listing as a nested tree. Pass the flat paths from list_objects; the card builds '
        + 'the nesting. Pass the bucket so every file links into the data browser.',
      inputSchema: schema<TreeInput>({
        title: STRING,
        bucket: STRING,
        entries: {
          type: 'array',
          items: {
            type: 'object',
            properties: { path: STRING, kind: { type: 'string', enum: ['file', 'folder'] }, size: { type: 'number' } },
            required: ['path', 'kind'],
          },
        },
      }, ['title', 'entries']),
      execute: (input, { toolCallId }) => {
        const all: TreeEntry[] = (input.entries ?? []).flatMap((entry) => {
          const path = text(entry.path).replace(/^\/+/, '').replace(/\/+$/, '')
          const size = count(entry.size)
          if (!path) return []
          return [{
            path,
            kind: entry.kind === 'folder' ? 'folder' : 'file',
            ...(size !== undefined ? { size } : {}),
          }]
        })
        if (!all.length) return { error: 'A tree needs at least one entry with a path.' }
        const entries = all.slice(0, MAX_ENTRIES)
        const dropped = all.length - entries.length
        const bucket = text(input.bucket)
        const view: RenderView = {
          kind: 'tree',
          title: input.title,
          entries,
          ...(bucket ? { bucket } : {}),
          ...(dropped ? { dropped } : {}),
        }
        host.keep(toolCallId, view)
        return { shown: true, card: cardNote(view), entries: entries.length, truncated: dropped > 0 }
      },
    }),

    show_timeline: tool({
      description:
        'Shows dated events in order: a job\'s history, an object\'s versions, or a sync\'s activity. Each event '
        + 'takes a time as an ISO string or epoch milliseconds, a short label, an optional detail line and an '
        + 'optional state such as running or succeeded.',
      inputSchema: schema<TimelineInput>({
        title: STRING,
        events: {
          type: 'array',
          items: {
            type: 'object',
            properties: { at: {}, label: STRING, detail: STRING, state: STRING },
            required: ['at', 'label'],
          },
        },
      }, ['title', 'events']),
      execute: (input, { toolCallId }) => {
        const all: TimelineEvent[] = (input.events ?? []).flatMap((event) => {
          const at = instant(event.at)
          const label = text(event.label)
          if (!at || !label) return []
          return [{
            at,
            label,
            ...(text(event.detail) ? { detail: text(event.detail) } : {}),
            ...(text(event.state) ? { state: text(event.state) } : {}),
          }]
        }).sort((a, b) => a.at.localeCompare(b.at))
        if (!all.length) return { error: 'A timeline needs at least one event with a valid time and a label.' }
        const events = all.slice(0, MAX_EVENTS)
        const view: RenderView = { kind: 'timeline', title: input.title, events }
        host.keep(toolCallId, view)
        return { shown: true, card: cardNote(view), events: events.length, truncated: all.length > MAX_EVENTS }
      },
    }),

    show_code: tool({
      description:
        'Shows a code, query or config block, highlighted and read-only, with a copy button. Use it for a script, '
        + 'a SPARQL query or a snippet you wrote instead of a fenced block in the answer.',
      inputSchema: schema<CodeInput>({
        title: STRING,
        language: STRING,
        code: STRING,
        caption: STRING,
      }, ['title', 'language', 'code']),
      execute: (input, { toolCallId }) => {
        const code = typeof input.code === 'string' ? input.code : ''
        if (!code.trim()) return { error: 'A code card needs the code to show.' }
        const caption = text(input.caption)
        const view: RenderView = {
          kind: 'code',
          title: input.title,
          language: text(input.language).toLowerCase() || 'text',
          code: code.slice(0, MAX_TEXT_CHARS),
          ...(caption ? { caption } : {}),
        }
        host.keep(toolCallId, view)
        return { shown: true, card: cardNote(view), truncated: code.length > MAX_TEXT_CHARS }
      },
    }),

    show_diff: tool({
      description:
        'Compares two texts line by line: two object versions, two config values, or a draft against what is '
        + 'stored. Pass a label for each side when "Before" and "After" would not be clear.',
      inputSchema: schema<DiffInput>({
        title: STRING,
        before: STRING,
        after: STRING,
        before_label: STRING,
        after_label: STRING,
      }, ['title', 'before', 'after']),
      execute: (input, { toolCallId }) => {
        const rawBefore = typeof input.before === 'string' ? input.before : ''
        const rawAfter = typeof input.after === 'string' ? input.after : ''
        const before = firstLines(rawBefore, MAX_DIFF_LINES)
        const after = firstLines(rawAfter, MAX_DIFF_LINES)
        if (!before && !after) return { error: 'A comparison needs a before and an after text.' }
        const truncated = before !== rawBefore || after !== rawAfter
        const changed = rawBefore !== rawAfter
        const view: RenderView = {
          kind: 'diff',
          title: input.title,
          before,
          after,
          beforeLabel: text(input.before_label) || 'Before',
          afterLabel: text(input.after_label) || 'After',
          ...(truncated ? { truncated: true } : {}),
        }
        host.keep(toolCallId, view)
        return { shown: true, card: cardNote(view), changed, truncated }
      },
    }),

    recommend_actions: tool({
      description:
        'Shows one-click next steps as buttons that open a place of this portal with its fields filled in, such '
        + 'as a notebook, the Workflow Studio, the run form, a new Dataset, a bucket, a Workbench tab or the Vault. '
        + `Each action has a label, a route (one of ${Object.keys(ACTION_ROUTES).join(', ')}), the params the `
        + 'route needs (notebook: bucketId and key; workflow-launch and workflow-detail: workflowId; workflow-run: '
        + 'runId; applet: appletId; dataset: id; bucket: bucketId), an optional query (compute: tab desk, catalog '
        + 'or monitor, kind; settings: tab keys for the Vault; bucket: prefix, object, tab) and an optional hint. '
        + `Up to ${MAX_ACTIONS} actions; an action outside these routes is refused. Nothing runs until the person clicks.`,
      inputSchema: schema<{ title: string; actions: unknown[] }>({
        title: STRING,
        actions: {
          type: 'array',
          items: {
            type: 'object',
            properties: { label: STRING, route: STRING, params: { type: 'object' }, query: { type: 'object' }, hint: STRING },
            required: ['label', 'route'],
          },
        },
      }, ['title', 'actions']),
      execute: (input, { toolCallId }) => {
        const checked = (input.actions ?? []).map(checkAction)
        const refusals = checked.filter((entry): entry is string => typeof entry === 'string')
        if (refusals.length) return { error: `Nothing was shown. ${refusals.join(' ')}` }
        const actions = (checked as PortalAction[]).slice(0, MAX_ACTIONS)
        if (!actions.length) return { error: 'An action card needs at least one action.' }
        const view: RenderView = { kind: 'actions', title: text(input.title) || 'Next steps', actions }
        host.keep(toolCallId, view)
        return { shown: true, card: cardNote(view), actions: actions.length, truncated: checked.length > MAX_ACTIONS }
      },
    }),

    show_html_figure: tool({
      description:
        'Shows one figure out of a stored HTML report, such as the per base sequence quality plot of a FastQC '
        + 'report. Pass the bucket, the key and the name of the figure or its section. Only images the file '
        + 'itself carries are read. Never paste a report\'s markup into an answer: show the figure the user '
        + 'asked for, and call this without a figure name to learn which figures the report holds. Each listed '
        + 'figure has an id such as f2; pass that id as the figure to pick it exactly.',
      inputSchema: schema<FigureInput>({
        bucket: STRING,
        key: STRING,
        figure: STRING,
        version_id: STRING,
        node_id: STRING,
        endpoint_url: STRING,
        caption: STRING,
      }, ['bucket', 'key']),
      execute: async (input, { toolCallId }) => {
        const bucket = text(input.bucket)
        const key = text(input.key)
        if (!bucket || !key) return { error: 'A figure needs the bucket and key of the report.' }
        const versionId = text(input.version_id)
        try {
          const source = await host.loadHtml({
            bucket,
            key,
            versionId: versionId || undefined,
            nodeId: text(input.node_id) || undefined,
            endpointUrl: text(input.endpoint_url) || undefined,
            contentType: 'text/html',
          })
          const { figureName, htmlFigures, pickFigure } = await import('./htmlFigures')
          const figures = htmlFigures(source)
          if (!figures.length) return { error: 'That report carries no figures of its own.' }
          // A shortened name can repeat, so each figure also gets an id that picks it exactly.
          const listed = figures.map((figure, index) => ({ id: `f${index + 1}`, name: cleanValue(figureName(figure), 120) }))
          const wanted = text(input.figure)
          const byId = /^f(\d+)$/i.exec(wanted)
          // An exact name decides before the loose match; a name several figures share picks none.
          const exact = listed.filter((entry) => entry.name.toLowerCase() === cleanValue(wanted, 120).toLowerCase())
          if (!byId && exact.length > 1) {
            return { error: 'Several figures have that name. Pick one by its id.', figures: exact }
          }
          const exactPick = exact.length === 1 ? figures[listed.indexOf(exact[0])] : null
          const picked = byId
            ? figures[Number(byId[1]) - 1] ?? null
            : exactPick ?? (wanted ? pickFigure(figures, wanted) : figures.length === 1 ? figures[0] : null)
          if (!picked) {
            return wanted
              ? { error: `No figure matches ${quoted(wanted)}.`, figures: listed }
              : { error: 'Name the figure to show.', figures: listed }
          }
          // A loose match onto a name several figures share picks none of them either.
          const shared = byId ? [] : listed.filter((entry) => entry.name === listed[figures.indexOf(picked)]?.name)
          if (shared.length > 1) return { error: 'Several figures have that name. Pick one by its id.', figures: shared }
          const name = figureName(picked)
          const view: RenderView = {
            kind: 'artifact',
            title: name,
            caption: text(input.caption) || undefined,
            artifact: {
              url: picked.url,
              contentType: picked.contentType,
              previewKind: 'image',
              name,
              size: picked.bytes,
              bucket,
              key,
              versionId: versionId || undefined,
            },
          }
          host.keep(toolCallId, view)
          return { shown: true, card: cardNote(view), figure: name, of: listed.length }
        } catch (cause) {
          return { error: failedWith(cause) }
        }
      },
    }),

    show_artifact: tool({
      description:
        'Shows a stored object in the conversation: an image, a text, JSON or CSV file, or a download row for '
        + 'anything else. Pass a job output from list_job_outputs, or any bucket and key. The file itself is shown '
        + 'to the user, so never paste its bytes into the answer.',
      inputSchema: schema<ArtifactInput>({
        bucket: STRING,
        key: STRING,
        version_id: STRING,
        node_id: STRING,
        endpoint_url: STRING,
        content_type: STRING,
        filename: STRING,
        size: { type: 'number' },
        job_id: STRING,
        caption: STRING,
      }, ['bucket', 'key']),
      execute: async (input, { toolCallId }) => {
        const bucket = text(input.bucket)
        const key = text(input.key)
        if (!bucket || !key) return { error: 'An artifact needs a bucket and a key.' }
        const versionId = text(input.version_id)
        const jobId = text(input.job_id)
        const caption = text(input.caption)
        try {
          const loaded = await host.loadArtifact({
            bucket,
            key,
            versionId: versionId || undefined,
            nodeId: text(input.node_id) || undefined,
            endpointUrl: text(input.endpoint_url) || undefined,
            contentType: text(input.content_type) || undefined,
            filename: text(input.filename) || undefined,
            size: count(input.size),
          })
          const view: RenderView = {
            kind: 'artifact',
            title: loaded.name,
            caption: caption || undefined,
            artifact: {
              url: loaded.url,
              contentType: loaded.contentType,
              previewKind: loaded.kind,
              name: loaded.name,
              size: loaded.size,
              bucket,
              key,
              versionId: versionId || undefined,
              jobId: jobId || undefined,
              ...(text(input.node_id) ? { nodeId: text(input.node_id) } : {}),
              ...(text(input.endpoint_url) ? { endpointUrl: text(input.endpoint_url) } : {}),
              text: loaded.text,
              ...(loaded.truncated ? { truncated: true } : {}),
            },
          }
          host.keep(toolCallId, view)
          return { shown: true, card: cardNote(view), content_type: loaded.contentType, kind: loaded.kind }
        } catch (cause) {
          return { error: failedWith(cause) }
        }
      },
    }),
  }
}
