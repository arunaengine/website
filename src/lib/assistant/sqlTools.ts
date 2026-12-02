// Tools that act on the SQL query dialog while it is open: read its bucket, tables and statement, change
// the statement or add a table name, and run a read-only preview. Changes ask the approval gate while it
// is on; nothing is stored and no job starts here.
import { jsonSchema, tool, type JSONSchema7, type ToolSet } from 'ai'
import { refused } from './untrusted'
import { denied, type ApprovalGate } from './types'

/** One table name of the statement and what it stands for. */
export interface SqlSourceView {
  alias: string
  /** table: an Iceberg table; key: one file; prefix: every file below a folder. */
  kind: 'table' | 'key' | 'prefix'
  location: string
  format: string | null
}

/** What read_sql_context answers. */
export interface SqlContext {
  bucket: string
  node: string | null
  table_bucket: boolean
  /** The Iceberg tables of a table bucket, as namespace.table. */
  tables: string[]
  sources: SqlSourceView[]
  sql: string
  /** How the answer comes: rows shown, a stored file or a job; the person picks it. */
  answer: 'inline' | 'stored' | 'job'
  problems: string[]
  /** The last answer while the statement is unchanged since it ran; null before a run. */
  last: { columns: Array<{ name: string; type: string }>; rows: number | string; truncated: boolean } | { error: string } | null
}

/** What run_sql_preview answers: the columns and the first rows of the read-only answer. */
export interface SqlPreview {
  columns: Array<{ name: string; type: string }>
  rows: Array<Record<string, unknown>>
  row_count: number | string
  truncated: boolean
}

/** The small API the SQL query dialog lends the assistant while it is open. */
export interface SqlTableBridge {
  summary: () => SqlContext
  setQuery: (sql: string) => string | null
  addSource: (source: { alias: string; kind: string; location?: string; format?: string }) => string | null
  /** Runs the statement inline, read-only; a string says why there are no rows. */
  preview: () => Promise<SqlPreview | string>
}

function schema<INPUT>(properties: Record<string, unknown>, required: string[] = []) {
  return jsonSchema<INPUT>({ type: 'object', properties, required } as JSONSchema7)
}

const STRING = { type: 'string' } as const

export function sqlTools(bridge: SqlTableBridge, gate: ApprovalGate): ToolSet {
  async function write(name: string, toolCallId: string, input: Record<string, unknown>, apply: () => string | null) {
    if (gate.enabled()) {
      const approved = await gate.ask({ id: toolCallId, name, input }, false)
      if (!approved) return denied()
    }
    const refusal = apply()
    return refusal ? { error: refused(refusal) } : bridge.summary()
  }

  return {
    read_sql_context: tool({
      description:
        'Reads the open SQL query dialog: its bucket and node, the Iceberg tables of a table bucket, each table '
        + 'name of the statement with what it stands for (an Iceberg table, one file or every file below a '
        + 'folder), the statement, and the columns or the error of the last run.',
      inputSchema: schema<Record<string, never>>({}),
      execute: () => bridge.summary(),
    }),

    set_sql_query: tool({
      description:
        'Replaces the statement of the open SQL query dialog with one read-only statement (SELECT or WITH) over '
        + 'the table names read_sql_context lists. The person runs it, stores it or changes it.',
      inputSchema: schema<{ sql: string }>({ sql: STRING }, ['sql']),
      execute: (input, { toolCallId }) => write('set_sql_query', toolCallId, input, () => bridge.setQuery(input.sql)),
    }),

    add_sql_source: tool({
      description:
        'Adds a table name to the open SQL query dialog: alias (letters, digits and _), kind table (location '
        + 'namespace.table of a table bucket), key (location one file of the bucket) or prefix (location a '
        + 'folder, format parquet, csv, tsv, json_lines, arrow_ipc or xlsx).',
      inputSchema: schema<{ alias: string; kind: string; location?: string; format?: string }>(
        { alias: STRING, kind: { type: 'string', enum: ['table', 'key', 'prefix'] }, location: STRING, format: STRING },
        ['alias', 'kind'],
      ),
      execute: (input, { toolCallId }) => write('add_sql_source', toolCallId, input, () => bridge.addSource(input)),
    }),

    run_sql_preview: tool({
      description:
        'Runs the statement of the open SQL query dialog once, read-only, on the node that holds the bucket, and '
        + 'answers its columns, the row count and the first rows; the person sees the same answer in the dialog. '
        + 'A statement that fails answers its error.',
      inputSchema: schema<Record<string, never>>({}),
      execute: async () => {
        const answer = await bridge.preview()
        return typeof answer === 'string' ? { error: refused(answer) } : answer
      },
    }),
  }
}
