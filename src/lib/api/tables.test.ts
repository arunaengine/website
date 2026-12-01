import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './client'
import {
  catalogBase,
  collectTable,
  compactTable,
  createTableBucket,
  dropTable,
  exportTableFile,
  importTableFile,
  inspectObject,
  isReleaseCrate,
  inspectTable,
  isStored,
  listNamespaces,
  listTableBuckets,
  listTables,
  loadTable,
  parseExact,
  previewTableImport,
  probeBucketKind,
  runSql,
  runSqlDownload,
  stringifyExact,
  submitSqlJob,
  tabularFormat,
} from './tables'

// The bucket lives on node 2; every call must reach node 2's own base, never the portal's node.
const node2 = { baseUrl: 'https://node2.test/api/v1', token: 'tok' }

interface Call { url: URL; method: string; body: string | null; form: FormData | null; type: string | null; auth: string | null }

function stubFetch(answers: { status?: number; body: BodyInit; headers?: Record<string, string> }[]) {
  const calls: Call[] = []
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      const form = init?.body instanceof FormData ? init.body : null
      calls.push({ url: new URL(String(input)), method: init?.method ?? 'GET', body: init?.body && !form ? String(init.body) : null, form, type: headers.get('Content-Type'), auth: headers.get('Authorization') })
      const answer = answers.shift() ?? { body: '{}' }
      return new Response(answer.body === '' ? null : answer.body, { status: answer.status ?? 200, headers: answer.headers })
    }),
  )
  return calls
}

afterEach(() => vi.unstubAllGlobals())

describe('table bucket requests', () => {
  it('lists and creates the table buckets of a group on the bucket node', async () => {
    const view = { name: 'lake', group_id: 'g1', created_at_ms: 1, created_by: 'u1' }
    const calls = stubFetch([{ body: JSON.stringify({ buckets: [view], next_cursor: 'c2' }) }, { status: 201, body: JSON.stringify(view) }])

    expect((await listTableBuckets('g1', 'c1', node2)).next_cursor).toBe('c2')
    expect((await createTableBucket('g1', 'lake', node2)).name).toBe('lake')

    expect(calls.map((call) => [call.method, call.url.origin, call.url.pathname, call.url.search])).toEqual([
      ['GET', 'https://node2.test', '/api/v1/data/groups/g1/table-buckets', '?cursor=c1'],
      ['POST', 'https://node2.test', '/api/v1/data/groups/g1/table-buckets', ''],
    ])
    expect(calls[1].body).toBe('{"name":"lake"}')
    expect(calls.every((call) => call.auth === 'Bearer tok')).toBe(true)
  })
})

describe('catalog requests', () => {
  it('reaches the catalog beside the node REST base', () => {
    stubFetch([])
    expect(catalogBase(node2)).toBe('https://node2.test/iceberg/v1')
    expect(catalogBase({ baseUrl: '/api/v1/' })).toBe('/iceberg/v1')
    expect(catalogBase({ baseUrl: 'https://proxy.test/aruna' })).toBe('https://proxy.test/iceberg/v1')
    // A path prefix in front of /api/v1 stays in front of the catalog, also with stray slashes.
    expect(catalogBase({ baseUrl: 'https://proxy.test/node2/api/v1//' })).toBe('https://proxy.test/node2/iceberg/v1')
    expect(catalogBase({ baseUrl: '/node2//api/v1' })).toBe('/node2/iceberg/v1')
    // A protocol-relative base names its host, never the portal's.
    expect(catalogBase({ baseUrl: '//node2.example/prefix/api/v1' })).toBe('https://node2.example/prefix/iceberg/v1')
  })

  it('tells one bucket\'s kind from the catalog configuration it is asked for', async () => {
    const refusal = (message: string) => ({ status: 400, body: JSON.stringify({ error: { message, type: 'BadRequestException', code: 400 } }) })
    const calls = stubFetch([
      { body: '{"overrides":{"prefix":"lake"}}' }, refusal('raw is no table bucket'), refusal('the warehouse names the table bucket'),
      { status: 403, body: '{"error":{"message":"no","type":"ForbiddenException","code":403}}' },
      { status: 204, body: '' }, { body: '{}' }, { body: '{"overrides":{"prefix":"other"}}' },
    ])

    expect(await probeBucketKind('lake', node2)).toBe('table')
    expect(await probeBucketKind('raw', node2)).toBe('ordinary')
    await expect(probeBucketKind('raw', node2)).rejects.toThrow('the warehouse names the table bucket')
    await expect(probeBucketKind('raw', node2)).rejects.toMatchObject({ status: 403 })
    // Only a configuration that names the bucket as its warehouse proves a table bucket.
    for (let answer = 0; answer < 3; answer++) {
      await expect(probeBucketKind('lake', node2)).rejects.toThrow('The catalog did not name this bucket as its warehouse.')
    }
    expect(calls[0].url.href).toBe('https://node2.test/iceberg/v1/config?warehouse=lake')
  })

  it('refuses a success answer that names no list instead of showing an empty catalog', async () => {
    stubFetch([{ body: '{}' }, { body: '{"identifiers":[{"namespace":["lab"]}]}' }, { body: '{"metadata":{}}' }])

    await expect(listNamespaces('lake', node2)).rejects.toThrow('The catalog answered without a list of namespaces.')
    await expect(listTables('lake', 'lab', node2)).rejects.toThrow('The catalog answered without a list of tables.')
    await expect(loadTable('lake', 'lab', 'samples', node2)).rejects.toThrow('The catalog answered without the table metadata.')
  })

  it('follows the catalog page token through every page of namespaces and tables', async () => {
    const calls = stubFetch([
      { body: '{"namespaces":[["lab"]],"next-page-token":"p2"}' },
      { body: '{"namespaces":[["raw"]]}' },
      { body: '{"identifiers":[{"namespace":["lab"],"name":"a"}],"next-page-token":"t2"}' },
      { body: '{"identifiers":[{"namespace":["lab"],"name":"b"}],"next-page-token":null}' },
    ])

    expect(await listNamespaces('lake', node2)).toEqual(['lab', 'raw'])
    expect(await listTables('lake', 'lab', node2)).toEqual(['a', 'b'])
    expect(calls.map((call) => call.url.search)).toEqual(['', '?pageToken=p2', '', '?pageToken=t2'])
  })

  it('lists namespaces and tables and keeps 64-bit snapshot ids exact', async () => {
    const metadata = '{"metadata-location":"s3://lake/m.json","metadata":{"format-version":2,"table-uuid":"u","location":"s3://lake/t",'
      + '"current-snapshot-id":3051729675574597004,"snapshots":[{"snapshot-id":3051729675574597004,"timestamp-ms":5,"summary":{"total-records":"3"}},'
      + '{"snapshot-id":7,"timestamp-ms":4}]}}'
    const calls = stubFetch([
      { body: '{"namespaces":[["lab"],["raw"]]}' },
      { body: '{"identifiers":[{"namespace":["lab"],"name":"samples"}]}' },
      { body: metadata },
    ])

    expect(await listNamespaces('lake', node2)).toEqual(['lab', 'raw'])
    expect(await listTables('lake', 'lab', node2)).toEqual(['samples'])
    const loaded = await loadTable('lake', 'lab', 'samples', node2)

    expect(loaded.metadata['current-snapshot-id']).toBe('3051729675574597004')
    expect(loaded.metadata.snapshots?.map((snapshot) => snapshot['snapshot-id'])).toEqual(['3051729675574597004', '7'])
    expect(calls.map((call) => call.url.href)).toEqual([
      'https://node2.test/iceberg/v1/lake/namespaces',
      'https://node2.test/iceberg/v1/lake/namespaces/lab/tables',
      'https://node2.test/iceberg/v1/lake/namespaces/lab/tables/samples',
    ])
  })

  it('names the catalog refusal in its own words', async () => {
    const refusal = { error: { message: 'namespace lab does not exist', type: 'NoSuchNamespaceException', code: 404 } }
    stubFetch([{ status: 404, body: JSON.stringify(refusal) }])

    const error = await listTables('lake', 'lab', node2).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 404, message: 'namespace lab does not exist', code: 'NoSuchNamespaceException' })
  })
})

describe('table actions', () => {
  it('inspects a snapshot by its exact id and compacts through the bucket node', async () => {
    const report = '{"metadata_location":"s3://lake/m.json","snapshot_id":3051729675574597004,"columns":[],"rows":[],"row_count":0,"truncated":false}'
    const accepted = { job_id: 'j1', state: 'queued', output_bucket: 'scratch', output_prefix: '_query_jobs/x/' }
    const calls = stubFetch([{ body: report }, { status: 202, body: JSON.stringify(accepted) }])

    const inspected = await inspectTable('lake', 'lab', 'samples', { rows: 20, snapshotId: '3051729675574597004' }, node2)
    expect(inspected.snapshot_id).toBe('3051729675574597004')
    expect((await compactTable('lake', 'lab', 'samples', { workspace: 'scratch' }, node2)).job_id).toBe('j1')

    expect(calls[0].url.pathname).toBe('/api/v1/data/buckets/lake/tables/lab/samples/inspect')
    expect(calls[0].url.searchParams.get('snapshot_id')).toBe('3051729675574597004')
    expect(calls[0].url.searchParams.has('release')).toBe(false)
    expect([calls[1].method, calls[1].url.pathname, calls[1].body]).toEqual(['POST', '/api/v1/data/buckets/lake/tables/lab/samples/compact', '{"workspace":"scratch"}'])
  })

  it('drops a table only as the one the caller read, when it names it', async () => {
    const calls = stubFetch([{ status: 204, body: '' }, { status: 204, body: '' }])

    await dropTable('lake', 'lab', 'samples', node2, 'uuid-1')
    await dropTable('lake', 'lab', 'samples', node2)

    expect(calls[0].method).toBe('DELETE')
    expect(calls[0].url.pathname).toBe('/iceberg/v1/lake/namespaces/lab/tables/samples')
    expect(calls[0].url.searchParams.get('expectedTableUuid')).toBe('uuid-1')
    expect(calls[1].url.searchParams.has('expectedTableUuid')).toBe(false)
  })
})

describe('waiting for a step', () => {
  afterEach(() => vi.useRealTimers())

  it('waits as long as the node may work on a step before it gives up', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    vi.stubGlobal('fetch', vi.fn((_input: URL, init?: RequestInit) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    })))
    let settled: unknown = 'pending'
    const step = collectTable('lake', 'lab', 'samples', { grace_hours: 72 }, node2).catch((error: unknown) => (settled = error))

    await vi.advanceTimersByTimeAsync(60_000)
    expect(settled).toBe('pending')
    await vi.advanceTimersByTimeAsync(65_000)
    await step
    expect(settled).toMatchObject({ name: 'TimeoutError' })
  })
})

describe('SQL requests', () => {
  it('sends a pinned snapshot id as a bare number and keeps large cells exact', async () => {
    const rows = '{"columns":[{"name":"id","data_type":"Int64","nullable":false}],"rows":[{"id":9007199254740993,"note":"9007199254740993"},{"id":2}],"row_count":2,"truncated":true}'
    const calls = stubFetch([{ body: rows }])
    const tables = { r: { table: 'lab.samples', snapshot_id: '3051729675574597004' } }

    const answer = await runSql('lake', { sql: 'SELECT * FROM r', tables }, node2)

    expect(calls[0].body).toBe('{"sql":"SELECT * FROM r","tables":{"r":{"table":"lab.samples","snapshot_id":3051729675574597004}}}')
    expect(isStored(answer)).toBe(false)
    expect(answer).toMatchObject({ rows: [{ id: '9007199254740993', note: '9007199254740993' }, { id: 2 }], truncated: true })
  })

  it('recognizes a stored result and submits a job to the bucket node', async () => {
    const stored = { query_id: 'q1', bucket: 'results', key: 'out.parquet', row_count: 3, bytes: 10, expires_at_ms: null }
    const calls = stubFetch([{ body: JSON.stringify(stored) }, { status: 202, body: '{"job_id":"j2","state":"queued","output_bucket":"results","output_prefix":"p/"}' }])

    expect(isStored(await runSql('lake', { sql: 'SELECT 1', tables: {}, output: { bucket: 'results', format: 'parquet' } }, node2))).toBe(true)
    await submitSqlJob({ bucket: 'lake', sql: 'SELECT 1', tables: {}, output_bucket: 'results' }, node2)

    expect(calls.map((call) => `${call.method} ${call.url.origin}${call.url.pathname}`)).toEqual([
      'POST https://node2.test/api/v1/data/buckets/lake/sql',
      'POST https://node2.test/api/v1/data/sql/jobs',
    ])
  })

  it('inspects one file version by key', async () => {
    const calls = stubFetch([{ body: '{"format":"csv","compression":"gzip","columns":[],"row_count":null,"row_groups":[],"rows":[]}' }])

    expect((await inspectObject('raw data', { key: 'runs/a.csv.gz', versionId: 'v1' }, node2)).compression).toBe('gzip')
    expect(calls[0].url.pathname).toBe('/api/v1/data/buckets/raw%20data/objects/inspect')
    expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({ key: 'runs/a.csv.gz', version_id: 'v1' })
  })
})

describe('exact parsing and formats', () => {
  it('leaves strings, decimals and small integers alone', () => {
    expect(parseExact('{"a":"x\\"12345678901234567","b":1.5e3,"c":-12,"d":-12345678901234567,"e":[true,null]}')).toEqual({
      a: 'x"12345678901234567', b: 1500, c: -12, d: '-12345678901234567', e: [true, null],
    })
  })

  it('reads every valid number and refuses what is no JSON', () => {
    const decimal = '0.' + '1'.repeat(60)
    expect(parseExact(`{"long":${decimal},"safe":9007199254740991,"over":9007199254740992,"list":[ 1 , 2 ]}`)).toEqual({
      long: Number(decimal), safe: 9007199254740991, over: '9007199254740992', list: [1, 2],
    })
    for (const bad of ['{"a":01}', '{"a":1.}', '[1,]', '{"a":1', 'nul', '{"a":"\\u12"}']) {
      expect(() => parseExact(bad), bad).toThrow(SyntaxError)
    }
    expect(Object.keys(parseExact('{"__proto__":{"x":1}}') as object)).toEqual(['__proto__'])
  })

  it('sends only valid 64-bit snapshot ids as bare numbers', () => {
    const body = {
      sql: 'SELECT "snapshot_id":"5"',
      tables: {
        a: { table: 'lab.a', snapshot_id: '9223372036854775807' },
        b: { table: 'lab.b', snapshot_id: '001' },
        c: { table: 'lab.c', snapshot_id: '9223372036854775808' },
        d: { key: 'aruna-exact-id-0', note: { snapshot_id: '-7' } },
      },
    }
    const sent = stringifyExact(body)

    expect(sent).toBe('{"sql":"SELECT \\"snapshot_id\\":\\"5\\"","tables":{"a":{"table":"lab.a","snapshot_id":9223372036854775807},'
      + '"b":{"table":"lab.b","snapshot_id":"001"},"c":{"table":"lab.c","snapshot_id":"9223372036854775808"},'
      + '"d":{"key":"aruna-exact-id-0","note":{"snapshot_id":-7}}}}')
    expect(() => JSON.parse(sent)).not.toThrow()
  })

  it('tells a release crate from the other files of a table bucket as the node does', () => {
    expect(['_releases/lab/samples/v1.rocrate.json', '_releases/lab/samples/.rocrate.json', '_releases/Lab/samples/v1.rocrate.json', '_releases/lab/samples/x/v1.rocrate.json', '_tables/lab/samples/pointer.json'].map(isReleaseCrate))
      .toEqual([true, false, false, false, false])
  })

  it('reads the format from the extension as the node does', () => {
    expect(['a.parquet', 'a.csv.gz', 'b.tab', 'c.ndjson.zst', 'd.feather', 'a.parquet.gz', 'readme.md', 'e.XLSX', 'e.xlsx.gz'].map(tabularFormat))
      .toEqual(['parquet', 'csv', 'tsv', 'json_lines', 'arrow_ipc', null, null, 'xlsx', null])
  })
})

describe('table files', () => {
  const preview = '{"format":"xlsx","compression":"none","sheets":["a","b"],"selected_sheet":"b","columns":[{"name":"id","iceberg_type":"long","arrow_type":"Int64","nullable":false}],"row_count":2,"sample_rows":[{"id":9007199254740993,"snapshot_id":5}]}'

  it('sends a file preview as a form to the bucket node and keeps large cells exact', async () => {
    const calls = stubFetch([{ body: preview }])
    const file = new File(['x'], 'plates.xlsx')

    const answer = await previewTableImport('lake', { file, sheet: 'b', hasHeader: false, sampleRows: 50 }, node2)

    expect(`${calls[0].method} ${calls[0].url.origin}${calls[0].url.pathname}`).toBe('POST https://node2.test/api/v1/data/buckets/lake/tables/import/preview')
    // The browser names the multipart boundary; a JSON type would break the form.
    expect(calls[0].type).toBeNull()
    expect(calls[0].auth).toBe('Bearer tok')
    expect((calls[0].form?.get('file') as File).name).toBe('plates.xlsx')
    expect([...calls[0].form!.keys()].sort()).toEqual(['file', 'has_header', 'sample_rows', 'sheet'])
    expect([calls[0].form?.get('has_header'), calls[0].form?.get('sample_rows')]).toEqual(['false', '50'])
    expect(answer.sample_rows).toEqual([{ id: '9007199254740993', snapshot_id: 5 }])
  })

  it('imports a file with its options as one JSON field and keeps the snapshot id exact', async () => {
    const created = '{"namespace":"lab","table":"plates","created_namespace":true,"created_table":true,"snapshot_id":3051729675574597004,"row_count":2,"bytes":10,"columns":[],"metadata_location":"m"}'
    const calls = stubFetch([{ status: 201, body: created }])
    const options = { mode: 'create' as const, create_namespace: true, format: 'csv' as const, filename: 'plates.csv', columns: [{ name: 'id', iceberg_type: 'long', nullable: false }] }

    const answer = await importTableFile('lake', 'lab', 'plates', new Blob(['id\n']), options, node2)

    expect(calls[0].url.pathname).toBe('/api/v1/data/buckets/lake/tables/lab/plates/import')
    expect([...calls[0].form!.keys()].sort()).toEqual(['file', 'options'])
    expect(JSON.parse(calls[0].form?.get('options') as string)).toEqual(options)
    expect((calls[0].form?.get('file') as File).name).toBe('plates.csv')
    expect(answer).toMatchObject({ created_table: true, snapshot_id: '3051729675574597004' })
  })

  it('downloads an export of a pinned snapshot under the name the node gives', async () => {
    const calls = stubFetch([
      { body: 'id\n1\n', headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="lab_plates.csv"' } },
      { body: new Uint8Array([1, 2]), headers: { 'Content-Type': 'application/vnd.apache.arrow.stream' } },
    ])

    const csv = await exportTableFile('lake', 'lab', 'plates', { snapshotId: '3051729675574597004' }, node2)
    const arrow = await exportTableFile('lake', 'lab', 'plates', { format: 'arrow_ipc', release: 'v1', limit: 10 }, node2)

    expect(calls[0].url.pathname).toBe('/api/v1/data/buckets/lake/tables/lab/plates/export')
    expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({ format: 'csv', snapshot_id: '3051729675574597004' })
    expect(Object.fromEntries(calls[1].url.searchParams)).toEqual({ format: 'arrow_ipc', release: 'v1', limit: '10' })
    expect(calls.every((call) => call.auth === 'Bearer tok')).toBe(true)
    expect([csv.filename, csv.contentType, await csv.blob.text()]).toEqual(['lab_plates.csv', 'text/csv', 'id\n1\n'])
    expect(arrow.filename).toBe('lab_plates.arrows')
  })

  it('keeps the node refusal of a too large export in its own words', async () => {
    stubFetch([{ status: 413, body: '{"error":"the answer is larger than 32 MiB","code":"too_large"}' }])

    const refused = await exportTableFile('lake', 'lab', 'plates', { format: 'parquet' }, node2).catch((error: unknown) => error)

    expect(refused).toBeInstanceOf(ApiError)
    expect(refused).toMatchObject({ status: 413, message: 'the answer is larger than 32 MiB', code: 'too_large' })
  })

  it('runs a strict SQL download with the pinned snapshot sent as a bare number', async () => {
    const calls = stubFetch([{ body: new Uint8Array([80, 75]) }])
    const tables = { r: { table: 'lab.samples', snapshot_id: '3051729675574597004' } }

    const file = await runSqlDownload('lake', { sql: 'SELECT * FROM r', tables, format: 'xlsx' }, node2)

    expect(`${calls[0].method} ${calls[0].url.pathname}`).toBe('POST /api/v1/data/buckets/lake/sql')
    expect(calls[0].type).toBe('application/json')
    expect(calls[0].body).toBe('{"sql":"SELECT * FROM r","tables":{"r":{"table":"lab.samples","snapshot_id":3051729675574597004}},"format":"xlsx","strict_inline":true}')
    expect(file.filename).toBe('result.xlsx')
  })
})
