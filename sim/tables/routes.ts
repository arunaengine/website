// Table buckets: their list, the Iceberg catalog beside the REST base, table actions, files read
// as tables and SQL. Rows stay in memory; exports and stored results are written as CSV.
import type { ImportOptions, SourceFormat, SqlJobRequest, SqlRequest, TableSource } from '../../src/lib/api/tables'
import { readJson, type Context, type Handler } from '../context'
import { bucketRead, bucketWrite, groupAccess } from '../data/access'
import { systemJob } from '../data/jobs'
import { json, Refusal, refuse } from '../router'
import type { Bucket } from '../world'
import { answerSql, append, fileRelation, findTable, metadataLocation, metadataOf, namespacesOf, newTable, parseRows, rewrite, rowsAt, snapshotOf } from './store'
import type { Column, Relation } from './sql'

const BUCKET = '/data/buckets/{bucket}'
const TABLE = `${BUCKET}/tables/{namespace}/{table}`

export const tableRoutes: Record<string, Handler> = {
  'GET /data/groups/{group_id}/table-buckets': (context) => {
    const { group } = groupAccess(context, false)
    const buckets = context.state.world.buckets.filter((bucket) => bucket.tables && bucket.groupId === group.id && bucket.nodeSlug === context.node.slug)
    return json({ buckets: buckets.map((bucket) => bucketView(context, bucket)), next_cursor: null })
  },
  'POST /data/groups/{group_id}/table-buckets': async (context) => {
    const { person, group } = groupAccess(context, false)
    context.state.requireWriter(person, group)
    const { name = '' } = await readJson<{ name?: string }>(context)
    const bucket = Object.assign(context.state.addBucket(name, group.id, context.node.slug), { tables: true })
    return json(bucketView(context, bucket), 201)
  },
  [`GET ${TABLE}/inspect`]: (context) => {
    const { bucket, table, namespace, name } = tableOf(context)
    const { searchParams } = context.url
    const snapshot = snapshotOf(table, searchParams.get('snapshot_id'), searchParams.get('release'))
    const relation = rowsAt(table, snapshot)
    return ids({ metadata_location: metadataLocation(bucket.name, namespace, name, table), snapshot_id: snapshot.id, ...rowsView(relation, Number(searchParams.get('rows')) || 50) })
  },
  [`GET ${TABLE}/export`]: (context) => {
    const { table, namespace, name } = tableOf(context)
    const { searchParams } = context.url
    const relation = rowsAt(table, snapshotOf(table, searchParams.get('snapshot_id'), searchParams.get('release')))
    return fileAnswer({ ...relation, rows: relation.rows.slice(0, Number(searchParams.get('limit')) || Infinity) }, searchParams.get('format') ?? 'csv', `${namespace}_${name}`)
  },
  [`POST ${TABLE}/releases`]: async (context) => {
    const { bucket, table, namespace, name } = tableOf(context, true)
    const { label = '' } = await readJson<{ label?: string }>(context)
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(label)) refuse(400, 'Invalid release label')
    const { id } = table.snapshots.at(-1)!
    const replayed = table.releases.get(label) === id
    if (!replayed && table.releases.has(label)) refuse(409, 'That release pins another snapshot.')
    table.releases.set(label, id)
    context.state.changed()
    return ids({ key: `_releases/${namespace}/${name}/${label}.rocrate.json`, version_id: context.state.nextId('version'), files: table.snapshots.length, replayed, metadata_location: metadataLocation(bucket.name, namespace, name, table), snapshot_id: id })
  },
  [`POST ${TABLE}/collect`]: (context) => {
    const { table } = tableOf(context, true)
    const pinned = new Set([...table.releases.values(), table.snapshots.at(-1)!.id])
    const before = table.snapshots.length
    table.snapshots = table.snapshots.filter((entry) => pinned.has(entry.id))
    context.state.changed()
    return json({ expired_snapshots: before - table.snapshots.length, purged: before - table.snapshots.length, pinned: table.releases.size, retained: table.snapshots.length })
  },
  [`POST ${TABLE}/compact`]: async (context) => {
    const { table } = tableOf(context, true)
    const { workspace = '' } = await readJson<{ workspace?: string }>(context)
    rewrite(context.state, table)
    return accepted(context, workspace, 'compact/')
  },
  [`POST ${TABLE}/ingest`]: async (context) => {
    const { table } = tableOf(context, true)
    const body = await readJson<{ source_bucket?: string; source?: TableSource; workspace?: string }>(context)
    const source = bucketRead(context, body.source_bucket ?? '').bucket
    append(context.state, table, answerSql(context.state, source, 'select * from input', { input: body.source! }).rows)
    return accepted(context, body.workspace ?? '', 'ingest/')
  },
  [`POST ${BUCKET}/tables/import/preview`]: async (context) => {
    tableBucket(context, true)
    const { file, form } = await upload(context)
    const format = formatOf(file.name || text(form, 'filename'), text(form, 'format'))
    const relation = parseRows(await file.text(), format)
    return json({ format, compression: 'none', sheets: [], selected_sheet: null, columns: importColumns(relation.columns), row_count: relation.rows.length, sample_rows: relation.rows.slice(0, Number(text(form, 'sample_rows')) || 20) })
  },
  [`POST ${TABLE}/import`]: async (context) => {
    const bucket = tableBucket(context, true)
    const { file, form } = await upload(context)
    const options = JSON.parse(text(form, 'options') || '{}') as ImportOptions
    const relation = parseRows(await file.text(), formatOf(options.filename ?? file.name, options.format))
    const { namespace = '', table: name = '' } = context.params
    const spaces = namespacesOf(context.state, bucket)
    const createdNamespace = !spaces.has(namespace)
    if (createdNamespace && options.create_namespace === false) refuse(404, 'That namespace does not exist.')
    if (createdNamespace) spaces.set(namespace, new Map())
    const known = spaces.get(namespace)!.get(name)
    if (known && options.mode === 'create') refuse(409, 'A table of that name exists.')
    if (!known && options.mode === 'append') refuse(404, 'That table does not exist.')
    if (known) append(context.state, known, relation.rows)
    else spaces.get(namespace)!.set(name, newTable(context.state, relation))
    const table = spaces.get(namespace)!.get(name)!
    return ids({ namespace, table: name, created_namespace: createdNamespace, created_table: !known, snapshot_id: table.snapshots.at(-1)!.id, row_count: relation.rows.length, bytes: file.size, columns: importColumns(relation.columns), metadata_location: metadataLocation(bucket.name, namespace, name, table) })
  },
  [`GET ${BUCKET}/objects/inspect`]: (context) => {
    const { bucket } = bucketRead(context)
    const { searchParams } = context.url
    const { relation, format } = fileRelation(context.state, bucket, searchParams.get('key') ?? '', searchParams.get('version_id'))
    const offset = Number(searchParams.get('offset')) || 0
    return json({ format, compression: 'none', columns: relation.columns.map(columnView), row_count: relation.rows.length, row_groups: [], rows: relation.rows.slice(offset, offset + (Number(searchParams.get('rows')) || 50)) })
  },
  [`POST ${BUCKET}/sql`]: async (context) => {
    const { bucket, person } = bucketRead(context)
    const body = await readJson<SqlRequest>(context)
    const relation = answerSql(context.state, bucket, body.sql ?? '', body.tables ?? {})
    if (body.format && body.format !== 'json') return fileAnswer(relation, body.format, 'result')
    if (!body.output) return json(rowsView(relation, 1000))
    const target = bucketWrite(context, body.output.bucket).bucket
    const queryId = context.state.nextId('query')
    const key = body.output.key || `query-results/${queryId}.csv`
    const stored = context.state.store.put(target, key, new TextEncoder().encode(csv(relation, ',')), 'text/csv', person.id)
    context.state.changed()
    return json({ query_id: queryId, bucket: target.name, key, row_count: relation.rows.length, bytes: stored.size, expires_at_ms: null })
  },
  'POST /data/sql/jobs': async (context) => {
    const body = await readJson<SqlJobRequest>(context)
    const { bucket } = bucketRead(context, body.bucket)
    const { bucket: target, person } = bucketWrite(context, body.output_bucket)
    const prefix = body.output_prefix || 'query-results/'
    const relation = answerSql(context.state, bucket, body.sql ?? '', body.tables ?? {})
    context.state.store.put(target, `${prefix}part-0.csv`, new TextEncoder().encode(csv(relation, ',')), 'text/csv', person.id)
    return accepted(context, body.output_bucket, prefix)
  },
}

/** Answers the Iceberg REST catalog of a node: a table bucket is its warehouse and prefix. */
export function handleCatalog(context: Context, path: string): Response {
  try {
    return catalogAnswer(context, path)
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
    return json({ error: { message: error.message, type: error.code, code: error.status } }, error.status)
  }
}

function catalogAnswer(context: Context, path: string): Response {
  if (path === '/config') {
    const name = context.url.searchParams.get('warehouse') ?? ''
    if (!bucketRead(context, name).bucket.tables) throw new Refusal(400, `${name} is no table bucket`, 'BadRequestException')
    return json({ defaults: {}, overrides: { prefix: name } })
  }
  const [bucketName = '', group, namespace, tables, name] = path.split('/').filter(Boolean).map(decodeURIComponent)
  if (group !== 'namespaces' || (tables && tables !== 'tables')) refuse(404, 'Not found', 'NoSuchEndpointException')
  const drop = context.request.method === 'DELETE'
  const { bucket } = (drop ? bucketWrite : bucketRead)(context, bucketName)
  const spaces = namespacesOf(context.state, bucket)
  if (!namespace) return json({ namespaces: [...spaces.keys()].sort().map((entry) => entry.split('.')) })
  const space = spaces.get(namespace) ?? refuse(404, 'That namespace does not exist.', 'NoSuchNamespaceException')
  if (!tables) {
    if (!drop) return json({ namespace: namespace.split('.'), properties: {} })
    if (space.size) refuse(409, 'The namespace still holds tables.', 'NamespaceNotEmptyException')
    spaces.delete(namespace)
  } else if (!name) {
    return json({ identifiers: [...space.keys()].sort().map((entry) => ({ namespace: namespace.split('.'), name: entry })) })
  } else {
    const table = space.get(name) ?? refuse(404, 'That table does not exist.', 'NoSuchTableException')
    if (!drop) return ids({ 'metadata-location': metadataLocation(bucket.name, namespace, name, table), metadata: metadataOf(bucket.name, namespace, name, table), config: {} })
    const expected = context.url.searchParams.get('expectedTableUuid')
    if (expected && expected !== table.uuid) refuse(409, 'The table was replaced since.', 'CommitFailedException')
    space.delete(name)
  }
  context.state.changed()
  return new Response(null, { status: 204 })
}

function bucketView(context: Context, bucket: Bucket) {
  return { name: bucket.name, group_id: bucket.groupId, created_at_ms: bucket.createdAtMs, created_by: context.state.group(bucket.groupId).admins[0] }
}

function tableBucket(context: Context, write = false): Bucket {
  const { bucket } = (write ? bucketWrite : bucketRead)(context)
  return bucket.tables ? bucket : refuse(400, `${bucket.name} is no table bucket`)
}

function tableOf(context: Context, write = false) {
  const bucket = tableBucket(context, write)
  const { namespace = '', table: name = '' } = context.params
  return { bucket, namespace, name, table: findTable(context.state, bucket, namespace, name) }
}

/** Snapshot ids are 64-bit numbers on the wire, which plain JSON encoding would send as text. */
function ids(body: unknown): Response {
  const text = JSON.stringify(body).replace(/("(?:parent-|current-)?snapshot[_-]id":)"(\d+)"/g, '$1$2')
  return new Response(text, { headers: { 'Content-Type': 'application/json' } })
}

const columnView = (column: Column) => ({ name: column.name, data_type: column.type, nullable: true })
const ICEBERG: Record<Column['type'], string> = { Int64: 'long', Float64: 'double', Utf8: 'string', Boolean: 'boolean', Date32: 'date' }
const importColumns = (columns: Column[]) => columns.map((column) => ({ name: column.name, iceberg_type: ICEBERG[column.type], arrow_type: column.type, nullable: true }))

function rowsView(relation: Relation, limit: number) {
  return { columns: relation.columns.map(columnView), rows: relation.rows.slice(0, limit), row_count: relation.rows.length, truncated: relation.rows.length > limit }
}

function csv(relation: Relation, separator: string): string {
  const cell = (value: unknown) => (value === null ? '' : /["\n,\t]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value))
  return [relation.columns.map((column) => cell(column.name)), ...relation.rows.map((row) => relation.columns.map((column) => cell(row[column.name])))].map((line) => line.join(separator)).join('\n') + '\n'
}

function fileAnswer(relation: Relation, format: string, name: string): Response {
  if (format !== 'csv' && format !== 'tsv') refuse(400, 'The simulated node writes CSV and TSV files only.')
  const headers = { 'Content-Type': format === 'csv' ? 'text/csv' : 'text/tab-separated-values', 'Content-Disposition': `attachment; filename="${name}.${format}"` }
  return new Response(csv(relation, format === 'csv' ? ',' : '\t'), { headers })
}

/** The job a table action or a SQL job runs as; its work is done by now, so it ends at once. */
function accepted(context: Context, workspace: string, prefix: string): Response {
  const { bucket, group, person } = bucketWrite(context, workspace)
  const job = systemJob(context, person, 'execution', { groupId: group.id, bucket }, { stdout: 'The query worker finished.\n' }, { unit: 'phases' })
  Object.assign(job, { executor: context.node.slug, spec: { ...job.spec, name: `Table job, ${prefix.replace(/\/$/, '')}`, image: 'ghcr.io/arunaengine/query-worker:0.1.0', command: ['query-worker'] } })
  return json({ job_id: job.id, state: 'queued', output_bucket: bucket.name, output_prefix: prefix }, 202)
}

async function upload(context: Context): Promise<{ file: File; form: FormData }> {
  const form = await context.request.formData()
  const file = form.get('file')
  return file instanceof File ? { file, form } : refuse(400, 'The form names no file.')
}

function text(form: FormData, name: string): string {
  const value = form.get(name)
  return typeof value === 'string' ? value : ''
}

function formatOf(filename: string, format?: string): SourceFormat {
  if (format) return format as SourceFormat
  const ending = filename.toLowerCase().split('.').at(-1)
  return ending === 'tsv' ? 'tsv' : ending === 'jsonl' || ending === 'ndjson' ? 'json_lines' : ending === 'csv' ? 'csv' : refuse(400, 'The simulated node reads CSV, TSV and JSON Lines files.')
}
