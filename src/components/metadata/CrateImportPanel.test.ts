import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, typeValue, type HostNode } from '@/test/clientRender'
import { ApiError, type ApiClientOptions } from '@/lib/api'
import { uploadSpent } from '@/lib/rocrateArchive'

const Empty = defineComponent(() => () => null)
const Slot = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const InputStub = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const SwitchStub = defineComponent({
  props: { checked: Boolean },
  emits: ['update:checked'],
  setup: (props, { attrs, emit }) => () => h('button', { ...attrs, role: 'switch', 'aria-checked': props.checked, onClick: () => emit('update:checked', !props.checked) }),
})
// The target as buttons that set each of its fields, the way its pickers do.
const TargetStub = defineComponent({
  props: { groupId: String, bucket: String, prefix: String, nodeId: String },
  emits: ['update:groupId', 'update:bucket', 'update:prefix', 'update:nodeId'],
  setup: (_, { emit, slots }) => () => h('div', [
    h('button', { onClick: () => emit('update:groupId', 'g1') }, 'Group g1'),
    h('button', { onClick: () => emit('update:bucket', 'demo') }, 'Bucket demo'),
    h('button', { onClick: () => emit('update:prefix', 'later') }, 'Folder later'),
    h('button', { onClick: () => emit('update:nodeId', 'node-2') }, 'Node node-2'),
    slots.default?.(),
  ]),
})

const sessionEpoch = ref(0)
type Upload = { upload_id: string; size: number }
const job = ref<{ state: string } | null>(null)
const uploadArchive = vi.fn<(file: File, client: ApiClientOptions, options?: { signal?: AbortSignal }) => Promise<Upload>>()
const submitImport = vi.fn<(request: unknown, client: ApiClientOptions) => Promise<{ job_id: string }>>()

const CrateImportPanel = compileClientComponent(new URL('./CrateImportPanel.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Slot },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DetailList.vue': moduleDefault(Empty),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slot),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
  '@/components/metadata/TransferJobStatus.vue': moduleDefault(Empty),
  '@/components/metadata/TransferReport.vue': moduleDefault(Empty),
  '@/components/metadata/TransferTarget.vue': moduleDefault(TargetStub),
  '@/composables/useAruna': { useAruna: () => ({ apiBaseUrl: ref('https://node-1.test/api'), authToken: ref('token'), sessionEpoch }) },
  '@/composables/useJobs': { useJobDetail: () => ({ job, loadState: ref('idle'), loadError: ref(null), lastPollError: ref(null), load: vi.fn() }) },
  '@/composables/useNotifications': { useNotifications: () => ({ bumpDashboard: vi.fn() }) },
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({ nodeById: (id: string) => (id === 'node-2' ? { apiBase: 'https://node-2.test/api' } : null), displayName: (id: string) => id }),
  },
  '@/lib/jobs': { isTerminalJobState: (state: string) => state === 'succeeded' },
  '@/lib/utils': { errorMessage: (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)), formatBytes: (bytes: number) => `${bytes} B` },
  '@/lib/rocrateArchive': {
    ARCHIVE_FILE_ACCEPT: '.zip,.eln',
    archiveMediaType: (name: string) => (/\.(zip|eln)$/i.test(name) ? 'application/zip' : null),
    importJobResult: () => null,
    uploadArchive,
    submitImport,
    uploadSpent,
  },
})

function pending<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

async function pick(root: HostNode, name: string) {
  const picker = element(root, (node) => node.tag === 'input' && node.props.type === 'file')
  ;(picker.props.onChange as (event: unknown) => void)({ target: { files: [new File(['crate'], name)], value: '' } })
  await flush()
}
const pathField = (root: HostNode) => element(root, (node) => node.tag === 'input' && node.props.placeholder === 'datasets/my-dataset')
const publicSwitch = (root: HostNode) => element(root, (node) => node.props.role === 'switch')

/** A chosen archive, group and bucket: everything an import needs. */
async function readyImport(root: HostNode) {
  await pick(root, 'crate.zip')
  await click(button(root, 'Group g1'))
  await click(button(root, 'Bucket demo'))
}

const importButton = (root: HostNode) => button(root, 'Import')
// Presses import without waiting for it, since its upload may be held open.
async function pressImport(root: HostNode) {
  void (importButton(root).props.onClick as () => Promise<void>)()
  await flush()
}
const fieldset = (root: HostNode) => element(root, (node) => node.tag === 'fieldset')

beforeEach(() => {
  sessionEpoch.value = 0
  job.value = null
  uploadArchive.mockReset()
  submitImport.mockReset()
})

describe('CrateImportPanel', () => {
  it('imports the plan of the press while the form changes during the upload', async () => {
    const upload = pending<Upload>()
    uploadArchive.mockReturnValueOnce(upload.promise)
    submitImport.mockResolvedValueOnce({ job_id: 'job-1' })
    const { root, app } = await mountApp(CrateImportPanel, { props: { active: true } })
    await readyImport(root)

    await pressImport(root)
    expect(fieldset(root).props.disabled).toBe(true)
    await click(button(root, 'Folder later'))
    await click(element(root, (node) => node.props.role === 'switch'))
    await typeValue(element(root, (node) => node.tag === 'input' && node.props.placeholder === 'datasets/my-dataset'), 'datasets/changed')
    upload.resolve({ upload_id: 'upload-1', size: 5 })
    await flush()

    expect(submitImport).toHaveBeenCalledTimes(1)
    expect(submitImport.mock.calls[0]![0]).toEqual({
      source: { kind: 'upload', upload_id: 'upload-1' },
      target: { bucket: 'demo', prefix: '' },
      metadata: { group_id: 'g1', path: 'datasets/crate', public: false },
      idempotency_key: expect.any(String),
    })
    app.unmount()
  })

  it('starts no import for an upload that ends after the account changed', async () => {
    const upload = pending<Upload>()
    uploadArchive.mockReturnValueOnce(upload.promise)
    const { root, app } = await mountApp(CrateImportPanel, { props: { active: true } })
    await readyImport(root)

    await pressImport(root)
    const signal = uploadArchive.mock.calls[0]![2]?.signal
    sessionEpoch.value++
    await flush()
    upload.resolve({ upload_id: 'upload-1', size: 5 })
    await flush()

    expect(signal?.aborted).toBe(true)
    expect(submitImport).not.toHaveBeenCalled()
    expect(fieldset(root).props.disabled).toBe(false)
    expect(content(root)).not.toContain('the import has not started yet')
    app.unmount()
  })

  it('retries one plan with its key, a changed plan with a new key and another node with a new upload', async () => {
    uploadArchive.mockResolvedValue({ upload_id: 'upload-1', size: 5 })
    submitImport.mockRejectedValue(new Error('The node refused the import.'))
    const { root, app } = await mountApp(CrateImportPanel, { props: { active: true } })
    await readyImport(root)

    await click(importButton(root))
    expect(content(root)).toContain('The node refused the import.')
    await click(importButton(root))
    const keys = () => submitImport.mock.calls.map((call) => (call[0] as { idempotency_key: string }).idempotency_key)
    expect(uploadArchive).toHaveBeenCalledTimes(1)
    expect(keys()[1]).toBe(keys()[0])

    await click(button(root, 'Folder later'))
    await click(importButton(root))
    expect(uploadArchive).toHaveBeenCalledTimes(1)
    expect(submitImport.mock.calls[2]![0]).toMatchObject({ source: { upload_id: 'upload-1' }, target: { bucket: 'demo', prefix: 'later' } })
    expect(keys()[2]).not.toBe(keys()[0])

    await click(button(root, 'Node node-2'))
    await click(importButton(root))
    expect(uploadArchive).toHaveBeenCalledTimes(2)
    expect(uploadArchive.mock.calls[1]![1]).toMatchObject({ baseUrl: 'https://node-2.test/api' })
    expect(submitImport.mock.calls[3]![1]).toMatchObject({ baseUrl: 'https://node-2.test/api' })
    app.unmount()
  })

  it('uploads the archive again once its upload cannot be used any more', async () => {
    uploadArchive.mockResolvedValueOnce({ upload_id: 'upload-1', size: 5 }).mockResolvedValueOnce({ upload_id: 'upload-2', size: 5 })
    submitImport.mockRejectedValueOnce(new ApiError(409, 'Import conflict: the metadata path may already exist, the upload may already be claimed. (too many active jobs)'))
      .mockRejectedValueOnce(new ApiError(400, 'That upload expired before the import started. Upload the archive again. (upload expired)'))
      .mockResolvedValue({ job_id: 'job-1' })
    const { root, app } = await mountApp(CrateImportPanel, { props: { active: true } })
    await readyImport(root)
    await click(importButton(root))
    await click(importButton(root))
    expect(uploadArchive).toHaveBeenCalledTimes(1)
    await click(importButton(root))
    expect(uploadArchive).toHaveBeenCalledTimes(2)
    expect(submitImport.mock.calls[2]![0]).toMatchObject({ source: { upload_id: 'upload-2' } })
    app.unmount()
  })

  it('names the path after the chosen file until somebody edits it', async () => {
    const { root, app } = await mountApp(CrateImportPanel, { props: { active: true } })
    await pick(root, 'first.zip')
    expect(pathField(root).props.value).toBe('datasets/first')
    await pick(root, 'second.eln')
    expect(pathField(root).props.value).toBe('datasets/second')
    await typeValue(pathField(root), 'datasets/mine')
    await pick(root, 'third.zip')
    expect(pathField(root).props.value).toBe('datasets/mine')
    app.unmount()
  })

  it('starts another import private and with a path of its own', async () => {
    uploadArchive.mockResolvedValue({ upload_id: 'upload-1', size: 5 })
    submitImport.mockResolvedValue({ job_id: 'job-1' })
    const { root, app } = await mountApp(CrateImportPanel, { props: { active: true } })
    await readyImport(root)
    await click(publicSwitch(root))
    await typeValue(pathField(root), 'datasets/mine')
    await click(importButton(root))
    expect(submitImport.mock.calls[0]![0]).toMatchObject({ metadata: { path: 'datasets/mine', public: true } })
    job.value = { state: 'succeeded' }
    await flush()

    await click(button(root, 'Import another'))
    expect(publicSwitch(root).props['aria-checked']).toBe(false)
    expect(pathField(root).props.value).toBe('')
    await pick(root, 'next.zip')
    await click(importButton(root))
    expect(submitImport.mock.calls[1]![0]).toMatchObject({ metadata: { path: 'datasets/next', public: false } })
    app.unmount()
  })
})
