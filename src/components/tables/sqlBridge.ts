// The SQL query dialog's side of the assistant: what it reads of the dialog and how a change reaches
// its form. The dialog hands in its own state; a preview runs the statement as the Run button does.
import type { Ref } from 'vue'
import type { TableRef } from '@/composables/useTableExplorer'
import type { SourceFormat, SqlRows } from '@/lib/api/tables'
import type { SqlContext, SqlPreview, SqlTableBridge } from '@/lib/assistant/sqlTools'
import { SOURCE_FORMATS, type SourceEntry } from '@/lib/sqlSources'

export interface SqlDialogState {
  bucket: () => string
  node: () => string | null
  tableBucket: () => boolean
  tables: () => TableRef[]
  entries: Ref<SourceEntry[]>
  sql: Ref<string>
  mode: Readonly<Ref<'inline' | 'stored' | 'job'>>
  problems: () => string[]
  /** The rows or the error of the last run while the form still says what was sent. */
  last: () => SqlRows | { error: string } | null
  /** Runs the statement inline as it stands; a string says why there are no rows. */
  run: () => Promise<SqlRows | string>
}

/** The longest statement the assistant writes into the form. */
const MAX_SQL = 100_000
const PREVIEW_ROWS = 20
const MAX_CELL = 200

const columnsOf = (rows: SqlRows) => rows.columns.map((column) => ({ name: column.name, type: column.data_type }))
const cell = (value: unknown) => (typeof value === 'string' && value.length > MAX_CELL ? `${value.slice(0, MAX_CELL)}...` : value)

export function sqlBridge(state: SqlDialogState): SqlTableBridge {
  function summary(): SqlContext {
    const last = state.last()
    return {
      bucket: state.bucket(),
      node: state.node(),
      table_bucket: state.tableBucket(),
      tables: state.tables().map((table) => `${table.namespace}.${table.table}`),
      sources: state.entries.value.map((entry) => ({ alias: entry.alias, kind: entry.kind, location: entry.value, format: entry.kind === 'prefix' ? entry.format : null })),
      sql: state.sql.value,
      answer: state.mode.value,
      problems: state.problems(),
      last: !last ? null : 'error' in last ? last : { columns: columnsOf(last), rows: last.row_count, truncated: last.truncated },
    }
  }

  return {
    summary,
    setQuery: (sql) => {
      const text = sql.trim()
      if (!text) return 'Give the statement.'
      if (text.length > MAX_SQL) return `A statement has at most ${MAX_SQL} characters.`
      if (!/^(select|with)\b/i.test(text.replace(/^(\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/, ''))) return 'Only a read-only statement that starts with SELECT or WITH.'
      state.sql.value = text
      return null
    },
    addSource: (source) => {
      const alias = source.alias.trim()
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) return 'A table name has letters, digits and "_", not starting with a digit.'
      if (state.entries.value.some((entry) => entry.alias === alias)) return `The table name ${alias} is used already.`
      const kind = source.kind
      if (kind !== 'table' && kind !== 'key' && kind !== 'prefix') return 'kind is table, key or prefix.'
      if (kind === 'table' && !state.tableBucket()) return 'This bucket holds no Iceberg tables; use key or prefix.'
      const location = (source.location ?? '').trim().replace(/^\/+/, '')
      if (kind === 'table' && !state.tables().some((table) => `${table.namespace}.${table.table}` === location)) return `There is no table ${location} in this bucket. Use a table of read_sql_context.`
      if (kind === 'key' && (!location || location.endsWith('/'))) return 'A key names one file of the bucket.'
      const format = (source.format ?? 'parquet') as SourceFormat
      if (kind === 'prefix' && !SOURCE_FORMATS.some((entry) => entry.value === format)) return `format is one of ${SOURCE_FORMATS.map((entry) => entry.value).join(', ')}.`
      state.entries.value = [...state.entries.value, { alias, kind, value: location, format }]
      return null
    },
    preview: async (): Promise<SqlPreview | string> => {
      const answer = await state.run()
      if (typeof answer === 'string') return answer
      return {
        columns: columnsOf(answer),
        rows: answer.rows.slice(0, PREVIEW_ROWS).map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, cell(value)]))),
        row_count: answer.row_count,
        truncated: answer.truncated || answer.rows.length > PREVIEW_ROWS,
      }
    },
  }
}
