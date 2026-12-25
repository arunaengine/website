import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Pipeline from '@/lib/notebook/pipeline'
import * as Document from '@/lib/notebook/document'
import { newCell } from '@/lib/notebook/nbformat'
import * as Tes from '@/lib/tes'
import * as Distribution from '@/lib/distribution'
import { ApiError } from '@/lib/api'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp } from '@/test/clientRender'

async function render(nodeId: string | null = null) {
  const cell = newCell('raw', JSON.stringify({ image: 'alpine:3.20', command: ['true'], cpu_cores: 1, ram_bytes: 1_000_000_000 }))
  cell.metadata.aruna = { kind: 'pipeline' }
  const generation = ref(1)
  const noteCellRun = vi.fn()
  const submitJob = vi.fn()
  const getJob = vi.fn()
  const noteJob = vi.fn()
  const listBucketObjects = vi.fn()
  const getBucketDistribution = vi.fn().mockRejectedValue(new ApiError(404, 'Not found'))
  let poll = async () => {}
  const stub = defineComponent({ setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
  const component = compileClientComponent(new URL('./NotebookPipelineCell.vue', import.meta.url), {
    vue: VueRuntime,
    '@lucide/vue': new Proxy({}, { get: () => stub }),
    '@/components/ui/Button.vue': moduleDefault(stub),
    '@/components/ui/Input.vue': moduleDefault(stub),
    '@/components/ui/Notice.vue': moduleDefault(stub),
    '@/components/assistant/cards/JobCard.vue': moduleDefault(stub),
    '@/components/compute/TesDataRefDialog.vue': moduleDefault(stub),
    '@/composables/notebookContext': { injectNotebook: () => ({ notebook: {
      generation, noteCellRun,
      nodeId: ref(nodeId),
      meta: ref({ group_id: 'group-1', workspace_bucket: 'lab-data' }),
      setSource: (_id: string, source: string) => { cell.source = source },
    } }) },
    '@/composables/useAruna': { useAruna: () => ({ apiBaseUrl: ref('/api/v1'), authToken: ref('token'), nodeInfo: ref({ node: { peer_id: 'node-1' } }), getBucketDistribution, listBucketObjects }) },
    '@/lib/api': { ApiError },
    '@/lib/distribution': Distribution,
    '@/composables/useRealmNodes': { useRealmNodes: () => ({ localNodeId: ref('node-1'), nodeById: (id: string) => (id === 'node-2' ? { apiBase: 'https://node-2.example/api/v1' } : null) }) },
    '@/lib/jobs': { submitJob, getJob, submitErrorMessage: (cause: Error) => cause.message },
    '@/lib/notebook/pipeline': Pipeline,
    '@/lib/notebook/document': Document,
    '@/lib/tes': Tes,
    '@/lib/poll': { POLL_ACTIVE_MS: 3000, follow: (run: () => Promise<void>) => { poll = run; return () => {} } },
    '@/lib/assistant/jobLive': { liveJob: () => undefined, noteJob, jobFacts: (job: unknown) => job },
  })
  const { root, app } = await mountApp(defineComponent({ setup: () => () => h(component, { cell }) }))
  /** Hands the cell a pick, as the shared file dialog does. */
  const pick = async (entry: Tes.TesDataRefEntry) => {
    await (element(root, (node) => typeof node.props.onAdd === 'function').props.onAdd as (entry: Tes.TesDataRefEntry) => unknown)(entry)
    await flush()
  }
  const inputs = () => JSON.parse(cell.source).inputs
  return { root, app, submitJob, noteCellRun, generation, getJob, noteJob, listBucketObjects, getBucketDistribution, pick, inputs, poll: () => poll() }
}

describe('pipeline inputs', () => {
  it('reads every file of a picked folder', async () => {
    const { app, pick, inputs, listBucketObjects } = await render()
    listBucketObjects.mockResolvedValue({ objects: [{ key: 'raw/', version_id: 'v' }, { key: 'raw/a/x.csv', version_id: 'v' }, { key: 'raw/b/x.csv', version_id: 'v' }] })
    await pick({ kind: 'folder', bucket: 'source', prefix: 'raw/', name: 'raw', basePath: '/work/in/raw/', files: [], directory: true, nodeId: 'node-1' })
    expect(inputs()).toEqual(['a', 'b'].map((folder) => expect.objectContaining({ bucket: 'source', key: `raw/${folder}/x.csv`, version_id: 'v', container_path: `/work/in/raw/${folder}/x.csv` })))
    app.unmount()
  })

  it('reads the picked version of a database file from the node that holds it', async () => {
    const { app, pick, inputs } = await render()
    await pick({ kind: 'file', url: 'arn:aruna:realm:node-2:s3/db/6.0/x.fna@01K8W1B3D5F7H9KMQ1S3V5X7Z1', path: '/work/in/x.fna', name: 'x.fna' })
    expect(inputs()).toEqual([{ bucket: 'db', key: '6.0/x.fna', source_node_id: 'node-2', dest_key: 'x.fna', container_path: '/work/in/x.fna', mode: 'snapshot', version_id: '01K8W1B3D5F7H9KMQ1S3V5X7Z1' }])
    app.unmount()
  })

  it('names a file of another node than the notebook with its node and version', async () => {
    const { app, pick, inputs, listBucketObjects } = await render('node-2')
    listBucketObjects.mockResolvedValue({ objects: [{ key: 'raw/x.csv', version_id: 'v1' }] })
    const file = { kind: 'file' as const, url: 's3://source/raw/x.csv', path: '/work/in/x.csv', name: 'x.csv' }
    await pick({ ...file, nodeId: 'node-1' })
    expect(listBucketObjects).toHaveBeenCalledWith('source', { prefix: 'raw/x.csv', limit: 1 }, 'node-1')
    expect(inputs()).toEqual([expect.objectContaining({ key: 'raw/x.csv', source_node_id: 'node-1', version_id: 'v1' })])
    app.unmount()
    const home = await render('node-2')
    await home.pick({ ...file, nodeId: 'node-2' })
    expect(home.inputs()[0].source_node_id).toBeUndefined()
    expect(home.listBucketObjects).not.toHaveBeenCalled()
    home.app.unmount()
  })

  it('names the node that holds each file of a distributed bucket, and refuses a file without a version', async () => {
    const { root, app, pick, inputs, listBucketObjects, getBucketDistribution } = await render('node-2')
    const range = (range_id: string, lower: string, upper: string, member: string) => ({ range_id, lower, upper, coordinator: member, replicas: [] })
    getBucketDistribution.mockResolvedValue({
      bucket: 'source',
      members: [{ member_id: 'm1', node_id: 'node-1' }, { member_id: 'm3', node_id: 'node-3' }],
      ranges: [range('r1', '', 'm', 'm1'), range('r2', 'm', '', 'm3')],
    })
    listBucketObjects.mockResolvedValue({ objects: [{ key: 'a.csv', version_id: 'v1' }, { key: 'z.csv', version_id: 'v2' }] })
    await pick({ kind: 'folder', bucket: 'source', prefix: '', name: 'raw', basePath: '/work/in/raw/', files: [], directory: true, nodeId: 'node-1' })
    expect(inputs().map((input: { source_node_id: string; version_id: string }) => [input.source_node_id, input.version_id])).toEqual([['node-1', 'v1'], ['node-3', 'v2']])
    listBucketObjects.mockResolvedValue({ objects: [] })
    await pick({ kind: 'file', url: 's3://source/gone.csv', path: '/work/in/gone.csv', name: 'gone.csv', nodeId: 'node-1' })
    expect(content(root)).toContain('gone.csv is not in source any more.')
    expect(inputs()).toHaveLength(2)
    app.unmount()
  })

  it('mounts picked files and folders under the directory chosen in the dialog', async () => {
    const { root, app, pick, inputs, listBucketObjects } = await render()
    const dialog = element(root, (node) => typeof node.props.onAdd === 'function')
    expect(dialog.props['mount-default']).toBe('/work/in/')

    await pick({ kind: 'file', url: 's3://source/a.csv', path: '/data/a.csv', name: 'a.csv' })
    listBucketObjects.mockResolvedValue({ objects: [{ key: 'raw/b.csv', version_id: 'v' }] })
    await pick({ kind: 'folder', bucket: 'source', prefix: 'raw/', name: 'raw', basePath: '/data/raw/', files: [], directory: true })

    expect(inputs()).toEqual([
      expect.objectContaining({ bucket: 'source', key: 'a.csv', container_path: '/data/a.csv' }),
      expect.objectContaining({ bucket: 'source', key: 'raw/b.csv', container_path: '/data/raw/b.csv' }),
    ])
    app.unmount()
  })

  it('does not run while a picked folder is still being listed', async () => {
    const { root, app, pick, inputs, listBucketObjects } = await render()
    let finish = (_page: unknown) => {}
    listBucketObjects.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const picking = pick({ kind: 'folder', bucket: 'source', prefix: 'raw/', name: 'raw', basePath: '/inputs/raw/', files: [], directory: true })
    await flush()
    expect(button(root, 'Run this step').props.disabled).toBe(true)
    finish({ objects: [{ key: 'raw/a.csv', version_id: 'v' }] })
    await picking
    expect(inputs()).toHaveLength(1)
    expect(button(root, 'Run this step').props.disabled).toBeFalsy()
    app.unmount()
  })
})

describe('pipeline runs', () => {
  it('runs the same cell twice using different submission keys', async () => {
    const { root, app, submitJob } = await render()
    submitJob.mockResolvedValue({ job_id: 'job-1' })
    await click(button(root, 'Run this step'))
    expect(content(root)).not.toContain('CPU cores')
    expect(button(root, 'Edit step')).toBeTruthy()
    await click(button(root, 'Run again'))
    const keys = submitJob.mock.calls.map(([request]) => request.idempotency_key)
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).not.toBe(keys[0])
    app.unmount()
  })

  it.each([false, true])('refreshes only the current notebook run: changed=%s', async (changed) => {
    const { root, app, submitJob, getJob, noteJob, generation, poll } = await render()
    submitJob.mockResolvedValue({ job_id: 'job-1' })
    await click(button(root, 'Run this step'))
    let finish = (_job: { state: string }) => {}
    getJob.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const reading = poll()
    if (changed) generation.value += 1
    finish({ state: 'succeeded' })
    await reading
    if (changed) expect(noteJob).not.toHaveBeenCalled()
    else expect(noteJob).toHaveBeenCalledWith('job-1', { state: 'succeeded' })
    app.unmount()
  })

  it('keeps the key when retrying a failed submission', async () => {
    const { root, app, submitJob } = await render()
    submitJob.mockRejectedValueOnce(new Error('connection lost')).mockResolvedValueOnce({ job_id: 'job-1' })
    await click(button(root, 'Run this step'))
    await click(button(root, 'Run this step'))
    const keys = submitJob.mock.calls.map(([request]) => request.idempotency_key)
    expect(keys[1]).toBe(keys[0])
    app.unmount()
  })

  it('does not record a result after the notebook changes', async () => {
    const { root, app, submitJob, noteCellRun, generation } = await render()
    let finish = (_value: { job_id: string }) => {}
    submitJob.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const sending = click(button(root, 'Run this step'))
    generation.value += 1
    finish({ job_id: 'old-job' })
    await sending
    expect(noteCellRun).not.toHaveBeenCalled()
    app.unmount()
  })

  it('submits and polls a remote notebook pipeline cell on the node holding its bucket', async () => {
    const { root, app, submitJob, getJob, poll } = await render('node-2')
    submitJob.mockResolvedValue({ job_id: 'job-2' })
    getJob.mockResolvedValue({ state: 'running' })
    await click(button(root, 'Run this step'))
    await poll()
    expect(submitJob).toHaveBeenCalledWith(expect.any(Object), { baseUrl: 'https://node-2.example/api/v1', token: 'token' })
    expect(getJob).toHaveBeenCalledWith('job-2', { baseUrl: 'https://node-2.example/api/v1', token: 'token' })
    expect(element(root, (node) => 'view' in node.props).props.client).toEqual({ baseUrl: 'https://node-2.example/api/v1', token: 'token' })
    app.unmount()
  })
})
