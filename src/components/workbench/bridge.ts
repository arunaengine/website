// The Desk's side of the assistant: what it reads of the open layout, what an element can be built from,
// and how a proposal is measured. `applied` is the one function that changes the Desk for a proposal; the
// person reads its difference from the Desk now, and a Desk that moved meanwhile is measured again.
import { computed, effectScope, ref, watch, type WatchStopHandle } from 'vue'
import { until } from '@vueuse/core'
import { listBucketObjects } from '@/composables/aruna/storage'
import { useAruna } from '@/composables/useAruna'
import { useAssistantDesk, provideDeskBridge } from '@/composables/useAssistantDesk'
import { listBuckets } from '@/composables/useBucketCount'
import { activeGroupId } from '@/composables/useGroupSelection'
import { providePageContext } from '@/composables/usePageContext'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { emitPortalEvent } from '@/composables/usePortalEvents'
import type { DeskBridge, DeskChoices, DeskFiles, DeskOffer, DeskRequest, DeskSource, DeskView, WindowOptions, WorkbenchCatalog, WorkbenchMonitor, WorkbenchSummary } from '@/lib/assistant/deskTools'
import { DESK_PAGE, type PageContext } from '@/lib/assistant/prompt'
import { quotable } from '@/lib/assistant/untrusted'
import type { PortalFeature } from '@/lib/features'
import { formatBytes } from '@/lib/utils'
import { isHiddenBucket } from '@/lib/workspaces'
import { ELEMENTS, fitModel, readText, type ElementSettings } from './element'
import { CHANGES, MAX_LENGTH, NUMBER_COMPARES, SUMMARIES, SUMMARY_WORDS, TEXT_COMPARES, UNITS, describe, printExpression, sourceText, type Fields } from './expression'
import { useCatalog } from './catalog'
import { arrange, firstFree, settle, tidy as tidyBoxes } from './grid'
import { KINDS } from './kinds'
import { boxOf, useDeskLayouts } from './layouts'
import { useMyFiles } from './myfiles'
import { usePins } from './pins'
import { IN_PROGRESS } from './progress'
import { addLabel } from './ready'
import { useDeskSelection } from './selection'
import { SOURCES, knownFields, namingOf, placeOf, useSourceRows, type SourceRead } from './sources'
import type { FileRef, LayoutSpec, WindowKind, WindowSpec } from './types'
import { noteDraftKey, putNoteDraft } from './windows/note'

// ---- The places of a window and the difference of two Desks ----

/** The places of a window a person reads on a card, in this order. */
export type Place = 'Window' | 'Title' | 'It shows' | 'Source' | 'Expression' | 'Settings' | 'Place'
export const PLACES: readonly Place[] = ['Window', 'Title', 'It shows', 'Source', 'Expression', 'Settings', 'Place']

/** One place of one window a proposal changes; `before` or `after` is absent where the window has none. */
export interface DeskLine {
  window: string
  place: Place
  before?: string
  after?: string
}

/** What the words of a window need: the group's name and the columns of a file read before. */
export interface DeskNames {
  group: string
  fields: (from: string) => Fields | null
}

/** The sentence an element's window shows, its source and what keeps it from showing, as its view works them out. */
export function elementWords(kind: WindowKind, settings: Record<string, unknown>, names: DeskNames) {
  const text = String(settings.expr ?? '')
  const read = readText(text)
  if (!read.model) return { shows: '', source: null, problem: read.error, expression: text }
  const model = read.model
  const place = placeOf(model.from)
  const naming = namingOf(model.from, names.group)
  const fields = place.type === 'unknown' ? null : (knownFields(model.from) ?? names.fields(model.from))
  const fitted = fields ? fitModel(model, kind, fields, naming.label, text) : null
  const shown = fitted?.model ?? model
  const own = ELEMENTS[kind]?.sentence
  const shows = own ? own(shown, naming, fields ?? {}, settings as ElementSettings) : describe(shown, kind, naming, fields ?? {})
  const problem = place.type === 'unknown' ? place.message : (fitted?.error ?? null)
  return { shows, source: place.type === 'unknown' ? null : naming.label, problem, expression: printExpression(model) }
}

// In the steps the Desk moves a window by, from its top left corner.
const placeWords = (spec: WindowSpec) => {
  const across = spec.x ? `${spec.x} ${spec.x === 1 ? 'step' : 'steps'} from the left` : 'at the left edge'
  const down = spec.y ? `${spec.y} from the top` : 'at the top'
  return `${across}, ${down}, ${spec.w} steps wide and ${spec.h} high`.replace(/^./, (first) => first.toUpperCase())
}

const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null)

/** The file a File view or a saved Note keeps, or null. */
export function storedFile(settings: Record<string, unknown>): { nodeId: string; bucket: string; key: string } | null {
  const file = record(settings.file)
  return file && typeof file.nodeId === 'string' && typeof file.bucket === 'string' && typeof file.key === 'string' ? { nodeId: file.nodeId, bucket: file.bucket, key: file.key } : null
}

// What a window of some kinds shows besides its expression: a chart's type, a list's options, a file.
function settingsWords(spec: WindowSpec): string | null {
  const settings = spec.settings
  if (spec.kind === 'chart') return settings.type === 'points' ? 'Drawn as points' : 'Drawn as bars'
  if (spec.kind === 'list') return `${settings.counts === true ? 'State counts shown' : 'No state counts'}, ${settings.steps === true ? 'steps of runs shown' : 'no steps of runs'}`
  if (spec.kind === 'file') {
    const file = storedFile(settings)
    return file ? `File ${file.bucket}/${file.key}` : null
  }
  if (spec.kind === 'files') {
    const at = record(settings.at)
    return at && typeof at.b === 'string' ? `Opens ${at.b}/${typeof at.k === 'string' ? at.k : ''}` : null
  }
  if (spec.kind === 'applet') return typeof settings.applet === 'string' ? `Applet ${typeof settings.name === 'string' ? settings.name : settings.applet}` : null
  return null
}

/** Every place a window fills, in words. A place it leaves open is absent. */
export function placesOf(spec: WindowSpec, names: DeskNames): Partial<Record<Place, string>> {
  const out: Partial<Record<Place, string>> = { Window: KINDS[spec.kind]?.name ?? 'A window of a newer portal' }
  if (spec.title) out.Title = spec.title
  if (ELEMENTS[spec.kind]) {
    const words = elementWords(spec.kind, spec.settings, names)
    out['It shows'] = words.shows || `Cannot be read. ${words.problem ?? ''}`.trim()
    if (words.source) out.Source = words.source
    out.Expression = words.expression
  }
  const settings = settingsWords(spec)
  if (settings) out.Settings = settings
  out.Place = placeWords(spec)
  return out
}

/** One line per place that differs, window by window in the Desk's order; none when nothing would change. */
export function deskLines(before: WindowSpec[], after: WindowSpec[], names: DeskNames): DeskLine[] {
  const ids = [...before.map((spec) => spec.id), ...after.filter((spec) => !before.some((entry) => entry.id === spec.id)).map((spec) => spec.id)]
  return ids.flatMap((id) => {
    const was = before.find((spec) => spec.id === id)
    const now = after.find((spec) => spec.id === id)
    const old = was ? placesOf(was, names) : {}
    const next = now ? placesOf(now, names) : {}
    return PLACES.flatMap((place): DeskLine[] => {
      if (old[place] === next[place]) return []
      return [{ window: id, place, ...(old[place] === undefined ? {} : { before: old[place] }), ...(next[place] === undefined ? {} : { after: next[place] }) }]
    })
  })
}

/** A line as the card says it. */
export function lineText(line: DeskLine): string {
  if (line.after === undefined) return `${line.place}: removed, was ${line.before}`
  return `${line.place}: ${line.after}${line.before === undefined ? '' : `, was ${line.before}`}`
}

// ---- The one function that changes the Desk for a proposal ----

/** A checked proposal in the Desk's own terms. */
export type DeskChange =
  | { type: 'add'; kind: WindowKind; title: string | null; settings: Record<string, unknown> }
  | { type: 'change'; window: string; title?: string | null; settings?: Record<string, unknown> }
  | { type: 'remove'; window: string }
  /** Puts a window back as it was: its title and settings in place, or the whole window where it is gone. */
  | { type: 'restore'; spec: WindowSpec }
  /** Moves or sizes one window; the windows in its way give way as on a drop. */
  | { type: 'place'; window: string; box: Partial<Record<'x' | 'y' | 'w' | 'h', number>> }
  /** Tidies the layout once: windows slide up and then left. */
  | { type: 'tidy' }

const defined = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined))
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** The windows a proposal leaves, or why it cannot be made. A new window goes where Add to Desk puts it. */
export function applied(windows: WindowSpec[], change: DeskChange, cols: number, id: string): WindowSpec[] | string {
  const withBoxes = (boxes: Array<{ id: string; x: number; y: number; w: number; h: number }>) => windows.map((spec) => {
    const box = boxes.find((entry) => entry.id === spec.id)
    return box ? { ...spec, x: box.x, y: box.y, w: box.w, h: box.h } : spec
  })
  if (change.type === 'tidy') return withBoxes(tidyBoxes(windows.map(boxOf), cols))
  if (change.type === 'place') {
    const spec = windows.find((entry) => entry.id === change.window)
    if (!spec) return `There is no window ${change.window} on this layout. Read the Desk again.`
    const own = boxOf(spec)
    const w = Math.min(cols, Math.max(own.minW, change.box.w ?? own.w))
    const h = Math.max(own.minH, change.box.h ?? own.h)
    const held = { ...own, w, h, x: Math.min(Math.max(0, cols - w), change.box.x ?? own.x), y: change.box.y ?? own.y }
    const placed = settle(arrange(windows.map(boxOf), cols), held, cols)
    return placed ? withBoxes(placed.list) : 'The windows in the way cannot make room there. Choose another place or size.'
  }
  if (change.type === 'add') {
    const [w, h] = KINDS[change.kind].size
    const spot = firstFree(arrange(windows.map(boxOf), cols), w, h, cols)
    return [...windows, { id, kind: change.kind, title: change.title, ...spot, settings: change.settings }]
  }
  if (change.type === 'restore') {
    const there = windows.find((spec) => spec.id === change.spec.id)
    if (there) {
      if (there.kind !== change.spec.kind) return 'That window is of another kind now.'
      return windows.map((spec) => (spec.id === there.id ? { ...spec, title: change.spec.title, settings: change.spec.settings } : spec))
    }
    const boxes = arrange(windows.map(boxOf), cols)
    const { x, y, w, h } = change.spec
    const free = x + w <= cols && !boxes.some((box) => overlaps(box, change.spec))
    return [...windows, { ...change.spec, ...(free ? { x, y, w, h } : firstFree(boxes, w, h, cols)) }]
  }
  const spec = windows.find((entry) => entry.id === change.window)
  if (!spec) return `There is no window ${change.window} on this layout. Read the Desk again.`
  if (change.type === 'remove') return windows.filter((entry) => entry.id !== spec.id)
  const settings = change.settings ? defined({ ...spec.settings, ...change.settings }) : spec.settings
  const title = change.title === undefined ? spec.title : change.title
  return windows.map((entry) => (entry.id === spec.id ? { ...entry, title, settings } : entry))
}

/** Whether the Desk's Undo takes the change back: it does for added and removed windows, not for settings. */
export function remembered(windows: WindowSpec[], change: DeskChange): boolean {
  if (change.type === 'add' || change.type === 'remove' || change.type === 'place' || change.type === 'tidy') return true
  return change.type === 'restore' && !windows.some((spec) => spec.id === change.spec.id)
}

// ---- The bridge ----

/** What the bridge needs of the portal; the Desk hands in the real one, a test a small one in memory. */
export interface DeskPort {
  /** The session and person; a change of it ends every open proposal. */
  scope: () => string
  layout: () => LayoutSpec | null
  columns: () => number
  group: () => { id: string; name: string } | null
  replace: (windows: WindowSpec[], remember: boolean) => void
  shown: (feature: PortalFeature) => boolean
  /** The group's own buckets with the node that holds each; throws when they cannot be listed. */
  buckets: () => Promise<Array<{ bucket: string; node: string | null }>>
  /** One settled read of a source, as an element's window reads it. */
  read: (from: string, node: string | null) => Promise<SourceRead>
  folder: (bucket: string, node: string | null, prefix: string, cursor: string | null) => Promise<{ folders: string[]; files: Array<{ key: string; size: number }>; next: string | null }>
  attached: () => { layout: string; window: string; name: string } | null
  newId: () => string
  /** The Workbench tab on screen: desk, catalog or monitor. */
  tab: () => string
  /** The files and folders selected in a Files window of the Desk. */
  selection: () => FileRef[]
  layouts: () => LayoutSpec[]
  /** The Catalog of the group, read once; throws when it cannot be read. */
  catalog: () => Promise<CatalogRead>
  /** The keys of the person's pinned Catalog items. */
  pins: () => string[]
  /** The buckets and folders of My files, which a Files window opens. */
  links: () => Array<{ nodeId: string; bucket: string; key: string }>
  /** Puts a text into a note window, where it waits for the person's save. */
  noteDraft: (window: string, text: string, place: { nodeId: string; bucket: string; key: string } | null) => void
  selectLayout: (id: string) => void
  /** Makes an empty layout and opens it; null when the name is taken. */
  createLayout: (name: string) => string | null
  renameLayout: (id: string, name: string) => void
  nameTaken: (name: string, except?: string) => boolean
}

/** One settled read of the Catalog; `partial` when a part did not answer. */
export interface CatalogRead {
  items: Array<{ key: string; kind: string; name: string; about: string; startable: boolean }>
  missing: string[]
  partial: boolean
}

interface Applied {
  before: WindowSpec | null
  after: WindowSpec | null
}

export const NOTHING = 'This changes nothing: the Desk shows this already.'
const MOVED = 'The Desk changed while the person decided, and this proposal would now change something else. Nothing was applied. Read the Desk again.'
const MAX_TITLE = 80
/** A text column with at most this many values lists them for the assistant. */
const FEW_VALUES = 20
/** Catalog items per page of read_workbench. */
const CATALOG_PAGE = 50
/** The Desk sources the Monitor shows, in its order. */
const MONITORED = ['runs', 'sessions', 'workflows', 'applets']
const ACTIVE = new Set(IN_PROGRESS)
/** The most characters of a text the assistant puts into a note. */
const NOTE_LIMIT = 20_000
/** The kinds of window the assistant adds; the Assistant window is the person's own. */
const ADDABLE: WindowKind[] = ['number', 'table', 'chart', 'list', 'note', 'file', 'files', 'applet', 'start', 'create']
/** The kinds each option of a window fits. */
const OPTION_KINDS: Record<keyof WindowOptions, WindowKind[]> = {
  chart_type: ['chart'],
  counts: ['list'],
  steps: ['list'],
  text: ['note'],
  bucket: ['file', 'files'],
  key: ['file'],
  folder: ['files'],
  applet_id: ['applet'],
}

// The assistant's changes per session and layout, newest last, so undo_desk_change can take one back.
const histories = new Map<string, Applied[]>()

const bucketOf = (from: string) => {
  const place = placeOf(from)
  return place.type === 'folder' || place.type === 'file' ? place.bucket : null
}
const unquoted = (text: string) => text.trim().replace(/^'(.*)'$/s, '$1').replaceAll("''", "'")
const cleanTitle = (title: string | null | undefined) => (typeof title === 'string' && title.trim() ? title.trim().slice(0, MAX_TITLE) : null)

export function deskBridge(port: DeskPort): DeskBridge {
  // Columns of the files read for a proposal, per session and group, for the sentences of their elements.
  const read = new Map<string, Fields>()
  const fieldKey = (from: string) => `${port.scope()}|${port.group()?.id ?? ''}|${from}`
  const names = (): DeskNames => ({ group: port.group()?.name ?? 'this group', fields: (from) => read.get(fieldKey(from)) ?? null })
  const historyOf = (layout: string) => {
    const key = `${port.scope()}|${layout}`
    if (!histories.has(key)) histories.set(key, [])
    return histories.get(key)!
  }
  // A title a person or the assistant gave is quoted, so it never reads as the words around it.
  const quoted = (name: string) => `“${quotable(name)}”`
  const nameOf = (spec: WindowSpec) => (spec.title ? quoted(spec.title) : KINDS[spec.kind]?.name ?? 'This window')
  const bound = () => `${port.scope()}|${port.group()?.id ?? ''}`

  function summary(): DeskView {
    const layout = port.layout()
    const group = port.group()?.name ?? ''
    if (!layout) return { ready: false, layout: '', group, columns: port.columns(), windows: [], attached: null, undoable: 0 }
    const words = names()
    const attached = port.attached()
    const held = attached && attached.layout === layout.id && layout.windows.some((spec) => spec.id === attached.window) ? attached : null
    return {
      ready: true,
      layout: layout.name,
      group,
      columns: port.columns(),
      windows: layout.windows.map((spec) => {
        const element = ELEMENTS[spec.kind] ? elementWords(spec.kind, spec.settings, words) : null
        return {
          window_id: spec.id,
          kind: spec.kind,
          kind_name: KINDS[spec.kind]?.name ?? 'Window',
          title: spec.title,
          place: { row: spec.y + 1, column: spec.x + 1, width: spec.w, height: spec.h },
          ...(element ? { element: { expression: String(spec.settings.expr ?? ''), shows: element.shows, source: element.source, problem: element.problem } } : {}),
        }
      }),
      attached: held ? { window_id: held.window, name: held.name } : null,
      undoable: historyOf(layout.id).length,
    }
  }

  async function choices(): Promise<DeskChoices> {
    const group = names().group
    let buckets: DeskChoices['buckets'] = 'not available'
    try {
      buckets = (await port.buckets()).map((entry) => entry.bucket)
    } catch {
      // Not listed is said as such, never as no buckets.
    }
    return {
      elements: Object.values(ELEMENTS).map((entry) => ({ kind: entry!.kind, name: KINDS[entry!.kind].name, example: entry!.start })),
      sources: SOURCES.filter((source) => source.feature === null || port.shown(source.feature)).map((source) => {
        const naming = namingOf(source.name, group)
        return { source: source.name, label: naming.label, rows: naming.unit[1], columns: Object.entries(source.fields).map(([name, type]) => ({ name, type, words: naming.word(name) })) }
      }),
      buckets,
      summaries: SUMMARIES.map((summary) => ({
        summary,
        words: SUMMARY_WORDS[summary],
        column: summary === 'count' ? 'none, or a column to count the rows that have a value' : summary === 'distinct' ? 'any column' : summary === 'min' || summary === 'max' ? 'a number, size, duration or date column' : 'a number, size or duration column',
      })),
      comparisons: { text: [...TEXT_COMPARES], number_and_date: [...NUMBER_COMPARES] },
      changes: [...CHANGES],
      size_units: Object.keys(UNITS),
    }
  }

  /** The node that holds a source's bucket, null for a named source, or why the person cannot read it. */
  async function holder(from: string): Promise<{ node: string | null } | string> {
    const place = placeOf(from)
    if (place.type === 'unknown') return place.message
    if (place.type === 'named') return place.source.feature === null || port.shown(place.source.feature) ? { node: null } : `The source ${place.source.name} is off for this group.`
    let buckets: Array<{ bucket: string; node: string | null }>
    try {
      buckets = await port.buckets()
    } catch {
      return 'The buckets of the group could not be listed. Try again later.'
    }
    const hit = buckets.find((entry) => entry.bucket === place.bucket)
    return hit ? { node: hit.node } : `${place.bucket} is no bucket of ${names().group} that this person can read. Use a bucket of list_desk_choices.`
  }

  /** Reads a source once; what the person cannot read is said, never shown as empty. */
  async function settled(from: string, node: string | null): Promise<SourceRead | string> {
    const answer = await port.read(from, node)
    if (answer.state === 'unavailable' || answer.state === 'loading') return `${namingOf(from, names().group).label} cannot be read: ${answer.note ?? 'the node did not answer.'}`
    const fields = answer.fields ?? knownFields(from)
    if (fields) read.set(fieldKey(from), fields)
    return answer
  }

  async function source(text: string): Promise<DeskSource | string> {
    const from = unquoted(text)
    const start = bound()
    const node = await holder(from)
    if (typeof node === 'string') return node
    const answer = await settled(from, node.node)
    if (bound() !== start) return 'The group in the top bar changed. Read the Desk again.'
    if (typeof answer === 'string') return answer
    const naming = namingOf(from, names().group)
    const fields = answer.fields ?? knownFields(from) ?? {}
    return {
      source: sourceText(from),
      label: naming.label,
      state: answer.state === 'partial' ? 'partial' : 'ready',
      rows: answer.rows.length,
      columns: Object.entries(fields).map(([name, type]) => {
        if (type !== 'text') return { name, type, words: naming.word(name) }
        const values = [...new Set(answer.rows.map((row) => row[name]).filter((value) => value !== null && value !== undefined).map(String))].sort()
        return values.length <= FEW_VALUES ? { name, type, words: naming.word(name), values } : { name, type, words: naming.word(name), distinct: values.length }
      }),
      note: answer.note,
      missing_nodes: answer.missing,
    }
  }

  async function files(bucket: string, folder: string, cursor: string | null): Promise<DeskFiles | string> {
    const start = bound()
    const prefix = folder.replace(/^\/+/, '').replace(/([^/])$/, '$1/')
    const node = await holder(`${bucket}/${prefix}`)
    if (typeof node === 'string') return node
    try {
      const page = await port.folder(bucket, node.node, prefix, cursor)
      if (bound() !== start) return 'The group in the top bar changed. Read the Desk again.'
      const tail = (path: string) => path.replace(/\/$/, '').split('/').pop() ?? path
      return {
        bucket,
        folder: prefix,
        folders: page.folders.map((path) => ({ source: sourceText(`${bucket}/${path}`), name: `${tail(path)}/` })),
        files: page.files.filter((file) => placeOf(`${bucket}/${file.key}`).type === 'file').map((file) => ({ source: sourceText(`${bucket}/${file.key}`), name: tail(file.key), size: formatBytes(file.size) })),
        next_cursor: page.next,
      }
    } catch {
      return `The files of ${bucket} could not be listed. The node that holds it did not answer.`
    }
  }

  /** The settings an expression gives a window of `kind`, read and checked by the engine; or why not. */
  async function element(kind: WindowKind, text: string, current: WindowSpec | null): Promise<Record<string, unknown> | string> {
    if (text.length > MAX_LENGTH) return `An expression has at most ${MAX_LENGTH} characters.`
    const parsed = readText(text)
    if (parsed.error !== null) return `The expression cannot be read. ${parsed.error}`
    const model = parsed.model
    const node = await holder(model.from)
    if (typeof node === 'string') return node
    const naming = namingOf(model.from, names().group)
    let fields = knownFields(model.from)
    if (node.node !== null || !fields) {
      const answer = await settled(model.from, node.node)
      if (typeof answer === 'string') return answer
      fields = answer.fields ?? fields ?? {}
    }
    const fitted = fitModel(model, kind, fields, naming.label, text)
    if (fitted.error !== null) return fitted.error
    const printed = printExpression(model)
    // The same model in other words keeps the window's own text, so a proposal never changes it unseen.
    const before = current ? readText(String(current.settings.expr ?? '')).model : null
    const expr = before && printExpression(before) === printed ? String(current!.settings.expr) : printed
    // As the form does: an element that stays in its bucket keeps the node it reads from.
    const kept = current && typeof current.settings.node === 'string' && before && bucketOf(before.from) === bucketOf(model.from) ? current.settings.node : null
    return { expr, node: node.node === null ? undefined : (kept ?? node.node) }
  }

  /** The node that holds a bucket of the group, or why it cannot be named. */
  async function bucketNode(bucket: string): Promise<{ node: string } | string> {
    let buckets: Array<{ bucket: string; node: string | null }>
    try {
      buckets = await port.buckets()
    } catch {
      return 'The buckets of the group could not be listed. Try again later.'
    }
    const hit = buckets.find((entry) => entry.bucket === bucket)
    if (!hit) return `${bucket} is no bucket of ${names().group} that this person can read. Use a bucket of list_desk_choices.`
    return hit.node ? { node: hit.node } : `The node that holds ${bucket} is not known yet. Try again later.`
  }

  /** The settings the options give a window of `kind`, checked; or why they do not fit. */
  async function kindSettings(kind: WindowKind, options: WindowOptions, current: WindowSpec | null): Promise<Record<string, unknown> | string> {
    for (const [name, kinds] of Object.entries(OPTION_KINDS)) {
      if (options[name as keyof WindowOptions] !== undefined && !kinds.includes(kind)) return `${name} fits only a ${kinds.map((entry) => KINDS[entry].name).join(' or ')} window.`
    }
    const out: Record<string, unknown> = {}
    if (options.chart_type !== undefined) {
      if (options.chart_type !== 'bars' && options.chart_type !== 'points') return 'chart_type is bars or points.'
      out.type = options.chart_type
    }
    if (options.counts !== undefined) out.counts = options.counts === true
    if (options.steps !== undefined) out.steps = options.steps === true
    if (options.text !== undefined && options.text.length > NOTE_LIMIT) return `A note text has at most ${NOTE_LIMIT} characters.`
    const group = port.group()?.id
    if (kind === 'file' && (options.bucket !== undefined || options.key !== undefined || !current)) {
      const was = current ? storedFile(current.settings) : null
      const bucket = (options.bucket ?? was?.bucket ?? '').trim()
      const key = (options.key ?? was?.key ?? '').trim().replace(/^\/+/, '')
      if (!bucket || !key || key.endsWith('/')) return 'A file view takes the bucket and the key of one file.'
      const node = await bucketNode(bucket)
      if (typeof node === 'string') return node
      out.file = { nodeId: node.node, bucket, key }
      out.group = group
    }
    if (kind === 'files' && (options.bucket !== undefined || options.folder !== undefined)) {
      const at = current ? record(current.settings.at) : null
      const bucket = (options.bucket ?? (typeof at?.b === 'string' ? at.b : '')).trim()
      if (!bucket) return 'Give the bucket of the folder to open.'
      const parts = (options.folder ?? '').split('/').map((part) => part.trim()).filter(Boolean)
      const folder = parts.length ? `${parts.join('/')}/` : ''
      // The deepest link of My files the folder lies in; the window walks down from there.
      const link = port.links()
        .filter((entry) => entry.bucket === bucket && (entry.key === '' || (entry.key.endsWith('/') && folder.startsWith(entry.key))))
        .sort((left, right) => right.key.length - left.key.length)[0]
      if (!link) return `${bucket}/${folder} is not in My files of this person. A Files window opens only buckets and folders of My files.`
      out.at = { n: link.nodeId, b: bucket, r: link.key, k: folder }
    }
    if (kind === 'applet' && (options.applet_id !== undefined || !current)) {
      const id = (options.applet_id ?? '').trim().replace(/^applet:/, '')
      if (!id) return 'An applet window takes the applet_id of an applet of the Catalog.'
      let read: CatalogRead
      try {
        read = await port.catalog()
      } catch {
        return 'The Catalog could not be read. Try again later.'
      }
      const hit = read.items.find((item) => item.key === `applet:${id}`)
      if (!hit) return `There is no applet ${id} in the Catalog of ${names().group}. Use an applet of read_workbench.`
      out.applet = id
      out.name = hit.name
      out.group = group
    }
    return out
  }

  /** The proposal in the Desk's terms, read and checked; a string says why it cannot be made. */
  async function checked(request: Exclude<DeskRequest, { type: 'open' | 'create' | 'rename' }>, layout: LayoutSpec): Promise<{ change: DeskChange; title: string; entry: Applied | null; text?: string } | string> {
    if (request.type === 'undo') {
      const history = historyOf(layout.id)
      const last = history.at(-1)
      if (!last) return 'There is no change of the assistant on this layout to take back.'
      const id = (last.after ?? last.before)!.id
      const there = layout.windows.find((spec) => spec.id === id)
      const title = "Take back the assistant's last change"
      // An added window goes again; a removed one comes back; a changed one gets its title and settings back.
      if (!last.before && there) return { change: { type: 'remove', window: id }, title, entry: last }
      if (last.before && !last.after && !there) return { change: { type: 'restore', spec: last.before }, title, entry: last }
      if (last.before && last.after && there) return { change: { type: 'restore', spec: last.before }, title, entry: last }
      history.pop()
      return 'That change is taken back already, on the Desk or by its Undo. Read the Desk again.'
    }
    if (request.type === 'tidy') return { change: { type: 'tidy' }, title: 'Tidy up the layout', entry: null }
    if (request.type === 'place') {
      const spec = layout.windows.find((entry) => entry.id === request.window_id)
      if (!spec) return `There is no window ${request.window_id} on this layout. Read the Desk again.`
      const [w, h, minW, minH] = KINDS[spec.kind]?.size ?? [spec.w, spec.h, 8, 4]
      const presets: Record<string, { w: number; h: number }> = { small: { w: minW, h: minH }, standard: { w, h }, wide: { w: port.columns(), h }, tall: { w, h: h * 2 } }
      if (request.preset !== undefined && !presets[request.preset]) return 'preset is small, standard, wide or tall.'
      const box: Partial<Record<'x' | 'y' | 'w' | 'h', number>> = { ...(request.preset ? presets[request.preset] : {}) }
      const given: Array<['x' | 'y' | 'w' | 'h', number | undefined, number]> = [['x', request.column, 1], ['y', request.row, 1], ['w', request.width, 0], ['h', request.height, 0]]
      for (const [name, value, from] of given) {
        if (value === undefined) continue
        if (!Number.isInteger(value) || value < 1) return 'Rows, columns, widths and heights are whole numbers from 1.'
        box[name] = value - from
      }
      if (!Object.keys(box).length) return 'Give a preset, a place (row, column) or a size (width, height).'
      return { change: { type: 'place', window: spec.id, box }, title: `Move or size ${nameOf(spec)}`, entry: null }
    }
    if (request.type === 'add') {
      const kind = request.kind as WindowKind
      if (!ADDABLE.includes(kind)) return `${request.kind} is no kind of window the assistant adds. The kinds are ${ADDABLE.join(', ')}.`
      const options = request.options ?? {}
      let settings: Record<string, unknown> = {}
      if (ELEMENTS[kind]) {
        if (request.expression === undefined) return `A ${KINDS[kind].name} needs an expression.`
        const made = await element(kind, String(request.expression), null)
        if (typeof made === 'string') return made
        settings = made
      } else {
        if (request.expression !== undefined) return `A ${KINDS[kind].name} window has no expression.`
        if (KINDS[kind].tool && layout.windows.some((spec) => spec.kind === kind)) return `This layout has a ${KINDS[kind].name} window already.`
      }
      const extra = await kindSettings(kind, options, null)
      if (typeof extra === 'string') return extra
      const change: DeskChange = { type: 'add', kind, title: cleanTitle(request.title), settings: defined({ ...KINDS[kind].defaults(), ...settings, ...extra }) }
      return { change, title: `${addLabel(KINDS[kind].name)} to the Desk`, entry: null, ...(options.text !== undefined ? { text: options.text } : {}) }
    }
    const spec = layout.windows.find((entry) => entry.id === request.window_id)
    if (!spec) return `There is no window ${request.window_id} on this layout. Read the Desk again.`
    if (request.type === 'remove') {
      if (spec.kind === 'assistant') return 'The Assistant window is removed by the person, from its own menu.'
      return { change: { type: 'remove', window: spec.id }, title: `Remove ${nameOf(spec)}`, entry: null }
    }
    const change: DeskChange = { type: 'change', window: spec.id }
    if (request.expression !== undefined) {
      if (!ELEMENTS[spec.kind]) return `${nameOf(spec)} is no element, so it has no expression.`
      const settings = await element(spec.kind, String(request.expression), spec)
      if (typeof settings === 'string') return settings
      change.settings = settings
    }
    const options = request.options ?? {}
    if (Object.keys(options).length) {
      const extra = await kindSettings(spec.kind, options, spec)
      if (typeof extra === 'string') return extra
      if (Object.keys(extra).length) change.settings = { ...change.settings, ...extra }
    }
    if (request.title !== undefined) change.title = cleanTitle(request.title)
    if (change.settings === undefined && change.title === undefined && options.text === undefined) return 'Give a new expression, a new title or options of its kind.'
    return { change, title: `Change ${nameOf(spec)}`, entry: null, ...(options.text !== undefined ? { text: options.text } : {}) }
  }

  /** A change of the layouts themselves: open, make or rename one. */
  function layoutOffer(request: Extract<DeskRequest, { type: 'open' | 'create' | 'rename' }>): DeskOffer | string {
    const start = bound()
    const open = port.layout()
    if (!open) return 'The layouts are still being read. Try again in a moment.'
    const offer = (title: string, lines: string[], act: () => string | null): DeskOffer => ({
      title,
      lines,
      apply: () => (bound() !== start ? 'The session or the group changed while the person decided. Nothing was applied.' : act()),
    })
    const target = request.type === 'create' ? null : port.layouts().find((layout) => layout.id === request.layout_id)
    if (request.type !== 'create' && !target) return `There is no layout ${request.layout_id}. Read the layouts again.`
    if (request.type === 'open') {
      if (target!.id === open.id) return 'This layout is open already.'
      return offer(`Open the layout ${quoted(target!.name)}`, [`Open layout: ${target!.name}, was ${open.name}`], () => {
        if (!port.layouts().some((layout) => layout.id === target!.id)) return 'That layout is gone. Nothing was applied.'
        port.selectLayout(target!.id)
        return null
      })
    }
    const name = cleanTitle(request.name)
    if (!name) return 'Give the layout a name.'
    if (port.nameTaken(name, target?.id)) return `A layout named ${name} exists already.`
    if (request.type === 'create') {
      return offer(`Make the layout ${quoted(name)}`, [`New layout: ${name}, empty and opened`], () => (port.createLayout(name) ? null : `A layout named ${name} exists now. Nothing was applied.`))
    }
    if (target!.name === name) return 'This changes nothing: the layout has this name already.'
    return offer(`Rename the layout ${quoted(target!.name)}`, [`Layout name: ${name}, was ${target!.name}`], () => {
      if (port.nameTaken(name, target!.id) || !port.layouts().some((layout) => layout.id === target!.id)) return 'The layouts changed while the person decided. Nothing was applied.'
      port.renameLayout(target!.id, name)
      return null
    })
  }

  async function propose(request: DeskRequest): Promise<DeskOffer | string> {
    if (request.type === 'open' || request.type === 'create' || request.type === 'rename') return layoutOffer(request)
    const start = bound()
    const first = port.layout()
    if (!first) return 'The layouts are still being read. Try again in a moment.'
    const made = await checked(request, first)
    if (typeof made === 'string') return made
    const layout = port.layout()
    if (bound() !== start || !layout || layout.id !== first.id) return 'The group or the layout changed meanwhile. Nothing was proposed. Read the Desk again.'
    const measure = (windows: WindowSpec[]) => {
      const next = applied(windows, made.change, port.columns(), port.newId())
      return typeof next === 'string' ? next : { next, lines: deskLines(windows, next, names()).map(lineText), remember: remembered(windows, made.change) }
    }
    const offered = measure(layout.windows)
    if (typeof offered === 'string') return offered
    const text = made.text?.trim()
    const textLines = text ? [`Note text: ${text.length > 160 ? `${text.slice(0, 160)}...` : text}`] : made.text !== undefined ? ['Note text: empty'] : []
    if (!offered.lines.length && !textLines.length) return NOTHING
    const base = JSON.stringify(layout.windows)
    return {
      title: made.title,
      lines: [...offered.lines, ...textLines],
      apply: () => {
        const now = port.layout()
        if (bound() !== start) return 'The session or the group changed while the person decided. Nothing was applied.'
        if (!now || now.id !== layout.id) return 'Another layout is open now. Nothing was applied. Read the Desk again.'
        let taken = offered
        if (JSON.stringify(now.windows) !== base) {
          const again = measure(now.windows)
          if (typeof again === 'string') return `The Desk changed while the person decided. ${again}`
          if (again.lines.join('\n') !== offered.lines.join('\n')) return MOVED
          taken = again
        }
        // A move, a size or a tidy is a step of the Desk's own Undo only.
        if (made.change.type === 'place' || made.change.type === 'tidy') {
          port.replace(taken.next, taken.remember)
          return null
        }
        const id = made.change.type === 'add' ? taken.next.at(-1)!.id : made.change.type === 'restore' ? made.change.spec.id : made.change.window
        port.replace(taken.next, taken.remember)
        const spec = taken.next.find((entry) => entry.id === id)
        if (made.text !== undefined && spec) port.noteDraft(id, made.text, storedFile(spec.settings))
        const history = historyOf(layout.id)
        if (made.entry) {
          if (history.at(-1) === made.entry) history.pop()
        } else {
          history.push({ before: now.windows.find((spec) => spec.id === id) ?? null, after: taken.next.find((spec) => spec.id === id) ?? null })
        }
        return null
      },
    }
  }

  async function catalog(kind: string | null, cursor: string | null): Promise<WorkbenchCatalog> {
    let read: CatalogRead
    try {
      read = await port.catalog()
    } catch {
      return { state: 'not available', counts: {}, pinned: [], missing: [] }
    }
    const pins = new Set(port.pins())
    const counts: Record<string, number> = {}
    for (const item of read.items) counts[item.kind] = (counts[item.kind] ?? 0) + 1
    const out: WorkbenchCatalog = {
      state: read.partial ? 'partial' : 'ready',
      counts,
      pinned: read.items.filter((item) => pins.has(item.key)).map(({ key, kind: itemKind, name }) => ({ key, kind: itemKind, name })),
      missing: read.missing,
    }
    if (!kind) return out
    const all = read.items.filter((item) => item.kind === kind)
    const start = /^\d+$/.test(cursor ?? '') ? Number(cursor) : 0
    out.items = all.slice(start, start + CATALOG_PAGE).map((item) => ({ ...item, pinned: pins.has(item.key) }))
    out.next_cursor = start + CATALOG_PAGE < all.length ? String(start + CATALOG_PAGE) : null
    return out
  }

  async function monitor(): Promise<WorkbenchMonitor[]> {
    const group = names().group
    const shown = SOURCES.filter((entry) => MONITORED.includes(entry.name) && (entry.feature === null || port.shown(entry.feature)))
    return Promise.all(shown.map(async (entry): Promise<WorkbenchMonitor> => {
      const label = namingOf(entry.name, group).label
      const answer = await port.read(entry.name, null).catch(() => null)
      // Not read is said as such, never as no runs.
      if (!answer || answer.state === 'unavailable' || answer.state === 'loading') {
        return { source: entry.name, label, state: 'not available', rows: null, by_state: {}, in_progress: [], note: answer?.note ?? 'The source did not answer.' }
      }
      const byState: Record<string, number> = {}
      for (const row of answer.rows) {
        const state = String(row.state ?? 'Unknown')
        byState[state] = (byState[state] ?? 0) + 1
      }
      const running = entry.name === 'runs' || entry.name === 'sessions'
      return {
        source: entry.name,
        label,
        state: answer.state === 'partial' ? 'partial' : 'ready',
        rows: answer.rows.length,
        by_state: byState,
        in_progress: running ? answer.rows.filter((row) => ACTIVE.has(String(row.state))).map((row) => ({ name: String(row.name ?? ''), state: String(row.state), node: typeof row.node === 'string' ? row.node : null })) : [],
        note: answer.note,
      }
    }))
  }

  function layouts(): WorkbenchSummary['layouts'] {
    const open = port.layout()?.id
    return port.layouts().map((layout) => ({ layout_id: layout.id, name: layout.name, windows: layout.windows.length, open: layout.id === open }))
  }

  async function workbench(kind: string | null, cursor: string | null): Promise<WorkbenchSummary> {
    const start = bound()
    const [read, live] = await Promise.all([catalog(kind, cursor), monitor()])
    const moved = bound() !== start
    return {
      tab: port.tab(),
      group: port.group()?.name ?? '',
      selected: port.selection().map((file) => ({ bucket: file.bucket, key: file.key, node: file.nodeId })),
      layouts: layouts(),
      desk: summary(),
      catalog: moved ? { state: 'not available', counts: {}, pinned: [], missing: [] } : read,
      monitor: moved ? [] : live,
      note: moved ? 'The group in the top bar changed while the Workbench was read. Read it again.' : null,
    }
  }

  return { summary, choices, source, files, propose, workbench, layouts }
}

// ---- On the Desk ----

/** How long a source may take to answer for the assistant before it says so. */
const READ_WAIT = 60_000

/** One read of a source through the Desk's shared reads, settled; the hold ends with it. */
async function settledRead(from: string, groupId: string, node: string | null): Promise<SourceRead> {
  const scope = effectScope(true)
  const rows = scope.run(() => useSourceRows(ref(from), ref(groupId), ref(node)))!
  try {
    await until(rows.state).not.toBe('loading', { timeout: READ_WAIT })
    if (rows.state.value === 'loading') return { rows: [], fields: null, state: 'unavailable', missing: [], note: 'The source did not answer in time.' }
    return { rows: rows.rows.value, fields: rows.fields.value, state: rows.state.value, missing: rows.missing.value, note: rows.note.value }
  } finally {
    scope.stop()
  }
}

/** One settled read of the group's Catalog, as the Catalog tab reads it; the hold ends with it. */
async function settledCatalog(groupId: string): Promise<CatalogRead> {
  const scope = effectScope(true)
  const read = scope.run(() => {
    const catalog = useCatalog(ref(groupId))
    return { catalog, settled: computed(() => catalog.parts.value.every((part) => part.state !== 'loading')) }
  })!
  try {
    await until(read.settled).toBe(true, { timeout: READ_WAIT })
    const parts = read.catalog.parts.value
    if (!read.settled.value) throw new Error('The Catalog did not answer in time.')
    if (parts.length && parts.every((part) => part.state === 'failed')) throw new Error('The Catalog could not be read.')
    return {
      items: read.catalog.items.value.map((item) => ({ key: item.key, kind: item.kind, name: item.name, about: [item.state && `${item.state}.`, item.about].filter(Boolean).join(' '), startable: item.launch !== null })),
      missing: [...new Set(parts.flatMap((part) => part.missing))],
      partial: parts.some((part) => part.state === 'partial' || part.state === 'failed'),
    }
  } finally {
    scope.stop()
  }
}

/**
 * Called by the Workbench on every tab: lends the assistant the Desk, the Catalog and the Monitor and
 * tells it which page and element are open. `page` names an open run or system job instead.
 */
export function useDeskBridge(options: { tab: () => string; page?: () => PageContext | null } = { tab: () => 'desk' }) {
  const desk = useDeskLayouts()
  const selection = useDeskSelection()
  const pins = usePins()
  const myFiles = useMyFiles()
  // Once the account holds an approved change, other tabs and lists of the Workbench read again.
  const saved = () => void desk.save().then(() => emitPortalEvent('workbench'))
  const { sessionEpoch, userInfo, myGroups, searchBuckets, apiBaseUrl } = useAruna()
  const features = usePortalFeatures()
  const { attached } = useAssistantDesk()
  const group = () => {
    const id = activeGroupId.value
    return id ? { id, name: myGroups.value.find((entry) => entry.id === id)?.name ?? 'this group' } : null
  }
  const port: DeskPort = {
    scope: () => `${sessionEpoch.value} ${userInfo.value?.user.user_id ?? ''}`,
    layout: () => desk.current.value,
    columns: () => desk.columns.value || 48,
    group,
    replace: (windows, remember) => {
      desk.replace(windows, remember)
      saved()
    },
    shown: features.shown,
    buckets: async () => {
      const id = group()?.id
      if (!id) throw new Error('No group is chosen.')
      const epoch = sessionEpoch.value
      const listing = await listBuckets(searchBuckets, id, () => epoch === sessionEpoch.value && activeGroupId.value === id)
      return listing.hits.filter((hit) => hit.group_id === id && !isHiddenBucket(hit.bucket)).map((hit) => ({ bucket: hit.bucket, node: hit.node_id }))
    },
    read: (from, node) => settledRead(from, group()?.id ?? '', node),
    folder: async (bucket, node, prefix, cursor) => {
      const page = await listBucketObjects(bucket, { prefix: prefix || undefined, delimiter: '/', cursor: cursor ?? undefined, limit: 200 }, node)
      return { folders: page.prefixes, files: page.objects.map((item) => ({ key: item.key, size: item.size ?? 0 })), next: page.next_cursor ?? null }
    },
    attached: () => attached.value,
    newId: () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    tab: options.tab,
    selection: () => selection.files.value,
    layouts: () => desk.layouts.value,
    catalog: () => {
      const id = group()?.id
      return id ? settledCatalog(id) : Promise.reject(new Error('No group is chosen.'))
    },
    pins: () => pins.pins.value,
    links: () => myFiles.links.value,
    noteDraft: (window, text, place) => {
      const userId = userInfo.value?.user.user_id
      if (userId) putNoteDraft(noteDraftKey(apiBaseUrl.value, userId, window), window, text, place)
    },
    selectLayout: (id) => {
      desk.select(id)
      saved()
    },
    createLayout: (name) => {
      const id = desk.create(name)
      saved()
      return id
    },
    renameLayout: (id, name) => {
      desk.rename(id, name)
      saved()
    },
    nameTaken: desk.nameTaken,
  }
  provideDeskBridge(deskBridge(port))
  providePageContext(() => {
    const other = options.page?.()
    if (other) return other
    const layout = desk.current.value
    const held = attached.value && attached.value.layout === layout?.id ? attached.value : null
    return {
      kind: DESK_PAGE,
      title: 'Workbench',
      details: { tab: options.tab(), group: group()?.name ?? 'none chosen', layout: layout?.name ?? 'not read yet', ...(held ? { 'attached element': `${held.name}, window ${held.window}` } : {}) },
    }
  })
  // An attached element that leaves the layout, or a layout left, ends the attachment.
  watch([() => desk.currentId.value, () => desk.current.value?.windows, sessionEpoch, activeGroupId], () => {
    const held = attached.value
    if (held && (held.layout !== desk.currentId.value || !desk.current.value?.windows.some((spec) => spec.id === held.window))) attached.value = null
  })
}

let unwatchSent: WatchStopHandle | null = null

/** "Change what Failed runs shows: ", the instruction the assistant button of an element puts in the composer. */
export const askText = (name: string) => `Change what ${name} shows: `

/**
 * The assistant button of an element: the chat opens, on the Desk or as the floating panel, with the
 * element attached and a ready instruction the person can change. Nothing is sent.
 */
export async function askAbout(spec: WindowSpec): Promise<void> {
  const layout = useDeskLayouts().currentId.value
  if (!layout) return
  const name = spec.title ?? KINDS[spec.kind].name
  const { attached } = useAssistantDesk()
  const { useAssistantChat } = await import('@/composables/useAssistantChat')
  const chat = useAssistantChat()
  chat.openWith(askText(name))
  chat.draft.value = askText(name)
  attached.value = { layout, window: spec.id, name, label: KINDS[spec.kind].name }
  // The element goes with the next message and stays for the turn it starts, not into another chat.
  unwatchSent?.()
  const chatId = chat.activeChatId.value
  const count = chat.messages.value.length
  const held = attached.value
  let sent = false
  unwatchSent = watch([() => chat.activeChatId.value, () => chat.messages.value.length, () => chat.busy.value, () => chat.pending.value, () => attached.value], ([id, length, busy, waiting, now]) => {
    if (now !== held) return unwatchSent?.()
    if (length > count) sent = true
    if (id !== chatId || (sent && !busy && !waiting)) {
      attached.value = null
      unwatchSent?.()
    }
  })
}
