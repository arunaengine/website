import { describe, expect, it, vi } from 'vitest'

vi.mock('@/composables/aruna/state', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  nodeClientReady: vi.fn(async (nodeId: string | null) => ({ nodeId })),
}))
vi.mock('@/lib/api/applets', async (importOriginal) => ({ ...(await importOriginal<object>()), listApplets: vi.fn() }))
vi.mock('@/lib/api/workflows', async (importOriginal) => ({ ...(await importOriginal<object>()), listWorkflowRuns: vi.fn() }))
vi.mock('@/composables/aruna/search', async (importOriginal) => ({ ...(await importOriginal<object>()), searchBuckets: vi.fn() }))
vi.mock('@/lib/api/automations', async (importOriginal) => ({ ...(await importOriginal<object>()), listAutomationRuns: vi.fn(), listAutomations: vi.fn() }))

import { searchBuckets } from '@/composables/aruna/search'
import { listApplets } from '@/lib/api/applets'
import { listAutomationRuns, listAutomations } from '@/lib/api/automations'
import { listWorkflowRuns } from '@/lib/api/workflows'
import { TES_GROUP_TAG, type TesState } from '@/lib/tes'
import { checkModel, evaluate, parseExpression } from './expression'
import { BucketUnanswered, createStore, findBucket, namingOf, placeOf, readOf, readSource, tableRows, touchedBy, type Answer, type ReadContext, type SourceKey } from './sources'

const NOW = Date.parse('2026-11-29T12:00:00Z')
const GROUP = 'plant'
const nodes = [{ nodeId: null, name: 'Giessen compute 1' }, { nodeId: 'n2', name: 'Giessen compute 2' }]

function context(overrides: Partial<ReadContext> = {}): ReadContext {
  return {
    groupId: GROUP,
    node: null,
    epoch: 1,
    now: NOW,
    signal: new AbortController().signal,
    nodes,
    apiBase: (nodeId) => (nodeId ? `https://${nodeId}.example` : undefined),
    listTasks: vi.fn(async () => ({ tasks: [] })),
    findBucket: async () => null,
    runsOn: true,
    workflowsOn: true,
    ...overrides,
  }
}

const task = (id: string, state: TesState, group: string, created = '2026-11-29T10:00:00Z') => ({ id, name: id, state, tags: { [TES_GROUP_TAG]: group }, executors: [], creation_time: created })
const page = <T>(items: T[]) => ({ items, next_cursor: null, total: null })

describe('reading the runs of a group', () => {
  it('names a node that did not answer, keeps only the group and never turns the gap into zero', async () => {
    vi.mocked(listWorkflowRuns).mockImplementation(async (_query, client) => {
      if ((client as { nodeId: string | null }).nodeId === 'n2') throw new Error('offline')
      return page([
        { run_id: 'w1', group_id: GROUP, workflow_id: 'f', version: '1', state: 'failed', workflow_name: 'Drought trial', created_at: '2026-11-29T09:00:00Z' },
        { run_id: 'w2', group_id: 'soil', workflow_id: 'f', version: '1', state: 'failed', created_at: '2026-11-29T09:00:00Z' },
      ] as never)
    })
    vi.mocked(listAutomationRuns).mockResolvedValue(page([]) as never)
    vi.mocked(listAutomations).mockResolvedValue(page([]) as never)
    const listTasks = vi.fn(async (_params: unknown, base?: string) => {
      if (base) throw new Error('offline')
      return { tasks: [task('t1', 'EXECUTOR_ERROR', GROUP), task('t2', 'SYSTEM_ERROR', 'soil'), task('t3', 'RUNNING', GROUP), task('t4', 'EXECUTOR_ERROR', GROUP, '2025-01-01T00:00:00Z')] }
    })
    const answer = await readSource('runs', context({ listTasks }))
    const read = readOf(answer)
    expect(read.state).toBe('partial')
    expect(read.missing).toEqual(['Giessen compute 2'])
    expect(read.rows.map((row) => row.name).sort()).toEqual(['Drought trial', 't1', 't3'])
    const failed = checkModel(parseExpression("count() from runs where state = 'Failed'"), read.fields!, 'runs')
    expect(evaluate(failed, read.rows, read.fields!).rows[0]![0]).toBe(2)
  })

  it('counts a start a group admin rejected as Rejected, not as Failed', async () => {
    vi.mocked(listWorkflowRuns).mockResolvedValue(page([]) as never)
    vi.mocked(listAutomations).mockResolvedValue(page([]) as never)
    const start = (id: string, stages: unknown[]) => ({ firing_id: id, automation_id: 'a', group_id: GROUP, state: 'failed', stages, created_at: '2026-11-29T09:00:00Z', finished_at: '2026-11-29T09:05:00Z' })
    vi.mocked(listAutomationRuns).mockImplementation(async (_query, client) => page((client as { nodeId: string | null }).nodeId ? [] : [
      start('s1', [{ name: 'review', state: 'failed', receipt: { rejected_by: 'u1' } }]),
      start('s2', [{ name: 'copy', state: 'failed', receipt: null }]),
    ]) as never)
    const read = readOf(await readSource('runs', context()))
    const count = (state: string) => evaluate(checkModel(parseExpression(`count() from runs where state = '${state}'`), read.fields!, 'runs'), read.rows, read.fields!).rows[0]![0]
    expect([count('Rejected'), count('Failed')]).toEqual([1, 1])
  })

  it('reads every node in full as ready, and a whole failure as unavailable with no rows', async () => {
    vi.mocked(listWorkflowRuns).mockResolvedValue(page([]) as never)
    vi.mocked(listAutomationRuns).mockResolvedValue(page([]) as never)
    vi.mocked(listAutomations).mockResolvedValue(page([]) as never)
    expect(readOf(await readSource('runs', context())).state).toBe('ready')
    const broken = readOf(await readSource('bucket/folder/', context()))
    expect(broken).toMatchObject({ state: 'unavailable', rows: [], note: 'There is no bucket bucket in this group.' })
  })
})

describe('finding the node of a bucket', () => {
  it('names the node that did not answer and never says the bucket is not there', async () => {
    vi.mocked(searchBuckets).mockResolvedValue({ hits: [], nodes_queried: 2, nodes_failed: 1, failed_nodes: ['n2'] })
    await expect(findBucket('images', GROUP)).rejects.toBeInstanceOf(BucketUnanswered)
    const read = readOf(await readSource('images/runs/results.tsv', context({ findBucket: (bucket) => findBucket(bucket, GROUP) })))
    expect(read).toMatchObject({ state: 'unavailable', rows: [], note: 'Giessen compute 2 did not answer.' })
  })

  it('says that node discovery failed instead of naming it as a node', async () => {
    vi.mocked(searchBuckets).mockResolvedValue({ hits: [], nodes_queried: 1, nodes_failed: 1, failed_nodes: ['partition-discovery'] })
    const alone = readOf(await readSource('images/runs/results.tsv', context({ findBucket: (bucket) => findBucket(bucket, GROUP) })))
    expect(alone).toMatchObject({ state: 'unavailable', note: 'Node discovery failed.' })

    vi.mocked(searchBuckets).mockResolvedValue({ hits: [], nodes_queried: 2, nodes_failed: 2, failed_nodes: ['n2', 'partition-discovery'] })
    const both = readOf(await readSource('images/runs/results.tsv', context({ findBucket: (bucket) => findBucket(bucket, GROUP) })))
    expect(both.note).toBe('Giessen compute 2 did not answer. Node discovery failed.')
  })

  it('finds a bucket whose exact name is on a later page of the search', async () => {
    const hit = (bucket: string, node: string) => ({ arn: '', bucket, node_id: node, group_id: GROUP, created_at: '' })
    vi.mocked(searchBuckets)
      .mockResolvedValueOnce({ hits: Array.from({ length: 50 }, (_, index) => hit(`images-${index}`, 'n1')), nodes_queried: 2, nodes_failed: 0, failed_nodes: [], next_cursor: 'c2' })
      .mockResolvedValueOnce({ hits: [hit('images', 'n3')], nodes_queried: 2, nodes_failed: 0, failed_nodes: [], next_cursor: null })
    expect(await findBucket('images', GROUP)).toBe('n3')
    expect(vi.mocked(searchBuckets).mock.calls.at(-1)?.[1]).toMatchObject({ cursor: 'c2' })
  })

  it('requires a node for duplicate bucket names across pages', async () => {
    const answer = (node: string, cursor: string | null) => ({ hits: [{ arn: '', created_at: '', bucket: 'images', group_id: GROUP, node_id: node }], nodes_queried: 2, nodes_failed: 0, failed_nodes: [], next_cursor: cursor })
    vi.mocked(searchBuckets).mockResolvedValueOnce(answer('n1', 'next')).mockResolvedValueOnce(answer('n2', null))
    expect(readOf(await readSource('images/results.tsv', context({ findBucket: (name) => findBucket(name, GROUP) }))).note).toContain('Choose a node')
  })

  it('reads active runs beyond a page of old completed tasks by their states, and stops the newest pages at the window', async () => {
    vi.mocked(listWorkflowRuns).mockResolvedValue(page([]) as never)
    vi.mocked(listAutomationRuns).mockResolvedValue(page([]) as never)
    vi.mocked(listAutomations).mockResolvedValue(page([]) as never)
    const old = '2025-01-01T00:00:00Z'
    // A node with many pages of old finished runs, and two old working runs far behind them.
    const listTasks = vi.fn(async (params: { page_token?: string; state?: TesState }, base?: string) => {
      if (base) return { tasks: [task('far', 'COMPLETE', GROUP)] }
      if (params.state === 'RUNNING') return params.page_token ? { tasks: [task('t3', 'RUNNING', GROUP, old)] } : { tasks: [task('t2', 'RUNNING', GROUP, old)], next_page_token: 'r2' }
      if (params.state) return { tasks: [] }
      const at = Number(params.page_token ?? 0)
      return { tasks: [task(`done-${at}`, 'COMPLETE', GROUP, at ? old : '2026-11-29T09:00:00Z'), task(`older-${at}`, 'COMPLETE', GROUP, old)], next_page_token: String(at + 1) }
    })
    const read = readOf(await readSource('runs', context({ listTasks })))
    expect(read.rows.map((row) => row.name).sort()).toEqual(['done-0', 'far', 't2', 't3'])
    expect(read.note ?? '').not.toContain('Only the newest')
    const here = listTasks.mock.calls.filter(([, base]) => !base).map(([params]) => `${params.state ?? 'newest'} ${params.page_token ?? ''}`.trim())
    expect(here.sort()).toEqual(['CANCELING', 'INITIALIZING', 'PAUSED', 'QUEUED', 'RUNNING', 'RUNNING r2', 'newest'])
    expect(listTasks.mock.calls.filter(([, base]) => base)).toHaveLength(1)
  })

  it('asks for no working state while every newest page is inside the window', async () => {
    vi.mocked(listWorkflowRuns).mockResolvedValue(page([]) as never)
    vi.mocked(listAutomationRuns).mockResolvedValue(page([]) as never)
    vi.mocked(listAutomations).mockResolvedValue(page([]) as never)
    const listTasks = vi.fn(async (params: { page_token?: string; state?: TesState }) =>
      params.page_token ? { tasks: [task('t2', 'COMPLETE', GROUP)] } : { tasks: [task('t1', 'RUNNING', GROUP)], next_page_token: 'p2' })
    const read = readOf(await readSource('runs', context({ listTasks })))
    expect(read.rows.map((row) => row.name).sort()).toEqual(['t1', 't2'])
    expect(listTasks.mock.calls.every(([params]) => !params.state)).toBe(true)
  })

  it('stops newest pages as soon as any task falls outside the window even if the last is active', async () => {
    vi.mocked(listWorkflowRuns).mockResolvedValue(page([]) as never)
    vi.mocked(listAutomationRuns).mockResolvedValue(page([]) as never)
    vi.mocked(listAutomations).mockResolvedValue(page([]) as never)
    const old = '2025-01-01T00:00:00Z'
    const listTasks = vi.fn(async (params: { page_token?: string; state?: TesState }, base?: string) => {
      if (base) return { tasks: [] }
      if (params.state === 'RUNNING') return { tasks: [task('old-run', 'RUNNING', GROUP, old)] }
      if (params.state) return { tasks: [] }
      if (params.page_token) return { tasks: [task('never-read', 'COMPLETE', GROUP, old)] }
      return { tasks: [task('old-done', 'COMPLETE', GROUP, old), task('old-run', 'RUNNING', GROUP, old)], next_page_token: 'p2' }
    })
    const read = readOf(await readSource('runs', context({ listTasks })))
    expect(read.rows.map((row) => row.name)).toEqual(['old-run'])
    expect(listTasks.mock.calls.filter(([p, b]) => !b && !p.state).map(([p]) => p.page_token)).toEqual([undefined])
    expect(listTasks.mock.calls.filter(([p, b]) => !b && p.state).map(([p]) => p.state).sort()).toEqual(['CANCELING', 'INITIALIZING', 'PAUSED', 'QUEUED', 'RUNNING'])
  })

  it('says a bucket is not there only when every node answered', async () => {
    vi.mocked(searchBuckets).mockResolvedValue({ hits: [], nodes_queried: 2, nodes_failed: 0, failed_nodes: [] })
    const read = readOf(await readSource('images/runs/', context({ findBucket: (bucket) => findBucket(bucket, GROUP) })))
    expect(read.note).toBe('There is no bucket images in this group.')
  })
})

describe('the shared reads', () => {
  function deferred() {
    const calls: Array<{ key: SourceKey; resolve: (answer: Answer) => void }> = []
    const run = (key: SourceKey) => new Promise<Answer>((resolve) => calls.push({ key, resolve }))
    return { calls, run }
  }
  const answer = (count: number): Answer => ({ rows: Array.from({ length: count }, (_, index) => ({ name: `r${index}` })), fields: { name: 'text' }, missing: [], cut: null, note: null, failed: null })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('drops the answer of an older read and the answer of another group', async () => {
    const { calls, run } = deferred()
    const store = createStore(run, () => 30, () => 1)
    const plant = store.hold({ epoch: 1, groupId: 'plant', from: 'runs', node: null }, false)
    const soil = store.hold({ epoch: 1, groupId: 'soil', from: 'runs', node: null }, false)
    void store.refresh(plant, { epoch: 1, groupId: 'plant', from: 'runs', node: null })
    expect(calls.map((call) => call.key.groupId)).toEqual(['plant', 'soil', 'plant'])
    calls[2]!.resolve(answer(3))
    calls[0]!.resolve(answer(9))
    calls[1]!.resolve(answer(5))
    await settle()
    expect(plant.read.value.rows).toHaveLength(3)
    expect(soil.read.value.rows).toHaveLength(5)
  })

  it('drops an answer that arrives after the session changed, and stays loading', async () => {
    const { calls, run } = deferred()
    let epoch = 1
    const store = createStore(run, () => 30, () => epoch)
    const entry = store.hold({ epoch: 1, groupId: 'plant', from: 'runs', node: null }, false)
    epoch = 2
    calls[0]!.resolve(answer(4))
    await settle()
    expect(entry.read.value.state).toBe('loading')
    expect(entry.read.value.rows).toEqual([])
  })

  it('shares one read between windows and ends it with the last one', () => {
    const { calls, run } = deferred()
    const store = createStore(run, () => 30, () => 1)
    const key = { epoch: 1, groupId: 'plant', from: 'runs', node: null }
    const first = store.hold(key, false)
    const second = store.hold(key, false)
    expect(first).toBe(second)
    expect(calls).toHaveLength(1)
    store.release(first)
    expect(store.size()).toBe(1)
    store.release(second)
    expect(store.size()).toBe(0)
  })

  it('reads again only the held sources a portal signal touches', () => {
    const { calls, run } = deferred()
    const store = createStore(run, () => 30, () => 1)
    for (const from of ['runs', 'applets', 'datasets', 'plant-raw/reads/']) store.hold({ epoch: 1, groupId: 'plant', from, node: null }, false)
    calls.length = 0

    store.refreshWhere((key) => touchedBy(['runs'], key.from))
    store.refreshWhere((key) => touchedBy(['objects', 'usage'], key.from))
    expect(calls.map((call) => call.key.from)).toEqual(['runs', 'plant-raw/reads/'])

    calls.length = 0
    store.refreshWhere((key) => touchedBy(['workbench'], key.from))
    expect(calls.map((call) => call.key.from)).toEqual(['runs', 'applets', 'datasets', 'plant-raw/reads/'])
  })
})

describe('touchedBy', () => {
  it('maps each signal to the sources that show what it changed', () => {
    expect(touchedBy(['runs'], 'tool_runs')).toBe(true)
    expect(touchedBy(['automations'], 'workflows')).toBe(true)
    expect(touchedBy(['notebooks'], 'sessions')).toBe(true)
    expect(touchedBy(['datasets'], 'datasets')).toBe(true)
    expect(touchedBy(['buckets'], 'plant-results/deseq2/results.tsv')).toBe(true)
    expect(touchedBy(['runs'], 'applets')).toBe(false)
    expect(touchedBy(['datasets'], 'plant-raw/')).toBe(false)
    expect(touchedBy(['secrets', 'vault'], 'runs')).toBe(false)
  })
})

describe('places and files', () => {
  it('tells named sources, buckets, folders and table files apart', () => {
    expect(placeOf('runs').type).toBe('named')
    expect(placeOf('plant-raw/')).toEqual({ type: 'folder', bucket: 'plant-raw', prefix: '' })
    expect(placeOf('plant-raw/reads/')).toEqual({ type: 'folder', bucket: 'plant-raw', prefix: 'reads/' })
    expect(placeOf('plant-results/deseq2/results.tsv')).toMatchObject({ type: 'file', bucket: 'plant-results', key: 'deseq2/results.tsv', delimiter: '\t' })
    expect(placeOf('results.tsv').type).toBe('unknown')
    expect(placeOf('plant/reads/a.fastq.gz').type).toBe('unknown')
  })

  it('names each source so it cannot be misread', () => {
    expect(namingOf('runs', 'Plant genomics').label).toBe('Your runs and workflow runs in Plant genomics')
    expect(namingOf('tool_runs', 'Plant genomics').label).toBe('Your tool runs in Plant genomics')
    expect(namingOf('plant-raw/', 'Plant genomics').label).toBe('Files in the bucket plant-raw')
    expect(namingOf('plant-raw/reads/', 'Plant genomics').label).toBe('Files in plant-raw/reads/')
    expect(namingOf('plant-results/deseq2/results.tsv', 'Plant genomics').label).toBe('Rows of results.tsv in plant-results/deseq2/')
    expect(namingOf('runs', 'x').word('minutes')).toBe('duration')
    expect(namingOf('b/r.tsv', 'x').word('gene_id')).toBe('gene id')
  })

  it('reads a column of numbers with NA as numbers, and names columns without a header', () => {
    const { rows, fields } = tableRows([['gene_id', 'padj', '', 'padj'], ['AT1', '0.01', 'x', '1'], ['AT2', 'NA', 'y', '2'], ['AT3', '1e-5', '', '3']])
    expect(fields).toEqual({ gene_id: 'text', padj: 'number', 'column 3': 'text', 'padj 4': 'number' })
    expect(rows[1]).toEqual({ gene_id: 'AT2', padj: null, 'column 3': 'y', 'padj 4': 2 })
    expect(rows[2]!['column 3']).toBeNull()
  })

  it('gives a repeated column name a number no other column has, so no cell is lost', () => {
    const { rows, fields } = tableRows([['x', 'x', 'x 2', 'x'], ['a', 'b', 'c', 'd']])
    expect(Object.keys(fields)).toEqual(['x', 'x 3', 'x 2', 'x 4'])
    expect(rows[0]).toEqual({ x: 'a', 'x 3': 'b', 'x 2': 'c', 'x 4': 'd' })
  })

  it('keeps numeric IDs with leading zeros or outside the safe integer range as text', () => {
    const { rows, fields } = tableRows([['id', 'big', 'n'], ['001', '9007199254740993', '0'], ['010', '1', '2']])
    expect(fields).toEqual({ id: 'text', big: 'text', n: 'number' })
    expect(rows).toEqual([
      { id: '001', big: '9007199254740993', n: 0 },
      { id: '010', big: '1', n: 2 },
    ])
    expect(tableRows([['x'], ['1.'], ['1.e-3']]).fields).toEqual({ x: 'number' })
  })
})

describe('reading the applets of a group', () => {
  it('prefers the host node copy so live remote applets do not appear Not served', async () => {
    const base = { applet_id: 'a1', group_id: GROUP, name: 'Bakta', host: 'bakta.apps.example', host_node: 'n2', lifecycle: 'live', created_at: '2026-11-29T09:00:00Z' }
    vi.mocked(listApplets).mockImplementation(async (_query, client) =>
      page([(client as { nodeId: string | null }).nodeId === 'n2' ? { ...base, serving: 'live' } : { ...base, serving: 'gone' }]) as never)
    const read = readOf(await readSource('applets', context()))
    expect(read.rows).toEqual([expect.objectContaining({ name: 'Bakta', state: 'Live' })])
    const live = checkModel(parseExpression("count() from applets where state = 'Live'"), read.fields!, 'applets')
    expect(evaluate(live, read.rows, read.fields!).rows[0]![0]).toBe(1)
  })
})
