// The notebook page lends the assistant this small API while it is open.
import { quoted } from '@/lib/assistant/untrusted'
import type { NotebookStore } from '@/composables/useNotebook'
import type { NotebookSessionStore } from '@/composables/useNotebookSession'
import type { NotebookBridge, NotebookSummary } from '@/lib/assistant/notebookTools'
import { notebookMount } from './document'
import { cellType, outputText, type NotebookCellType } from './nbformat'
import { declaredKind, sessionProblems, sessionStartDraft } from './submit'
import { SESSION_RUNTIMES, sessionRuntimeById } from './runtimes'

/** How much of one output the assistant reads, so a long log stays readable. */
const OUTPUT_TEXT_CAP = 4_000
const OUTPUT_HEAD = 1_500
const OUTPUT_TAIL = 2_400
const SOURCE_CAP = 20_000

function clipOutput(text: string): { text: string; truncated?: true } {
  if (text.length <= OUTPUT_TEXT_CAP) return { text }
  const skipped = text.length - OUTPUT_HEAD - OUTPUT_TAIL
  return {
    text: `${text.slice(0, OUTPUT_HEAD)}\n[... ${skipped.toLocaleString('en-US')} characters omitted ...]\n${text.slice(-OUTPUT_TAIL)}`,
    truncated: true,
  }
}

/** One page of a folder of a bucket on a node; null is the connected node. */
export type ListFolder = (bucket: string, prefix: string, cursor: string | null, node: string | null) => Promise<{ folders: string[]; files: Array<{ key: string; size: number }>; next: string | null }>

const listFolder: ListFolder = async (bucket, prefix, cursor, node) => {
  const { listBucketObjects } = await import('@/composables/aruna/storage')
  const page = await listBucketObjects(bucket, { prefix: prefix || undefined, delimiter: '/', cursor: cursor ?? undefined, limit: 200 }, node)
  return { folders: page.prefixes, files: page.objects.map((item) => ({ key: item.key, size: item.size ?? 0 })), next: page.next_cursor ?? null }
}

export function createNotebookBridge(
  notebook: NotebookStore,
  session: NotebookSessionStore,
  list: ListFolder = listFolder,
  writeRefusal: () => string | null = () => null,
): NotebookBridge {
  function summary(): NotebookSummary {
    return {
      name: notebook.name.value,
      bucket: notebook.bucket.value,
      key: notebook.key.value,
      runtime: notebook.meta.value?.runtime ?? '',
      workspace_bucket: notebook.meta.value?.workspace_bucket ?? '',
      session: {
        state: session.state.value?.state ?? (session.jobId.value ? 'not attached' : 'none'),
        kernel: session.kernel.value,
        job_id: session.jobId.value,
      },
      cells: notebook.cells.value.map((cell) => ({
        cell_id: cell.id,
        kind: cell.metadata.aruna?.kind === 'pipeline' ? 'pipeline' : cell.cell_type,
        source: cell.source.slice(0, SOURCE_CAP),
        ...(cell.source.length > SOURCE_CAP ? { truncated: true as const } : {}),
        state: session.cellStates.value[cell.id]?.state,
        execution_count: cell.execution_count,
        outputs: cell.outputs.length,
      })),
    }
  }

  /** Starts or restarts the session the way the toolbar does. */
  async function startKernel(restart: boolean): Promise<string | null> {
    const refused = writeRefusal()
    if (refused) return refused
    const meta = notebook.meta.value
    if (!meta) return 'The notebook is still loading.'
    const problems = sessionProblems({
      groupId: meta.group_id ?? '',
      runtime: meta.runtime ?? '',
      workspaceBucket: meta.workspace_bucket ?? '',
    })
    if (problems.length) return problems.join(' ')
    if (restart && !session.running.value) return 'There is no session to restart; start one first.'
    if (!restart && session.running.value) return 'The session is already running.'
    const draft = sessionStartDraft(meta, notebook.key.value, notebook.name.value)
    await (restart ? session.restart : session.start)(draft)
    if (session.error.value) return session.error.value
    return session.running.value ? null : 'The session did not start.'
  }

  function editable(cellId: string): string | null {
    const refused = writeRefusal()
    if (refused) return refused
    if (!notebook.cellById(cellId)) return `There is no cell ${quoted(cellId)} in this notebook.`
    const state = session.cellStates.value[cellId]?.state
    return state === 'queued' || state === 'running' ? 'Wait for this cell to finish before editing it.' : null
  }
  function validType(kind: NotebookCellType): string | null {
    if (!['code', 'markdown', 'bash', 'pipeline'].includes(kind)) return 'Choose Code, Markdown, Bash, or Pipeline.'
    return kind === 'bash' && sessionRuntimeById(notebook.meta.value?.runtime ?? '')?.lang !== 'python' ? 'Bash cells need a Python kernel.' : null
  }

  const busy = () => notebook.cells.value.some((cell) => ['queued', 'running'].includes(session.cellStates.value[cell.id]?.state ?? ''))

  return {
    runAllCells: async () => {
      const refused = writeRefusal()
      if (refused) return refused
      if (!session.live.value) return 'The session is not running; start it first.'
      if (busy()) return 'Wait for the running cells to finish first.'
      const code = notebook.cells.value.filter((cell) => cell.cell_type === 'code')
      if (!code.length) return 'The notebook has no code cell.'
      // As Run all of the toolbar: sent in order, and the node keeps the queue.
      const before = session.error.value
      await session.runCells(code.map((cell) => ({ id: cell.id, source: cell.source })))
      return session.error.value && session.error.value !== before ? session.error.value : null
    },
    clearOutputs: (cellId) => {
      const refused = writeRefusal()
      if (refused) return refused
      if (cellId !== undefined) {
        const error = editable(cellId)
        if (error) return error
        notebook.clearOutputs(cellId)
        return null
      }
      if (busy()) return 'Wait for the running cells to finish first.'
      for (const cell of notebook.cells.value) if (cell.outputs.length || cell.execution_count !== null) notebook.clearOutputs(cell.id)
      return null
    },
    listFiles: async (folder, cursor) => {
      const meta = notebook.meta.value
      if (!meta) return 'The notebook is still loading.'
      const bucket = meta.workspace_bucket
      const mount = notebookMount(meta)
      const parts = (folder ?? mount.prefix).split('/').map((part) => part.trim()).filter(Boolean)
      const prefix = parts.length ? `${parts.join('/')}/` : ''
      const target = JSON.stringify([notebook.scope.value, notebook.generation.value])
      try {
        const page = await list(bucket, prefix, cursor, notebook.nodeId.value)
        if (target !== JSON.stringify([notebook.scope.value, notebook.generation.value])) return 'Another notebook is open now. List its files again.'
        const seen = (key: string) => (key.startsWith(mount.prefix) ? `${mount.path}/${key.slice(mount.prefix.length)}` : null)
        return { bucket, folder: prefix, folders: page.folders, files: page.files.map((file) => ({ ...file, path: seen(file.key) })), next_cursor: page.next }
      } catch {
        return `The files of ${bucket} could not be listed. The node that holds it did not answer.`
      }
    },
    summary,
    scope: () => JSON.stringify([notebook.scope.value, notebook.generation.value, session.jobId.value]),
    addCell: (kind, source, after) => {
      const refused = writeRefusal()
      if (refused) return refused
      if (!notebook.meta.value) return 'The notebook is still loading.'
      const invalid = validType(kind)
      if (invalid) return invalid
      const index = after === undefined ? undefined : notebook.cells.value.findIndex((cell) => cell.id === after)
      if (index === -1) return `There is no cell ${quoted(after ?? '')} in this notebook.`
      const cell = notebook.addCell(kind === 'pipeline' ? 'raw' : kind === 'bash' ? 'code' : kind, index === undefined ? undefined : index + 1, kind === 'bash' ? `%%bash\n${source.replace(/^%%bash\r?\n?/, '')}` : source, kind === 'pipeline' ? { kind: 'pipeline' } : undefined)
      notebook.selectCell(cell.id)
      return null
    },
    removeCell: (id) => { const error = editable(id); if (error) return error; notebook.removeCell(id); return null },
    moveCell: (id, offset) => {
      const error = editable(id)
      if (error) return error
      const index = notebook.cells.value.findIndex((cell) => cell.id === id) + offset
      if (!Number.isInteger(offset) || index < 0 || index >= notebook.cells.value.length) return 'The move would leave the notebook.'
      notebook.moveCell(id, offset)
      return null
    },
    setCellType: (id, kind) => {
      const error = editable(id) ?? validType(kind)
      if (error) return error
      const cell = notebook.cellById(id)!
      if (kind === 'pipeline' && cell.source.trim() && cellType(cell) !== 'pipeline') return 'Only an empty cell can become a Pipeline cell.'
      notebook.setCellType(id, kind)
      return null
    },
    save: async () => writeRefusal() ?? (await notebook.save() ? (notebook.dirty.value ? 'Saved the earlier snapshot; newer edits still need saving.' : null) : notebook.saveError.value ?? 'The notebook could not be saved.'),
    capture: async () => {
      const refused = writeRefusal()
      if (refused) throw new Error(refused)
      return notebook.capture()
    },
    startKernel,
    stopKernel: async () => {
      const refused = writeRefusal()
      if (refused) return refused
      if (!session.running.value) return 'No session is running.'
      await session.end()
      return session.error.value ?? null
    },
    setKernel: (patch) => {
      const refused = writeRefusal()
      if (refused) return refused
      const meta = notebook.meta.value
      if (!meta) return 'The notebook is still loading.'
      if (!Object.values(patch).some((value) => value !== undefined)) return null
      const runtime = patch.runtime ?? meta.runtime
      if (!sessionRuntimeById(runtime)) return `Unknown runtime. Choose ${SESSION_RUNTIMES.map((entry) => entry.id).join(', ')}.`
      if (patch.cpu_cores !== undefined && (!Number.isInteger(patch.cpu_cores) || patch.cpu_cores < 1 || patch.cpu_cores > 4_294_967_295)) return 'CPU cores must be a positive whole number.'
      if (patch.ram_gb !== undefined && (!Number.isFinite(patch.ram_gb) || Math.floor(patch.ram_gb * 1_000_000_000) < 1 || patch.ram_gb > 9_223_372_036)) return 'RAM must be positive and within the supported range.'
      const kind = patch.dependency_kind ?? declaredKind({ ...meta, runtime })
      if (patch.dependency_kind !== undefined && patch.dependencies === undefined) return 'Provide the dependency file text with its kind.'
      if (patch.dependencies !== undefined && (runtime === 'deno-notebook' ? kind !== 'deno' : kind !== 'requirements' && kind !== 'conda')) return 'The dependency kind does not match this runtime.'
      if (patch.runtime !== undefined && patch.dependencies === undefined && meta.dependencies?.text.trim() && (runtime === 'deno-notebook') !== (meta.dependencies.kind === 'deno')) return 'Replace the dependency list when changing between Python and Deno.'
      notebook.patchMeta({
        ...(patch.runtime !== undefined ? { runtime } : {}),
        ...(patch.dependencies !== undefined && kind ? { dependencies: { kind, text: patch.dependencies } } : {}),
        ...(patch.cpu_cores !== undefined || patch.ram_gb !== undefined ? { resources: { ...meta.resources, ...(patch.cpu_cores !== undefined ? { cpu_cores: patch.cpu_cores } : {}), ...(patch.ram_gb !== undefined ? { ram_bytes: Math.floor(patch.ram_gb * 1_000_000_000) } : {}) } } : {}),
      })
      return null
    },
    editCell: (cellId, source) => {
      const error = editable(cellId)
      if (error) return error
      if (notebook.cellById(cellId)!.source.length > SOURCE_CAP) return 'This cell is too long to replace through the assistant; edit it in the notebook.'
      notebook.setSource(cellId, source)
      return null
    },
    runCell: async (cellId) => {
      const refused = writeRefusal()
      if (refused) return refused
      const cell = notebook.cellById(cellId)
      if (!cell) return `There is no cell ${quoted(cellId)} in this notebook.`
      if (cell.cell_type !== 'code') return 'Only a code cell runs in the session.'
      if (!session.live.value) return 'The session is not running; start it first.'
      return (await session.runCell(cellId, cell.source)) ? null : (session.error.value ?? 'The cell was refused.')
    },
    readOutputs: (cellId) => {
      const cell = notebook.cellById(cellId)
      if (!cell) return `There is no cell ${quoted(cellId)} in this notebook.`
      return {
        cell_id: cellId,
        outputs: cell.outputs.map((output) => ({
          type: output.output_type,
          ...clipOutput(outputText(output)),
        })),
      }
    },
  }
}
