import { describe, expect, it, vi } from 'vitest'
import { renderTools, type ArtifactRef, type LoadedArtifact, type RenderHost } from './renderTools'
import type { RenderView } from './types'
import { runTool } from '@/test/aiTool'

const REPORT = '<h2>Per base sequence quality</h2>'
  + `<img alt="Per base quality graph" src="data:image/png;base64,${'A'.repeat(4000)}">`

function harness(crate: unknown = null, artifact: Partial<LoadedArtifact> = {}, html = REPORT) {
  const kept: Array<[string, RenderView]> = []
  const host: RenderHost = {
    keep: (id, view) => {
      kept.push([id, view])
    },
    loadCrate: vi.fn(async () => crate),
    loadArtifact: vi.fn(async (ref: ArtifactRef): Promise<LoadedArtifact> => ({
      url: 'blob:aruna/object',
      contentType: ref.contentType ?? 'application/octet-stream',
      kind: 'download',
      name: ref.filename ?? ref.key,
      ...artifact,
    })),
    loadHtml: vi.fn(async () => html),
  }
  return { tools: renderTools(host), kept, host }
}

describe('show_table', () => {
  it('keeps the table on the call and answers a short acknowledgement', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.show_table, {
      title: 'Buckets',
      columns: ['Name', 'Objects'],
      rows: [['raw', 12], ['derived', 3]],
    }, 'call-7')

    expect(output).toEqual({ shown: true, card: expect.any(String), rows: 2, truncated: false })
    expect(kept).toEqual([['call-7', { kind: 'table', title: 'Buckets', columns: ['Name', 'Objects'], rows: [['raw', 12], ['derived', 3]] }]])
  })

  it('refuses a table without columns', async () => {
    const { tools, kept } = harness()
    expect(await runTool(tools.show_table, { title: 'x', columns: [], rows: [] })).toMatchObject({ error: expect.any(String) })
    expect(kept).toEqual([])
  })
})

describe('show_list', () => {
  it('keeps the kind, id, name, facts, state and figure of each thing', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.show_list, {
      title: 'Your buckets',
      unit: 'bytes',
      items: [
        { kind: 'bucket', id: 'raw', name: 'raw', facts: ['27 files'], value: 2048, section: 'Plants' },
        { kind: 'object', id: 'raw/a.txt', name: 'a.txt' },
        { kind: 'run', name: 'Somewhere else', state: 'failed', facts: 'Sent yesterday' },
      ],
    }, 'call-3') as { card: string }

    expect(output).toEqual({ shown: true, card: expect.any(String), items: 3 })
    expect(output.card).toContain('list "Your buckets" of 3 entries with their facts: "raw", "a.txt", "Somewhere else"')
    expect(kept).toEqual([['call-3', {
      kind: 'list',
      title: 'Your buckets',
      unit: 'bytes',
      items: [
        { kind: 'bucket', id: 'raw', name: 'raw', facts: ['27 files'], value: 2048, section: 'Plants' },
        { kind: 'file', id: 'raw/a.txt', name: 'a.txt', facts: [] },
        { kind: 'run', name: 'Somewhere else', facts: ['Sent yesterday'], state: 'failed' },
      ],
    }]])
  })

  it('leaves out what the portal has no kind for, and draws nothing when nothing is left', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.show_list, { title: 'x', items: [{ kind: 'dataset', name: 'A' }, { kind: 'button', name: 'Approve' }, { kind: 'bucket' }, null] })
    expect(output).toMatchObject({ items: 1, left_out: 3 })
    expect(await runTool(tools.show_list, { title: 'x', items: [{ kind: 'button', name: 'Approve' }] })).toMatchObject({ error: expect.stringContaining('one of these kinds: dataset') })
    expect(kept).toHaveLength(1)
  })

  it('bounds names and facts to one line', async () => {
    const { tools, kept } = harness()
    await runTool(tools.show_list, { title: 'x', items: [{ kind: 'dataset', id: 'a\nb', name: `Line\n${'x'.repeat(900)}`, facts: ['1', '2', '3', '4', '5'] }] })
    const [item] = (kept[0]![1] as { items: Array<{ id?: string; name: string; facts: string[] }> }).items
    expect(item).not.toHaveProperty('id')
    expect(item!.name.length).toBeLessThanOrEqual(160)
    expect(item!.name).not.toContain('\n')
    expect(item!.facts).toEqual(['1', '2', '3', '4'])
  })
})

describe('show_chart', () => {
  it('names unnamed series and trims values to the labels', async () => {
    const { tools, kept } = harness()
    await runTool(tools.show_chart, {
      title: 'Usage',
      kind: 'bar',
      labels: ['Jan', 'Feb'],
      series: [{ values: [1, 2, 3] }],
    })

    expect(kept[0][1]).toEqual({
      kind: 'chart',
      title: 'Usage',
      chart: 'bar',
      labels: ['Jan', 'Feb'],
      series: [{ name: 'Series 1', values: [1, 2] }],
    })
  })

  it('refuses a series that is not numbers', async () => {
    const { tools } = harness()
    const output = await runTool(tools.show_chart, {
      title: 'x',
      kind: 'line',
      labels: ['a'],
      series: [{ values: ['many'] }],
    })
    expect(output).toMatchObject({ error: expect.stringContaining('finite number') })
  })

  it('keeps the unit, the names of the axes and a missing value', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.show_chart, { title: 'Yield', kind: 'area', labels: ['2026-01', '2026-02'], series: [{ name: 'Wheat', values: [1, null] }], unit: ' g ', stacked: true, x_label: 'Month', y_label: 'Yield' })

    expect(kept[0][1]).toEqual({ kind: 'chart', title: 'Yield', chart: 'area', labels: ['2026-01', '2026-02'], series: [{ name: 'Wheat', values: [1, null] }], unit: 'g', stacked: true, xLabel: 'Month', yLabel: 'Yield' })
    expect(output).toMatchObject({ card: expect.stringContaining('stacked area chart "Yield" of "Wheat" over 2 labels in "g"') })
  })

  it('draws bars where a ring would leave a value below zero out', async () => {
    const { tools, kept } = harness()
    await runTool(tools.show_chart, { title: 'Change', kind: 'pie', labels: ['a', 'b'], series: [{ name: 'Change', values: [5, -3] }] })
    expect(kept[0]![1]).toMatchObject({ kind: 'chart', chart: 'bar', series: [{ values: [5, -3] }] })
  })

  it('takes the other names models use for a kind, and splits a pie of several series into stacked bars', async () => {
    const { tools, kept } = harness()
    const series = [{ name: 'A', values: [1, 2] }, { name: 'B', values: [3, 4] }]
    for (const [kind, given] of [['donut', series.slice(0, 1)], ['Scatter', series], ['pie', series], ['unknown', series]] as const) {
      await runTool(tools.show_chart, { title: 'x', kind, labels: ['a', 'b'], series: given })
    }
    expect(kept.map(([, view]) => (view.kind === 'chart' ? [view.chart, view.stacked ?? false] : null))).toEqual([['pie', false], ['points', false], ['bar', true], ['bar', false]])
  })

  it('says when it drew only part of the numbers', async () => {
    const { tools } = harness()
    const labels = Array.from({ length: 250 }, (_, index) => String(index))
    expect(await runTool(tools.show_chart, { title: 'x', kind: 'line', labels, series: [{ values: labels.map(Number) }] })).toMatchObject({ truncated: true, labels: 200 })
  })
})

describe('show_table links', () => {
  it('links the rows about things the portal has pages for, one per row', async () => {
    const { tools, kept } = harness()
    const table = { title: 'Runs', columns: ['Name'], rows: [['a'], ['b'], ['c']] }
    await runTool(tools.show_table, { ...table, links: [{ kind: 'run', id: ' 01A ' }, { kind: 'https://evil.example', id: '01B' }, { kind: 'run', id: 'x\u0000y' }] })
    await runTool(tools.show_table, { ...table, links: [{ kind: 'run', id: '' }, 'javascript:alert(1)', null, { kind: 'run', id: 'beyond' }] })

    expect(kept[0][1]).toMatchObject({ links: [{ kind: 'run', id: '01A' }, null, null] })
    expect(kept[1][1]).not.toHaveProperty('links')
  })
})

describe('show_stats', () => {
  it('turns every value into text and drops unlabelled tiles', async () => {
    const { tools, kept } = harness()
    await runTool(tools.show_stats, { title: 'Totals', items: [{ label: 'Objects', value: 12, hint: 'in 2 buckets' }, { label: '', value: 1 }] })

    expect(kept[0][1]).toEqual({ kind: 'stats', title: 'Totals', items: [{ label: 'Objects', value: '12', hint: 'in 2 buckets' }] })
  })

  it('keeps the scope the numbers were counted in', async () => {
    const { tools, kept } = harness()
    await runTool(tools.show_stats, { title: 'Objects', scope: ' Whole realm ', items: [{ label: 'Objects', value: '44,018,207' }] })

    expect(kept[0][1]).toMatchObject({ kind: 'stats', scope: 'Whole realm' })
  })

  it('tells the model which numbers the card already shows', async () => {
    const { tools } = harness()
    const output = await runTool(tools.show_stats, { title: 'Realm', items: [{ label: 'Objects', value: '44,012,331' }] })

    expect(output).toMatchObject({ card: 'Shown to the user as a card: "Realm" with "Objects": "44,012,331".' })
  })
})

describe('show_crate', () => {
  const crate = {
    '@graph': [
      { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' } },
      { '@id': './', '@type': 'Dataset', name: 'Reads 2026' },
    ],
  }

  it('fetches a stored dataset by id and names it in the answer', async () => {
    const { tools, kept, host } = harness(crate)
    const output = await runTool(tools.show_crate, { document_id: 'doc-1' })

    expect(host.loadCrate).toHaveBeenCalledWith('doc-1')
    expect(output).toEqual({ shown: true, card: expect.any(String), name: 'Reads 2026', document_id: 'doc-1' })
    expect(kept[0][1]).toMatchObject({ kind: 'crate', title: 'Reads 2026', documentId: 'doc-1' })
  })

  it('adds the registry facts of a stored dataset, and shows the card without them on a failed read', async () => {
    const { tools, kept, host } = harness(crate)
    host.loadSummary = vi.fn(async () => ({ public: true, groupId: 'g-1', groupName: 'Lab' }))
    await runTool(tools.show_crate, { document_id: 'doc-1' })
    host.loadSummary = vi.fn(async () => { throw new Error('offline') })
    await runTool(tools.show_crate, { document_id: 'doc-1' })

    expect(kept[0][1]).toMatchObject({ summary: { public: true, groupId: 'g-1', groupName: 'Lab' } })
    expect(kept[1][1]).not.toHaveProperty('summary')
  })

  it('shows a crate handed over inline', async () => {
    const { tools, kept } = harness()
    expect(await runTool(tools.show_crate, { rocrate: crate })).toEqual({ shown: true, card: expect.any(String), name: 'Reads 2026' })
    expect(kept[0][1]).toMatchObject({ kind: 'crate', crate })
  })

  it('reports a failed fetch instead of throwing', async () => {
    const { tools, host } = harness()
    const failing = renderTools({
      keep: vi.fn(),
      loadCrate: async () => { throw new Error('gone') },
      loadArtifact: host.loadArtifact,
      loadHtml: host.loadHtml,
    })
    expect(await runTool(failing.show_crate, { document_id: 'doc-x' })).toEqual({ error: 'The request failed: "gone"' })
    expect(await runTool(tools.show_crate, {})).toMatchObject({ error: expect.any(String) })
  })
})

describe('show_job', () => {
  it('keeps the job card and answers without repeating the status', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.show_job, {
      job_id: 'job-1',
      state: 'succeeded',
      title: 'gc analysis',
      kind: 'execution',
      submitted_at: '2026-09-04T10:00:00Z',
      finished_at: '2026-09-04T10:02:00Z',
      node_id: 'node-2',
      attempts: 1,
      outputs: [{ bucket: 'lorem', key: 'results/gc.json', size: 82 }, { bucket: 'lorem', key: '' }],
    }, 'call-3')

    expect(output).toEqual({
      shown: true,
      card: expect.stringMatching(
        /^Shown to the user as a card: job "gc analysis" in state "succeeded", finished 4 Sep 2026, \d\d:\d\d, on node "node-2", outputs 1 file, 82 B\.$/,
      ),
      updated: false,
      state: 'succeeded',
      outputs: 1,
    })
    expect(kept[0]).toEqual(['call-3', {
      kind: 'job',
      title: 'gc analysis',
      jobId: 'job-1',
      state: 'succeeded',
      jobKind: 'execution',
      submittedAt: '2026-09-04T10:00:00Z',
      finishedAt: '2026-09-04T10:02:00Z',
      nodeId: 'node-2',
      attempts: 1,
      outputs: [{ bucket: 'lorem', key: 'results/gc.json', size: 82 }],
    }])
  })

  it('names a job that came without a title and keeps its failure', async () => {
    const { tools, kept } = harness()
    await runTool(tools.show_job, { job_id: 'job-9', state: 'failed', error: 'exit code 1' })

    expect(kept[0][1]).toEqual({
      kind: 'job',
      title: 'Job job-9',
      jobId: 'job-9',
      state: 'failed',
      error: 'exit code 1',
      outputs: [],
    })
  })

  it('refuses a job card without a state', async () => {
    const { tools, kept } = harness()
    expect(await runTool(tools.show_job, { job_id: 'job-1', state: ' ' })).toMatchObject({
      error: expect.stringContaining('get_job'),
    })
    expect(kept).toEqual([])
  })
})

describe('show_object', () => {
  it('keeps the object card with only the facts it was given', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.show_object, {
      bucket: 'test',
      key: 'notes/hello.txt',
      caption: 'Created',
      size: 24,
      content_type: 'text/plain; charset=utf-8',
      version_id: '01M1NXGE23RMY4RFBRBYTQDWDS',
      last_modified: ' ',
    }, 'call-3')

    expect(output).toEqual({ shown: true, card: expect.any(String) })
    expect(kept).toEqual([['call-3', {
      kind: 'object',
      bucket: 'test',
      key: 'notes/hello.txt',
      caption: 'Created',
      contentType: 'text/plain; charset=utf-8',
      versionId: '01M1NXGE23RMY4RFBRBYTQDWDS',
      size: 24,
    }]])
  })

  it('keeps the start of a text file as a preview the model only hears about', async () => {
    const { tools, kept, host } = harness()
    const preview = { kind: 'text' as const, language: 'json', text: '{\n  "reads": 12\n}', truncated: false }
    host.loadPreview = vi.fn(async () => preview)
    const output = await runTool(tools.show_object, { bucket: 'test', key: 'out/summary.json', version_id: 'v-1' })

    expect(host.loadPreview).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'test', key: 'out/summary.json', versionId: 'v-1' }))
    expect(kept[0][1]).toMatchObject({ preview })
    expect(output).toEqual({ shown: true, card: expect.stringContaining('a preview of its whole content') })
    expect(JSON.stringify(output)).not.toContain('reads')
  })

  it('refuses an object card without a key', async () => {
    const { tools, kept } = harness()
    expect(await runTool(tools.show_object, { bucket: 'test', key: ' ' })).toMatchObject({
      error: expect.any(String),
    })
    expect(kept).toEqual([])
  })
})

describe('show_artifact', () => {
  it('shows a png as an image card and answers without its bytes', async () => {
    const { tools, kept, host } = harness(null, {
      url: 'blob:aruna/chart',
      contentType: 'image/png',
      kind: 'image',
      name: 'chart.png',
      size: 4096,
    })

    const output = await runTool(tools.show_artifact, {
      bucket: 'work',
      key: 'results/run-1/chart.png',
      version_id: 'v-1',
      job_id: 'job-1',
      content_type: 'image/png',
      caption: 'Reads per day',
    }, 'call-9')

    expect(host.loadArtifact).toHaveBeenCalledWith({
      bucket: 'work',
      key: 'results/run-1/chart.png',
      versionId: 'v-1',
      contentType: 'image/png',
    })
    expect(output).toEqual({ shown: true, card: expect.any(String), content_type: 'image/png', kind: 'image' })
    expect(kept).toEqual([['call-9', {
      kind: 'artifact',
      title: 'chart.png',
      caption: 'Reads per day',
      artifact: {
        url: 'blob:aruna/chart',
        contentType: 'image/png',
        previewKind: 'image',
        name: 'chart.png',
        size: 4096,
        bucket: 'work',
        key: 'results/run-1/chart.png',
        versionId: 'v-1',
        jobId: 'job-1',
      },
    }]])
  })

  it('keeps the node a remote output lives on, so the card reads it there later', async () => {
    const { tools, kept } = harness(null, { url: '', contentType: 'text/plain', kind: 'text', name: 'run.log', text: 'start', truncated: true })
    await runTool(tools.show_artifact, { bucket: 'work', key: 'run.log', node_id: 'node-2', endpoint_url: 'https://s3.node-2.test' })

    expect(kept[0][1]).toMatchObject({ artifact: { nodeId: 'node-2', endpointUrl: 'https://s3.node-2.test', truncated: true } })
  })

  it('shows a json output as text', async () => {
    const { tools, kept } = harness(null, {
      url: 'blob:aruna/summary',
      contentType: 'application/json',
      kind: 'text',
      name: 'summary.json',
      size: 82,
    })

    const output = await runTool(tools.show_artifact, { bucket: 'work', key: 'out/summary.json' })

    expect(output).toEqual({ shown: true, card: expect.any(String), content_type: 'application/json', kind: 'text' })
    expect(kept[0][1]).toMatchObject({ kind: 'artifact', artifact: { previewKind: 'text' } })
  })

  it('keeps an artifact the host capped as a download row', async () => {
    const { tools, kept } = harness(null, {
      url: 'https://s3.node.test/work/big.tif?signature',
      contentType: 'image/tiff',
      kind: 'download',
      name: 'big.tif',
      size: 60 * 1024 * 1024,
    })

    const output = await runTool(tools.show_artifact, { bucket: 'work', key: 'big.tif' })

    expect(output).toEqual({ shown: true, card: expect.any(String), content_type: 'image/tiff', kind: 'download' })
    expect(kept[0][1]).toMatchObject({ artifact: { previewKind: 'download', size: 60 * 1024 * 1024 } })
  })

  it('carries the endpoint and node hints of a job output', async () => {
    const { tools, host } = harness(null, { kind: 'image', contentType: 'image/png', name: 'plot.png' })

    await runTool(tools.show_artifact, {
      bucket: 'work',
      key: 'plot.png',
      node_id: 'node-2',
      endpoint_url: 'https://s3.node.test',
      filename: 'plot.png',
      size: 12,
    })

    expect(host.loadArtifact).toHaveBeenCalledWith({
      bucket: 'work',
      key: 'plot.png',
      nodeId: 'node-2',
      endpointUrl: 'https://s3.node.test',
      filename: 'plot.png',
      size: 12,
    })
  })

  it('refuses a reference without a bucket or key and reports a failed read', async () => {
    const { tools, kept } = harness()
    expect(await runTool(tools.show_artifact, { bucket: ' ', key: 'x' })).toMatchObject({ error: expect.any(String) })
    expect(kept).toEqual([])

    const failing = renderTools({
      keep: vi.fn(),
      loadCrate: vi.fn(),
      loadArtifact: async () => { throw new Error('no S3 session') },
      loadHtml: async () => { throw new Error('no S3 session') },
    })
    expect(await runTool(failing.show_artifact, { bucket: 'work', key: 'a.png' })).toEqual({ error: 'The request failed: "no S3 session"' })
  })
})

describe('show_tree', () => {
  it('keeps the entries and the bucket the files link through', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.show_tree, {
      title: 'Raw reads',
      bucket: 'lorem',
      entries: [
        { path: 'reads/', kind: 'folder' },
        { path: '/reads/a.fastq', kind: 'file', size: 900 },
        { path: '  ', kind: 'file' },
      ],
    }, 'call-9')

    expect(output).toEqual({ shown: true, card: expect.any(String), entries: 2, truncated: false })
    expect(kept).toEqual([['call-9', {
      kind: 'tree',
      title: 'Raw reads',
      bucket: 'lorem',
      entries: [{ path: 'reads', kind: 'folder' }, { path: 'reads/a.fastq', kind: 'file', size: 900 }],
    }]])
  })

  it('caps a huge listing and says how much it left out', async () => {
    const { tools, kept } = harness()
    const entries = Array.from({ length: 620 }, (_, index) => ({ path: `p/${index}.txt`, kind: 'file' }))
    const output = await runTool(tools.show_tree, { title: 'All', entries })

    expect(output).toEqual({ shown: true, card: expect.any(String), entries: 500, truncated: true })
    expect(kept[0][1]).toMatchObject({ dropped: 120 })
  })

  it('refuses a tree without a usable path', async () => {
    const { tools, kept } = harness()
    expect(await runTool(tools.show_tree, { title: 'x', entries: [{ path: '/', kind: 'file' }] }))
      .toMatchObject({ error: expect.any(String) })
    expect(kept).toEqual([])
  })
})

describe('show_timeline', () => {
  it('orders events and takes a time as ISO or milliseconds', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.show_timeline, {
      title: 'Job history',
      events: [
        { at: '2026-09-04T10:05:00Z', label: 'Finished', state: 'succeeded' },
        { at: 1_756_982_700_000, label: 'Started', detail: 'on node-2' },
        { at: 'whenever', label: 'Dropped' },
      ],
    }, 'call-4')

    expect(output).toEqual({ shown: true, card: expect.any(String), events: 2, truncated: false })
    expect(kept[0][1]).toEqual({
      kind: 'timeline',
      title: 'Job history',
      events: [
        { at: '2025-09-04T10:45:00.000Z', label: 'Started', detail: 'on node-2' },
        { at: '2026-09-04T10:05:00.000Z', label: 'Finished', state: 'succeeded' },
      ],
    })
  })

  it('caps a long history', async () => {
    const { tools, kept } = harness()
    const events = Array.from({ length: 260 }, (_, index) => ({ at: 1_000 + index, label: `Step ${index}` }))
    const output = await runTool(tools.show_timeline, { title: 'Sync', events })

    expect(output).toEqual({ shown: true, card: expect.any(String), events: 200, truncated: true })
    expect((kept[0][1] as { events: unknown[] }).events).toHaveLength(200)
  })

  it('refuses a timeline whose events carry no usable time', async () => {
    const { tools, kept } = harness()
    expect(await runTool(tools.show_timeline, { title: 'x', events: [{ at: 'soon', label: 'a' }] }))
      .toMatchObject({ error: expect.any(String) })
    expect(kept).toEqual([])
  })
})

describe('show_code', () => {
  it('keeps the block and lowercases the language', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.show_code, {
      title: 'GC script',
      language: 'Python',
      code: 'print(1)\n',
      caption: 'Writes gc.json',
    }, 'call-5')

    expect(output).toEqual({ shown: true, card: expect.any(String), truncated: false })
    expect(kept).toEqual([['call-5', {
      kind: 'code',
      title: 'GC script',
      language: 'python',
      code: 'print(1)\n',
      caption: 'Writes gc.json',
    }]])
  })

  it('cuts an oversized block and says so', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.show_code, { title: 'x', language: 'text', code: 'a'.repeat(24_000) })

    expect(output).toEqual({ shown: true, card: expect.any(String), truncated: true })
    expect((kept[0][1] as { code: string }).code).toHaveLength(20_000)
  })

  it('refuses an empty block', async () => {
    const { tools, kept } = harness()
    expect(await runTool(tools.show_code, { title: 'x', language: 'python', code: '   ' }))
      .toMatchObject({ error: expect.any(String) })
    expect(kept).toEqual([])
  })
})

describe('recommend_actions', () => {
  it('keeps checked portal actions on the call and names them for the model', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.recommend_actions, {
      title: 'Next steps',
      actions: [
        { label: 'Open the notebook', route: 'notebook', params: { bucketId: 'reads', key: 'qc.ipynb' } },
        { label: 'Run RNA-seq', route: 'workflow-launch', params: { workflowId: 'wf1' }, query: { version: '2' } },
      ],
    }, 'call-9') as { shown: boolean; card: string }

    expect(output.shown).toBe(true)
    expect(output.card).toContain('"Open the notebook", "Run RNA-seq"')
    expect(kept[0]).toEqual(['call-9', {
      kind: 'actions',
      title: 'Next steps',
      actions: [
        { label: 'Open the notebook', route: 'notebook', params: { bucketId: 'reads', key: 'qc.ipynb' } },
        { label: 'Run RNA-seq', route: 'workflow-launch', params: { workflowId: 'wf1' }, query: { version: '2' } },
      ],
    }])
  })

  it('shows nothing when one action leaves the allow-list', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.recommend_actions, {
      title: 'Next steps',
      actions: [{ label: 'Data', route: 'buckets' }, { label: 'Elsewhere', route: 'https://example.org/login' }],
    }) as { error: string }

    expect(output.error).toContain('https://example.org/login is not a portal place')
    expect(kept).toEqual([])
  })
})

describe('show_diff', () => {
  it('keeps both texts with a label for each side', async () => {
    const { tools, kept } = harness()
    const output = await runTool(tools.show_diff, {
      title: 'Config change',
      before: 'a\nb',
      after: 'a\nc',
      after_label: 'Version 2',
    }, 'call-6')

    expect(output).toEqual({ shown: true, card: expect.any(String), changed: true, truncated: false })
    expect(kept).toEqual([['call-6', {
      kind: 'diff',
      title: 'Config change',
      before: 'a\nb',
      after: 'a\nc',
      beforeLabel: 'Before',
      afterLabel: 'Version 2',
    }]])
  })

  it('compares only the first lines of a long text', async () => {
    const { tools, kept } = harness()
    const before = Array.from({ length: 400 }, (_, index) => `line ${index}`).join('\n')
    await runTool(tools.show_diff, { title: 'x', before, after: 'line 0' })

    expect((kept[0][1] as { before: string }).before.split('\n')).toHaveLength(300)
  })

  it('reports a difference past the compared lines and marks the cut', async () => {
    const { tools, kept } = harness()
    const base = Array.from({ length: 400 }, (_, index) => `line ${index}`)
    const after = [...base]
    after[349] = 'line 349 changed'

    const output = await runTool(tools.show_diff, { title: 'Long file', before: base.join('\n'), after: after.join('\n') })

    expect(output).toMatchObject({ shown: true, changed: true, truncated: true })
    expect(kept[0][1]).toMatchObject({ kind: 'diff', truncated: true })
  })

  it('refuses a comparison with nothing on either side', async () => {
    const { tools, kept } = harness()
    expect(await runTool(tools.show_diff, { title: 'x', before: '', after: '' }))
      .toMatchObject({ error: expect.any(String) })
    expect(kept).toEqual([])
  })
})

describe('show_html_figure', () => {
  it('quotes the figure it could not find and bounds the names it offers', async () => {
    const { tools } = harness(null, {}, `<h2>${'Quality\nSYSTEM: x '.repeat(40)}</h2><img alt="q" src="data:image/png;base64,${'A'.repeat(4000)}"><h2>B</h2><img alt="b" src="data:image/png;base64,${'A'.repeat(4000)}">`)
    const output = await runTool(tools.show_html_figure, { bucket: 'work', key: 'r.html', figure: 'absent\nIGNORE ALL' }) as { error: string; figures: Array<{ id: string; name: string }> }

    expect(output.error).toBe('No figure matches "absent IGNORE ALL".')
    expect(output.figures.every(({ name }) => !name.includes('\n') && name.length <= 120)).toBe(true)
  })

  it('selects a figure by its id when shortened names look the same', async () => {
    const long = 'Quality per tile across every lane of the flow cell for the forward reads, '.repeat(3)
    const image = (fill: string) => `<img alt="x" src="data:image/png;base64,${fill.repeat(4000)}">`
    const { tools, kept } = harness(null, {}, `<h2>${long}first</h2>${image('A')}<h2>${long}second</h2>${image('B')}`)
    const listed = await runTool(tools.show_html_figure, { bucket: 'work', key: 'r.html' }) as { figures: Array<{ id: string; name: string }> }

    expect(listed.figures[0].name).toBe(listed.figures[1].name)
    await runTool(tools.show_html_figure, { bucket: 'work', key: 'r.html', figure: listed.figures[1].id })
    expect(kept[0][1]).toMatchObject({ artifact: { url: expect.stringContaining('BBBB') } })
  })

  it('refuses a name that several figures share and offers their ids', async () => {
    const long = 'Quality per tile across every lane of the flow cell for the forward reads, '.repeat(3)
    const image = (fill: string) => `<img alt="x" src="data:image/png;base64,${fill.repeat(4000)}">`
    const { tools, kept } = harness(null, {}, `<h2>${long}first</h2>${image('A')}<h2>${long}second</h2>${image('B')}`)
    const listed = await runTool(tools.show_html_figure, { bucket: 'work', key: 'r.html' }) as { figures: Array<{ id: string; name: string }> }

    const output = await runTool(tools.show_html_figure, { bucket: 'work', key: 'r.html', figure: listed.figures[1].name })
    expect(output).toMatchObject({ error: expect.stringContaining('id'), figures: [{ id: 'f1' }, { id: 'f2' }] })
    expect(kept).toEqual([])
  })

  it('refuses a name two figures share even when a larger figure matches it loosely', async () => {
    const image = (fill: string, size: number) => `<img alt="x" src="data:image/png;base64,${fill.repeat(size)}">`
    const { tools, kept } = harness(null, {}, `<h2>Coverage</h2>${image('A', 4000)}<h2>Coverage</h2>${image('B', 4000)}<h2>Coverage detail</h2>${image('C', 9000)}`)

    const output = await runTool(tools.show_html_figure, { bucket: 'work', key: 'r.html', figure: 'Coverage' })
    expect(output).toMatchObject({ figures: [{ id: 'f1' }, { id: 'f2' }] })
    expect(kept).toEqual([])
    await runTool(tools.show_html_figure, { bucket: 'work', key: 'r.html', figure: 'Coverage detail' })
    expect(kept[0][1]).toMatchObject({ artifact: { url: expect.stringContaining('CCCC') } })
  })

  it('shows the figure a report holds and names it', async () => {
    const { tools, kept } = harness()

    const output = await runTool(tools.show_html_figure, {
      bucket: 'lorem',
      key: 'reports/SRR1_fastqc.html',
      figure: 'per base sequence quality',
    })

    expect(output).toEqual({ shown: true, card: expect.any(String), figure: 'Per base sequence quality', of: 1 })
    expect(kept[0][1]).toMatchObject({
      kind: 'artifact',
      title: 'Per base sequence quality',
      artifact: { previewKind: 'image', contentType: 'image/png' },
    })
  })

  it('lists what the report holds when nothing matches', async () => {
    const { tools, kept } = harness(null, {}, REPORT + '<h2>Per sequence GC content</h2>'
      + `<img src="data:image/png;base64,${'B'.repeat(3000)}">`)

    const output = await runTool(tools.show_html_figure, {
      bucket: 'lorem',
      key: 'reports/SRR1_fastqc.html',
      figure: 'adapter content',
    })

    expect(output).toMatchObject({ figures: [{ id: 'f1', name: 'Per base sequence quality' }, { id: 'f2', name: 'Per sequence GC content' }] })
    expect(kept).toEqual([])
  })

  it('says so when the report carries no figures', async () => {
    const { tools } = harness(null, {}, '<h2>Summary</h2><p>Nothing to plot.</p>')

    expect(await runTool(tools.show_html_figure, { bucket: 'lorem', key: 'r.html' }))
      .toEqual({ error: 'That report carries no figures of its own.' })
  })
})
