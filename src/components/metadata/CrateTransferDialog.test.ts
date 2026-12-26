import * as VueRuntime from 'vue'
import { defineComponent, h, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import { isTerminalJobState } from '@/lib/jobs'
import { exportJobResult } from '@/lib/rocrateArchive'
import * as Utils from '@/lib/utils'

const fullCrates = ref<Record<string, unknown>>({})
const authToken = ref('T')
const loadRoCrate = vi.fn(async (id: string) => {
  fullCrates.value = { ...fullCrates.value, [id]: { '@graph': [] } }
})
const preflightExport = vi.fn()
const submitExport = vi.fn(async () => ({ job_id: 'job-1' }))
const downloadArchiveArtifact = vi.fn(async () => 'survey.zip')
const job = ref<{ state: string; result?: unknown } | null>(null)
const jobIds: Array<string | null> = []

const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
const NoticeStub = defineComponent({ props: { title: String, lines: Array }, setup: (props, { slots }) => () => h('div', [props.title, ...((props.lines as string[]) ?? []), slots.default?.()]) })
const DetailStub = defineComponent({ props: { items: Array }, setup: (props) => () => h('dl', (props.items as Array<{ label: string; value: string }>).map((item) => `${item.label} ${item.value};`).join(' ')) })
const ReportStub = defineComponent({ props: { jobId: String, settled: Boolean }, setup: (props) => () => h('p', `report ${props.jobId} ${props.settled ? 'settled' : 'running'}`) })

const CrateTransferDialog = compileClientComponent(new URL('./CrateTransferDialog.vue', import.meta.url), {
  vue: { ...VueRuntime, defineAsyncComponent: () => Empty },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Dialog.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogFooter.vue': moduleDefault(Passthrough),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DetailList.vue': moduleDefault(DetailStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/metadata/TransferJobStatus.vue': moduleDefault(Empty),
  '@/components/metadata/TransferReport.vue': moduleDefault(ReportStub),
  '@/composables/useAruna': { useAruna: () => ({ apiBaseUrl: ref('https://node.test'), authToken, fullCrates, loadRoCrate, getMetadataDocument: vi.fn() }) },
  '@/composables/useJobs': {
    useJobDetail: (id: () => string | null) => {
      jobIds.push(id())
      return { job, loadState: ref('ready'), loadError: ref(null), lastPollError: ref(null), load: vi.fn() }
    },
  },
  '@/lib/exportPreflight': { preflightExport },
  '@/lib/jobs': { isTerminalJobState },
  '@/lib/utils': Utils,
  '@/lib/rocrateArchive': { downloadArchiveArtifact, exportJobResult, submitExport },
})

async function opened(documentId = 'doc-1') {
  const id = ref(documentId)
  const Host = defineComponent(() => () => h(CrateTransferDialog, { open: true, documentId: id.value, documentPath: 'surveys/2026' }))
  return { id, ...(await mountApp(Host)) }
}

beforeEach(() => {
  vi.clearAllMocks()
  fullCrates.value = {}
  authToken.value = 'T'
  job.value = null
  preflightExport.mockResolvedValue({ restricted: [], unchecked: [], failed: false })
})

describe('exporting a dataset archive', () => {
  it('loads the dataset and names the linked datasets the archive keeps only as references', async () => {
    preflightExport.mockResolvedValue({ restricted: [{ name: 'Private sub dataset' }], unchecked: [], failed: true })
    const { root, app } = await opened()
    expect(loadRoCrate).toHaveBeenCalledWith('doc-1')
    await flush()
    const text = content(root)
    expect(text).toContain('Package surveys/2026 and its resolvable data')
    expect(text).toContain('Some linked datasets are not accessible')
    expect(text).toContain('Private sub dataset')
    expect(text).toContain('Not every linked dataset could be checked.')
    app.unmount()
  })

  it('runs the export, shows what it left out and downloads the archive', async () => {
    fullCrates.value = { 'doc-1': { '@graph': [] } }
    const { root, app } = await opened()
    await click(button(root, 'Start export'))
    expect(submitExport).toHaveBeenCalledWith('doc-1', { baseUrl: 'https://node.test', token: 'T' }, expect.stringMatching(/^[0-9a-f-]{36}$/))
    expect(content(root)).toContain('report job-1 running')

    job.value = { state: 'succeeded', result: { included: 7, omitted: { external: 1, denied: 2, missing: 0 }, artifact: { size: 2048 } } }
    await flush()
    const text = content(root)
    expect(text).toContain('Included 7; External 1; Denied 2; Missing 0;')
    expect(text).toContain('2 entries were')
    expect(text).toContain('report job-1 settled')
    await click(button(root, 'Download archive'))
    expect(downloadArchiveArtifact).toHaveBeenCalledWith('job-1', { baseUrl: 'https://node.test', token: 'T' })
    expect(content(root)).toContain('Saved as survey.zip')
    app.unmount()
  })

  it('keeps Start export after a refused submit and names why', async () => {
    fullCrates.value = { 'doc-1': { '@graph': [] } }
    submitExport.mockRejectedValueOnce(new Error('This token may not export the dataset.'))
    const { root, app } = await opened()
    await click(button(root, 'Start export'))
    expect(content(root)).toContain('This token may not export the dataset.')
    expect(button(root, 'Start export')).toBeTruthy()
    app.unmount()
  })

  it('keeps the key of an attempt until it is run again', async () => {
    fullCrates.value = { 'doc-1': { '@graph': [] } }
    submitExport.mockRejectedValueOnce(new Error('The node did not answer.'))
    const { root, app } = await opened()
    await click(button(root, 'Start export'))
    await click(button(root, 'Start export'))
    const keys = () => submitExport.mock.calls.map((call) => (call as unknown[])[2])
    expect(keys()[1]).toBe(keys()[0])

    job.value = { state: 'failed' }
    await flush()
    await click(button(root, 'Run again'))
    await click(button(root, 'Start export'))
    expect(keys()[2]).not.toBe(keys()[0])
    app.unmount()
  })

  it('starts over for another dataset instead of showing the last report', async () => {
    fullCrates.value = { 'doc-1': { '@graph': [] }, 'doc-2': { '@graph': [] } }
    const { root, id, app } = await opened()
    await click(button(root, 'Start export'))
    expect(content(root)).toContain('report job-1')
    id.value = 'doc-2'
    await flush()
    expect(content(root)).not.toContain('report job-1')
    expect(button(root, 'Start export')).toBeTruthy()
    app.unmount()
  })

  it('drops a link check that lands after the sign-in changed', async () => {
    fullCrates.value = { 'doc-1': { '@graph': [] } }
    let answer: (value: unknown) => void = () => {}
    preflightExport.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { root, app } = await opened()
    authToken.value = 'T2'
    await nextTick()
    answer({ restricted: [{ name: 'Old account dataset' }], unchecked: [], failed: false })
    await flush()
    expect(content(root)).not.toContain('Old account dataset')
    app.unmount()
  })
})
