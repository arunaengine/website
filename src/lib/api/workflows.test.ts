import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createWorkflow,
  createWorkflowVersion,
  deleteWorkflow,
  deleteWorkflowRun,
  downloadRunReport,
  extractTools,
  getTool,
  getVersionFiles,
  listTools,
  listWorkflows,
  publishLocalWorkflowRun,
  readRunEvents,
  readWhyReport,
  startWorkflowRun,
  validateWorkflow,
  type WorkflowRunEvent,
} from './workflows'
import { ApiError } from './client'

// Two nodes of one realm, as nodeClient hands them out.
const nodeOne = { baseUrl: 'https://node-1.test/api/v1', token: 'one' }
const nodeTwo = { baseUrl: 'https://node-2.test/api/v1', token: 'two' }

interface Call {
  url: URL
  method: string
  headers: Headers
  body: unknown
}

function stubFetch(answer: (call: Call) => Response) {
  const calls: Call[] = []
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL, init?: RequestInit) => {
      const call = { url: new URL(String(input)), method: init?.method ?? 'GET', headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) : null }
      calls.push(call)
      return answer(call)
    }),
  )
  return calls
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

afterEach(() => vi.unstubAllGlobals())

describe('workflow registry requests', () => {
  it('sends each call to the node of its client with that node token', async () => {
    const calls = stubFetch(() => json({ items: [{ workflow_id: 'w1' }], next_cursor: 'c2' }))

    const page = await listWorkflows({ group_id: 'g1', language: 'nextflow', q: 'rna seq', cursor: 'c1', limit: 25 }, nodeTwo)
    await listWorkflows({ group_id: 'g1' }, nodeOne)

    expect(page).toEqual({ items: [{ workflow_id: 'w1' }], next_cursor: 'c2', total: null })
    expect(calls[0].url.origin).toBe('https://node-2.test')
    expect(calls[0].url.pathname).toBe('/api/v1/compute/workflows')
    expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({ group_id: 'g1', language: 'nextflow', q: 'rna seq', cursor: 'c1', limit: '25' })
    expect(calls[0].headers.get('Authorization')).toBe('Bearer two')
    expect(calls[1].url.origin).toBe('https://node-1.test')
    expect(calls[1].headers.get('Authorization')).toBe('Bearer one')
  })

  it('creates a workflow and a version from one source each', async () => {
    const calls = stubFetch(() => json({ workflow_id: 'w1', version: '1' }, 202))

    await createWorkflow({ group_id: 'g1', name: 'rnaseq', git: { url: 'https://example.org/rnaseq.git', revision: '3.14' } }, nodeOne)
    await createWorkflowVersion('w/1', { uwe_yaml: 'uwe_version: "1"\n', message: 'second' }, nodeOne)

    expect(calls[0]).toMatchObject({ method: 'POST', body: { group_id: 'g1', name: 'rnaseq', git: { url: 'https://example.org/rnaseq.git', revision: '3.14' } } })
    expect(calls[1].url.pathname).toBe('/api/v1/compute/workflows/w%2F1/versions')
    expect(calls[1].body).toEqual({ uwe_yaml: 'uwe_version: "1"\n', message: 'second' })
  })

  it('checks a Git or bucket source on the node, which reads the files itself', async () => {
    const calls = stubFetch(() => json({ check: { ok: true, diagnostics: [] } }))
    await validateWorkflow({ language: 'nextflow', group_id: 'g1', git: { url: 'https://github.com/lab/count-reads', revision: 'v1', entrypoint: 'main.nf' } }, nodeOne)
    await validateWorkflow({ language: 'nextflow', group_id: 'g1', objects: { bucket: 'raw', prefix: 'wf/', node_id: 'n2' } }, nodeTwo)
    expect(calls[0].body).toEqual({ language: 'nextflow', group_id: 'g1', git: { url: 'https://github.com/lab/count-reads', revision: 'v1', entrypoint: 'main.nf' } })
    expect(calls[1].url.origin).toBe('https://node-2.test')
    expect(calls[1].body).toEqual({ language: 'nextflow', group_id: 'g1', objects: { bucket: 'raw', prefix: 'wf/', node_id: 'n2' } })
  })

  it('reads the stored files of a version, or one of them by path', async () => {
    const calls = stubFetch(() => json({ workflow_id: 'w1', version: '2', entrypoint: 'main.nf', files: [{ path: 'main.nf', content: 'x', encoding: 'utf8', executable: false, size_bytes: 1 }] }))
    const all = await getVersionFiles('w1', '2', nodeTwo)
    await getVersionFiles('w1', '2', nodeTwo, 'conf/base.config')
    expect(all.entrypoint).toBe('main.nf')
    expect(calls[0].url.pathname).toBe('/api/v1/compute/workflows/w1/versions/2/files')
    expect(calls[0].url.search).toBe('')
    expect(calls[1].url.searchParams.get('path')).toBe('conf/base.config')
    expect(calls[1].headers.get('Authorization')).toBe('Bearer two')
  })

  it('validates unsaved code without storing it', async () => {
    const calls = stubFetch(() => json({ check: { ok: false, diagnostics: [{ severity: 'error', message: 'x', line: 3 }] } }))
    const answer = await validateWorkflow({ language: 'snakemake', files: [{ path: 'Snakefile', content: 'rule a:' }], entrypoint: 'Snakefile' }, nodeOne)
    expect(answer.check.diagnostics[0].line).toBe(3)
    expect(calls[0].url.pathname).toBe('/api/v1/compute/workflows/validate')
  })

  it('counts a missing workflow or run as deleted and keeps other refusals', async () => {
    stubFetch(() => json({ message: 'gone' }, 404))
    await expect(deleteWorkflow('w1', nodeOne)).resolves.toBeUndefined()
    await expect(deleteWorkflowRun('r1', nodeOne)).resolves.toBeUndefined()
    stubFetch(() => json({ message: 'the run still runs' }, 409))
    await expect(deleteWorkflowRun('r1', nodeOne)).rejects.toMatchObject({ status: 409, message: 'the run still runs' })
  })
})

describe('tool catalog requests', () => {
  it('encodes tool ids that hold a slash and reads empty answers as empty', async () => {
    const calls = stubFetch((call) => (call.url.pathname.endsWith('/extract') ? json({}) : json({ tool_id: 'nf-core/fastqc', version: '1.0', definition: {} })))

    await getTool('nf-core/fastqc', '1.0', nodeOne)
    expect(calls[0].url.pathname).toBe('/api/v1/compute/tools/nf-core%2Ffastqc/versions/1.0')
    expect(await extractTools({ group_id: 'g1', source: { workflow: { workflow_id: 'w1', version: '2' } } }, nodeOne)).toEqual({ tools: [], diagnostics: [] })
  })

  it('pages the catalog with the node total when it sends one', async () => {
    stubFetch(() => json({ items: [], next_cursor: null, total: 37 }))
    expect((await listTools({ group_id: 'g1', format: 'format_1930' }, nodeOne)).total).toBe(37)
  })
})

describe('workflow run requests', () => {
  it('starts a run with its idempotency key', async () => {
    const calls = stubFetch(() => json({ run_id: 'r1', state: 'queued' }, 202))
    await startWorkflowRun({ group_id: 'g1', workflow_id: 'w1', version: '1', values: {} }, 'key-1', nodeTwo)
    expect(calls[0].headers.get('Idempotency-Key')).toBe('key-1')
    expect(calls[0].url.origin).toBe('https://node-2.test')
  })

  it('reads run events after the last sequence and skips replayed ones', async () => {
    const body = [
      'id: 4\nevent: task\ndata: {"step":"a"}\n\n',
      ': keep-alive\n\n',
      'id: 5\nevent: task\ndata: {"step":"b"}\n\n',
      'id: 6\nevent: broken\ndata: {nope\n\n',
      'id: 7\nevent: finished\ndata: {"success":true}\n\n',
    ].join('')
    const fetchImpl = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      expect(String(input)).toBe('https://node-2.test/api/v1/compute/workflow-runs/r1/events?after=4')
      const headers = new Headers(init?.headers)
      expect(headers.get('Authorization')).toBe('Bearer two')
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
    })
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    const events: WorkflowRunEvent[] = []
    const onOpen = vi.fn()

    const last = await readRunEvents('r1', { client: nodeTwo, lastEventId: 4, onEvent: (event) => events.push(event), onOpen, fetchImpl })

    expect(events.map((event) => [event.id, event.type])).toEqual([[5, 'task'], [7, 'finished']])
    expect(last).toBe(7)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('refuses a run event answer that is no event stream', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    const fetchImpl = vi.fn(async () => json({ state: 'running' }))
    await expect(readRunEvents('r1', { client: nodeOne, onEvent: () => {}, fetchImpl })).rejects.toThrow('did not answer with an event stream')
    const refused = vi.fn(async () => json({}, 403))
    await expect(readRunEvents('r1', { client: nodeOne, onEvent: () => {}, fetchImpl: refused })).rejects.toBeInstanceOf(ApiError)
  })

  it('downloads the report only as an attachment', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    const inline = vi.fn(async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }))
    await expect(downloadRunReport('r1', nodeOne, inline)).rejects.toThrow('file to save')
    const attached = vi.fn(async () => new Response('<html>', { headers: { 'Content-Disposition': 'attachment; filename="report.html"' } }))
    expect((await downloadRunReport('r1', nodeOne, attached)).filename).toBe('report.html')
  })

  it('publishes a run of this computer through the device API', async () => {
    const calls = stubFetch(() => json({ outputs: [], run_crate: { status: 'written' } }))
    const device = { baseUrl: 'http://127.0.0.1:7100/api/v1', token: 'device' }

    await publishLocalWorkflowRun('R 1', { node_id: 'node-2', bucket: 'lab', prefix: 'runs/' }, device)

    expect(calls[0].url.href).toBe('http://127.0.0.1:7100/api/v1/device/compute/runs/R%201/publish')
    expect(calls[0].method).toBe('POST')
    expect(calls[0].body).toEqual({ node_id: 'node-2', bucket: 'lab', prefix: 'runs/' })
  })

  it('reads a why answer without guessing what it leaves out', () => {
    expect(readWhyReport({ cached: true, diffs: [{ path: 'inputs.reads', before: 'v1', after: 'v2' }] })).toEqual({
      verdict: 'cached',
      summary: '',
      cache_key: null,
      deterministic: null,
      changes: [{ field: 'inputs.reads', before: 'v1', after: 'v2' }],
    })
  })
})
