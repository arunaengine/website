import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Quota from '@/lib/quota'
import * as StateBadge from '@/lib/stateBadge'
import * as Utils from '@/lib/utils'
import * as PagedList from '@/composables/usePagedList'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, type HostNode, type Mounted } from '@/test/clientRender'
import type { UsageResponse } from '@/lib/api'

// The usage read stays open until a test answers it, so a second click lands while it runs.
let answerUsage: (usage: UsageResponse) => void = () => {}
const aruna = vi.hoisted(() => ({
  getGroupUsage: vi.fn(),
  createStagingJob: vi.fn(),
  getStagingJob: vi.fn(),
  stageBatch: vi.fn(),
}))
const queue = vi.hoisted(() => ({ items: null as unknown as VueRuntime.Ref<Array<{ id: number; state: string; progress: number }>>, enqueue: vi.fn(), start: vi.fn() }))
vi.mock('@/composables/useAruna', () => ({ useAruna: () => aruna }))
vi.mock('@/composables/useStaging', () => ({ useStaging: () => ({}), stagingErrorMessage: (err: unknown) => String(err) }))
vi.mock('@/composables/useUploadQueue', () => ({ useUploadQueue: () => queue, UPLOAD_FINISHING_MESSAGE: 'Finishing' }))
vi.mock('@/lib/config', () => ({ portalConfig: () => ({ features: {} }) }))

const Basket = await import('@/composables/useBuilderBasket')

const Pass = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const DialogStub = defineComponent((_, { slots }) => () => h('div', [slots.header?.(), slots.default?.(), slots.footer?.(), slots.dialogs?.()]))
const Shell = compileClientComponent(new URL('./AddDataShell.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
  '@/components/ui/DetailDialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogHeader.vue': moduleDefault(Pass),
  '@/components/ui/DialogTitle.vue': moduleDefault(Pass),
  '@/components/ui/DialogDescription.vue': moduleDefault(Pass),
  '@/components/ui/DialogFooter.vue': moduleDefault(Pass),
  '@/components/ui/DialogClose.vue': moduleDefault(Pass),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Input.vue': moduleDefault(defineComponent(() => () => h('input'))),
  '@/components/ui/Select.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/Badge.vue': moduleDefault(Pass),
  '@/components/ui/EmptyState.vue': moduleDefault(Pass),
  '@/components/ui/Notice.vue': moduleDefault(Pass),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/Progress.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent(() => () => null)),
  '@/composables/useAruna': { useAruna: () => aruna },
  '@/composables/useBuilderBasket': Basket,
  '@/composables/usePagedList': PagedList,
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => `node ${id}`, localNodeId: ref('home') }) },
  '@/composables/useUploadQueue': { UPLOAD_FINISHING_MESSAGE: 'Finishing' },
  '@/lib/quota': Quota,
  '@/lib/utils': Utils,
  '@/lib/stateBadge': StateBadge,
  '@/lib/api': {},
  '@/lib/connectivity': { OFFLINE_WRITE_HINT: 'offline', useConnectivity: () => ({ writesDisabled: ref(false) }) },
  './useConnectorSource': { STRATEGY_OPTIONS: [] },
})

let mounted: Mounted | null = null
const dialogOpen = ref(true)
afterEach(() => {
  mounted?.app.unmount()
  mounted = null
  dialogOpen.value = true
  vi.clearAllMocks()
})

// A file upload (so the quota precheck reads usage) and two connector rows that stage as two batches.
async function open(files = [new File(['x'], 'scan.tif')]): Promise<{ root: HostNode; staged: string[] }> {
  queue.items = ref([])
  queue.enqueue.mockImplementation(() => queue.items.value.push({ id: queue.items.value.length + 1, state: 'uploading', progress: 0 }))
  const usage = new Promise<UsageResponse>((resolve) => (answerUsage = resolve))
  aruna.getGroupUsage.mockImplementation(() => usage)
  aruna.createStagingJob.mockImplementation(async (body: { connector_id: string }) => ({ job_id: `job-${body.connector_id}` }))
  aruna.getStagingJob.mockImplementation(async (id: string) => ({
    job_id: id, state: 'done', phase: 'done', strategy: 'reference', errors: [], error: null,
    progress: { items_current: 1, items_total: 1, bytes_current: 0, bytes_total: null, current_path: null },
  }))
  const staged: string[] = []
  const Host = defineComponent(() => {
    const basket = Basket.useBuilderBasket({ bucket: ref('reads'), prefix: ref('raw/'), groupId: ref('group-1'), nodeId: ref('node-b') })
    basket.addUploads(files)
    basket.addStaging('connector', [
      { source: 'runs/a.fastq', strategy: 'reference', groupId: 'group-1', connectorId: 'ncbi', connectorName: 'NCBI' },
      { source: 'runs/b.fastq', strategy: 'reference', groupId: 'group-1', connectorId: 'ena', connectorName: 'ENA' },
    ])
    return () => h(Shell, {
      open: dialogOpen.value, bucket: 'reads', prefix: 'raw/', groupId: 'group-1', basket, existingKeys: new Set<string>(),
      onStaged: () => staged.push('staged'),
    })
  })
  mounted = await mountApp(Host)
  return { root: mounted.root, staged }
}

function addButton(root: HostNode): HostNode {
  return element(root, (node) => node.tag === 'button' && /^Upload \(\d/.test(content(node).trim()))
}

describe('add data submit', () => {
  it('says why a second file of one target waits and offers no Retry for it', async () => {
    const { root } = await open([new File(['x'], 'report.html'), new File(['yy'], 'report.html')])
    expect(content(root)).toContain('Another file has this target key.')
    expect(content(root)).not.toContain('Retry')
    expect(content(addButton(root)).trim()).toBe('Upload (3)')
  })

  it('stages each batch once when Add is clicked twice before the usage read answers', async () => {
    const { root, staged } = await open()
    const first = (addButton(root).props.onClick as () => Promise<void>)()
    await flush()

    expect(aruna.getGroupUsage).toHaveBeenCalledTimes(1)
    expect(addButton(root).props.disabled).toBe(true)

    const second = (addButton(root).props.onClick as () => Promise<void>)()
    answerUsage({ quota: null } as unknown as UsageResponse)
    await Promise.all([first, second])
    await flush()

    expect(aruna.getGroupUsage).toHaveBeenCalledTimes(1)
    expect(queue.enqueue).toHaveBeenCalledTimes(1)
    expect(aruna.createStagingJob.mock.calls.map(([body]) => body.connector_id)).toEqual(['ncbi', 'ena'])
    expect(staged).toEqual(['staged'])
  })

  it.each(['stays closed', 'is opened again'])('starts nothing when the dialog was closed before the usage read answers and %s', async (then) => {
    const { root, staged } = await open()
    const adding = (addButton(root).props.onClick as () => Promise<void>)()
    await flush()
    dialogOpen.value = false
    await flush()
    dialogOpen.value = then === 'is opened again'
    await flush()
    answerUsage({ quota: null } as unknown as UsageResponse)
    await adding
    await flush()

    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(aruna.createStagingJob).not.toHaveBeenCalled()
    expect(staged).toEqual([])
    expect(content(addButton(root)).trim()).toBe('Upload (3)')
  })

  it('stages once through Add anyway after the quota precheck stopped the first click', async () => {
    const { root, staged } = await open()
    const first = (addButton(root).props.onClick as () => Promise<void>)()
    answerUsage({ quota: { quota_bytes: 10, ceiling_bytes: 1000, used_bytes: 10, warn: true } } as unknown as UsageResponse)
    await first
    await flush()

    expect(content(root)).toContain('into the grace headroom')
    expect(addButton(root).props.disabled).toBe(false)
    expect(aruna.createStagingJob).not.toHaveBeenCalled()

    const anyway = element(root, (node) => node.tag === 'button' && content(node).trim() === 'Add anyway')
    await (anyway.props.onClick as () => Promise<void>)()
    await flush()

    expect(queue.enqueue).toHaveBeenCalledTimes(1)
    expect(aruna.createStagingJob.mock.calls.map(([body]) => body.connector_id)).toEqual(['ncbi', 'ena'])
    expect(staged).toEqual(['staged'])
  })
})
