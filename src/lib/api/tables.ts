// ── Table buckets, their Iceberg catalog and SQL over bucket files ──────────
// Verified against aruna frontends/api/src/routes/storage/tables.rs, query.rs, table_jobs.rs and
// routes/iceberg (3.0.0-alpha.220). Every call goes to the node that holds the bucket: the
// client passed in is that node's, and the catalog lives beside its REST base under /iceberg/v1.
import { ApiError, apiRequest, type ApiClientOptions, type ApiRequestOptions } from './client'

/** An ordinary bucket holds files; a table bucket holds Iceberg tables that change through the catalog. */
export type BucketKind = 'table' | 'ordinary'

export interface TableBucketView {
  name: string
  group_id: string
  created_at_ms: number
  created_by: string
}

export interface TableBucketPage {
  buckets: TableBucketView[]
  /** Present while more buckets may follow. */
  next_cursor?: string | null
}

/** One column as a query worker reports it, such as `Int64` or `Utf8`. */
export interface QueryColumn {
  name: string
  data_type: string
  nullable: boolean
}

export type SqlRow = Record<string, unknown>

/** Inline rows: at most `inline_max_bytes` encoded bytes, `truncated` when the answer was longer. */
export interface SqlRows {
  columns: QueryColumn[]
  rows: SqlRow[]
  row_count: number
  truncated: boolean
}

/** A result stored as one new object in an ordinary bucket. */
export interface SqlStored {
  query_id: string
  bucket: string
  key: string
  row_count: number
  bytes: number
  expires_at_ms?: number | null
}

export type SourceFormat = 'parquet' | 'arrow_ipc' | 'csv' | 'tsv' | 'json_lines'

/** What a SQL table name stands for: one file, every file below a prefix, or an Iceberg table. */
export type TableSource =
  | { key: string; version_id?: string | null }
  | { prefix: string; format: SourceFormat }
  | { table: string; snapshot_id?: string | null; release?: string | null }

export type StoredFormat = 'parquet' | 'csv' | 'arrow_ipc'

export interface SqlOutput {
  bucket: string
  key?: string | null
  format: StoredFormat
  /** Absent keeps the default lifetime; null keeps the result. */
  expires_in_seconds?: number | null
}

export interface SqlRequest {
  sql: string
  tables: Record<string, TableSource>
  inline_max_bytes?: number
  strict_inline?: boolean
  output?: SqlOutput
}

export interface JobResources {
  cpu_cores?: number
  ram_bytes?: number
  max_walltime_ms?: number
}

export interface SqlJobRequest {
  bucket: string
  sql: string
  tables: Record<string, TableSource>
  output_bucket: string
  output_prefix?: string
  resources?: JobResources
}

/** An admitted query job; its files land below `output_prefix` in `output_bucket`. */
export interface QueryJobAccepted {
  job_id: string
  state: string
  output_bucket: string
  output_prefix: string
}

export interface TableInspectReport extends SqlRows {
  metadata_location: string
  /** Kept as text: Iceberg snapshot ids are 64-bit. */
  snapshot_id: string | null
}

export interface TableReleaseResponse {
  key: string
  version_id: string
  files: number
  replayed: boolean
  metadata_location: string
  snapshot_id: string | null
}

export interface TableCollectReport {
  expired_snapshots: number
  purged: number
  pinned: number
  retained: number
}

export interface TableIngestRequest {
  source_bucket: string
  source: TableSource
  sort_by?: string[]
  lookup?: string[]
  target_bytes?: number
  workspace: string
}

export interface TableCompactRequest {
  target_bytes?: number
  workspace: string
}

export interface RowGroupStats {
  rows: number
  bytes: number
  columns: { column: string; null_count?: number | null; min?: string | null; max?: string | null }[]
}

export interface InspectReport {
  format: string
  compression: string
  columns: QueryColumn[]
  row_count?: number | null
  row_groups: RowGroupStats[]
  rows: SqlRow[]
}

export interface IcebergSnapshot {
  'snapshot-id': string
  'parent-snapshot-id'?: string | null
  'timestamp-ms': number
  summary?: Record<string, string>
}

export interface IcebergField {
  id: number
  name: string
  required: boolean
  type: unknown
  doc?: string
}

/** The parts of Iceberg table metadata the portal reads; ids are kept as text. */
export interface IcebergMetadata {
  'format-version': number
  'table-uuid': string
  location: string
  'last-updated-ms'?: number
  'current-snapshot-id'?: string | null
  'current-schema-id'?: number
  schemas?: { 'schema-id': number; fields: IcebergField[] }[]
  snapshots?: IcebergSnapshot[]
  refs?: Record<string, { 'snapshot-id': string; type: 'branch' | 'tag' }>
  properties?: Record<string, string>
}

export interface LoadedTable {
  metadataLocation: string
  metadata: IcebergMetadata
}

// The server answers with the whole result before its header, so it ends a query at its own
// 120 second REST limit; the portal waits a little longer than that.
const QUERY_TIMEOUT_MS = 125_000
const ID_KEYS = ['snapshot_id', 'snapshot-id', 'parent-snapshot-id', 'current-snapshot-id']

/**
 * `JSON.parse` that keeps every integer of 16 or more digits as its exact text, so 64-bit
 * snapshot ids and large Int64 cells are never rounded. Strings are copied as they are.
 */
export function parseExact(text: string): unknown {
  let out = ''
  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (char === '"') {
      let end = index + 1
      while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1
      out += text.slice(index, end + 1)
      index = end + 1
      continue
    }
    const number = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(index, index + 40))
    if (number && /[\d-]/.test(char)) {
      const token = number[0]
      out += !number[1] && !number[2] && token.replace('-', '').length >= 16 ? `"${token}"` : token
      index += token.length
      continue
    }
    out += char
    index += 1
  }
  return JSON.parse(out)
}

/** A body with every snapshot id sent as a bare number again, exactly as it was read. */
export function stringifyExact(body: unknown): string {
  return JSON.stringify(body).replace(/"(snapshot_id)":"(-?\d+)"/g, '"$1":$2')
}

/** Snapshot ids read as numbers (small ones) or text (large ones) become text. */
function idsAsText<T>(value: T): T {
  if (Array.isArray(value)) return value.map(idsAsText) as T
  if (!value || typeof value !== 'object') return value
  const entries = Object.entries(value).map(([key, entry]) => [
    key,
    ID_KEYS.includes(key) && typeof entry === 'number' ? String(entry) : key === 'rows' ? entry : idsAsText(entry),
  ])
  return Object.fromEntries(entries) as T
}

const exact = (body: string) => idsAsText(parseExact(body))
const bucketPath = (bucket: string) => `/data/buckets/${encodeURIComponent(bucket)}`
const tablePath = (bucket: string, namespace: string, table: string, action: string) =>
  `${bucketPath(bucket)}/tables/${encodeURIComponent(namespace)}/${encodeURIComponent(table)}/${action}`

export function listTableBuckets(groupId: string, cursor: string | null, client: ApiClientOptions, signal?: AbortSignal): Promise<TableBucketPage> {
  const query = cursor ? { cursor } : {}
  return apiRequest(`/data/groups/${encodeURIComponent(groupId)}/table-buckets`, { query, signal }, client)
}

/** Creates a table bucket on the client's node; 409 when a bucket of the name exists. */
export function createTableBucket(groupId: string, name: string, client: ApiClientOptions): Promise<TableBucketView> {
  const body = JSON.stringify({ name })
  return apiRequest(`/data/groups/${encodeURIComponent(groupId)}/table-buckets`, { method: 'POST', body }, client)
}

/** The catalog base of the node a REST client talks to: `/iceberg/v1` beside its `/api/v1`. */
export function catalogBase(client: ApiClientOptions): string {
  const base = (client.baseUrl || '/api/v1').replace(/\/$/, '')
  if (/\/api\/v1$/.test(base)) return base.replace(/\/api\/v1$/, '/iceberg/v1')
  return new URL('/iceberg/v1', new URL(base, window.location.origin)).href
}

// The catalog answers `{ error: { message, type, code } }`; its message is what the reader needs.
async function catalogRequest<T>(path: string, options: ApiRequestOptions, client: ApiClientOptions): Promise<T> {
  try {
    return await apiRequest<T>(path, { ...options, parse: exact }, { ...client, baseUrl: catalogBase(client) })
  } catch (error) {
    const inner = error instanceof ApiError ? (error.details?.error as Record<string, unknown> | undefined) : undefined
    if (!(error instanceof ApiError) || typeof inner?.message !== 'string') throw error
    const kind = typeof inner.type === 'string' ? inner.type : error.code
    throw new ApiError(error.status, inner.message, kind, error.details, error.retryAfter, error.headers)
  }
}

/** The namespaces of a table bucket; the bucket is the catalog's warehouse and prefix. */
export async function listNamespaces(bucket: string, client: ApiClientOptions, signal?: AbortSignal): Promise<string[]> {
  const answer = await catalogRequest<{ namespaces?: string[][] }>(`/${encodeURIComponent(bucket)}/namespaces`, { signal }, client)
  return (answer.namespaces ?? []).map((parts) => parts.join('.'))
}

export async function listTables(bucket: string, namespace: string, client: ApiClientOptions, signal?: AbortSignal): Promise<string[]> {
  const path = `/${encodeURIComponent(bucket)}/namespaces/${encodeURIComponent(namespace)}/tables`
  const answer = await catalogRequest<{ identifiers?: { name: string }[] }>(path, { signal }, client)
  return (answer.identifiers ?? []).map((identifier) => identifier.name)
}

/** The table's current metadata: schemas, snapshots with their summaries, and refs. */
export async function loadTable(bucket: string, namespace: string, table: string, client: ApiClientOptions, signal?: AbortSignal): Promise<LoadedTable> {
  const path = `/${encodeURIComponent(bucket)}/namespaces/${encodeURIComponent(namespace)}/tables/${encodeURIComponent(table)}`
  const answer = await catalogRequest<{ 'metadata-location': string; metadata: IcebergMetadata }>(path, { signal }, client)
  return { metadataLocation: answer['metadata-location'], metadata: answer.metadata }
}

/** Columns and first rows of the current snapshot, or of `snapshotId` or a release, never both. */
export function inspectTable(
  bucket: string,
  namespace: string,
  table: string,
  query: { rows?: number; snapshotId?: string | null; release?: string | null },
  client: ApiClientOptions,
  signal?: AbortSignal,
): Promise<TableInspectReport> {
  const params = { rows: query.rows, snapshot_id: query.snapshotId, release: query.release }
  const options = { query: params, signal, parse: exact, timeoutMs: QUERY_TIMEOUT_MS }
  return apiRequest(tablePath(bucket, namespace, table, 'inspect'), options, client)
}

/** Publishes a release that pins the current snapshot; an unchanged release answers `replayed`. */
export function releaseTable(bucket: string, namespace: string, table: string, label: string, client: ApiClientOptions): Promise<TableReleaseResponse> {
  const body = JSON.stringify({ label })
  return apiRequest(tablePath(bucket, namespace, table, 'releases'), { method: 'POST', body, parse: exact }, client)
}

export function collectTable(
  bucket: string,
  namespace: string,
  table: string,
  body: { grace_hours?: number; expire_after_hours?: number },
  client: ApiClientOptions,
): Promise<TableCollectReport> {
  return apiRequest(tablePath(bucket, namespace, table, 'collect'), { method: 'POST', body: JSON.stringify(body) }, client)
}

export function ingestTable(bucket: string, namespace: string, table: string, body: TableIngestRequest, client: ApiClientOptions): Promise<QueryJobAccepted> {
  return apiRequest(tablePath(bucket, namespace, table, 'ingest'), { method: 'POST', body: stringifyExact(body) }, client)
}

export function compactTable(bucket: string, namespace: string, table: string, body: TableCompactRequest, client: ApiClientOptions): Promise<QueryJobAccepted> {
  return apiRequest(tablePath(bucket, namespace, table, 'compact'), { method: 'POST', body: JSON.stringify(body) }, client)
}

/** Schema, statistics and sample rows of one Parquet, Arrow IPC, CSV, TSV or JSON Lines file. */
export function inspectObject(
  bucket: string,
  query: { key: string; offset?: number; rows?: number; versionId?: string | null },
  client: ApiClientOptions,
  signal?: AbortSignal,
): Promise<InspectReport> {
  const params = { key: query.key, offset: query.offset, rows: query.rows, version_id: query.versionId }
  return apiRequest(`${bucketPath(bucket)}/objects/inspect`, { query: params, signal, parse: exact, timeoutMs: QUERY_TIMEOUT_MS }, client)
}

/** Runs one read-only statement; inline rows, or the stored result when `output` is set. */
export function runSql(bucket: string, body: SqlRequest, client: ApiClientOptions, signal?: AbortSignal): Promise<SqlRows | SqlStored> {
  const options = { method: 'POST', body: stringifyExact(body), signal, parse: exact, timeoutMs: QUERY_TIMEOUT_MS }
  return apiRequest(`${bucketPath(bucket)}/sql`, options, client)
}

export function isStored(answer: SqlRows | SqlStored): answer is SqlStored {
  return typeof (answer as SqlStored).query_id === 'string'
}

/** Admits a SQL job on the client's node, which must hold `bucket` and `output_bucket`. */
export function submitSqlJob(body: SqlJobRequest, client: ApiClientOptions): Promise<QueryJobAccepted> {
  return apiRequest('/data/sql/jobs', { method: 'POST', body: stringifyExact(body) }, client)
}

const EXTENSIONS: Record<string, SourceFormat> = {
  parquet: 'parquet', arrow: 'arrow_ipc', arrows: 'arrow_ipc', ipc: 'arrow_ipc', feather: 'arrow_ipc',
  csv: 'csv', tsv: 'tsv', tab: 'tsv', jsonl: 'json_lines', ndjson: 'json_lines',
}

/** The format the node reads from a key's extensions, as `FileFormat::of_key` does; else null. */
export function tabularFormat(key: string): SourceFormat | null {
  const lower = key.toLowerCase()
  const wrapped = /\.(gz|zst)$/.test(lower)
  const rest = lower.replace(/\.(gz|zst)$/, '')
  const dot = rest.lastIndexOf('.')
  const format = dot >= 0 ? EXTENSIONS[rest.slice(dot + 1)] ?? null : null
  // Parquet and Arrow IPC compress inside the file, so a wrapped one is refused.
  return format && wrapped && (format === 'parquet' || format === 'arrow_ipc') ? null : format
}
