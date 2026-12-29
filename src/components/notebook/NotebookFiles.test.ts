import { defineComponent, h, ref, type Ref } from 'vue'
import * as VueRuntime from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue, type HostNode } from '@/test/clientRender'

const listScratch = vi.hoisted(() => vi.fn())
vi.mock('@/lib/notebook/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notebook/session')>()),
  listScratch,
}))

import * as sessionFiles from '@/composables/useSessionFiles'
import * as documentLib from '@/lib/notebook/document'
import * as Tes from '@/lib/tes'

const LIMIT = 8 * 1024 * 1024
type Entry = { name: string; kind: 'file' | 'dir'; bytes: number; modified_ms: number }
const TREE: Record<string, Entry[]> = {
  '': [
    { name: 'out.txt', kind: 'file', bytes: 12, modified_ms: 0 },
    { name: 'big.bin', kind: 'file', bytes: LIMIT, modified_ms: 0 },
    { name: '.aruna', kind: 'dir', bytes: 0, modified_ms: 0 },
    { name: 'data', kind: 'dir', bytes: 0, modified_ms: 0 },
    { name: 'tmp', kind: 'dir', bytes: 0, modified_ms: 0 },
  ],
  data: [
    { name: 'sub', kind: 'dir', bytes: 0, modified_ms: 0 },
    { name: 'other', kind: 'dir', bytes: 0, modified_ms: 0 },
    { name: '.cache', kind: 'file', bytes: 1, modified_ms: 0 },
  ],
  'data/sub': [
    { name: 'a.csv', kind: 'file', bytes: 5, modified_ms: 0 },
    { name: 'deep', kind: 'dir', bytes: 0, modified_ms: 0 },
  ],
  'data/sub/deep': [{ name: 'z.csv', kind: 'file', bytes: 3, modified_ms: 0 }],
  'data/other': [],
  tmp: [],
}

const Empty = defineComponent(() => () => null)
const Slotted = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
// A menu item is a button that keeps its disabled state and reason, so a test can read them.
const MenuItem = defineComponent({
  props: ['disabled'], emits: ['select'],
  setup: (props, { attrs, emit, slots }) => () => h('button', { ...attrs, disabled: props.disabled, onClick: () => { if (!props.disabled) emit('select') } }, slots.default?.()),
})
const InputStub = defineComponent({
  props: ['modelValue'], emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})

async function render(options: { live?: boolean; running?: boolean; starting?: boolean; mount?: { prefix: string; path: string }; copyNode?: string; nodeId?: string; picks?: Tes.TesDataRefEntry[] } = {}) {
  const generation = ref(1)
  const activeCellId = ref('first')
  const noteCellInputs = vi.fn()
  const addSessionInputs = vi.fn()
  const getJob = vi.fn()
  const readScratch = vi.fn()
  const listBucketObjects = vi.fn()
  const picks = options.picks ?? [{ kind: 'file', url: 's3://source/input.txt', path: '/x/input.txt', name: 'input.txt' }]
  const linkedKeys = new Set<string>()
  const referencesReload = vi.fn()
  // The bucket and node each reference listing was set up for.
  const referencesAsked: unknown[][] = []
  const s3 = {
    listObjects: vi.fn().mockResolvedValue({ objects: [], folders: [] }),
    downloadUrl: vi.fn().mockResolvedValue('https://s3.example/get'),
    listObjectsRecursive: vi.fn(),
    createFolder: vi.fn().mockResolvedValue(undefined),
    copyObject: vi.fn().mockResolvedValue(undefined),
    deleteObject: vi.fn().mockResolvedValue(undefined),
    deletePrefix: vi.fn().mockResolvedValue({ deleted: 1, errors: [] }),
    uploadObject: vi.fn((_bucket: string, _key: string, _file: File, _progress?: unknown, _node?: string | null, _reference?: unknown) => ({ promise: Promise.resolve(), abort: vi.fn() })),
    getObjectBlob: vi.fn(async () => new Blob(['a,b'], { type: 'text/csv' })),
    referenceForNode: vi.fn(async (nodeId: string | null, groupId: string) => ({ nodeId: nodeId ?? 'node-1', groupId, accessKeyId: `k-${nodeId}` })),
  }
  listScratch.mockReset()
  listScratch.mockImplementation(async (_job: string, path: string) => {
    if (options.starting) throw new ApiError(409, 'starting', 'session_starting')
    return { path, entries: TREE[path] ?? [] }
  })
  const textStub = defineComponent({ props: ['title', 'description'], setup: (props) => () => h('p', `${props.title} ${props.description ?? ''}`) })
  const picker = defineComponent({ props: ['destination', 'copy'], emits: ['add', 'update:copy'], setup: (props, { emit }) => () => h('div', [
    h('button', { onClick: () => { for (const pick of picks) emit('add', pick) } }, `Pick input into ${props.destination}`),
    h('button', { onClick: () => emit('update:copy', true) }, `Copy instead (${props.copy ? 'on' : 'off'})`),
  ]) })
  const importer = defineComponent({ props: ['open', 'prefix', 'existingKeys', 'nodeId'], setup: (props) => () => props.open ? h('p', `Import into ${props.prefix} beside ${[...(props.existingKeys ?? [])].join(',')} on ${props.nodeId}`) : null })
  const copyDialog = defineComponent({ props: ['open', 'source', 'count'], emits: ['copy'], setup: (props, { emit }) => () => props.open
    ? h('button', { onClick: () => emit('copy', { bucket: 'dest', prefix: 'out/', nodeId: options.copyNode ?? null }) }, `Copy ${props.count} of ${props.source} to dest`)
    : null })
  // The store derives running from the job id, so a stopped fake has none.
  const session = {
    jobId: ref(options.running === false ? '' : 'job-a'), live: ref(options.live ?? true), running: ref(options.running ?? true), ended: ref(false),
    cellStates: ref({}), client: ref({ baseUrl: '/api/v1' }),
  }
  const modules: Record<string, unknown> = {
    vue: VueRuntime,
    '@lucide/vue': new Proxy({}, { get: () => Empty }),
    '@/composables/notebookContext': { injectNotebook: () => ({
      notebook: { generation, activeCellId, noteCellInputs, nodeId: ref(options.nodeId ?? null), meta: ref({ workspace_bucket: 'workspace', group_id: 'group', mount: options.mount }) },
      session,
    }) },
    '@/composables/useS3': { useS3: () => s3 },
    '@/composables/useAruna': { useAruna: () => ({ listBucketObjects }) },
    '@/composables/useSessionFiles': sessionFiles,
    '@/composables/useStagingReferences': { useStagingReferences: (bucket: Ref<string>, _active: unknown, node?: Ref<string | null>) => {
      referencesAsked.push([bucket.value, node?.value])
      return { keyIsReferenced: (key: string) => linkedKeys.has(key), reload: referencesReload }
    } },
    '@/lib/notebook/session': { addSessionInputs, readScratch, SCRATCH_READ_LIMIT_BYTES: LIMIT },
    '@/lib/api': { ApiError },
    '@/lib/jobs': { getJob },
    '@/components/ui/PathSign.vue': moduleDefault({ render: () => null }),
  '@/components/ui/Progress.vue': moduleDefault(defineComponent({ props: ['value', 'max'], setup: (props) => () => h('div', { role: 'progressbar', 'aria-valuenow': props.value, 'aria-valuemax': props.max }) })),
    '@/lib/notebook/document': documentLib,
    '@/lib/tes': Tes,
    '@/lib/utils': { errorMessage: (cause: Error) => cause.message, formatBytes: (bytes: number) => `${bytes} B` },
    '@/components/ui/Button.vue': moduleDefault(ButtonStub),
    '@/components/ui/IconButton.vue': moduleDefault(ButtonStub),
    '@/components/ui/Input.vue': moduleDefault(InputStub),
    '@/components/ui/DropdownMenuItem.vue': moduleDefault(MenuItem),
    '@/components/ui/EmptyState.vue': moduleDefault(textStub),
    '@/components/compute/TesDataRefDialog.vue': moduleDefault(picker),
    '@/components/data/AddDataDialog.vue': moduleDefault(importer),
    '@/components/notebook/NotebookCopyDialog.vue': moduleDefault(copyDialog),
  }
  for (const path of ['ui/Notice', 'ui/Spinner', 'ui/DropdownMenu', 'ui/DropdownMenuContent', 'ui/DropdownMenuTrigger']) {
    modules[`@/components/${path}.vue`] = moduleDefault(Slotted)
  }
  const component = compileClientComponent(new URL('./NotebookFiles.vue', import.meta.url), modules)
  const onStart = vi.fn()
  const onHide = vi.fn()
  const { root, app } = await mountApp(defineComponent({ setup: () => () => h(component, { onStart, onHide }) }))
  await flush()
  return { root, app, generation, activeCellId, noteCellInputs, addSessionInputs, getJob, readScratch, s3, session, onStart, onHide, linkedKeys, referencesReload, referencesAsked, listBucketObjects }
}

function row(root: HostNode, path: string): HostNode {
  return element(root, (node) => node.props['data-path'] === path)
}

function menuButton(root: HostNode, name: string): HostNode {
  return element(root, (node) => node.props['aria-label'] === `Actions for ${name}`)
}

/** Opens the menu of the row named `name` from its three dots and returns the item `label`. */
async function rowItem(root: HostNode, name: string, label: string): Promise<HostNode> {
  await click(menuButton(root, name))
  return element(root, (node) => node.tag === 'button' && content(node).trim() === label)
}

async function expand(root: HostNode, name: string) {
  await click(element(root, (node) => node.props['aria-label'] === `Expand ${name}`))
}

async function pressEnter(field: HostNode) {
  const handler = field.props.onKeydown
  const listeners = Array.isArray(handler) ? handler : handler ? [handler] : []
  for (const listener of listeners) await listener({ key: 'Enter', preventDefault: () => {}, target: field })
  await flush()
}

async function pressKey(node: HostNode, key: string, keys: Record<string, boolean> = {}) {
  await (node.props.onKeydown as (event: unknown) => void)({ key, target: node, currentTarget: node, preventDefault: vi.fn(), ...keys })
  await flush()
}

/** Lets a chain of answers run to its end. */
async function settle() {
  for (let turn = 0; turn < 10; turn += 1) await flush()
}

/** The node and session of a workspace on the connected node, as the last arguments of a storage call. */
const SESSION = { nodeId: 'node-1', groupId: 'group', accessKeyId: 'k-null' }
const HERE = [null, SESSION]

type Handler = (event: unknown) => Promise<void> | void
/** A click that holds Shift, Ctrl or Cmd. */
async function clickWith(node: HostNode, keys: Record<string, boolean>) {
  await (node.props.onClick as Handler)({ target: node, ...keys })
  await flush()
}

async function rightClick(node: HostNode) {
  await (node.props.onContextmenu as Handler)({ clientX: 1, clientY: 1, preventDefault: vi.fn() })
  await flush()
}

function selectedPaths(root: HostNode): string[] {
  return nodes(root).filter((node) => node.props.role === 'treeitem' && node.props['aria-selected'] === true).map((node) => String(node.props['data-path']))
}

/** A drag event carrying either an internal row or operating system files. */
function dragEvent(files: File[] = []) {
  const dataTransfer = { types: files.length ? ['Files'] : [], files, effectAllowed: '', dropEffect: '', setData: vi.fn(), setDragImage: vi.fn() }
  return { dataTransfer, preventDefault: vi.fn() }
}

afterEach(() => vi.unstubAllGlobals())

describe('notebook input provenance', () => {
  it.each([false, true])('binds a staged input to the originating cell and document: changed=%s', async (changed) => {
    const { root, app, generation, activeCellId, noteCellInputs, addSessionInputs } = await render()
    let finish = (_result: unknown) => {}
    addSessionInputs.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    await click(await rowItem(root, 'data', 'Add files from buckets'))
    await click(button(root, 'Pick input into workspace/data/'))
    activeCellId.value = 'second'
    if (changed) generation.value += 1
    finish({ staged: [{ dest_key: 'data/input.txt', version_id: 'source-version', blake3: 'hash' }], failed: [] })
    await flush()
    if (changed) expect(noteCellInputs).not.toHaveBeenCalled()
    else expect(noteCellInputs).toHaveBeenCalledWith('first', [expect.objectContaining({ version_id: 'source-version' })])
    expect(content(root)).not.toContain('are now in')
    app.unmount()
  })

  it('follows a queued copy until its job lands the file', async () => {
    const { root, app, noteCellInputs, addSessionInputs, getJob } = await render()
    vi.useFakeTimers()
    try {
      addSessionInputs.mockResolvedValue({ staged: [], failed: [], pending: [{ dest_key: 'data/input.txt', job_id: 'copy-1', source_node_id: 'node-1' }] })
      getJob.mockResolvedValueOnce({ state: 'running', progress: { current: 5, total: 12, unit: 'bytes' } })
      getJob.mockResolvedValueOnce({ state: 'succeeded', progress: { current: 12, total: 12, unit: 'bytes' }, result: { version_id: 'source-version', blake3: 'hash' } })
      await click(await rowItem(root, 'data', 'Add files from buckets'))
      await click(button(root, 'Copy instead (off)'))
      await click(button(root, 'Pick input into workspace/data/'))
      await flush()
      expect(addSessionInputs).toHaveBeenCalledWith('job-a', [expect.objectContaining({ strategy: 'snapshot' })], { baseUrl: '/api/v1' })
      expect(content(root)).toContain('Copying input.txt into data/')
      expect(noteCellInputs).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2000)
      await flush()
      expect(getJob).toHaveBeenCalledWith('copy-1', { baseUrl: '/api/v1' })
      expect(content(root)).toContain('5 B of 12 B')
      const bar = element(root, (node) => node.props.role === 'progressbar')
      expect(bar.props['aria-valuenow']).toBe(5)
      listScratch.mockClear()
      await vi.advanceTimersByTimeAsync(2000)
      await flush()
      expect(content(root)).not.toContain('Copying input.txt')
      expect(listScratch).toHaveBeenCalledWith('job-a', 'data', { baseUrl: '/api/v1' })
      expect(noteCellInputs).toHaveBeenCalledWith('first', [expect.objectContaining({ dest_key: 'data/input.txt', source_node_id: 'node-1', version_id: 'source-version', blake3: 'hash' })])
      app.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a queued copy that failed', async () => {
    const { root, app, addSessionInputs, getJob } = await render()
    vi.useFakeTimers()
    try {
      addSessionInputs.mockResolvedValue({ staged: [], failed: [], pending: [{ dest_key: 'data/input.txt', job_id: 'copy-1', source_node_id: 'node-1' }] })
      getJob.mockResolvedValueOnce({ state: 'failed', progress: { current: 0, unit: 'bytes' }, error: { kind: 'permanent', message: 'NoSuchKey' } })
      await click(await rowItem(root, 'data', 'Add files from buckets'))
      await click(button(root, 'Copy instead (off)'))
      await click(button(root, 'Pick input into workspace/data/'))
      await flush()
      await vi.advanceTimersByTimeAsync(2000)
      await flush()
      expect(content(root)).not.toContain('Copying input.txt')
      expect(content(root)).toContain('input.txt did not land: NoSuchKey')
      app.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('lists linked files on the node that holds the workspace', async () => {
    const { app, referencesAsked } = await render({ nodeId: 'node-3' })
    expect(referencesAsked).toEqual([['workspace', 'node-3']])
    app.unmount()
  })

  it('links by default and marks linked files', async () => {
    const { root, app, addSessionInputs, referencesReload, linkedKeys } = await render()
    linkedKeys.add('data/sub/a.csv')
    addSessionInputs.mockResolvedValue({ staged: [{ dest_key: 'data/input.txt', bytes: 15, blake3: '', linked: true }], failed: [], pending: [] })
    await click(await rowItem(root, 'data', 'Add files from buckets'))
    await click(button(root, 'Pick input into workspace/data/'))
    await flush()
    expect(addSessionInputs).toHaveBeenCalledWith('job-a', [expect.objectContaining({ strategy: 'reference' })], { baseUrl: '/api/v1' })
    expect(referencesReload).toHaveBeenCalled()
    await expand(root, 'sub')
    const badge = element(root, (node) => node.props['aria-label'] === 'Linked')
    expect(content(badge.parent as HostNode)).toContain('a.csv')
    expect(() => element(root, (node) => node.props['aria-label'] === 'Linked' && content(node.parent as HostNode).includes('z.csv'))).toThrow()
    app.unmount()
  })

  it('stages every file of a picked folder in calls the node takes', async () => {
    const { root, app, addSessionInputs, listBucketObjects } = await render({
      picks: [{ kind: 'folder', bucket: 'source', prefix: 'runs/raw/', name: 'raw', basePath: '/x/raw/', files: [], directory: true, nodeId: 'node-1' }],
    })
    const keys = Array.from({ length: 70 }, (_, index) => `runs/raw/sub/${index}.csv`)
    listBucketObjects
      .mockResolvedValueOnce({ objects: [{ key: 'runs/raw/', version_id: 'v' }, ...keys.slice(0, 40).map((key) => ({ key, version_id: 'v' }))], next_cursor: 'c2' })
      .mockResolvedValueOnce({ objects: keys.slice(40).map((key) => ({ key, version_id: 'v' })) })
    addSessionInputs.mockResolvedValue({ staged: [], failed: [], pending: [] })
    await click(await rowItem(root, 'data', 'Add files from buckets'))
    await click(button(root, 'Pick input into workspace/data/'))
    await settle()
    expect(addSessionInputs.mock.calls.map((call) => call[1].length)).toEqual([64, 6])
    expect(addSessionInputs.mock.calls[0][1][0]).toEqual({ bucket: 'source', key: 'runs/raw/sub/0.csv', version_id: 'v', source_node_id: 'node-1', dest_key: 'data/raw/sub/0.csv', strategy: 'reference' })
    expect(addSessionInputs.mock.calls.flatMap((call) => call[1]).map((item) => item.key)).toEqual(keys)
    app.unmount()
  })

  it('stops at the first refused call of a folder and says how far it came', async () => {
    const { root, app, addSessionInputs, listBucketObjects } = await render({
      picks: [{ kind: 'folder', bucket: 'source', prefix: 'raw/', name: 'raw', basePath: '/x/raw/', files: [], directory: true, nodeId: 'node-1' }],
    })
    listBucketObjects.mockResolvedValue({ objects: Array.from({ length: 130 }, (_, index) => ({ key: `raw/${index}.csv`, version_id: 'v' })) })
    addSessionInputs.mockResolvedValueOnce({ staged: [], failed: [], pending: [] }).mockRejectedValue(new Error('quota'))
    await click(await rowItem(root, 'data', 'Add files from buckets'))
    await click(button(root, 'Pick input into workspace/data/'))
    await settle()
    expect(addSessionInputs).toHaveBeenCalledTimes(2)
    expect(content(root)).toContain('quota')
    expect(content(root)).toContain('Stopped after 64 of 130 files.')
    app.unmount()
  })

  it('stages picked database files in one call, each by its exact version', async () => {
    const version = '01K8W1B3D5F7H9KMQ1S3V5X7Z1'
    const { root, app, addSessionInputs } = await render({
      picks: ['a b.fna', 'c.fna'].map((name) => ({ kind: 'file', url: `arn:aruna:realm:node-1:s3/db/6.0/${encodeURIComponent(name)}@${version}`, path: `/x/${name}`, name })),
    })
    addSessionInputs.mockResolvedValue({ staged: [], failed: [], pending: [] })
    await click(await rowItem(root, 'data', 'Add files from buckets'))
    await click(button(root, 'Pick input into workspace/data/'))
    await settle()
    expect(addSessionInputs.mock.calls.map((call) => call[1])).toEqual([[
      { bucket: 'db', key: '6.0/a b.fna', version_id: version, source_node_id: 'node-1', dest_key: 'data/a b.fna', strategy: 'reference' },
      { bucket: 'db', key: '6.0/c.fna', version_id: version, source_node_id: 'node-1', dest_key: 'data/c.fna', strategy: 'reference' },
    ]])
    app.unmount()
  })

  it.each(['raw', 'counts.csv'])('stages nothing when %s of the choice is there already', async (there) => {
    const { root, app, s3, addSessionInputs, listBucketObjects } = await render({
      nodeId: 'node-3',
      picks: [
        { kind: 'file', url: 's3://source/free.csv', path: '/x/free.csv', name: 'free.csv' },
        { kind: 'file', url: 's3://source/counts.csv', path: '/x/counts.csv', name: 'counts.csv' },
        { kind: 'folder', bucket: 'source', prefix: 'raw/', name: 'raw', basePath: '/x/raw/', files: [], directory: true },
      ],
    })
    listBucketObjects.mockResolvedValue({ objects: [{ key: 'raw/a.csv', version_id: 'v' }, { key: 'raw/b.csv', version_id: 'v' }] })
    addSessionInputs.mockResolvedValue({ staged: [], failed: [], pending: [] })
    const add = await rowItem(root, 'data', 'Add files from buckets')
    s3.listObjects.mockImplementation(async (_bucket: string, folder: string, _token: unknown, _node: unknown, options: { nameStart: string }) =>
      ({ objects: folder === 'data/' && options.nameStart === (there === 'raw' ? 'raw/' : there) ? [{ key: `data/${options.nameStart}`, name: options.nameStart }] : [], folders: [] }))
    await click(add)
    await click(button(root, 'Pick input into workspace/data/'))
    await settle()
    expect(addSessionInputs).not.toHaveBeenCalled()
    expect(content(root)).toContain(`${there} is there already.`)
    // The workspace is asked on its own node, whatever the file dialog had open.
    expect(s3.listObjects).toHaveBeenLastCalledWith('workspace', 'data/', undefined, 'node-3', expect.objectContaining({ reference: { nodeId: 'node-3', groupId: 'group', accessKeyId: 'k-node-3' } }))
    app.unmount()
  })

  it.each([
    ['two files', 'counts.csv', [{ kind: 'file', url: 's3://source/raw/counts.csv', path: '/x/counts.csv', name: 'counts.csv' }, { kind: 'file', url: 's3://source/clean/counts.csv', path: '/x/counts.csv', name: 'counts.csv' }]],
    ['a file and a folder', 'raw/a.csv', [{ kind: 'file', url: 's3://source/old/raw', path: '/x/raw', name: 'raw' }, { kind: 'folder', bucket: 'source', prefix: 'raw/', name: 'raw', basePath: '/x/raw/', files: [], directory: true }]],
    ['two folders', 'raw/a.csv', ['one', 'two'].map((bucket) => ({ kind: 'folder', bucket, prefix: 'raw/', name: 'raw', basePath: '/x/raw/', files: [], directory: true }))],
  ] as [string, string, Tes.TesDataRefEntry[]][])('stages nothing when %s of the choice have one name', async (_kind, name, picks) => {
    const { root, app, addSessionInputs, listBucketObjects } = await render({ picks })
    listBucketObjects.mockResolvedValue({ objects: [{ key: 'raw/a.csv', version_id: 'v' }] })
    addSessionInputs.mockResolvedValue({ staged: [], failed: [], pending: [] })
    await click(await rowItem(root, 'data', 'Add files from buckets'))
    await click(button(root, 'Pick input into workspace/data/'))
    await settle()
    expect(addSessionInputs).not.toHaveBeenCalled()
    expect(content(root)).toContain(`${name} is there already.`)
    app.unmount()
  })

  it('stages every file of a folder that the dialog hands over file by file', async () => {
    const picks = ['raw/a.csv', 'raw/b.csv'].map((name): Tes.TesDataRefEntry => ({ kind: 'file', url: `s3://source/${name}`, path: `/x/${name}`, name }))
    const { root, app, addSessionInputs } = await render({ picks })
    addSessionInputs.mockResolvedValue({ staged: [], failed: [], pending: [] })
    await click(await rowItem(root, 'data', 'Add files from buckets'))
    await click(button(root, 'Pick input into workspace/data/'))
    await settle()
    expect(addSessionInputs.mock.calls[0]?.[1]).toMatchObject([{ dest_key: 'data/raw/a.csv' }, { dest_key: 'data/raw/b.csv' }])
    app.unmount()
  })

  it('does not put a second file where a copy is still on its way', async () => {
    const { root, app, s3, addSessionInputs } = await render()
    addSessionInputs.mockResolvedValue({ staged: [], failed: [], pending: [{ dest_key: 'data/input.txt', job_id: 'copy-1', source_node_id: 'node-1' }] })
    await click(await rowItem(root, 'data', 'Add files from buckets'))
    await click(button(root, 'Pick input into workspace/data/'))
    await settle()
    expect(addSessionInputs).toHaveBeenCalledOnce()
    await click(button(root, 'Pick input into workspace/data/'))
    await (row(root, 'data').props.onDrop as Handler)(dragEvent([new File(['a'], 'input.txt')]))
    await settle()
    expect(addSessionInputs).toHaveBeenCalledOnce()
    expect(s3.uploadObject).not.toHaveBeenCalled()
    expect(content(root)).toContain('input.txt is there already.')
    app.unmount()
  })

  it('keeps the name of a running copy while the node does not answer', async () => {
    const { root, app, s3, addSessionInputs, getJob } = await render()
    addSessionInputs.mockResolvedValue({ staged: [], failed: [], pending: [{ dest_key: 'data/input.txt', job_id: 'copy-1', source_node_id: 'node-1' }] })
    vi.useFakeTimers()
    try {
      getJob.mockRejectedValue(new Error('offline'))
      await click(await rowItem(root, 'data', 'Add files from buckets'))
      await click(button(root, 'Pick input into workspace/data/'))
      await vi.advanceTimersByTimeAsync(4_500)
      expect(getJob.mock.calls.length).toBeGreaterThan(1)
      await (row(root, 'data').props.onDrop as Handler)(dragEvent([new File(['a'], 'input.txt')]))
      await vi.advanceTimersByTimeAsync(0)
      expect(s3.uploadObject).not.toHaveBeenCalled()
      expect(content(root)).toContain('input.txt is there already.')
    } finally {
      vi.useRealTimers()
    }
    app.unmount()
  })

  it('says why a picked folder adds nothing', async () => {
    const { root, app, addSessionInputs, listBucketObjects } = await render({
      picks: [{ kind: 'folder', bucket: 'source', prefix: 'raw/', name: 'raw', basePath: '/x/raw/', files: [], directory: true }],
    })
    listBucketObjects.mockResolvedValue({ objects: [{ key: 'raw/', version_id: 'v' }] })
    await click(await rowItem(root, 'data', 'Add files from buckets'))
    await click(button(root, 'Pick input into workspace/data/'))
    await settle()
    expect(addSessionInputs).not.toHaveBeenCalled()
    expect(content(root)).toContain('The folder source/raw/ holds no files.')
    app.unmount()
  })

  it('adds files from the header into the data folder', async () => {
    const { root, app } = await render()
    const add = element(root, (node) => node.props.label === 'Add files')
    expect(add.props.disabled).toBeFalsy()
    await click(add)
    expect(button(root, 'Pick input into workspace/data/')).toBeTruthy()
    app.unmount()
  })
})

describe('kernel file tree', () => {
  it('carries its own header with refresh and hide', async () => {
    const { root, app, onHide } = await render()
    expect(content(root)).toContain('Files')
    const header = element(root, (node) => node.tag === 'header')
    expect(String(header.props.class)).toContain('flex h-8 items-center')
    listScratch.mockClear()
    await click(element(header, (node) => node.props.label === 'Refresh kernel files'))
    expect(listScratch).toHaveBeenCalledWith('job-a', '', { baseUrl: '/api/v1' })
    const hide = element(header, (node) => node.props.label === 'Hide files')
    expect(String(hide.props.class)).toContain('shrink-0')
    await click(hide)
    expect(onHide).toHaveBeenCalledOnce()
    app.unmount()
  })

  it('shows one tree without dot entries and opens folders on demand', async () => {
    const { root, app } = await render()
    expect(listScratch).toHaveBeenCalledWith('job-a', '', { baseUrl: '/api/v1' })
    expect(content(root)).toContain('out.txt')
    expect(content(root)).toContain('12 B')
    expect(content(root)).not.toContain('.aruna')
    expect(content(root)).not.toContain('sub/')
    expect(() => button(root, 'Bucket')).toThrow()
    await expand(root, 'data')
    expect(listScratch).toHaveBeenCalledWith('job-a', 'data', { baseUrl: '/api/v1' })
    expect(content(root)).toContain('sub/')
    expect(content(root)).not.toContain('.cache')
    app.unmount()
  })

  it('shows the row menu on every row with an action and opens it on right click', async () => {
    const { root, app } = await render()
    for (const name of ['tmp', 'big.bin']) expect(() => menuButton(root, name)).toThrow()
    for (const name of ['data', 'out.txt']) {
      const dots = menuButton(root, name)
      expect(String(dots.props.class)).not.toContain('opacity-0')
      expect(String(dots.parent?.props.class)).not.toContain('opacity-0')
    }
    expect(() => button(root, 'Download')).toThrow()
    const event = { clientX: 40, clientY: 50, preventDefault: vi.fn() }
    await (row(root, 'out.txt').props.onContextmenu as Handler)(event)
    await flush()
    expect(event.preventDefault).toHaveBeenCalled()
    expect(button(root, 'Download').props.disabled).toBeFalsy()
    expect(row(root, 'out.txt').props['aria-selected']).toBe(true)
    const anchor = element(root, (node) => node.props['aria-hidden'] === 'true' && String(node.props.class).includes('fixed'))
    expect(anchor.props.style).toEqual({ left: '40px', top: '50px' })
    await (row(root, 'tmp').props.onContextmenu as Handler)(event)
    await flush()
    expect(() => button(root, 'New folder')).toThrow()
    expect(() => button(root, 'Download')).toThrow()
    app.unmount()
  })

  it('selects with a click and walks the tree with the keyboard', async () => {
    const { root, app } = await render()
    await click(row(root, 'data'))
    expect(String(row(root, 'data').props.class)).toContain('bg-chosen')
    expect(row(root, 'data').props.tabindex).toBe(0)
    expect(row(root, 'tmp').props.tabindex).toBe(-1)
    await pressKey(row(root, 'data'), 'ArrowRight')
    expect(row(root, 'data').props['aria-expanded']).toBe(true)
    await pressKey(row(root, 'data'), 'ArrowDown')
    expect(row(root, 'data/other').props['aria-selected']).toBe(true)
    await pressKey(row(root, 'data/other'), 'ArrowLeft')
    expect(row(root, 'data').props['aria-selected']).toBe(true)
    await pressKey(row(root, 'data'), 'ArrowLeft')
    expect(row(root, 'data').props['aria-expanded']).toBe(false)
    await pressKey(row(root, 'data'), 'Enter')
    expect(row(root, 'data').props['aria-expanded']).toBe(true)
    await pressKey(row(root, 'data'), 'ArrowUp')
    expect(row(root, 'data').props['aria-selected']).toBe(true)
    app.unmount()
  })

  it('downloads a small file on double click', async () => {
    const { root, app, readScratch } = await render()
    const link = { href: '', download: '', click: vi.fn() }
    vi.stubGlobal('document', { createElement: () => link })
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:out', revokeObjectURL: vi.fn() })
    readScratch.mockResolvedValue(new Blob(['hello']))
    await (row(root, 'big.bin').props.onDblclick as Handler)({})
    await flush()
    expect(readScratch).not.toHaveBeenCalled()
    await (row(root, 'out.txt').props.onDblclick as Handler)({})
    await flush()
    expect(readScratch).toHaveBeenCalledWith('job-a', 'out.txt', { baseUrl: '/api/v1' })
    expect(link.download).toBe('out.txt')
    expect(link.click).toHaveBeenCalledOnce()
    app.unmount()
  })

  it('downloads a data/ file of any size through the bucket', async () => {
    const { root, app, readScratch, s3 } = await render()
    const link = { href: '', download: '', click: vi.fn() }
    vi.stubGlobal('document', { createElement: () => link })
    await expand(root, 'data')
    await expand(root, 'sub')
    await (row(root, 'data/sub/a.csv').props.onDblclick as Handler)({})
    await flush()
    expect(s3.downloadUrl).toHaveBeenCalledWith('workspace', 'data/sub/a.csv', null, undefined, 'a.csv', SESSION)
    expect(readScratch).not.toHaveBeenCalled()
    expect(link.href).toBe('https://s3.example/get')
    expect(link.click).toHaveBeenCalledOnce()
    const item = await rowItem(root, 'a.csv', 'Download')
    expect(item.props.disabled).toBeFalsy()
    app.unmount()
  })

  it('lets a linked file be staged as a copy', async () => {
    const { root, app, s3, addSessionInputs, linkedKeys } = await render()
    linkedKeys.add('data/sub/a.csv')
    s3.listObjects.mockResolvedValue({ objects: [{ key: 'data/sub/a.csv', name: 'a.csv' }], folders: [] })
    addSessionInputs.mockResolvedValue({ staged: [], failed: [], pending: [{ dest_key: 'data/sub/a.csv', job_id: 'copy-2', source_node_id: 'node-1' }] })
    await expand(root, 'data')
    await expand(root, 'sub')
    expect(() => button(root, 'Stage to notebook')).toThrow()
    await click(await rowItem(root, 'a.csv', 'Stage to notebook'))
    await flush()
    expect(addSessionInputs).toHaveBeenCalledWith('job-a', [{ bucket: 'workspace', key: 'data/sub/a.csv', dest_key: 'data/sub/a.csv', strategy: 'snapshot' }], { baseUrl: '/api/v1' })
    expect(content(root)).toContain('Copying a.csv into data/sub/')
    app.unmount()
  })

  it('lists what happened at the bottom until dismissed', async () => {
    const { root, app } = await render()
    await expand(root, 'data')
    await expand(root, 'sub')
    const event = dragEvent()
    await (row(root, 'data/sub/a.csv').props.onDragstart as Handler)(event)
    await (row(root, 'data/other').props.onDragover as Handler)(event)
    await (row(root, 'data/other').props.onDrop as Handler)(event)
    await flush()
    const activity = element(root, (node) => node.props['aria-label'] === 'Activity')
    expect(content(activity)).toContain('Moved a.csv to data/other/.')
    await click(element(activity, (node) => node.props.label === 'Dismiss'))
    expect(content(root)).not.toContain('Moved a.csv')
    app.unmount()
  })

  it('creates a folder under data/ with the marker key and not elsewhere', async () => {
    const { root, app, s3 } = await render()
    expect(() => menuButton(root, 'tmp')).toThrow()
    await click(await rowItem(root, 'data', 'New folder'))
    const field = element(root, (node) => node.props['aria-label'] === 'New folder name')
    await typeValue(field, 'fresh')
    listScratch.mockClear()
    await pressEnter(field)
    expect(s3.createFolder).toHaveBeenCalledWith('workspace', 'data/', 'fresh', ...HERE)
    expect(listScratch.mock.calls.map((call) => call[1])).toContain('data')
    app.unmount()
  })

  it('stages into the folder of the row menu and reports failures only', async () => {
    const { root, app, addSessionInputs, s3 } = await render()
    await expand(root, 'data')
    await expand(root, 'sub')
    await click(await rowItem(root, 'sub', 'Add files from buckets'))
    expect(content(root)).toContain('Pick input into workspace/data/sub/')
    addSessionInputs.mockResolvedValue({
      staged: [{ dest_key: 'data/sub/input.txt', bytes: 1, blake3: 'hash' }],
      pending: [],
      failed: [{ dest_key: 'data/sub/other.txt', error: 'source gone' }],
    })
    listScratch.mockClear()
    await click(button(root, 'Pick input into workspace/data/sub/'))
    await settle()
    expect(addSessionInputs).toHaveBeenCalledWith('job-a', [expect.objectContaining({ dest_key: 'data/sub/input.txt' })], { baseUrl: '/api/v1' })
    expect(content(root)).toContain('1 of 1 files failed: source gone')
    expect(content(root)).not.toContain('are now in')
    expect(listScratch.mock.calls.map((call) => call[1])).toEqual(expect.arrayContaining(['', 'data', 'data/sub']))
    expect(() => menuButton(root, 'tmp')).toThrow()
    s3.listObjects
      .mockResolvedValueOnce({ objects: [{ key: 'data/sub/a.csv' }], nextToken: 't2' })
      .mockResolvedValueOnce({ objects: [{ key: 'data/sub/z.csv' }] })
    await click(await rowItem(root, 'sub', 'Import from a data source'))
    await flush()
    // A file on the folder's second page counts as there, so the import warns before it overwrites it.
    expect(content(root)).toContain('Import into data/sub/ beside data/sub/a.csv,data/sub/z.csv')
    expect(s3.listObjects).toHaveBeenLastCalledWith('workspace', 'data/sub/', 't2', null, { reference: SESSION })
    app.unmount()
  })

  it('maps the mounted folder onto the bucket folder it mirrors', async () => {
    // A whole-bucket mount keeps the kernel folder name and drops it from every key.
    const { root, app, s3, addSessionInputs } = await render({ mount: { prefix: '', path: '/work/data' } })
    const link = { href: '', download: '', click: vi.fn() }
    vi.stubGlobal('document', { createElement: () => link })
    await expand(root, 'data')
    await expand(root, 'sub')
    await (row(root, 'data/sub/a.csv').props.onDblclick as Handler)({})
    await flush()
    expect(s3.downloadUrl).toHaveBeenCalledWith('workspace', 'sub/a.csv', null, undefined, 'a.csv', SESSION)
    await click(await rowItem(root, 'sub', 'Add files from buckets'))
    addSessionInputs.mockResolvedValue({ staged: [{ dest_key: 'sub/input.txt', bytes: 1, blake3: 'hash' }], pending: [], failed: [] })
    await click(button(root, 'Pick input into workspace/sub/'))
    await settle()
    expect(addSessionInputs).toHaveBeenCalledWith('job-a', [expect.objectContaining({ dest_key: 'sub/input.txt' })], { baseUrl: '/api/v1' })
    await click(await rowItem(root, 'data', 'New folder'))
    const field = element(root, (node) => node.props['aria-label'] === 'New folder name')
    await typeValue(field, 'fresh')
    await pressEnter(field)
    expect(s3.createFolder).toHaveBeenCalledWith('workspace', '', 'fresh', ...HERE)
    await click(await rowItem(root, 'a.csv', 'Copy to bucket'))
    await click(button(root, 'Copy 1 of a.csv to dest'))
    expect(s3.copyObject).toHaveBeenCalledWith({ bucket: 'workspace', key: 'sub/a.csv' }, 'dest', 'out/a.csv', 'node-1', SESSION)
    app.unmount()
  })

  it('copies a data/ file with a server-side copy', async () => {
    const { root, app, s3 } = await render()
    await expand(root, 'data')
    await expand(root, 'sub')
    await click(await rowItem(root, 'a.csv', 'Copy to bucket'))
    await click(button(root, 'Copy 1 of a.csv to dest'))
    expect(s3.copyObject).toHaveBeenCalledWith({ bucket: 'workspace', key: 'data/sub/a.csv' }, 'dest', 'out/a.csv', 'node-1', SESSION)
    expect(content(root)).toContain('Copied a.csv to dest/out/.')
    app.unmount()
  })

  it('copies a data/ file to a bucket on another node by reading it here and uploading it there', async () => {
    const { root, app, s3 } = await render({ copyNode: 'node-2' })
    await expand(root, 'data')
    await expand(root, 'sub')
    await click(await rowItem(root, 'a.csv', 'Copy to bucket'))
    await click(button(root, 'Copy 1 of a.csv to dest'))
    await flush()

    expect(s3.copyObject).not.toHaveBeenCalled()
    expect(s3.getObjectBlob).toHaveBeenCalledWith('workspace', 'data/sub/a.csv', 'node-1', undefined, SESSION)
    const [bucket, key, file, , node, reference] = s3.uploadObject.mock.calls[0]
    expect([bucket, key, file.name, node, reference]).toEqual(['dest', 'out/a.csv', 'a.csv', 'node-2', { nodeId: 'node-2', groupId: 'group', accessKeyId: 'k-node-2' }])
    expect(content(root)).toContain('Copied a.csv to dest/out/.')
    app.unmount()
  })

  it('uploads a small scratch file and refuses a large one', async () => {
    const { root, app, s3, readScratch } = await render()
    readScratch.mockResolvedValue(new Blob(['hello'], { type: 'text/plain' }))
    expect(() => menuButton(root, 'big.bin')).toThrow()
    await click(await rowItem(root, 'out.txt', 'Copy to bucket'))
    await click(button(root, 'Copy 1 of out.txt to dest'))
    expect(readScratch).toHaveBeenCalledWith('job-a', 'out.txt', { baseUrl: '/api/v1' })
    expect(s3.uploadObject).toHaveBeenCalledWith('dest', 'out/out.txt', expect.objectContaining({ name: 'out.txt' }), undefined, 'node-1', SESSION)
    expect(s3.copyObject).not.toHaveBeenCalled()
    app.unmount()
  })

  it('copies every object below a data/ folder and none from scratch', async () => {
    const { root, app, s3 } = await render()
    await expand(root, 'data')
    expect(() => menuButton(root, 'tmp')).toThrow()
    s3.listObjectsRecursive.mockResolvedValue({ objects: [{ key: 'data/sub/a.csv' }, { key: 'data/sub/deep/b.csv' }], truncated: false })
    await click(await rowItem(root, 'sub', 'Copy to bucket'))
    expect(s3.listObjectsRecursive).toHaveBeenCalledWith('workspace', 'data/sub/', 500, null, { reference: SESSION })
    await click(button(root, 'Copy 2 of sub to dest'))
    expect(s3.copyObject.mock.calls.map((call) => call[2])).toEqual(['out/sub/a.csv', 'out/sub/deep/b.csv'])
    expect(content(root)).toContain('Copied 2 files from sub/ to dest/out/sub/.')
    s3.listObjectsRecursive.mockResolvedValue({ objects: [], truncated: true })
    await click(await rowItem(root, 'sub', 'Copy to bucket'))
    expect(content(root)).toContain('sub/ holds more than 500 files.')
    app.unmount()
  })

  it('shows a move while it runs', async () => {
    const { root, app, s3 } = await render()
    await expand(root, 'data')
    await expand(root, 'sub')
    let finish = () => {}
    s3.copyObject.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve }))
    const event = dragEvent()
    await (row(root, 'data/sub/a.csv').props.onDragstart as Handler)(event)
    await (row(root, 'data/other').props.onDragover as Handler)(event)
    const dropped = (row(root, 'data/other').props.onDrop as Handler)(event)
    await flush()
    expect(content(root)).toContain('Moving a.csv to data/other/…')
    finish()
    await dropped
    await flush()
    expect(content(root)).not.toContain('Moving a.csv')
    expect(content(root)).toContain('Moved a.csv to data/other/.')
    app.unmount()
  })

  it('moves a dropped data/ file by copying and then deleting it', async () => {
    const { root, app, s3 } = await render()
    await expand(root, 'data')
    await expand(root, 'sub')
    const event = dragEvent()
    await (row(root, 'data/sub/a.csv').props.onDragstart as Handler)(event)
    expect(row(root, 'data/sub/a.csv').props.draggable).toBe(true)
    expect(event.dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'data/sub/a.csv')
    await (row(root, 'data/sub').props.onDragover as Handler)(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    await (row(root, 'data/other').props.onDragover as Handler)(event)
    await flush()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.dataTransfer.dropEffect).toBe('move')
    expect(String(row(root, 'data/other').props.class)).toContain('ring-chosen-edge')
    listScratch.mockClear()
    await (row(root, 'data/other').props.onDrop as Handler)(event)
    await flush()
    expect(s3.copyObject).toHaveBeenCalledWith({ bucket: 'workspace', key: 'data/sub/a.csv' }, 'workspace', 'data/other/a.csv', ...HERE)
    expect(s3.deleteObject).toHaveBeenCalledWith('workspace', 'data/sub/a.csv', ...HERE)
    expect(s3.copyObject.mock.invocationCallOrder[0]).toBeLessThan(s3.deleteObject.mock.invocationCallOrder[0])
    expect(content(root)).toContain('Moved a.csv to data/other/.')
    expect(String(row(root, 'data/other').props.class)).not.toContain('ring-chosen-edge')
    expect(listScratch.mock.calls.map((call) => call[1])).toContain('data')
    app.unmount()
  })

  it('moves a data/ folder object by object within the bound', async () => {
    const { root, app, s3 } = await render()
    await expand(root, 'data')
    s3.listObjectsRecursive.mockResolvedValue({ objects: [{ key: 'data/sub/' }, { key: 'data/sub/a.csv' }], truncated: false })
    const event = dragEvent()
    await (row(root, 'data/sub').props.onDragstart as Handler)(event)
    await (row(root, 'data/sub').props.onDragover as Handler)(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    await (row(root, 'data/other').props.onDrop as Handler)(event)
    await flush()
    expect(s3.listObjectsRecursive).toHaveBeenCalledWith('workspace', 'data/sub/', 500, null, { markers: true, reference: SESSION })
    expect(s3.copyObject.mock.calls.map((call) => call[2])).toEqual(['data/other/sub/', 'data/other/sub/a.csv'])
    expect(s3.deleteObject.mock.calls.map((call) => call[1])).toEqual(['data/sub/', 'data/sub/a.csv'])
    s3.listObjectsRecursive.mockResolvedValue({ objects: [], truncated: true })
    await (row(root, 'data/sub').props.onDragstart as Handler)(event)
    await (row(root, 'data/other').props.onDrop as Handler)(event)
    await flush()
    expect(content(root)).toContain('sub/ holds more than 500 files. Move a smaller folder.')
    app.unmount()
  })

  it('uploads dropped operating system files into the data/ folder', async () => {
    const { root, app, s3 } = await render()
    await expand(root, 'data')
    const event = dragEvent([new File(['a'], 'x.txt'), new File(['b'], 'y.txt')])
    await (row(root, 'data/sub').props.onDragover as Handler)(event)
    expect(event.dataTransfer.dropEffect).toBe('copy')
    await (row(root, 'data/sub').props.onDrop as Handler)(event)
    await flush()
    expect(s3.uploadObject.mock.calls.map((call) => [call[0], call[1]])).toEqual([['workspace', 'data/sub/x.txt'], ['workspace', 'data/sub/y.txt']])
    expect(content(root)).toContain('Uploaded 2 files to data/sub/.')
    s3.uploadObject.mockReturnValueOnce({ promise: Promise.reject(new Error('quota')), abort: vi.fn() })
    await (row(root, 'data/sub').props.onDrop as Handler)(event)
    await flush()
    expect(content(root)).toContain('quota')
    app.unmount()
  })

  it('refuses drops on scratch rows and does not drag them', async () => {
    const { root, app, s3 } = await render()
    expect(row(root, 'tmp').props.draggable).toBe(false)
    const event = dragEvent([new File(['a'], 'x.txt')])
    await (row(root, 'tmp').props.onDragover as Handler)(event)
    await flush()
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.dataTransfer.dropEffect).toBe('none')
    expect(String(row(root, 'tmp').props.class)).not.toContain('ring-chosen-edge')
    await (row(root, 'tmp').props.onDrop as Handler)(event)
    await flush()
    expect(s3.uploadObject).not.toHaveBeenCalled()
    const internal = dragEvent()
    await (row(root, 'out.txt').props.onDragstart as Handler)(internal)
    await (row(root, 'data').props.onDragover as Handler)(internal)
    expect(internal.preventDefault).not.toHaveBeenCalled()
    app.unmount()
  })

  it('renames a data/ file inline and keeps scratch read only', async () => {
    const { root, app, s3 } = await render()
    await click(menuButton(root, 'out.txt'))
    expect(() => button(root, 'Rename')).toThrow()
    expect(() => button(root, 'Delete')).toThrow()
    await expand(root, 'data')
    await expand(root, 'sub')
    await click(await rowItem(root, 'a.csv', 'Rename'))
    const field = element(root, (node) => node.props['aria-label'] === 'New name')
    expect(field.props.value).toBe('a.csv')
    await typeValue(field, 'b.csv')
    await pressEnter(field)
    expect(s3.copyObject).toHaveBeenCalledWith({ bucket: 'workspace', key: 'data/sub/a.csv' }, 'workspace', 'data/sub/b.csv', ...HERE)
    expect(s3.deleteObject).toHaveBeenCalledWith('workspace', 'data/sub/a.csv', ...HERE)
    expect(content(root)).toContain('Renamed a.csv to b.csv.')
    app.unmount()
  })

  it.each([
    ['file', { objects: [{ key: 'data/sub/b.csv', name: 'b.csv' }], folders: [] }],
    ['folder', { objects: [{ key: 'data/sub/b.csv/x', name: 'b.csv/x' }], folders: [] }],
  ])('does not rename a file onto a %s that is there', async (kind, there) => {
    const { root, app, s3 } = await render()
    s3.listObjects.mockImplementation(async (_bucket: string, folder: string, _token: unknown, _node: unknown, options: { nameStart: string }) =>
      folder === 'data/sub/' && options.nameStart === (kind === 'file' ? 'b.csv' : 'b.csv/') ? there : { objects: [], folders: [] })
    await expand(root, 'data')
    await expand(root, 'sub')
    await click(await rowItem(root, 'a.csv', 'Rename'))
    const field = element(root, (node) => node.props['aria-label'] === 'New name')
    await typeValue(field, 'b.csv')
    await pressEnter(field)
    expect(s3.copyObject).not.toHaveBeenCalled()
    expect(s3.deleteObject).not.toHaveBeenCalled()
    expect(content(root)).toContain('b.csv is there already.')
    expect(content(root)).not.toContain('Renamed')
    app.unmount()
  })

  it('does not move or upload over a file that is there', async () => {
    const { root, app, s3 } = await render()
    await expand(root, 'data')
    await expand(root, 'sub')
    s3.listObjects.mockImplementation(async (_bucket: string, folder: string, _token: unknown, _node: unknown, options: { nameStart: string }) =>
      ({ objects: options.nameStart === 'a.csv' ? [{ key: `${folder}a.csv`, name: 'a.csv' }] : [], folders: [] }))
    const move = dragEvent()
    await (row(root, 'data/sub/a.csv').props.onDragstart as Handler)(move)
    await (row(root, 'data/other').props.onDrop as Handler)(move)
    await settle()
    expect(s3.copyObject).not.toHaveBeenCalled()
    expect(content(root)).toContain('a.csv is there already.')
    const event = dragEvent([new File(['a'], 'x.txt'), new File(['b'], 'a.csv')])
    await (row(root, 'data/other').props.onDrop as Handler)(event)
    await settle()
    expect(s3.uploadObject.mock.calls.map((call) => call[1])).toEqual(['data/other/x.txt'])
    expect(content(root)).toContain('Uploaded 1 of 2 files to data/other/.')
    app.unmount()
  })

  it('changes the workspace on its own node, whatever session the file dialog left active', async () => {
    const { root, app, s3 } = await render({ nodeId: 'node-3' })
    const reference = { nodeId: 'node-3', groupId: 'group', accessKeyId: 'k-node-3' }
    await expand(root, 'data')
    await expand(root, 'sub')
    for (const [name, item, label, typed] of [['data', 'New folder', 'New folder name', 'fresh'], ['a.csv', 'Rename', 'New name', 'b.csv']]) {
      await click(await rowItem(root, name, item))
      const field = element(root, (node) => node.props['aria-label'] === label)
      await typeValue(field, typed)
      await pressEnter(field)
      await settle()
    }
    await (row(root, 'data/sub').props.onDrop as Handler)(dragEvent([new File(['a'], 'x.txt')]))
    s3.listObjectsRecursive.mockResolvedValue({ objects: [{ key: 'data/sub/deep/z.csv' }], truncated: false })
    for (const name of ['a.csv', 'deep']) {
      await click(await rowItem(root, name, 'Delete'))
      await click(element(root, (node) => node.tag === 'button' && node.props.variant === 'destructive'))
      await settle()
    }
    expect(s3.createFolder.mock.calls).toEqual([['workspace', 'data/', 'fresh', 'node-3', reference]])
    expect(s3.copyObject.mock.calls).toEqual([[{ bucket: 'workspace', key: 'data/sub/a.csv' }, 'workspace', 'data/sub/b.csv', 'node-3', reference]])
    expect(s3.uploadObject.mock.calls.map((call) => call.slice(4))).toEqual([['node-3', reference]])
    expect(s3.deleteObject.mock.calls.map((call) => call.slice(1))).toEqual([['data/sub/a.csv', 'node-3', reference], ['data/sub/a.csv', 'node-3', reference]])
    expect(s3.listObjectsRecursive.mock.calls).toEqual([['workspace', 'data/sub/deep/', 500, 'node-3', { reference }]])
    expect(s3.deletePrefix.mock.calls).toEqual([['workspace', 'data/sub/deep/', 'node-3', reference]])
    app.unmount()
  })

  it.each([['another', undefined], ['the same', 'node-3']])('reads the workspace on its own node for a download, an import and a copy to %s node', async (_kind, copyNode) => {
    const { root, app, s3 } = await render({ nodeId: 'node-3', copyNode })
    const reference = { nodeId: 'node-3', groupId: 'group', accessKeyId: 'k-node-3' }
    vi.stubGlobal('document', { createElement: () => ({ click: vi.fn() }) })
    await expand(root, 'data')
    await expand(root, 'sub')
    await (row(root, 'data/sub/a.csv').props.onDblclick as Handler)({})
    await settle()
    expect(s3.downloadUrl.mock.calls).toEqual([['workspace', 'data/sub/a.csv', 'node-3', undefined, 'a.csv', reference]])
    await click(await rowItem(root, 'sub', 'Import from a data source'))
    await settle()
    expect(s3.listObjects).toHaveBeenLastCalledWith('workspace', 'data/sub/', undefined, 'node-3', { reference })
    expect(content(root)).toContain('on node-3')
    await click(await rowItem(root, 'a.csv', 'Copy to bucket'))
    await click(button(root, 'Copy 1 of a.csv to dest'))
    await settle()
    if (copyNode) expect(s3.copyObject.mock.calls).toEqual([[{ bucket: 'workspace', key: 'data/sub/a.csv' }, 'dest', 'out/a.csv', 'node-3', reference]])
    else {
      expect(s3.copyObject).not.toHaveBeenCalled()
      expect(s3.getObjectBlob.mock.calls).toEqual([['workspace', 'data/sub/a.csv', 'node-3', undefined, reference]])
      expect(s3.uploadObject.mock.calls.map((call) => call.slice(4))).toEqual([['node-1', SESSION]])
    }
    app.unmount()
  })

  it('deletes a data/ entry after the inline confirm', async () => {
    const { root, app, s3 } = await render()
    await expand(root, 'data')
    await expand(root, 'sub')
    await click(await rowItem(root, 'a.csv', 'Delete'))
    expect(content(root)).toContain('Delete a.csv?')
    await click(button(root, 'Cancel'))
    expect(s3.deleteObject).not.toHaveBeenCalled()
    await click(await rowItem(root, 'a.csv', 'Delete'))
    await click(element(root, (node) => node.tag === 'button' && node.props.variant === 'destructive'))
    expect(s3.deleteObject).toHaveBeenCalledWith('workspace', 'data/sub/a.csv', ...HERE)
    s3.listObjectsRecursive.mockResolvedValue({ objects: [{ key: 'data/sub/a.csv' }], truncated: false })
    await click(await rowItem(root, 'sub', 'Delete'))
    expect(content(root)).toContain('Delete sub/?')
    await click(element(root, (node) => node.tag === 'button' && node.props.variant === 'destructive'))
    expect(s3.listObjectsRecursive).toHaveBeenCalledWith('workspace', 'data/sub/', 500, null, { reference: SESSION })
    expect(s3.deletePrefix).toHaveBeenCalledWith('workspace', 'data/sub/', ...HERE)
    app.unmount()
  })

  it('tells a starting kernel apart from no session', async () => {
    const starting = await render({ live: false, starting: true })
    expect(content(starting.root)).toContain('The kernel is starting.')
    starting.app.unmount()
    const idle = await render({ live: false, running: false })
    expect(content(idle.root)).toContain('Not running')
    expect(listScratch).not.toHaveBeenCalled()
    await click(element(idle.root, (node) => node.tag === 'button' && content(node).includes('Start kernel')))
    expect(idle.onStart).toHaveBeenCalledOnce()
    idle.app.unmount()
  })
})

describe('kernel file selection', () => {
  const destructive = (root: HostNode) => element(root, (node) => node.tag === 'button' && node.props.variant === 'destructive')

  it('selects a range with shift click and shift arrows', async () => {
    const { root, app } = await render()
    expect(element(root, (node) => node.props.role === 'tree').props['aria-multiselectable']).toBe('true')
    await expand(root, 'data')
    await click(row(root, 'data'))
    await clickWith(row(root, 'data/sub'), { shiftKey: true })
    expect(selectedPaths(root)).toEqual(['data', 'data/other', 'data/sub'])
    await pressKey(row(root, 'data/sub'), 'ArrowDown', { shiftKey: true })
    expect(selectedPaths(root)).toEqual(['data', 'data/other', 'data/sub', 'tmp'])
    expect(row(root, 'tmp').props.tabindex).toBe(0)
    await pressKey(row(root, 'tmp'), 'ArrowUp', { shiftKey: true })
    expect(selectedPaths(root)).toEqual(['data', 'data/other', 'data/sub'])
    await clickWith(row(root, 'big.bin'), { shiftKey: true })
    expect(selectedPaths(root)).toEqual(['data', 'data/other', 'data/sub', 'tmp', 'big.bin'])
    await pressKey(row(root, 'big.bin'), 'Escape')
    expect(selectedPaths(root)).toEqual(['big.bin'])
    app.unmount()
  })

  it('toggles with ctrl click and keeps or replaces the selection on right click', async () => {
    const { root, app } = await render()
    await click(row(root, 'data'))
    await clickWith(row(root, 'tmp'), { ctrlKey: true })
    expect(selectedPaths(root)).toEqual(['data', 'tmp'])
    await clickWith(row(root, 'data'), { metaKey: true })
    expect(selectedPaths(root)).toEqual(['tmp'])
    await clickWith(row(root, 'data'), { ctrlKey: true })
    await rightClick(row(root, 'tmp'))
    expect(selectedPaths(root)).toEqual(['data', 'tmp'])
    await rightClick(row(root, 'big.bin'))
    expect(selectedPaths(root)).toEqual(['big.bin'])
    app.unmount()
  })

  it('deletes every selected data/ entry after one confirm and offers no rename', async () => {
    const { root, app, s3 } = await render()
    await expand(root, 'data')
    await expand(root, 'sub')
    await click(row(root, 'data/other'))
    await clickWith(row(root, 'data/sub/a.csv'), { ctrlKey: true })
    s3.listObjectsRecursive.mockResolvedValue({ objects: [{ key: 'data/other/' }], truncated: false })
    await click(menuButton(root, 'a.csv'))
    expect(() => button(root, 'Rename')).toThrow()
    await click(await rowItem(root, 'a.csv', 'Delete 2 items'))
    expect(content(root)).toContain('Delete 2 items?')
    expect(content(root)).toContain('data/other, data/sub/a.csv')
    await click(destructive(root))
    expect(s3.deletePrefix).toHaveBeenCalledWith('workspace', 'data/other/', ...HERE)
    expect(s3.deleteObject).toHaveBeenCalledWith('workspace', 'data/sub/a.csv', ...HERE)
    expect(selectedPaths(root)).toEqual([])
    app.unmount()
  })

  it('refuses to delete a mixed selection but still copies it', async () => {
    const { root, app, s3, readScratch } = await render()
    readScratch.mockResolvedValue(new Blob(['hello'], { type: 'text/plain' }))
    await expand(root, 'data')
    await expand(root, 'sub')
    await click(row(root, 'data/sub/a.csv'))
    await clickWith(row(root, 'out.txt'), { ctrlKey: true })
    await click(menuButton(root, 'a.csv'))
    expect(() => button(root, 'Delete 2 items')).toThrow()
    await pressKey(row(root, 'data/sub/a.csv'), 'Delete')
    expect(content(root)).not.toContain('Delete 2 items?')
    await click(await rowItem(root, 'a.csv', 'Copy 2 items to bucket'))
    await click(button(root, 'Copy 2 of 2 items to dest'))
    await settle()
    expect(s3.copyObject).toHaveBeenCalledWith({ bucket: 'workspace', key: 'data/sub/a.csv' }, 'dest', 'out/a.csv', 'node-1', SESSION)
    expect(s3.uploadObject).toHaveBeenCalledWith('dest', 'out/out.txt', expect.objectContaining({ name: 'out.txt' }), undefined, 'node-1', SESSION)
    expect(content(root)).toContain('Copied 2 items to dest/out/.')
    app.unmount()
  })

  it('opens the inline confirm with the Delete key', async () => {
    const { root, app, s3 } = await render()
    await expand(root, 'data')
    await expand(root, 'sub')
    await click(row(root, 'data/sub/a.csv'))
    await pressKey(row(root, 'data/sub/a.csv'), 'Delete')
    expect(content(root)).toContain('Delete a.csv?')
    await click(destructive(root))
    expect(s3.deleteObject).toHaveBeenCalledWith('workspace', 'data/sub/a.csv', ...HERE)
    await click(row(root, 'out.txt'))
    await pressKey(row(root, 'out.txt'), 'Delete')
    expect(content(root)).not.toContain('Delete out.txt?')
    app.unmount()
  })

  it('moves every selected data/ row by drag and counts them on the chip', async () => {
    const { root, app, s3 } = await render()
    const chip = { textContent: '', className: '', style: {}, remove: vi.fn() }
    vi.stubGlobal('document', { body: { appendChild: vi.fn() }, createElement: () => chip })
    await expand(root, 'data')
    await expand(root, 'sub')
    await expand(root, 'deep')
    await click(row(root, 'data/sub/a.csv'))
    await clickWith(row(root, 'data/sub/deep/z.csv'), { ctrlKey: true })
    const event = dragEvent()
    await (row(root, 'data/sub/a.csv').props.onDragstart as Handler)(event)
    expect(chip.textContent).toBe('2 items')
    expect(event.dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'data/sub/deep/z.csv\ndata/sub/a.csv')
    await (row(root, 'data/sub').props.onDragover as Handler)(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    await (row(root, 'data/other').props.onDrop as Handler)(event)
    await flush()
    expect(s3.copyObject.mock.calls.map((call) => [call[0].key, call[2]])).toEqual([
      ['data/sub/deep/z.csv', 'data/other/z.csv'],
      ['data/sub/a.csv', 'data/other/a.csv'],
    ])
    expect(s3.deleteObject.mock.calls.map((call) => call[1])).toEqual(['data/sub/deep/z.csv', 'data/sub/a.csv'])
    expect(content(root)).toContain('Moved 2 items to data/other/.')
    app.unmount()
  })
})

describe('kernel folder breadcrumb', () => {
  const crumbs = (root: HostNode) =>
    nodes(root).filter((node) => node.tag === 'button' && node.parent?.props['aria-label'] === 'Current folder').map((node) => content(node).trim())
  const crumb = (root: HostNode, name: string) =>
    element(root, (node) => node.tag === 'button' && node.parent?.props['aria-label'] === 'Current folder' && content(node).trim() === name)

  it('shows the root, the folder of the focused file and an ellipsis for a long path', async () => {
    const { root, app } = await render()
    expect(crumbs(root)).toEqual(['work'])
    await expand(root, 'data')
    await expand(root, 'sub')
    await click(row(root, 'data/sub/a.csv'))
    expect(crumbs(root)).toEqual(['work', 'data', 'sub'])
    expect(crumb(root, 'sub').props['aria-current']).toBe('location')
    expect(crumb(root, 'data').props['aria-current']).toBeUndefined()
    await expand(root, 'deep')
    await click(row(root, 'data/sub/deep/z.csv'))
    expect(crumbs(root)).toEqual(['work', 'deep'])
    expect(element(root, (node) => node.tag === 'span' && content(node) === '…').props.title).toBe('data/sub')
    app.unmount()
  })

  it('selects, opens and scrolls to the folder of a clicked segment', async () => {
    const { root, app } = await render()
    await expand(root, 'data')
    await click(row(root, 'data/sub'))
    expect(crumbs(root)).toEqual(['work', 'data', 'sub'])
    expect(row(root, 'data/sub').props['aria-expanded']).toBe(false)
    const scrollIntoView = vi.fn()
    Object.assign(row(root, 'data/sub'), { scrollIntoView })
    await click(crumb(root, 'sub'))
    expect(row(root, 'data/sub').props['aria-expanded']).toBe(true)
    expect(selectedPaths(root)).toEqual(['data/sub'])
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    await click(crumb(root, 'data'))
    expect(selectedPaths(root)).toEqual(['data'])
    expect(crumbs(root)).toEqual(['work', 'data'])
    await click(crumb(root, 'work'))
    expect(selectedPaths(root)).toEqual([])
    expect(crumbs(root)).toEqual(['work'])
    app.unmount()
  })
})
