// The create_notebook tool: writes a new nbformat 4 notebook into a bucket of the group, with a title,
// its runtime and dependencies, its cells and the input files it reads. It never writes over a file,
// asks the approval gate while it is on, and answers where the notebook opens.
import { jsonSchema, tool, type JSONSchema7, type ToolSet } from 'ai'
import { NEW_MOUNT, notebookKey, notebookSlug, NOTEBOOK_PREFIX } from '@/lib/notebook/document'
import { emptyNotebook, newCell, serializeNotebook, type Notebook } from '@/lib/notebook/nbformat'
import { dependencyKind, SESSION_RUNTIMES, sessionRuntimeById } from '@/lib/notebook/runtimes'
import { errorMessage } from '@/lib/utils'
import { refused } from './untrusted'
import { denied, type ApprovalGate } from './types'

/** One file a new notebook reads. */
export interface NotebookInput {
  bucket: string
  key: string
}

export interface CreateNotebookInput {
  bucket: string
  name: string
  folder?: string
  title?: string
  intro?: string
  runtime?: string
  dependencies?: string
  cells?: Array<{ kind?: string; source?: string }>
  inputs?: NotebookInput[]
  /** Adds the files and folders selected in a Files window of the Desk to the inputs. */
  use_selection?: boolean
}

/** What the tool needs of the portal: the group, its buckets, the Desk's selection and one write. */
export interface NotebookHost {
  /** Null while notebooks are on for the person, else why not. */
  refusal: () => string | null
  groupId: () => string | null
  /** The node that holds a bucket of the group, or why the person cannot write there. */
  bucketNode: (bucket: string) => Promise<{ node: string | null } | string>
  exists: (bucket: string, key: string, node: string | null) => Promise<boolean>
  write: (bucket: string, key: string, text: string, node: string | null) => Promise<void>
  selection: () => NotebookInput[]
  /** Tells the lists of notebooks, files and usage to read again. */
  changed: () => void
}

/** The most cells a new notebook starts with. */
const MAX_CELLS = 50
const MAX_SOURCE = 20_000

function schema<INPUT>(properties: Record<string, unknown>, required: string[] = []) {
  return jsonSchema<INPUT>({ type: 'object', properties, required } as JSONSchema7)
}

const STRING = { type: 'string' } as const

/** Where an input shows in the kernel: below /work/data in the workspace bucket, else its s3 address. */
function inputPath(input: NotebookInput, workspace: string): string {
  return input.bucket === workspace ? `${NEW_MOUNT.path}/${input.key}` : `s3://${input.bucket}/${input.key}`
}

/** The notebook document, or why it cannot be built. */
export function buildNotebook(input: CreateNotebookInput, groupId: string, inputs: NotebookInput[]): Notebook | string {
  const runtime = sessionRuntimeById(input.runtime ?? SESSION_RUNTIMES[0]!.id)
  if (!runtime) return `Unknown runtime. Choose ${SESSION_RUNTIMES.map((entry) => entry.id).join(', ')}.`
  const cells = input.cells ?? []
  if (cells.length > MAX_CELLS) return `A new notebook starts with at most ${MAX_CELLS} cells.`
  if (cells.some((cell) => (cell.source ?? '').length > MAX_SOURCE)) return `A cell holds at most ${MAX_SOURCE} characters.`
  if (cells.some((cell) => cell.kind !== undefined && cell.kind !== 'code' && cell.kind !== 'markdown')) return 'A cell is code or markdown.'
  const kind = dependencyKind(runtime.id)
  const dependencies = input.dependencies?.trim()
  const doc = emptyNotebook({
    version: 1,
    runtime: runtime.id,
    workspace_bucket: input.bucket,
    group_id: groupId,
    mount: NEW_MOUNT,
    ...(dependencies && kind ? { dependencies: { kind, text: `${dependencies}\n` } } : {}),
  })
  const intro = [input.title?.trim() ? `# ${input.title.trim()}` : '', input.intro?.trim() ?? ''].filter(Boolean).join('\n\n')
  const made = [
    ...(intro ? [newCell('markdown', intro)] : []),
    ...(inputs.length ? [newCell('code', inputsCell(runtime.lang, inputs.map((entry) => inputPath(entry, input.bucket))))] : []),
    ...cells.map((cell) => newCell(cell.kind === 'markdown' ? 'markdown' : 'code', cell.source ?? '')),
  ]
  if (made.length) doc.cells = made
  return doc
}

function inputsCell(lang: 'python' | 'deno', paths: string[]): string {
  const lines = paths.map((path) => `    ${JSON.stringify(path)},`)
  if (lang === 'deno') return ['// The input files: the workspace bucket under /work/data, other buckets by address.', 'const INPUTS = [', ...lines, ']'].join('\n')
  return ['# The input files: the workspace bucket under /work/data, other buckets by address.', 'INPUTS = [', ...lines, ']'].join('\n')
}

/** The tool set; the portal's side loads only when the tool runs. */
export function notebookCreateTools(load: () => Promise<NotebookHost>, gate: ApprovalGate): ToolSet {
  return {
    create_notebook: tool({
      description:
        'Creates a new Jupyter notebook (nbformat 4) in a bucket of the group of the top bar, for interactive '
        + 'work: name gives the file name, folder the folder (notebooks/ when left out), title and intro a first '
        + 'Markdown cell, runtime python-notebook or deno-notebook, dependencies the package list (one per line), '
        + 'cells code or markdown cells, inputs files {bucket, key} the first code cell lists, and use_selection '
        + 'the files selected in a Files window of the Desk. An existing file is never written over. Answers the '
        + 'bucket, the key and the route that opens it, for recommend_actions.',
      inputSchema: schema<CreateNotebookInput>({
        bucket: STRING,
        name: STRING,
        folder: STRING,
        title: STRING,
        intro: STRING,
        runtime: { type: 'string', enum: SESSION_RUNTIMES.map((entry) => entry.id) },
        dependencies: STRING,
        cells: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: ['code', 'markdown'] }, source: STRING } } },
        inputs: { type: 'array', items: { type: 'object', properties: { bucket: STRING, key: STRING }, required: ['bucket', 'key'] } },
        use_selection: { type: 'boolean' },
      }, ['bucket', 'name']),
      execute: async (input, { toolCallId }) => {
        const host = await load()
        const off = host.refusal()
        if (off) return { error: refused(off) }
        const groupId = host.groupId()
        if (!groupId) return { error: refused('Choose a group in the top bar first.') }
        const bucket = (input.bucket ?? '').trim()
        if (!bucket || !(input.name ?? '').trim()) return { error: refused('Give the bucket and a name for the notebook.') }
        const key = notebookKey(notebookSlug(input.name), input.folder ?? NOTEBOOK_PREFIX)
        const inputs = [...(input.inputs ?? []), ...(input.use_selection ? host.selection() : [])]
          .filter((entry) => typeof entry?.bucket === 'string' && typeof entry?.key === 'string' && entry.bucket && entry.key)
        const doc = buildNotebook({ ...input, bucket }, groupId, inputs)
        if (typeof doc === 'string') return { error: refused(doc) }
        const node = await host.bucketNode(bucket)
        if (typeof node === 'string') return { error: refused(node) }
        try {
          if (await host.exists(bucket, key, node.node)) return { error: refused(`${bucket}/${key} exists already. Choose another name.`) }
        } catch (error) {
          return { error: refused(`${bucket} could not be read: ${errorMessage(error)}`) }
        }
        if (gate.enabled()) {
          const changes = [`New file: ${bucket}/${key}`, `Runtime: ${sessionRuntimeById(doc.metadata.aruna.runtime)?.label ?? doc.metadata.aruna.runtime}`, `Cells: ${doc.cells.length}`]
          const approved = await gate.ask({ id: toolCallId, name: 'create_notebook', input, changes, title: 'New notebook' }, false)
          if (!approved) return denied()
        }
        if (host.groupId() !== groupId) return { error: refused('The group in the top bar changed while the person decided. Nothing was written.') }
        try {
          await host.write(bucket, key, serializeNotebook(doc), node.node)
        } catch (error) {
          // A write without an answer may have landed; it is never sent again by itself.
          return { error: refused(`The notebook was not confirmed as written: ${errorMessage(error)} Check ${bucket}/${key} before you try again.`) }
        }
        host.changed()
        return {
          bucket,
          key,
          node: node.node,
          cells: doc.cells.length,
          route: { name: 'notebook', params: { bucketId: bucket, key }, query: { group: groupId, ...(node.node ? { node: node.node } : {}) } },
        }
      },
    }),
  }
}
