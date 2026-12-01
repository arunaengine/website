// ── Table buckets, their Iceberg catalog and SQL over bucket files ──────────
// Verified against aruna frontends/api/src/routes/storage/tables.rs, query.rs, table_jobs.rs and
// routes/iceberg (3.0.0-alpha.220). Every call goes to the node that holds the bucket: the
// client passed in is that node's, and the catalog lives beside its REST base under /iceberg/v1.
import { ApiError, apiRequest, apiUrl, type ApiClientOptions, type ApiRequestOptions } from './client'
import { fetchWithRetry } from '../fetch'
import { dispositionName } from '../rocrateArchive'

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

/** A count the node sends as a JSON integer; one beyond the safe range is kept as exact text. */
export type ExactInt = number | string

/** Inline rows: at most `inline_max_bytes` encoded bytes, `truncated` when the answer was longer. */
export interface SqlRows {
  columns: QueryColumn[]
  rows: SqlRow[]
  row_count: ExactInt
  truncated: boolean
}

/** A result stored as one new object in an ordinary bucket. */
export interface SqlStored {
  query_id: string
  bucket: string
  key: string
  row_count: ExactInt
  bytes: number
  expires_at_ms?: number | null
}

export type SourceFormat = 'parquet' | 'arrow_ipc' | 'csv' | 'tsv' | 'json_lines' | 'xlsx'

/** How the node encodes an answer it sends back in the response body. */
export type InlineFormat = 'json' | 'arrow_ipc' | 'csv' | 'tsv' | 'parquet' | 'xlsx'

/** The file formats a table is exported as. */
export type ExportFormat = 'csv' | 'tsv' | 'parquet' | 'xlsx' | 'arrow_ipc'

/** What a SQL table name stands for: one file, every file below a prefix, or an Iceberg table. */
export type TableSource =
  | { key: string; version_id?: string | null }
  | { prefix: string; format: SourceFormat }
  | { table: string; snapshot_id?: string | null; release?: string | null }

export type StoredFormat = 'parquet' | 'csv' | 'tsv' | 'arrow_ipc' | 'xlsx'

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
  /** The encoding of inline rows; JSON unless set. */
  format?: InlineFormat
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

/** One column of a file to import, as the node reads it and would store it in Iceberg. */
export interface ImportColumn {
  name: string
  iceberg_type: string
  arrow_type: string
  nullable: boolean
}

export interface ImportPreview {
  format: SourceFormat
  compression: string
  /** The sheets of a workbook; empty for other formats. */
  sheets: string[]
  selected_sheet: string | null
  columns: ImportColumn[]
  row_count: number
  sample_rows: SqlRow[]
}

export type ImportMode = 'create' | 'append' | 'create_or_append'

export interface ImportOptions {
  mode?: ImportMode
  create_namespace?: boolean
  filename?: string
  format?: SourceFormat
  sheet?: string
  has_header?: boolean
  /** Column overrides; with a header-only file they define an empty table. */
  columns?: { name: string; iceberg_type?: string; nullable?: boolean }[]
  sort_by?: string[]
  lookup?: string[]
}

export interface TableImportResponse {
  namespace: string
  table: string
  created_namespace: boolean
  created_table: boolean
  /** Kept as text; null for an empty table. */
  snapshot_id: string | null
  row_count: number
  bytes: number
  columns: ImportColumn[]
  metadata_location: string
}

/** A file the node sent to save, named by its Content-Disposition or the fallback. */
export interface SavedFile {
  blob: Blob
  filename: string
  contentType: string
}

export interface TableCompactRequest {
  target_bytes?: number
  workspace: string
}

export interface RowGroupStats {
  rows: ExactInt
  bytes: number
  columns: { column: string; null_count?: ExactInt | null; min?: string | null; max?: string | null }[]
}

export interface InspectReport {
  format: string
  compression: string
  columns: QueryColumn[]
  row_count?: ExactInt | null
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

// The server ends a query, a maintenance step or a job admission at its own 120 second REST
// limit, and answers a query only once it holds the whole result; the portal waits a bit longer.
const QUERY_TIMEOUT_MS = 125_000
const ID_KEYS = ['snapshot_id', 'snapshot-id', 'parent-snapshot-id', 'current-snapshot-id']

const NUMBER = /-?(?:0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/y
const STRING = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y
const LITERAL = /true|false|null/y

/**
 * `JSON.parse` that keeps every integer outside the safe range as its exact text, so 64-bit
 * snapshot ids and large Int64 cells are never rounded. Anything that is not JSON is refused.
 */
export function parseExact(text: string): unknown {
  let at = 0
  const fail = (): never => {
    throw new SyntaxError(`The answer is no valid JSON at position ${at}.`)
  }
  const space = () => {
    while (at < text.length && ' \t\n\r'.includes(text[at])) at++
  }
  const token = (pattern: RegExp) => {
    pattern.lastIndex = at
    const match = pattern.exec(text)
    if (match) at += match[0].length
    return match
  }
  const value = (): unknown => {
    space()
    const char = text[at]
    if (char === '{' || char === '[') {
      at++
      const list: unknown[] = []
      const object: Record<string, unknown> = {}
      space()
      if (text[at] === (char === '{' ? '}' : ']')) {
        at++
        return char === '{' ? object : list
      }
      for (;;) {
        if (char === '{') {
          space()
          const key = token(STRING) ?? fail()
          space()
          if (text[at++] !== ':') fail()
          // A key such as `__proto__` stays an own property, as `JSON.parse` keeps it.
          Object.defineProperty(object, JSON.parse(key[0]), { value: value(), enumerable: true, writable: true, configurable: true })
        } else list.push(value())
        space()
        const next = text[at++]
        if (next === (char === '{' ? '}' : ']')) return char === '{' ? object : list
        if (next !== ',') fail()
      }
    }
    const string = token(STRING)
    if (string) return JSON.parse(string[0])
    const literal = token(LITERAL)
    if (literal) return JSON.parse(literal[0])
    const number = token(NUMBER) ?? fail()
    const integer = !number[1] && !number[2]
    return integer && !Number.isSafeInteger(Number(number[0])) ? number[0] : Number(number[0])
  }
  const result = value()
  space()
  if (at !== text.length) fail()
  return result
}

const I64 = [-(2n ** 63n), 2n ** 63n - 1n] as const
const isI64 = (text: string) => /^-?(?:0|[1-9]\d*)$/.test(text) && BigInt(text) >= I64[0] && BigInt(text) <= I64[1]

/**
 * A body with every `snapshot_id` that holds a valid 64-bit integer as text sent as a bare
 * number, exactly as it was read. Every other value, also a string that only looks like an id,
 * is sent as `JSON.stringify` sends it.
 */
export function stringifyExact(body: unknown): string {
  const plain = JSON.stringify(body)
  // A marker no part of the body contains, so no other value can be taken for an id.
  let marker = 'aruna-exact-id-'
  while (plain.includes(marker)) marker += 'x'
  const ids: string[] = []
  const walk = (value: unknown, key?: string): unknown => {
    if (key === 'snapshot_id' && typeof value === 'string' && isI64(value)) return `${marker}${ids.push(value) - 1}`
    if (Array.isArray(value)) return value.map((entry) => walk(entry))
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, walk(entry, name)]))
  }
  return JSON.stringify(walk(body)).replace(new RegExp(`"${marker}(\\d+)"`, 'g'), (_, index: string) => ids[Number(index)])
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
  return apiRequest(`/data/groups/${encodeURIComponent(groupId)}/table-buckets`, { method: 'POST', body, timeoutMs: QUERY_TIMEOUT_MS }, client)
}

/**
 * The catalog base of the node a REST client talks to: `/iceberg/v1` beside its `/api/v1`, below
 * the same path prefix. A base without `/api/v1` has the catalog at its origin.
 */
export function catalogBase(client: ApiClientOptions): string {
  const base = client.baseUrl || '/api/v1'
  // Only a path of this origin stays relative; a protocol-relative base names its own host.
  const relative = base.startsWith('/') && !base.startsWith('//')
  const url = new URL(base, window.location.origin)
  const path = url.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '')
  const catalog = /\/api\/v1$/.test(path) ? path.replace(/\/api\/v1$/, '/iceberg/v1') : '/iceberg/v1'
  return relative ? catalog : `${url.origin}${catalog}`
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

/**
 * One bucket's kind, asked of its node's catalog with READ on the bucket alone: a table bucket
 * names a warehouse, and an ordinary one is refused as no table bucket. Any other answer throws.
 */
export async function probeBucketKind(bucket: string, client: ApiClientOptions, signal?: AbortSignal): Promise<BucketKind> {
  let answer: { overrides?: { prefix?: unknown } } | undefined
  try {
    answer = await catalogRequest('/config', { query: { warehouse: bucket }, signal }, client)
  } catch (error) {
    const ordinary = error instanceof ApiError && error.status === 400 && error.code === 'BadRequestException' && error.message === `${bucket} is no table bucket`
    if (ordinary) return 'ordinary'
    throw error
  }
  // Only a configuration that names this bucket as its warehouse proves a table bucket.
  if (answer?.overrides?.prefix !== bucket) throw new Error('The catalog did not name this bucket as its warehouse.')
  return 'table'
}

/** The namespaces of a table bucket; the bucket is the catalog's warehouse and prefix. */
// Every page of a catalog list: the Iceberg REST catalog continues one with `next-page-token`
// passed back as `pageToken`; a catalog that does not page answers once without a token.
async function catalogPages<T>(path: string, client: ApiClientOptions, signal: AbortSignal | undefined, read: (answer: Record<string, unknown>) => T[]): Promise<T[]> {
  const found: T[] = []
  let token: string | undefined
  do {
    const answer = await catalogRequest<Record<string, unknown>>(path, { signal, query: { pageToken: token } }, client)
    found.push(...read(answer ?? {}))
    const next = typeof answer?.['next-page-token'] === 'string' && answer['next-page-token'] ? answer['next-page-token'] : undefined
    if (next && next === token) throw new Error('The catalog answered the same page twice.')
    token = next
  } while (token)
  return found
}

export async function listNamespaces(bucket: string, client: ApiClientOptions, signal?: AbortSignal): Promise<string[]> {
  return catalogPages(`/${encodeURIComponent(bucket)}/namespaces`, client, signal, (answer) => {
    const names = answer.namespaces
    const valid = Array.isArray(names) && names.every((parts) => Array.isArray(parts) && parts.length > 0 && parts.every((part) => typeof part === 'string'))
    if (!valid) throw new Error('The catalog answered without a list of namespaces.')
    return (names as string[][]).map((parts) => parts.join('.'))
  })
}

export async function listTables(bucket: string, namespace: string, client: ApiClientOptions, signal?: AbortSignal): Promise<string[]> {
  const path = `/${encodeURIComponent(bucket)}/namespaces/${encodeURIComponent(namespace)}/tables`
  return catalogPages(path, client, signal, (answer) => {
    const identifiers = answer.identifiers
    const valid = Array.isArray(identifiers) && identifiers.every((entry) => typeof (entry as { name?: unknown })?.name === 'string')
    if (!valid) throw new Error('The catalog answered without a list of tables.')
    return (identifiers as { name: string }[]).map((identifier) => identifier.name)
  })
}

/**
 * Drops a table; the node retires its files, so a release keeps what it pins. With
 * `expectedTableUuid`, a table that was replaced since is refused with 409, not dropped.
 */
export async function dropTable(bucket: string, namespace: string, table: string, client: ApiClientOptions, expectedTableUuid?: string): Promise<void> {
  const path = `/${encodeURIComponent(bucket)}/namespaces/${encodeURIComponent(namespace)}/tables/${encodeURIComponent(table)}`
  await catalogRequest<void>(path, { method: 'DELETE', query: { expectedTableUuid } }, client)
}

/** Drops an empty namespace; the catalog refuses one that holds a table. */
export async function dropNamespace(bucket: string, namespace: string, client: ApiClientOptions): Promise<void> {
  await catalogRequest<void>(`/${encodeURIComponent(bucket)}/namespaces/${encodeURIComponent(namespace)}`, { method: 'DELETE' }, client)
}

/** The table's current metadata: schemas, snapshots with their summaries, and refs. */
export async function loadTable(bucket: string, namespace: string, table: string, client: ApiClientOptions, signal?: AbortSignal): Promise<LoadedTable> {
  const path = `/${encodeURIComponent(bucket)}/namespaces/${encodeURIComponent(namespace)}/tables/${encodeURIComponent(table)}`
  const answer = await catalogRequest<{ 'metadata-location'?: unknown; metadata?: unknown }>(path, { signal }, client)
  const location = answer?.['metadata-location']
  const metadata = answer?.metadata
  if (typeof location !== 'string' || !metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error('The catalog answered without the table metadata.')
  }
  return { metadataLocation: location, metadata: metadata as IcebergMetadata }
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
  return apiRequest(tablePath(bucket, namespace, table, 'releases'), { method: 'POST', body, parse: exact, timeoutMs: QUERY_TIMEOUT_MS }, client)
}

export function collectTable(
  bucket: string,
  namespace: string,
  table: string,
  body: { grace_hours?: number; expire_after_hours?: number },
  client: ApiClientOptions,
): Promise<TableCollectReport> {
  return apiRequest(tablePath(bucket, namespace, table, 'collect'), { method: 'POST', body: JSON.stringify(body), timeoutMs: QUERY_TIMEOUT_MS }, client)
}

export function ingestTable(bucket: string, namespace: string, table: string, body: TableIngestRequest, client: ApiClientOptions): Promise<QueryJobAccepted> {
  return apiRequest(tablePath(bucket, namespace, table, 'ingest'), { method: 'POST', body: stringifyExact(body), timeoutMs: QUERY_TIMEOUT_MS }, client)
}

export function compactTable(bucket: string, namespace: string, table: string, body: TableCompactRequest, client: ApiClientOptions): Promise<QueryJobAccepted> {
  return apiRequest(tablePath(bucket, namespace, table, 'compact'), { method: 'POST', body: JSON.stringify(body), timeoutMs: QUERY_TIMEOUT_MS }, client)
}

/** What a table file upload may carry: the node reads at most 32 MiB of a file. */
export const IMPORT_LIMIT_BYTES = 32 * 1024 * 1024

function fileForm(file: Blob, filename: string | undefined, fields: Record<string, string | undefined>): FormData {
  const form = new FormData()
  if (filename) form.append('file', file, filename)
  else form.append('file', file)
  for (const [name, value] of Object.entries(fields)) if (value !== undefined) form.append(name, value)
  return form
}

/** Columns, types and first rows of a file as the node would import it; nothing is stored. */
export function previewTableImport(
  bucket: string,
  form: { file: Blob; filename?: string; format?: SourceFormat; sheet?: string; hasHeader?: boolean; sampleRows?: number },
  client: ApiClientOptions,
  signal?: AbortSignal,
): Promise<ImportPreview> {
  const header = form.hasHeader === undefined ? undefined : String(form.hasHeader)
  const sample = form.sampleRows === undefined ? undefined : String(form.sampleRows)
  const body = fileForm(form.file, form.filename, { filename: form.filename, format: form.format, sheet: form.sheet, has_header: header, sample_rows: sample })
  return apiRequest(`${bucketPath(bucket)}/tables/import/preview`, { method: 'POST', body, signal, parse: parseExact, timeoutMs: QUERY_TIMEOUT_MS }, client)
}

/** Creates a table from a file or appends its rows, in one commit on the bucket's node. */
export function importTableFile(bucket: string, namespace: string, table: string, file: Blob, options: ImportOptions, client: ApiClientOptions): Promise<TableImportResponse> {
  const body = fileForm(file, options.filename, { options: JSON.stringify(options) })
  return apiRequest(tablePath(bucket, namespace, table, 'import'), { method: 'POST', body, parse: exact, timeoutMs: QUERY_TIMEOUT_MS }, client)
}

// A refusal keeps the node's own message, as `apiRequest` reads it.
async function refusal(response: Response): Promise<ApiError> {
  let details: Record<string, unknown> | undefined
  try {
    details = (await response.json()) as Record<string, unknown>
  } catch {
    // The status names the refusal when the body is no JSON.
  }
  const said = details?.message ?? details?.error
  const code = typeof details?.code === 'string' ? details.code : undefined
  return new ApiError(response.status, typeof said === 'string' ? said : `${response.status} ${response.statusText}`, code, details)
}

async function fileRequest(path: string, init: { method?: string; body?: string; query?: ApiRequestOptions['query']; signal?: AbortSignal }, client: ApiClientOptions, fallback: string): Promise<SavedFile> {
  const headers = new Headers()
  if (client.token) headers.set('Authorization', `Bearer ${client.token}`)
  if (init.body) headers.set('Content-Type', 'application/json')
  const request = { method: init.method ?? 'GET', body: init.body, headers, signal: init.signal, cache: 'no-store' as const }
  const response = await fetchWithRetry(apiUrl(path, init.query, client), request, QUERY_TIMEOUT_MS)
  if (!response.ok) throw await refusal(response)
  const blob = await response.blob()
  const contentType = response.headers.get('Content-Type') ?? blob.type
  return { blob, filename: dispositionName(response.headers.get('Content-Disposition')) || fallback, contentType }
}

const EXPORT_EXTENSIONS: Record<ExportFormat, string> = { csv: 'csv', tsv: 'tsv', parquet: 'parquet', xlsx: 'xlsx', arrow_ipc: 'arrows' }

/** One table, or one of its snapshots or releases, as a file of at most 32 MiB; 413 when larger. */
export function exportTableFile(
  bucket: string,
  namespace: string,
  table: string,
  params: { format?: ExportFormat; snapshotId?: string | null; release?: string | null; limit?: number },
  client: ApiClientOptions,
  signal?: AbortSignal,
): Promise<SavedFile> {
  const format = params.format ?? 'csv'
  const query = { format, snapshot_id: params.snapshotId, release: params.release, limit: params.limit }
  return fileRequest(tablePath(bucket, namespace, table, 'export'), { query, signal }, client, `${namespace}_${table}.${EXPORT_EXTENSIONS[format]}`)
}

/** Runs one statement and returns its whole answer as a file in `request.format`. */
export async function runSqlDownload(bucket: string, request: SqlRequest & { format: Exclude<InlineFormat, 'json'> }, client: ApiClientOptions, signal?: AbortSignal): Promise<{ blob: Blob; filename: string }> {
  const body = stringifyExact({ ...request, strict_inline: true })
  const file = await fileRequest(`${bucketPath(bucket)}/sql`, { method: 'POST', body, signal }, client, `result.${EXPORT_EXTENSIONS[request.format]}`)
  return { blob: file.blob, filename: file.filename }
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
  return apiRequest('/data/sql/jobs', { method: 'POST', body: stringifyExact(body), timeoutMs: QUERY_TIMEOUT_MS }, client)
}

const TABLE_NAME = '[a-z0-9_]{1,255}'
const RELEASE_CRATE = new RegExp(`^_releases/${TABLE_NAME}/${TABLE_NAME}/[^/]+\\.rocrate\\.json$`)

/** A table bucket's release crate, `_releases/<ns>/<table>/<label>.rocrate.json`, as `key_kind` names it. */
export function isReleaseCrate(key: string): boolean {
  return RELEASE_CRATE.test(key)
}

const EXTENSIONS: Record<string, SourceFormat> = {
  parquet: 'parquet', arrow: 'arrow_ipc', arrows: 'arrow_ipc', ipc: 'arrow_ipc', feather: 'arrow_ipc',
  csv: 'csv', tsv: 'tsv', tab: 'tsv', jsonl: 'json_lines', ndjson: 'json_lines', xlsx: 'xlsx',
}

/** The format the node reads from a key's extensions, as `FileFormat::of_key` does; else null. */
export function tabularFormat(key: string): SourceFormat | null {
  const lower = key.toLowerCase()
  const wrapped = /\.(gz|zst)$/.test(lower)
  const rest = lower.replace(/\.(gz|zst)$/, '')
  const dot = rest.lastIndexOf('.')
  const format = dot >= 0 ? EXTENSIONS[rest.slice(dot + 1)] ?? null : null
  // Parquet, Arrow IPC and workbooks compress inside the file, so a wrapped one is refused.
  return format && wrapped && (format === 'parquet' || format === 'arrow_ipc' || format === 'xlsx') ? null : format
}
