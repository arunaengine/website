// The tables of the example table buckets: rows, snapshots and releases, and files read as rows.
import type { IcebergMetadata, SourceFormat, TableSource } from '../../src/lib/api/tables'
import { tabularFormat } from '../../src/lib/api/tables'
import { createRandom, hashParts } from '../random'
import { refuse } from '../router'
import type { SimState } from '../state'
import type { Bucket } from '../world'
import { runSelect, type Cell, type Column, type Relation } from './sql'

const DAY_MS = 86_400_000
const ICEBERG_TYPES: Record<Column['type'], string> = { Int64: 'long', Float64: 'double', Utf8: 'string', Boolean: 'boolean', Date32: 'date' }

export interface Snapshot {
  id: string
  atMs: number
  operation: 'append' | 'replace'
  added: number
  /** How many of the table's rows the snapshot holds; rows are only ever added at the end. */
  rows: number
}

export interface SimTable {
  uuid: string
  relation: Relation
  snapshots: Snapshot[]
  /** Release label and the snapshot it pins. */
  releases: Map<string, string>
}

/** Namespaces of every table bucket, each with its tables by name. */
type TableArea = Map<string, Map<string, Map<string, SimTable>>>

export function namespacesOf(state: SimState, bucket: Bucket): Map<string, Map<string, SimTable>> {
  const area = state.area<TableArea>('tables', () => new Map())
  if (!area.has(bucket.name)) area.set(bucket.name, bucket.createdAtMs < state.world.epochMs ? seedNamespaces(state, bucket) : new Map())
  return area.get(bucket.name)!
}

export function findTable(state: SimState, bucket: Bucket, namespace: string, name: string): SimTable {
  return namespacesOf(state, bucket).get(namespace)?.get(name) ?? refuse(404, 'Not found')
}

export function newTable(state: SimState, relation: Relation, atMs = state.now()): SimTable {
  const table: SimTable = { uuid: uuidOf(state.nextId('table')), relation: { columns: relation.columns, rows: [] }, snapshots: [], releases: new Map() }
  append(state, table, relation.rows, atMs)
  return table
}

export function append(state: SimState, table: SimTable, rows: Relation['rows'], atMs = state.now()) {
  table.relation.rows.push(...rows)
  table.snapshots.push({ id: snapshotId(state, table), atMs, operation: 'append', added: rows.length, rows: table.relation.rows.length })
  state.changed()
}

export function rewrite(state: SimState, table: SimTable) {
  table.snapshots.push({ id: snapshotId(state, table), atMs: state.now(), operation: 'replace', added: 0, rows: table.relation.rows.length })
  state.changed()
}

function snapshotId(state: SimState, table: SimTable): string {
  return `${4_000_000_000_000_000_000n + BigInt(hashParts(state.seed, table.uuid, table.snapshots.length)) * 1_000_003n}`
}

function uuidOf(text: string): string {
  const hex = [0, 1, 2, 3].map((part) => hashParts(text, part).toString(16).padStart(8, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`
}

/** The snapshot asked for by id or by release label, else the newest. */
export function snapshotOf(table: SimTable, id?: string | null, release?: string | null): Snapshot {
  const wanted = release ? table.releases.get(release) ?? refuse(404, 'That release does not exist.') : id
  if (!wanted) return table.snapshots.at(-1)!
  return table.snapshots.find((entry) => entry.id === wanted) ?? refuse(404, 'That snapshot does not exist.')
}

export function rowsAt(table: SimTable, snapshot: Snapshot): Relation {
  return { columns: table.relation.columns, rows: table.relation.rows.slice(0, snapshot.rows) }
}

export function metadataLocation(bucket: string, namespace: string, name: string, table: SimTable): string {
  return `s3://${bucket}/${namespace}/${name}/metadata/${String(table.snapshots.length).padStart(5, '0')}-${table.uuid}.metadata.json`
}

/** The table's Iceberg metadata as the catalog answers it; snapshot ids stay text until they are sent. */
export function metadataOf(bucket: string, namespace: string, name: string, table: SimTable): IcebergMetadata {
  const last = table.snapshots.at(-1)!
  return {
    'format-version': 2,
    'table-uuid': table.uuid,
    location: `s3://${bucket}/${namespace}/${name}`,
    'last-updated-ms': last.atMs,
    'current-snapshot-id': last.id,
    'current-schema-id': 0,
    schemas: [{ 'schema-id': 0, fields: table.relation.columns.map((column, index) => ({ id: index + 1, name: column.name, required: index === 0, type: ICEBERG_TYPES[column.type] })) }],
    snapshots: table.snapshots.map((entry, index) => ({
      'snapshot-id': entry.id,
      'parent-snapshot-id': table.snapshots[index - 1]?.id ?? null,
      'timestamp-ms': entry.atMs,
      summary: { operation: entry.operation, 'added-records': String(entry.added), 'total-records': String(entry.rows), 'total-data-files': String(index + 1), 'total-files-size': String(entry.rows * 46) },
    })),
    refs: { main: { 'snapshot-id': last.id, type: 'branch' }, ...Object.fromEntries([...table.releases].map(([label, id]) => [label, { 'snapshot-id': id, type: 'tag' as const }])) },
    properties: { 'write.format.default': 'parquet' },
  }
}

/** Reads text rows: the first line names the columns, each type is what every value fits. */
export function parseRows(text: string, format: SourceFormat): Relation {
  if (format === 'json_lines') {
    const rows = text.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line) as Record<string, Cell>)
    return typed([...new Set(rows.flatMap((row) => Object.keys(row)))], rows)
  }
  if (format !== 'csv' && format !== 'tsv') refuse(400, `The simulated node reads CSV, TSV and JSON Lines files, not ${format}.`)
  const lines = text.split(/\r?\n/).filter((line) => line && !line.startsWith('#'))
  const cells = (line: string) => line.split(format === 'csv' ? ',' : '\t').map((cell) => cell.replace(/^"(.*)"$/, '$1'))
  const names = cells(lines[0] ?? '')
  // A generated file is cut at its exact size, so its last line may miss cells.
  const full = lines.slice(1).map(cells).filter((line) => line.length === names.length)
  return typed(names, full.map((line) => Object.fromEntries(names.map((name, index) => [name, line[index] === '' ? null : line[index]!]))))
}

function typed(names: string[], rows: Relation['rows']): Relation {
  const columns = names.map((name): Column => {
    const values = rows.map((row) => row[name]).filter((value) => value !== null && value !== undefined).map(String)
    if (values.length && values.every((value) => /^-?\d{1,15}$/.test(value))) return { name, type: 'Int64' }
    if (values.length && values.every((value) => /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(value))) return { name, type: 'Float64' }
    if (values.length && values.every((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))) return { name, type: 'Date32' }
    return { name, type: 'Utf8' }
  })
  const numeric = new Set(columns.filter((column) => column.type === 'Int64' || column.type === 'Float64').map((column) => column.name))
  return { columns, rows: rows.map((row) => Object.fromEntries(names.map((name) => [name, row[name] === null || row[name] === undefined ? null : numeric.has(name) ? Number(row[name]) : row[name]!]))) }
}

/** The rows of one stored file; a file the node cannot read as a table is refused. */
export function fileRelation(state: SimState, bucket: Bucket, key: string, versionId?: string | null): { relation: Relation; format: SourceFormat } {
  const version = state.store.head(bucket, key, versionId)
  if (!version || version.deleteMarker) refuse(404, 'Not found')
  const format = tabularFormat(key) ?? refuse(400, 'This file holds no table the node can read.')
  return { format, relation: parseRows(new TextDecoder().decode(state.store.read(version!, 0, version!.size)), format) }
}

/** Runs one statement with its table names resolved to files, prefixes or tables of the bucket. */
export function answerSql(state: SimState, bucket: Bucket, sql: string, sources: Record<string, TableSource>): Relation {
  const tables = Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, relationOf(state, bucket, source)]))
  try {
    return runSelect(sql, tables)
  } catch (error) {
    return refuse(400, error instanceof Error ? error.message : String(error), 'query_failed')
  }
}

function relationOf(state: SimState, bucket: Bucket, source: TableSource): Relation {
  if ('table' in source) {
    const [name, ...namespace] = source.table.split('.').reverse()
    const table = findTable(state, bucket, namespace.reverse().join('.'), name!)
    return rowsAt(table, snapshotOf(table, source.snapshot_id, source.release))
  }
  if ('key' in source) return fileRelation(state, bucket, source.key, source.version_id).relation
  const files = state.store.list(bucket, source.prefix, '', '', 200).objects.filter((entry) => tabularFormat(entry.key) === source.format)
  const relations = files.map((file) => fileRelation(state, bucket, file.key).relation)
  return { columns: relations[0]?.columns ?? refuse(400, 'No file below that prefix holds a table.'), rows: relations.flatMap((entry) => entry.rows) }
}

const SITES = ['Giessen', 'Marburg', 'Rauischholzhausen']

function seedNamespaces(state: SimState, bucket: Bucket): Map<string, Map<string, SimTable>> {
  const random = createRandom(state.seed, 'tables', bucket.name)
  const samples: Relation = {
    columns: [{ name: 'sample_id', type: 'Utf8' }, { name: 'site', type: 'Utf8' }, { name: 'collected', type: 'Date32' }, { name: 'depth_cm', type: 'Int64' }, { name: 'ph', type: 'Float64' }],
    rows: Array.from({ length: 96 }, (_, index) => ({ sample_id: `S${String(index + 1).padStart(3, '0')}`, site: SITES[index % 3]!, collected: `2026-0${(index % 6) + 3}-${String((index % 27) + 1).padStart(2, '0')}`, depth_cm: [5, 15, 30, 60][index % 4]!, ph: Number((5.4 + random.next() * 2.2).toFixed(2)) })),
  }
  const counts: Relation = {
    columns: [{ name: 'gene_id', type: 'Utf8' }, { name: 'sample_id', type: 'Utf8' }, { name: 'reads', type: 'Int64' }, { name: 'tpm', type: 'Float64' }],
    rows: Array.from({ length: 1200 }, (_, index) => ({ gene_id: `GENE${String(Math.floor(index / 8)).padStart(5, '0')}`, sample_id: `S${String((index % 8) + 1).padStart(3, '0')}`, reads: random.int(9000), tpm: Number((random.next() * 420).toFixed(3)) })),
  }
  const at = (days: number) => state.world.epochMs - days * DAY_MS
  const field = newTable(state, { ...samples, rows: samples.rows.slice(0, 64) }, at(40))
  append(state, field, samples.rows.slice(64), at(12))
  field.releases.set('2026-10', field.snapshots[0]!.id)
  return new Map([
    ['field', new Map([['samples', field]])],
    ['expression', new Map([['counts', newTable(state, counts, at(20))]])],
  ])
}
