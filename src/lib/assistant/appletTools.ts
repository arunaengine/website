// Tools that build the new applet open in the applet builder, for "Build with the assistant". They are
// offered only while the builder is open. A change is measured by the builder, shown to the person as
// the places of the form it changes while approvals are on, and applied; nothing is ever saved here.
import { jsonSchema, tool, type JSONSchema7, type ToolSet } from 'ai'
import type { McpToolDescriptor } from './tools'
import { isWriteTool } from './tools'
import { refused } from './untrusted'
import { denied, type ApprovalGate } from './types'

/** What read_applet_draft answers: the applet as built so far, part by part. */
export interface AppletDraftView {
  group: string
  parts: Array<{ part: 'type' | 'data' | 'who' | 'name'; title: string; done: boolean; line: string }>
  /** app, chart, table or form; null before it is chosen. */
  kind: string | null
  /** The files of a web app; read_applet_file reads one. */
  app_files: Array<{ path: string; bytes: number }>
  /** The web app is still the untouched starter app. */
  app_starter: boolean
  file: { bucket: string; key: string; state: 'reading' | 'ready' | 'failed'; problem: string | null } | null
  /** The file's columns with their kind and how many values each holds, once it is read. */
  columns: Array<{ name: string; kind: string; values: number }>
  rows: number | null
  first_rows: string[][]
  chart: { type: string; x: string; y: string; split: string | null } | null
  shown_columns: string[]
  filters: string[]
  form: { bucket: string | null; folder: string; starts: { workflow_id: string; name: string | null } | null; fields: string[]; files: number } | null
  access: string
  name: string
  address: string
  dataset: { dataset_id: string; name: string | null } | null
  node: { node_id: string; name: string } | null
  /** The first part that still needs an answer; null when the person can save. */
  next_part: string | null
  /** Changes the assistant applied that undo_applet_change can take back. */
  undoable: number
  /** What stops a save now, such as files too large for one save; tell the person and offer a fix. */
  problems: string[]
}

type Listed<T> = T[] | 'loading' | 'not available'

/** What list_applet_choices answers: what the builder can use for this group. */
export interface AppletChoicesView {
  kinds: Array<{ kind: string; words: string }>
  buckets: Listed<string>
  chart_types: Array<{ type: string; words: string; across: string }>
  form_fields: string[]
  files_per_upload: number[]
  workflows_with_applet_trigger: Listed<{ workflow_id: string; name: string }>
  access: Array<{ access: string; words: string }>
  /** Whether a new Dataset can be made for the files (dataset_id "new"), the choice to propose first. */
  new_dataset: boolean
  /** Datasets that exist and that this person may change; their history takes the applet's files. */
  datasets: Listed<{ dataset_id: string; name: string }>
  nodes: Listed<{ node_id: string; name: string; applet_domain: string }>
}

/** A measured change waiting for the person's go; `apply` answers a reason when it was not applied. */
export interface AppletOffer {
  lines: string[]
  apply: () => string | null
}

export type AppletPart = 'data' | 'files' | 'look' | 'access' | 'name' | 'undo'

/** The small API the applet builder lends the assistant while it is open. */
export interface AppletBridge {
  summary: () => AppletDraftView
  choices: () => AppletChoicesView
  findFiles: (bucket: string, text: string) => Promise<{ files: Array<{ key: string; size: string }>; more: boolean } | string>
  /** One text file of the web app being built, or why it cannot be read. */
  readFile: (path: string) => { path: string; content: string } | string
  /** Measures a change; a string says why it cannot be offered. */
  propose: (part: AppletPart, input: Record<string, unknown>) => Promise<AppletOffer | string>
}

const TITLES: Record<AppletPart, string> = {
  data: 'The data',
  files: 'The files of the app',
  look: 'What people see',
  access: 'Access',
  name: 'Name',
  undo: 'Undo',
}

const STRING = { type: 'string' } as const
const NUMBER = { type: 'number' } as const
const STRINGS = { type: 'array', items: STRING } as const
const ASK =
  'While approvals are on, the person sees the places of the form it changes and decides; a declined '
  + 'change is final, so ask what should change instead.'

function schema<INPUT>(properties: Record<string, unknown>, required: string[] = []) {
  return jsonSchema<INPUT>({ type: 'object', properties, required } as JSONSchema7)
}

/** The node's tools without those that make or change applets (applet_*) while the builder is open. */
export function withoutAppletWrites(descriptors: McpToolDescriptor[]): McpToolDescriptor[] {
  return descriptors.filter((descriptor) => !(descriptor.name.startsWith('applet_') && isWriteTool(descriptor)))
}

/** Builds the applet builder's tool set. A change asks the person while approvals are on; Undo takes it back. */
export function appletTools(bridge: AppletBridge, gate: ApprovalGate): ToolSet {
  async function change(name: string, toolCallId: string, part: AppletPart, input: Record<string, unknown>) {
    const offer = await bridge.propose(part, input)
    if (typeof offer === 'string') return { error: refused(offer) }
    if (gate.enabled()) {
      const approved = await gate.ask({ id: toolCallId, name, input, changes: offer.lines, title: TITLES[part] }, false)
      if (!approved) return denied()
    }
    const stale = offer.apply()
    if (stale) return { error: refused(stale) }
    return { applied: offer.lines, draft: bridge.summary() }
  }

  return {
    read_applet_draft: tool({
      description:
        'Reads the new applet open in the applet builder, as far as it is built: what it does, the file it '
        + 'shows with its columns and first rows, the chart, columns and filters, the upload form, who may '
        + 'open it, its name, address and the Dataset that keeps its files, and the part that comes next. '
        + 'Read it before each question and after each change.',
      inputSchema: schema<Record<string, never>>({}),
      execute: () => bridge.summary(),
    }),

    list_applet_choices: tool({
      description:
        'Lists what the applet builder offers for this group: the kinds of applet, the buckets, the kinds '
        + 'of chart, the fields a form can ask for, the workflows with an Applet trigger, who may open it, '
        + 'the Datasets that can keep its files and the nodes that host it. Offer only these; never a name '
        + 'that is not listed.',
      inputSchema: schema<Record<string, never>>({}),
      execute: () => bridge.choices(),
    }),

    find_applet_files: tool({
      description:
        'Lists the CSV and TSV files of one bucket of the group with their sizes, those whose path holds '
        + 'text when it is given. A chart or a table shows one such file.',
      inputSchema: schema<{ bucket: string; text?: string }>({ bucket: STRING, text: STRING }, ['bucket']),
      execute: async (input) => {
        const found = await bridge.findFiles(input.bucket, input.text ?? '')
        return typeof found === 'string' ? { error: refused(found) } : found
      },
    }),

    set_applet_data: tool({
      description:
        'Proposes what the applet does and its data. kind app is a whole web app with files of its own: '
        + 'it starts from a small starter app, and set_applet_files writes its files. kind chart or table with bucket and key of a CSV or '
        + 'TSV file: the builder reads the file and starts the look from it. kind form with bucket, folder '
        + 'and starts (a workflow_id with an Applet trigger, or null for none): uploads go there, each '
        + `visitor below its own folder. kind alone switches between chart and table for the same file. ${ASK}`,
      inputSchema: schema<{ kind: string; bucket?: string; key?: string; folder?: string; starts?: string | null }>(
        { kind: { type: 'string', enum: ['app', 'chart', 'table', 'form'] }, bucket: STRING, key: STRING, folder: STRING, starts: { type: ['string', 'null'] } },
        ['kind'],
      ),
      execute: (input, { toolCallId }) => change('set_applet_data', toolCallId, 'data', input),
    }),

    read_applet_file: tool({
      description: 'Reads one text file of the web app being built, by its path in app_files. Read a file before changing it.',
      inputSchema: schema<{ path: string }>({ path: STRING }, ['path']),
      execute: (input) => {
        const read = bridge.readFile(input.path)
        return typeof read === 'string' ? { error: refused(read) } : read
      },
    }),

    set_applet_files: tool({
      description:
        'Proposes files of a web app (kind app): set writes whole text files by path, remove takes paths '
        + 'away. The files are served as they are, without a build: index.html at the top, relative '
        + 'addresses, every script and style in a file of its own, never inline, and nothing loaded from '
        + `another site. The person sees each file that changes. ${ASK}`,
      inputSchema: schema<{ set?: Array<{ path: string; content: string }>; remove?: string[] }>({
        set: { type: 'array', items: { type: 'object', properties: { path: STRING, content: STRING }, required: ['path', 'content'] } },
        remove: STRINGS,
      }),
      execute: (input, { toolCallId }) => change('set_applet_files', toolCallId, 'files', input),
    }),

    set_applet_look: tool({
      description:
        'Proposes what people see. A chart: chart with type (bar, line or scatter), x (the column across), '
        + 'y (a number column) and split (a column of few values, or null). A table: columns to show. '
        + 'Both: filters, columns of few values people may filter by (a chart takes one). A form: fields '
        + `(of form_fields) and files per upload (1 or 2). Only the fields given change. ${ASK}`,
      inputSchema: schema<Record<string, unknown>>({
        chart: {
          type: 'object',
          properties: { type: { type: 'string', enum: ['bar', 'line', 'scatter'] }, x: STRING, y: STRING, split: { type: ['string', 'null'] } },
          required: ['type', 'x', 'y'],
        },
        columns: STRINGS,
        filters: STRINGS,
        fields: STRINGS,
        files: NUMBER,
      }),
      execute: (input, { toolCallId }) => change('set_applet_look', toolCallId, 'look', input),
    }),

    set_applet_access: tool({
      description:
        'Proposes who may open the applet once it is approved: private, group_members or public (anyone '
        + `with the address). A new applet stays private until its first approval. ${ASK}`,
      inputSchema: schema<{ access: string }>({ access: { type: 'string', enum: ['private', 'group_members', 'public'] } }, ['access']),
      execute: (input, { toolCallId }) => change('set_applet_access', toolCallId, 'access', input),
    }),

    set_applet_name: tool({
      description:
        'Proposes the name, and with it the address unless slug is given (one DNS label), where its files '
        + 'are kept (dataset_id: "new" for a new Dataset made for them, which is the choice to propose first; '
        + 'or a Dataset of list_applet_choices, whose history then takes the files and every later change) '
        + 'and the node that hosts it (node_id). Ask the name last. The person saves with Save; nothing is '
        + 'made here. '
        + ASK,
      inputSchema: schema<{ name?: string; slug?: string; dataset_id?: string; node_id?: string }>({ name: STRING, slug: STRING, dataset_id: STRING, node_id: STRING }),
      execute: (input, { toolCallId }) => change('set_applet_name', toolCallId, 'name', input),
    }),

    undo_applet_change: tool({
      description: 'Proposes to take back the last change the assistant applied to the applet.',
      inputSchema: schema<Record<string, never>>({}),
      execute: (input, { toolCallId }) => change('undo_applet_change', toolCallId, 'undo', input),
    }),
  }
}
