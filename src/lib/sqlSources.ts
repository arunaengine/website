// The table names a SQL statement may use and what each stands for, as the SQL dialog edits
// them. A key, a folder and a table name are sent exactly as written; a seeded source keeps the
// exact version, snapshot or release it names for as long as its key, folder or table stays.
import { tabularFormat, type SourceFormat, type TableSource } from '@/lib/api/tables'

export type SourceKind = 'table' | 'key' | 'prefix'

/** The formats every file below a folder may be read as, by their names. */
export const SOURCE_FORMATS: { value: SourceFormat; label: string }[] = [
  { value: 'parquet', label: 'Parquet' },
  { value: 'csv', label: 'CSV' },
  { value: 'tsv', label: 'TSV' },
  { value: 'json_lines', label: 'JSON Lines' },
  { value: 'arrow_ipc', label: 'Arrow IPC' },
  { value: 'xlsx', label: 'Excel (.xlsx)' },
]

/** A table name the statement starts with, such as the file or table the query was opened for. */
export interface SqlSeed {
  alias: string
  source: TableSource
}

export interface SourceEntry {
  alias: string
  kind: SourceKind
  value: string
  format: SourceFormat
  /** The seeded source, with its pinned version, snapshot or release. */
  pinned?: TableSource | null
}

export function entryOf(seed: SqlSeed): SourceEntry {
  const source = seed.source
  if ('table' in source) return { alias: seed.alias, kind: 'table', value: source.table, format: 'parquet', pinned: source }
  if ('key' in source) return { alias: seed.alias, kind: 'key', value: source.key, format: 'parquet', pinned: source }
  return { alias: seed.alias, kind: 'prefix', value: source.prefix, format: source.format, pinned: source }
}

/** The seeded source while the entry still names it; null once its kind or location changed. */
export function pinnedOf(entry: SourceEntry): TableSource | null {
  const pinned = entry.pinned
  if (!pinned) return null
  if (entry.kind === 'table' && 'table' in pinned && pinned.table === entry.value) return pinned
  if (entry.kind === 'key' && 'key' in pinned && pinned.key === entry.value) return pinned
  if (entry.kind === 'prefix' && 'prefix' in pinned && pinned.prefix === entry.value && pinned.format === entry.format) return pinned
  return null
}

export function sourceOf(entry: SourceEntry): TableSource {
  const pinned = pinnedOf(entry)
  if (pinned) return pinned
  if (entry.kind === 'table') return { table: entry.value }
  if (entry.kind === 'key') return { key: entry.value }
  return { prefix: entry.value, format: entry.format }
}

/** What the pinned source reads, such as "Version 01J…", or null for the current state. */
export function pinNote(entry: SourceEntry): string | null {
  const pinned = pinnedOf(entry)
  if (pinned && 'version_id' in pinned && pinned.version_id) return `Version ${pinned.version_id}`
  if (pinned && 'snapshot_id' in pinned && pinned.snapshot_id) return `Snapshot ${pinned.snapshot_id}`
  if (pinned && 'release' in pinned && pinned.release) return `Release ${pinned.release}`
  return null
}

/** A name is a plain SQL identifier, used once; the reason the names cannot be sent, or null. */
export function aliasProblem(entries: SourceEntry[]): string | null {
  const names = entries.map((entry) => entry.alias)
  if (names.some((name) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))) return 'Table names are letters, digits and "_", not starting with a digit.'
  return new Set(names).size === names.length ? null : 'Each table name is used once.'
}

/** A key or table needs a name; a folder may be empty, which reads the whole bucket. */
export function located(entry: SourceEntry): boolean {
  return entry.kind === 'prefix' || entry.value !== ''
}

/** A query job reads only Parquet files and Iceberg tables; true when every entry is one. */
export function jobReadable(entries: SourceEntry[]): boolean {
  return entries.every((entry) =>
    entry.kind === 'table' || (entry.kind === 'key' ? tabularFormat(entry.value) === 'parquet' : entry.format === 'parquet'))
}
