// The new applet as the assistant reads it (read_applet_draft), made from the builder's state alone,
// and the tool input of set_applet_name as the builder's change takes it.
import type { AppletDraftView } from '@/lib/assistant/appletTools'
import { appFiles, NEW_DATASET, NEW_DATASET_WORDS, partDone, partHead, partWords, PARTS, placesOf, type BuilderState, type NameInput, type PartNames } from './steps'
import { COLUMN_WORDS, type FileTable } from './table'
import { contentBytes } from './web'

export interface DraftFacts {
  table: FileTable | null
  reading: 'none' | 'reading' | 'ready' | 'failed'
  problem: string | null
  names: PartNames
  /** The node the applet goes to, by its own id; null while none is chosen and several host. */
  host: { peer: string; name: string } | null
  undoable: number
  /** What stops a save now, such as files too large for one save. */
  problems: string[]
}

export function draftView(state: BuilderState, facts: DraftFacts): AppletDraftView {
  const { spec } = state
  const { table } = facts
  const file = spec.source?.type === 'file' && spec.kind !== 'form' ? spec.source : null
  const done = (index: number) => partDone(state, index, table) && (index < 3 || Boolean(facts.host))
  const next = PARTS.findIndex((_, index) => !done(index))
  return {
    group: facts.names.group,
    parts: PARTS.map((part, index) => ({ part: part.key, title: partHead(index, spec.kind), done: done(index), line: partWords(state, index, facts.names) })),
    kind: spec.kind,
    app_files: spec.kind === 'app' ? Object.entries(appFiles(state)).map(([path, content]) => ({ path, bytes: contentBytes(content) })) : [],
    app_starter: spec.kind === 'app' && !state.files,
    file: file ? { bucket: file.bucket, key: file.key, state: facts.reading === 'none' ? 'reading' : facts.reading, problem: facts.problem } : null,
    columns: table && file ? table.columns.map((column) => ({ name: column.name, kind: COLUMN_WORDS[column.kind], values: column.distinct })) : [],
    rows: table && file ? table.rows.length : null,
    first_rows: table && file ? table.rows.slice(0, 5) : [],
    chart: spec.kind === 'chart' && spec.chart ? { ...spec.chart, split: spec.chart.split ?? null } : null,
    shown_columns: spec.kind === 'table' ? spec.columns : [],
    filters: spec.filters,
    form: spec.kind === 'form' && spec.form
      ? { bucket: spec.form.bucket, folder: spec.form.prefix, starts: spec.form.automation ? { workflow_id: spec.form.automation, name: facts.names.workflow(spec.form.automation) } : null, fields: spec.form.fields, files: spec.form.files }
      : null,
    access: spec.access,
    name: state.name,
    address: placesOf(state, facts.names).Address ?? '',
    dataset: state.dataset ? { dataset_id: state.dataset, name: state.dataset === NEW_DATASET ? NEW_DATASET_WORDS : facts.names.dataset(state.dataset) } : null,
    node: facts.host ? { node_id: facts.host.peer, name: facts.host.name } : null,
    next_part: next < 0 ? null : PARTS[next]!.key,
    undoable: facts.undoable,
    problems: facts.problems,
  }
}

/** set_applet_name names the Dataset and node by their ids; the builder's change takes them plain. */
export function nameInput(input: Record<string, unknown>): NameInput {
  const out: Record<string, unknown> = { name: input.name, slug: input.slug, dataset: input.dataset_id, node: input.node_id }
  return Object.fromEntries(Object.entries(out).filter(([, value]) => value !== undefined)) as NameInput
}
