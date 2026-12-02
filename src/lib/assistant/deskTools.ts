// Tools that read the person's Desk on the Workbench and propose an element, a change of one or its
// removal. They are offered only while the Desk shows. The Desk measures each proposal by the one
// function that applies it; while approvals are on, the person reads that difference and approves first.
import { jsonSchema, tool, type JSONSchema7, type ToolSet } from 'ai'
import { refused } from './untrusted'
import { denied, type ApprovalGate } from './types'

/** One window of the open layout as the assistant reads it. */
export interface DeskWindowView {
  window_id: string
  /** number, table, files, start, assistant and the other kinds of window. */
  kind: string
  /** The kind as a person reads it, such as Number. */
  kind_name: string
  /** The name the person gave it; null shows the kind's name or the element's sentence. */
  title: string | null
  /** Row and column count from 1; width and height in grid steps of 24 px. */
  place: { row: number; column: number; width: number; height: number }
  /** Set for an element: its expression, the sentence "It shows" and the source in words. */
  element?: { expression: string; shows: string; source: string | null; problem: string | null }
}

/** What read_desk answers: the layout on screen and its windows. */
export interface DeskView {
  /** False while the person's layouts are still read; the windows are not known then, not none. */
  ready: boolean
  layout: string
  group: string
  /** The width of the Desk in grid steps. */
  columns: number
  windows: DeskWindowView[]
  /** The element the person put into the chat with its assistant button; a request is about it. */
  attached: { window_id: string; name: string } | null
  /** Changes of the assistant that undo_desk_change can take back. */
  undoable: number
}

type Listed<T> = T[] | 'loading' | 'not available'

/** What list_desk_choices answers: what an element can be built from in this group. */
export interface DeskChoices {
  elements: Array<{ kind: string; name: string; example: string }>
  sources: Array<{ source: string; label: string; rows: string; columns: Array<{ name: string; type: string; words: string }> }>
  /** The group's buckets; their files and folders are sources too, see find_desk_files. */
  buckets: Listed<string>
  summaries: Array<{ summary: string; words: string; column: string }>
  comparisons: { text: string[]; number_and_date: string[] }
  changes: string[]
  size_units: string[]
}

/** What read_desk_source answers: the columns of one source as read now. */
export interface DeskSource {
  source: string
  label: string
  /** partial: a node did not answer or the read stopped early, so counts may be low. */
  state: 'ready' | 'partial'
  rows: number
  /** For a text column with few values, the values the rows hold now. */
  columns: Array<{ name: string; type: string; words: string; values?: string[]; distinct?: number }>
  note: string | null
  missing_nodes: string[]
}

/** What find_desk_files answers: one folder of a bucket. */
export interface DeskFiles {
  bucket: string
  folder: string
  /** Each one is a source: 'bucket/folder/' gives one row per file below it. */
  folders: Array<{ source: string; name: string }>
  /** TSV and CSV files; each one is a source with one row per line. */
  files: Array<{ source: string; name: string; size: string }>
  /** Give it back as cursor for the next page of this folder; null at the end. */
  next_cursor: string | null
}

/** The Catalog as read_workbench answers it: counts per kind, the pins, and one kind's items a page at a time. */
export interface WorkbenchCatalog {
  /** partial: a node or bucket did not answer, so counts may be low. */
  state: 'ready' | 'partial' | 'not available'
  counts: Record<string, number>
  pinned: Array<{ key: string; kind: string; name: string }>
  missing: string[]
  /** Set when a kind was asked for: its items from the cursor on. */
  items?: Array<{ key: string; kind: string; name: string; about: string; pinned: boolean; startable: boolean }>
  next_cursor?: string | null
}

/** One live source of the Monitor: its rows by state and those still in progress. */
export interface WorkbenchMonitor {
  source: string
  label: string
  state: 'ready' | 'partial' | 'not available'
  /** Null while the source is not available; never read as none. */
  rows: number | null
  by_state: Record<string, number>
  /** Runs and sessions that have not ended, by name, state and node. */
  in_progress: Array<{ name: string; state: string; node: string | null }>
  note: string | null
}

/** What read_workbench answers: the whole Workbench, whichever tab shows. */
export interface WorkbenchSummary {
  tab: string
  group: string
  /** The files and folders selected in a Files window of the Desk; a folder key ends with /. */
  selected: Array<{ bucket: string; key: string; node: string | null }>
  layouts: Array<{ layout_id: string; name: string; windows: number; open: boolean }>
  desk: DeskView
  catalog: WorkbenchCatalog
  monitor: WorkbenchMonitor[]
  note: string | null
}

/** A measured proposal waiting for the person's go; `apply` answers a reason when nothing was applied. */
export interface DeskOffer {
  title: string
  lines: string[]
  apply: () => string | null
}

export type DeskRequest =
  | { type: 'add'; kind: string; expression: string; title?: string | null }
  | { type: 'change'; window_id: string; expression?: string; title?: string | null }
  | { type: 'remove'; window_id: string }
  | { type: 'undo' }

/** The small API the Desk lends the assistant while it shows. */
export interface DeskBridge {
  summary: () => DeskView
  choices: () => Promise<DeskChoices>
  source: (source: string) => Promise<DeskSource | string>
  files: (bucket: string, folder: string, cursor: string | null) => Promise<DeskFiles | string>
  /** Measures a proposal; a string says why it cannot be offered. */
  propose: (request: DeskRequest) => Promise<DeskOffer | string>
  /** Reads every tab of the Workbench; `kind` lists the Catalog items of one kind from `cursor` on. */
  workbench: (kind: string | null, cursor: string | null) => Promise<WorkbenchSummary>
}

const STRING = { type: 'string' } as const
const ASK =
  'While approvals are on, the person sees what changes on the Desk and decides; a declined proposal is '
  + 'final, so ask what should change instead.'
const GRAMMAR =
  'An expression is read by the Desk and never runs as code: count() from runs where state = \'Failed\'; or '
  + 'select name, state, ended from runs where state in (\'Failed\', \'Canceled\') order by ended desc limit 10. '
  + 'A source is a name of list_desk_choices, or a folder or TSV or CSV file in single quotes from find_desk_files. '
  + 'Columns are those the source has; text goes in single quotes; conditions join with and; a size is a number '
  + 'and a unit such as 5 MiB. A Number shows one summary such as count(), sum(size) or max(ended).'

function schema<INPUT>(properties: Record<string, unknown>, required: string[] = []) {
  return jsonSchema<INPUT>({ type: 'object', properties, required } as JSONSchema7)
}

/** Builds the Desk's tool set. A proposal asks the person while approvals are on; the Desk's Undo takes it back. */
export function deskTools(bridge: DeskBridge, gate: ApprovalGate): ToolSet {
  async function propose(name: string, toolCallId: string, request: DeskRequest, input: unknown) {
    const offer = await bridge.propose(request)
    if (typeof offer === 'string') return { error: refused(offer) }
    if (gate.enabled()) {
      const approved = await gate.ask({ id: toolCallId, name, input, changes: offer.lines, title: offer.title }, false)
      if (!approved) return denied()
    }
    const why = offer.apply()
    if (why) return { error: refused(why) }
    return { applied: offer.lines, desk: bridge.summary() }
  }

  return {
    read_workbench: tool({
      description:
        'Reads the whole Workbench, whichever tab shows: the open tab, the group, the files and folders the '
        + 'person selected in a Files window, the layouts with the open one, the Desk, the Catalog (counts per '
        + 'kind and the pinned items) and the Monitor (runs, sessions, workflows and applets by state, and what '
        + 'is in progress). kind (workflow, tool, notebook, applet or template) lists the Catalog items of that '
        + 'kind; give next_cursor back as cursor for the next page.',
      inputSchema: schema<{ kind?: string; cursor?: string }>({ kind: { type: 'string', enum: ['workflow', 'tool', 'notebook', 'applet', 'template'] }, cursor: STRING }),
      execute: (input) => bridge.workbench(input.kind ?? null, input.cursor || null),
    }),

    read_desk: tool({
      description:
        'Reads the Desk on screen: its layout, and each window with its id, kind, title and place; for an '
        + 'element also its expression and the sentence that says what it shows. It names the element the person '
        + 'attached to the chat, if any. Read it before each proposal and after each change.',
      inputSchema: schema<Record<string, never>>({}),
      execute: () => bridge.summary(),
    }),

    list_desk_choices: tool({
      description:
        'Lists what an element can be built from in the group of the top bar: the kinds of element with an '
        + 'example expression, the named sources with their columns, the group\'s buckets, the summaries, '
        + 'comparisons and changes of a column. Offer only these; never a source or a column that is not listed.',
      inputSchema: schema<Record<string, never>>({}),
      execute: () => bridge.choices(),
    }),

    read_desk_source: tool({
      description:
        'Reads one source as the Desk reads it now: its columns with their type and, for a text column with few '
        + 'values, the values its rows hold, such as the states of runs. source is a name such as runs, or a '
        + 'folder or file as find_desk_files gives it. Read a file before writing an expression over it.',
      inputSchema: schema<{ source: string }>({ source: STRING }, ['source']),
      execute: async (input) => {
        const read = await bridge.source(input.source)
        return typeof read === 'string' ? { error: refused(read) } : read
      },
    }),

    find_desk_files: tool({
      description:
        'Lists one folder of a bucket of the group: its folders and its TSV and CSV files, each with the source '
        + 'text an expression uses for it. folder is empty for the top of the bucket. Give next_cursor back as '
        + 'cursor for the next page.',
      inputSchema: schema<{ bucket: string; folder?: string; cursor?: string }>({ bucket: STRING, folder: STRING, cursor: STRING }, ['bucket']),
      execute: async (input) => {
        const found = await bridge.files(input.bucket, input.folder ?? '', input.cursor || null)
        return typeof found === 'string' ? { error: refused(found) } : found
      },
    }),

    propose_desk_element: tool({
      description:
        'Proposes a new element at the first free place of the Desk, as Add to Desk places it. kind is an element '
        + `kind of list_desk_choices; expression says what it shows; title is optional. ${GRAMMAR} An expression `
        + 'the Desk cannot read comes back with the place of the mistake, and nothing is proposed. ' + ASK,
      inputSchema: schema<{ kind: string; expression: string; title?: string }>({ kind: STRING, expression: STRING, title: STRING }, ['kind', 'expression']),
      execute: (input, { toolCallId }) =>
        propose('propose_desk_element', toolCallId, { type: 'add', kind: input.kind, expression: input.expression, title: input.title ?? null }, input),
    }),

    propose_desk_change: tool({
      description:
        'Proposes a change of one window of read_desk: a new expression for an element, which keeps its kind, '
        + 'and or a new title (null shows the kind\'s name or the sentence again). Only what is given changes; '
        + `the window keeps its place. ${GRAMMAR} ${ASK}`,
      inputSchema: schema<{ window_id: string; expression?: string; title?: string | null }>(
        { window_id: STRING, expression: STRING, title: { type: ['string', 'null'] } },
        ['window_id'],
      ),
      execute: (input, { toolCallId }) =>
        propose('propose_desk_change', toolCallId, { type: 'change', window_id: input.window_id, expression: input.expression, title: input.title }, input),
    }),

    propose_desk_removal: tool({
      description: `Proposes to remove one window of read_desk from the Desk. The person's Undo of the Desk brings it back. ${ASK}`,
      inputSchema: schema<{ window_id: string }>({ window_id: STRING }, ['window_id']),
      execute: (input, { toolCallId }) => propose('propose_desk_removal', toolCallId, { type: 'remove', window_id: input.window_id }, input),
    }),

    undo_desk_change: tool({
      description: 'Proposes to take back the last change of the assistant that the person approved on this layout.',
      inputSchema: schema<Record<string, never>>({}),
      execute: (input, { toolCallId }) => propose('undo_desk_change', toolCallId, { type: 'undo' }, input),
    }),
  }
}
