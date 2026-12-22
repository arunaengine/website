// The four parts of the applet builder and the one function that changes them, for the form and the
// assistant alike. What a person reads before a change is the difference between the state now and
// the state that function leaves, place by place, in the words of the form; nothing else.
import type { AppletAccess } from '@/lib/api/applets'
import { newForm, slugOf, type AppletSpec, type ChartSpec, type ChartType, type FileSource, type SpecKind } from './spec'
import { chartFits, chartProposals, grouping, CHART_WORDS, type FileTable } from './table'
import { contentText, editedFiles, fileLines, FIRST_PAGE, starterFiles, type WebEdit, type WebFiles } from './web'

/** What the builder holds besides the spec: the name and where the applet goes, all asked last. */
export interface BuilderState {
  spec: AppletSpec
  name: string
  slug: string
  /** The Dataset whose Git repository keeps the applet's files: NEW_DATASET for one made for it. */
  dataset: string | null
  /** The node that hosts it; null is the connected node. */
  node: string | null
  /** The files of a web app; null is the starter app, which takes the name of the applet. */
  files: WebFiles | null
}

export type PartKey = 'type' | 'data' | 'who' | 'name'
export const PARTS: ReadonlyArray<{ key: PartKey; head: string }> = [
  { key: 'type', head: 'Type' },
  { key: 'data', head: 'Data' },
  { key: 'who', head: 'Access' },
  { key: 'name', head: 'Name' },
]

/** The kind offered as chosen until a person picks another. */
export const FIRST_KIND: SpecKind = 'app'
/** The word of a part; a web app has files where the other kinds have data. */
export const partHead = (index: number, kind: SpecKind | null) => (index === 1 && (kind ?? FIRST_KIND) === 'app' ? 'Files' : PARTS[index]!.head)

export const KIND_CHOICES: Record<SpecKind, string> = {
  app: 'A web app with its own pages and code',
  chart: 'Shows a file as a chart',
  table: 'Shows a file as a table people can search',
  form: 'Takes uploads',
}

/** Who may open it, in the words of a group. A new applet is private until its first approval. */
export function accessWords(group: string): Record<AppletAccess, string> {
  return { private: 'Only me and approvers for now', group_members: `Members of ${group}`, public: 'Anyone with the address' }
}

export const FORM_FIELDS = ['Sample name', 'Notes', 'Contact email'] as const

/** The Dataset choice that makes a new Dataset for the applet's files as the first call. */
export const NEW_DATASET = 'new'
export const NEW_DATASET_WORDS = 'A new Dataset for its files'
/** What choosing a Dataset that exists means, said where it is chosen. */
export const EXISTING_DATASET_LINE = 'Its files and every later change of them become part of that Dataset\'s history.'
/** The name of the Dataset made for an applet's files. */
export const datasetName = (name: string) => `${name.trim()} applet files`
export const FILE_COUNTS: Record<number, string> = { 1: 'One file', 2: 'Two files, such as paired reads' }

/** The names a line needs: the group, and the workflows, Datasets and nodes by their ids. */
export interface PartNames {
  group: string
  workflow: (id: string) => string | null
  dataset: (id: string) => string | null
  /** The applet domain and name of a host node; null for the one the state names is not known. */
  host: (node: string | null) => { name: string; domain: string } | null
}

/** One place of the form, by the label the form shows for it. */
export type Place = 'What it does' | 'Files' | 'File' | 'Chart' | 'Across' | 'Value' | 'Split by' | 'People may filter by' | 'Columns' | 'Uploads go to' | 'Folder' | 'Starts for each upload' | 'People fill in' | 'Files per upload' | 'Access' | 'Name' | 'Address' | 'Source kept in' | 'Node'

export const PART_PLACES: Record<number, Place[]> = {
  0: ['What it does'],
  1: ['Files', 'File', 'Uploads go to', 'Folder', 'Starts for each upload', 'Chart', 'Across', 'Value', 'Split by', 'People may filter by', 'Columns', 'People fill in', 'Files per upload'],
  2: ['Access'],
  3: ['Name', 'Address', 'Source kept in', 'Node'],
}

/** The files a web app has now, the starter app's while none are chosen. */
export const appFiles = (state: Pick<BuilderState, 'files' | 'name'>): WebFiles => state.files ?? starterFiles(state.name)

const list = (values: string[], none: string) => (values.length ? values.join(', ') : none)

/** Every place the state fills, in the words of the form. A place the state leaves open is absent. */
export function placesOf(state: BuilderState, names: PartNames): Partial<Record<Place, string>> {
  const { spec } = state
  const out: Partial<Record<Place, string>> = {}
  if (spec.kind) out['What it does'] = KIND_CHOICES[spec.kind]
  if (spec.kind === 'app') out.Files = state.files ? list(Object.keys(state.files).sort(), 'None') : 'Starter app'
  if (spec.source?.type === 'file' && spec.kind !== 'form') out.File = `${spec.source.key} in ${spec.source.bucket}`
  if (spec.kind === 'chart' && spec.chart) {
    out.Chart = CHART_WORDS[spec.chart.type]
    out.Across = spec.chart.x
    out.Value = spec.chart.y
    out['Split by'] = spec.chart.split ?? 'No split'
  }
  if (spec.kind === 'chart' || spec.kind === 'table') out['People may filter by'] = list(spec.filters, 'Nothing')
  if (spec.kind === 'table') out.Columns = list(spec.columns, 'None')
  if (spec.kind === 'form' && spec.form) {
    if (spec.form.bucket) out['Uploads go to'] = spec.form.bucket
    out.Folder = spec.form.prefix || 'The whole bucket'
    out['Starts for each upload'] = spec.form.automation ? (names.workflow(spec.form.automation) ?? 'A workflow') : 'Nothing'
    out['People fill in'] = list(spec.form.fields, 'Nothing but the files')
    out['Files per upload'] = FILE_COUNTS[spec.form.files] ?? String(spec.form.files)
  }
  out.Access = accessWords(names.group)[spec.access]
  if (state.name.trim()) out.Name = state.name.trim()
  const host = names.host(state.node)
  if (state.slug) out.Address = host ? `${state.slug}.${host.domain}` : state.slug
  if (state.dataset) out['Source kept in'] = state.dataset === NEW_DATASET ? NEW_DATASET_WORDS : `${names.dataset(state.dataset) ?? 'A Dataset of the group'}, its files join its history`
  if (host) out.Node = host.name
  return out
}

/** One line per place that differs, in the order of the form; none when nothing would change. */
export function changeLines(before: BuilderState, after: BuilderState, names: PartNames): string[] {
  const was = placesOf(before, names)
  const now = placesOf(after, names)
  return Object.values(PART_PLACES).flat().flatMap((place) => {
    // Files are told one by one, so an edit inside a file is never approved unseen.
    if (place === 'Files' && was.Files !== undefined && now.Files !== undefined) return fileLines(appFiles({ ...before, name: after.name }), appFiles(after))
    if (was[place] === now[place]) return []
    if (now[place] === undefined) return [`${place}: not set, was ${was[place]}`]
    return [`${place}: ${now[place]}${was[place] === undefined ? '' : `, was ${was[place]}`}`]
  })
}

/** The line a part reads in the summary: its places, joined. */
export function partWords(state: BuilderState, index: number, names: PartNames): string {
  const places = placesOf(state, names)
  const words = PART_PLACES[index]!.filter((place) => places[place] !== undefined).map((place) => (index === 0 || index === 2 || place === 'Files' ? places[place]! : `${place}: ${places[place]}`))
  return words.join('. ') || 'Not chosen yet'
}

// ── The one function that changes the state ──────────────────────────────────

export type ChangePart = 'data' | 'files' | 'look' | 'access' | 'name'

export interface DataInput {
  kind: SpecKind
  bucket?: string
  key?: string
  folder?: string
  /** A workflow with an Applet trigger, by its id; null or empty starts nothing. */
  starts?: string | null
}

export interface LookInput {
  chart?: { type: ChartType; x: string; y: string; split?: string | null }
  columns?: string[]
  filters?: string[]
  fields?: string[]
  files?: number
}

/** The files of a web app: a whole folder, null for the starter app, or an edit of what it has. */
export interface FilesInput extends WebEdit {
  folder?: WebFiles | null
}

export interface NameInput {
  name?: string
  slug?: string
  dataset?: string | null
  node?: string | null
}

/** What the group offers, to check a change against; null while a list is not known. */
export interface ChangeContext {
  /** The file the state shows, as read. */
  table: FileTable | null
  /** A file read for a data change, with the node that holds its bucket. */
  read?: { source: FileSource; table: FileTable } | null
  buckets: string[] | null
  starters: string[] | null
  /** The Datasets this person may change; null while not known. */
  datasets: string[] | null
  /** Whether this person may create a Dataset in the group. */
  newDataset: boolean
  /** The nodes that host applets for the group, by the id the state keeps and the node's own id. */
  hosts: Array<{ nodeId: string | null; peer: string }>
  /** The address was typed, so a new name no longer changes it. */
  slugTyped: boolean
}

function filesChange(state: BuilderState, input: FilesInput): BuilderState | string {
  if (state.spec.kind !== 'app') return 'Only a web app has files of its own. Choose the web app first.'
  if (input.folder !== undefined) return { ...state, files: input.folder }
  if (!input.set?.length && !input.remove?.length) return 'Name the files to write or remove.'
  const files = editedFiles(appFiles(state), input)
  return typeof files === 'string' ? files : { ...state, files }
}

function fileDefaults(spec: AppletSpec, kind: 'chart' | 'table', source: FileSource, table: FileTable): AppletSpec {
  const chart = kind === 'chart' ? (chartProposals(table)[0]?.chart ?? null) : null
  return { ...spec, kind, source, chart, columns: kind === 'table' ? table.columns.map((column) => column.name) : [], filters: [], form: null }
}

function dataChange(state: BuilderState, input: DataInput, context: ChangeContext): AppletSpec | string {
  const spec = state.spec
  if (input.kind === 'app') return spec.kind === 'app' ? spec : { ...spec, kind: 'app', source: null, chart: null, columns: [], filters: [], form: null }
  if (input.kind === 'form') {
    const form = spec.kind === 'form' && spec.form ? spec.form : newForm()
    const bucket = input.bucket ?? form.bucket
    if (bucket && context.buckets && !context.buckets.includes(bucket)) return `${bucket} is no bucket of this group.`
    const starts = input.starts === undefined ? form.automation ?? null : input.starts || null
    if (starts && context.starters && !context.starters.includes(starts)) return 'That workflow has no Applet trigger, so a submission cannot start it.'
    const prefix = input.folder === undefined ? form.prefix : input.folder.replace(/^\/+/, '')
    return { ...spec, kind: 'form', source: null, chart: null, columns: [], filters: [], form: { ...form, bucket: bucket ?? null, prefix, automation: starts } }
  }
  if (input.key || input.bucket) {
    const read = context.read
    if (!read || read.source.bucket !== input.bucket || read.source.key !== input.key) return 'Name the bucket and the CSV or TSV file; the file is read before the change is offered.'
    return fileDefaults(spec, input.kind, read.source, read.table)
  }
  // Another kind for the file it has: the look starts again from the file.
  const source = spec.source?.type === 'file' ? spec.source : null
  if (source && context.table) return spec.kind === input.kind ? spec : fileDefaults(spec, input.kind, source, context.table)
  return { ...spec, kind: input.kind, source: null, chart: null, columns: [], filters: [], form: null }
}

function lookChange(spec: AppletSpec, input: LookInput, context: ChangeContext): AppletSpec | string {
  let next = spec
  if (spec.kind === 'app') return 'A web app looks as its own files say. Change its files instead.'
  if (spec.kind === 'form') {
    const form = spec.form ?? newForm()
    if (input.files !== undefined && input.files !== 1 && input.files !== 2) return 'An upload takes one or two files.'
    const fields = input.fields?.map((field) => field.trim()).filter(Boolean)
    const unknown = fields?.find((field) => !(FORM_FIELDS as readonly string[]).includes(field))
    if (unknown) return `A form asks for ${FORM_FIELDS.join(', ')}; not for ${unknown}.`
    return { ...spec, form: { ...form, fields: fields ? FORM_FIELDS.filter((field) => fields.includes(field)) : form.fields, files: input.files ?? form.files } }
  }
  const table = context.table
  if (!table) return 'Choose a file and wait until it is read first.'
  if (input.chart) {
    const chart: ChartSpec = { type: input.chart.type, x: input.chart.x, y: input.chart.y, split: input.chart.split || null }
    if (!chartFits(table, chart)) return 'These columns do not fit this kind of chart.'
    next = { ...next, kind: 'chart', chart, columns: [], filters: next.kind === 'chart' ? next.filters.filter((name) => name !== chart.x) : [] }
  }
  if (input.columns) {
    const kept = table.columns.map((column) => column.name).filter((name) => input.columns!.includes(name))
    if (!kept.length) return 'Choose at least one column of the file.'
    next = { ...next, kind: 'table', chart: null, columns: kept, filters: next.kind === 'table' ? next.filters : [] }
  }
  if (input.filters) {
    const fit = table.columns.filter((column) => grouping(column) && column.name !== next.chart?.x).map((column) => column.name)
    const unknown = input.filters.find((name) => !fit.includes(name))
    if (unknown) return `People cannot filter by ${unknown}: it has more than a few values, or the chart is drawn across it.`
    if (next.kind === 'chart' && input.filters.length > 1) return 'A chart takes one filter.'
    next = { ...next, filters: fit.filter((name) => input.filters!.includes(name)) }
  }
  return next
}

function nameChange(state: BuilderState, input: NameInput, context: ChangeContext): BuilderState | string {
  const next = { ...state }
  if (input.name !== undefined) {
    const name = input.name.trim()
    if (!name || name.length > 120) return 'A name takes 1 to 120 characters.'
    next.name = name
    if (input.slug === undefined && !context.slugTyped) next.slug = slugOf(name)
  }
  if (input.slug !== undefined) {
    if (!input.slug || slugOf(input.slug) !== input.slug) return 'The address takes 1 to 40 lower case letters, digits or hyphens, not at the start or end.'
    next.slug = input.slug
  }
  if (input.dataset !== undefined) {
    if (input.dataset === NEW_DATASET && !context.newDataset) return 'This person may not create a Dataset in the group. Choose a Dataset they may change.'
    if (input.dataset && input.dataset !== NEW_DATASET && context.datasets && !context.datasets.includes(input.dataset)) return 'That is no Dataset of this group that this person may change.'
    next.dataset = input.dataset || null
  }
  if (input.node !== undefined) {
    const host = context.hosts.find((entry) => entry.nodeId === input.node || entry.peer === input.node)
    if (!host) return 'That node does not host applets for this group.'
    next.node = host.nodeId
  }
  return next
}

/** The state a change leaves, or why it cannot be made. The form and the assistant both call this. */
export function changed(state: BuilderState, part: ChangePart, input: unknown, context: ChangeContext): BuilderState | string {
  const given = (input ?? {}) as Record<string, unknown>
  if (part === 'name') return nameChange(state, given as NameInput, context)
  if (part === 'access') {
    const access = given.access as AppletAccess
    if (!['private', 'group_members', 'public'].includes(access)) return 'Access is private, group_members or public.'
    return { ...state, spec: { ...state.spec, access } }
  }
  if (part === 'files') return filesChange(state, given as FilesInput)
  if (part === 'data') {
    if (!(['app', 'chart', 'table', 'form'] as unknown[]).includes(given.kind)) return 'Say what it does: app, chart, table or form.'
    const spec = dataChange(state, given as unknown as DataInput, context)
    return typeof spec === 'string' ? spec : { ...state, spec }
  }
  if (!state.spec.kind) return 'Choose what it does and its data first.'
  const spec = lookChange(state.spec, given as LookInput, context)
  return typeof spec === 'string' ? spec : { ...state, spec }
}

/** Whether a part holds all it needs; `table` is the file read for the spec's source. */
export function partDone(state: BuilderState, index: number, table: FileTable | null): boolean {
  const { spec } = state
  if (index === 0) return Boolean(spec.kind)
  if (index === 1) {
    if (spec.kind === 'app') return !state.files || FIRST_PAGE in state.files
    if (spec.kind === 'form' ? !spec.form?.bucket : !spec.source || !table) return false
    if (spec.kind === 'chart') return Boolean(spec.chart && table && chartFits(table, spec.chart))
    if (spec.kind === 'table') return spec.columns.length > 0
    return Boolean(spec.form && spec.form.files > 0)
  }
  if (index === 2) return partDone(state, 1, table)
  return partDone(state, 2, table) && Boolean(state.name.trim()) && Boolean(state.slug) && slugOf(state.slug) === state.slug && Boolean(state.dataset)
}

/** A name proposal from what the applet shows; the person changes it freely. */
export function proposedNames(spec: AppletSpec, files: WebFiles | null = null): string[] {
  const words = (value: string) => value.replace(/[_-]+/g, ' ').trim()
  const cap = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
  if (spec.kind === 'chart' && spec.chart) return [cap(`${words(spec.chart.y)} per ${words(spec.chart.x)}`), cap(`${words(spec.chart.y)} chart`)]
  if (spec.kind === 'table' && spec.source?.type === 'file') {
    const file = words(spec.source.key.split('/').pop()!.replace(/\.[^.]+$/, ''))
    return [cap(`${file} table`), cap(file)]
  }
  if (spec.kind === 'form' && spec.form?.bucket) return [`Upload to ${spec.form.bucket}`, spec.form.files === 2 ? 'Read pair upload' : 'File upload']
  const page = spec.kind === 'app' ? files?.[FIRST_PAGE] : undefined
  const title = page === undefined ? '' : (/<title[^>]*>([^<]*)<\/title>/i.exec(contentText(page) ?? '')?.[1] ?? '').trim()
  return [title || 'New applet']
}
