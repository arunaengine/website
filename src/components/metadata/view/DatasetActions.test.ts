import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { button, compileClientComponent, content, element, flush, mountApp, moduleDefault } from '@/test/clientRender'

const Passthrough = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
const downloadProvenanceCrate = vi.fn()
const workflowsOn = ref(false)
const searchBuckets = vi.fn()
const listBucketObjects = vi.fn()
// The buckets the nodes hold; the search answers the ones whose name holds the query.
let held: Array<{ bucket: string; node_id: string }> = []
searchBuckets.mockImplementation(async (query: string) => ({ hits: held.filter((hit) => hit.bucket.includes(query)).map((hit) => ({ ...hit, group_id: 'g1' })), next_cursor: null }))
const picker: { props: Record<string, unknown> | null } = { props: null }
const Picker = defineComponent({
  props: { open: Boolean, items: Array, skipped: Array, origin: String, groupId: String },
  setup: (props) => () => {
    picker.props = { ...props }
    return null
  },
})

const component = compileClientComponent(new URL('./DatasetActions.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': {
    useRouter: () => ({ push: vi.fn() }),
    RouterLink: defineComponent({ props: { to: { type: Object, required: true } }, setup: (props, { slots }) => () => h('a', { to: props.to }, slots.default?.()) }),
  },
  '@/composables/assistantState': { assistantAvailable: ref(false) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/assistant/AskAiButton.vue': moduleDefault(Empty),
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })),
  '@/components/ui/Switch.vue': moduleDefault(Empty),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuLabel.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuSeparator.vue': moduleDefault(Empty),
  '@/components/watches/WatchButton.vue': moduleDefault(Empty),
  '@/components/compute/workflows/WorkflowPickerDialog.vue': moduleDefault(Picker),
  '@/composables/useAruna': { useAruna: () => ({ currentUser: ref({ id: 'u1' }), toggleFavourite: vi.fn(), downloadProvenanceCrate, searchBuckets, listBucketObjects, sessionEpoch: ref(1) }) },
  '@/composables/useJobs': { useJobs: () => ({ jobsEnabled: ref(false) }) },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: (key: string) => key === 'workflows' && workflowsOn.value }) },
  '@/composables/useBucketCount': await import('@/composables/useBucketCount'),
  '@/lib/workspaces': await import('@/lib/workspaces'),
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ isTarget: () => true, isLocalNode: (id: string | null) => id === 'node-1', localNodeId: ref('node-1') }) },
  '@/composables/useS3': { useS3: () => ({ endpoint: ref(null) }) },
  '@/lib/dataEntities': await import('@/lib/dataEntities'),
  '@/lib/workflows/launchMatch': await import('@/lib/workflows/launchMatch'),
  '@/composables/useGlobalErrors': { reportGlobalError: vi.fn() },
  '@/lib/crateImport': { downloadCrateJson: vi.fn() },
  '@/lib/utils': { errorMessage: (cause: unknown) => String(cause), copyToClipboard: vi.fn() },
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function viewState() {
  return {
    detailId: ref('record-1'), docState: ref('found'), current: ref({ ulid: 'record-1', title: 'Annotate', realmId: 'g1' }), currentCrate: ref(null),
    crateHasEntities: ref(false), canWrite: ref(true), currentPath: ref(''), watchPathPrefix: ref(''), offlineShown: ref(false),
    offlineSelected: ref(false), offlineBusy: ref(false), setOffline: vi.fn(),
  }
}

describe('run record actions', () => {
  it('leads with the results and keeps export, cite, link and edit in the menu', async () => {
    const results = { name: 'bucket', params: { bucketId: 'laptop' }, query: { prefix: 'results/bakta', run: 'r1' } }
    const { root } = await mountApp(component, { props: { state: viewState(), run: true, results } })
    const text = content(root)

    expect(element(root, (node) => node.props['aria-label'] === 'More actions')).toBeTruthy()
    expect(element(root, (node) => node.tag === 'a' && content(node).includes('View results')).props.to).toEqual(results)
    expect(() => button(root, 'Export')).toThrow()
    for (const label of ['Dataset with provenance', 'Cite', 'Copy dataset ID', 'Copy link', 'Edit']) expect(text).toContain(label)
  })
})

describe('dataset share link', () => {
  it('offers Share in the menu and asks the page to open the dialog', async () => {
    const onShare = vi.fn()
    const { root } = await mountApp(component, { props: { state: viewState(), onShare } })
    const item = element(root, (node) => node.tag === 'div' && content(node).trim() === 'Share')

    await (item.props.onClick as () => void)()
    await flush()

    expect(onShare).toHaveBeenCalledOnce()
  })
})

describe('dataset crate export', () => {
  it('offers the metadata file only when the crate has entities', async () => {
    const empty = await mountApp(component, { props: { state: viewState() } })
    expect(content(empty.root)).not.toContain('Metadata file only')
    empty.app.unmount()

    const filled = await mountApp(component, { props: { state: { ...viewState(), crateHasEntities: ref(true) } } })
    expect(content(filled.root)).toContain('Metadata file only')
    filled.app.unmount()
  })

  it('names the file after the dataset it was asked for', async () => {
    let answer!: (blob: Blob) => void
    downloadProvenanceCrate.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    const anchor = { href: '', download: '', click: vi.fn(), remove: vi.fn() }
    vi.stubGlobal('document', { createElement: () => anchor, body: { append: () => {} } })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:crate')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const detailId = ref('dataset-a')
    const state = {
      detailId, docState: ref('found'), current: ref(null), currentCrate: ref(null), crateHasEntities: ref(false),
      canWrite: ref(false), currentPath: ref(''), watchPathPrefix: ref(''), offlineShown: ref(false),
      offlineSelected: ref(false), offlineBusy: ref(false), setOffline: vi.fn(),
    }
    const { root } = await mountApp(component, { props: { state } })

    const item = element(root, (node) => node.tag === 'div' && typeof node.props.onClick === 'function' && content(node).includes('Dataset with provenance'))
    void (item.props.onClick as () => Promise<void>)()
    await flush()
    expect(content(root)).toContain('Exporting…')
    detailId.value = 'dataset-b'
    await flush()
    answer(new Blob(['zip']))
    await flush()

    expect(downloadProvenanceCrate).toHaveBeenCalledWith({ dataset: 'dataset-a' })
    expect(anchor.download).toBe('dataset-a.zip')
  })
})

describe('dataset run workflow', () => {
  const crate = {
    '@graph': [
      { '@id': 'ro-crate-metadata.json', about: { '@id': './' } },
      { '@id': './', '@type': 'Dataset', hasPart: [{ '@id': 'a' }, { '@id': 'b' }, { '@id': 'c' }] },
      { '@id': 'a', '@type': 'File', name: 'S1_R1.fq.gz', contentUrl: ['s3://reads/run/S1_R1.fq.gz', 's3://reads/run/S1_R1.fq.gz?versionId=V1'] },
      { '@id': 'b', '@type': 'File', name: 'S1_R2.fq.gz', contentUrl: 's3://reads/run/S1_R2.fq.gz' },
      { '@id': 'c', '@type': 'File', name: 'local.fq.gz', contentUrl: 's3://mine/local.fq.gz' },
    ],
  }
  const stateWith = (value: unknown) => ({ ...viewState(), currentCrate: ref(value) })
  const runItem = (root: Parameters<typeof element>[0]) => element(root, (node) => node.tag === 'div' && content(node).trim() === 'Run workflow')

  it('is left out while workflows are off or the dataset has no file in a bucket', async () => {
    workflowsOn.value = false
    const off = await mountApp(component, { props: { state: stateWith(crate) } })
    expect(content(off.root)).not.toContain('Run workflow')
    off.app.unmount()
    workflowsOn.value = true
    const empty = await mountApp(component, { props: { state: stateWith(null) } })
    expect(content(empty.root)).not.toContain('Run workflow')
    empty.app.unmount()
  })

  it('pins each file to an exact version on the node that holds its bucket', async () => {
    workflowsOn.value = true
    picker.props = null
    held = [{ bucket: 'reads', node_id: 'node-2' }, { bucket: 'mine', node_id: 'node-1' }, { bucket: 'mine-old', node_id: 'node-3' }]
    listBucketObjects.mockImplementation(async (bucket: string, query: { prefix: string }) => ({ bucket, objects: [{ key: query.prefix, version_id: `listed-${query.prefix}` }], prefixes: [] }))
    const { root, app } = await mountApp(component, { props: { state: stateWith(crate) } })

    await (runItem(root).props.onClick as () => Promise<void>)()
    await flush()

    expect(listBucketObjects).toHaveBeenCalledWith('reads', { prefix: 'run/S1_R2.fq.gz', limit: 1 }, 'node-2')
    expect(listBucketObjects).toHaveBeenCalledWith('mine', { prefix: 'local.fq.gz', limit: 1 }, null)
    const opened = picker.props as Record<string, unknown> | null
    expect(opened?.open).toBe(true)
    expect(opened?.origin).toBe('dataset')
    expect((opened?.items as Array<Record<string, unknown>>).map((item) => [item.key, item.version_id, item.source_node_id, item.dataset_id])).toEqual([
      ['run/S1_R1.fq.gz', 'V1', 'node-2', 'record-1'],
      ['run/S1_R2.fq.gz', 'listed-run/S1_R2.fq.gz', 'node-2', 'record-1'],
      ['local.fq.gz', 'listed-local.fq.gz', 'node-1', 'record-1'],
    ])
    app.unmount()
  })

  it('keeps the files it cannot pin and hands their names to the picker', async () => {
    workflowsOn.value = true
    picker.props = null
    held = [{ bucket: 'reads', node_id: 'node-2' }, { bucket: 'local.fq', node_id: 'node-1' }]
    listBucketObjects.mockResolvedValue({ bucket: 'reads', objects: [], prefixes: [] })
    const { root, app } = await mountApp(component, { props: { state: stateWith(crate) } })

    await (runItem(root).props.onClick as () => Promise<void>)()
    await flush()

    const opened = picker.props as Record<string, unknown> | null
    expect((opened?.items as Array<Record<string, unknown>>).map((item) => item.key)).toEqual(['run/S1_R1.fq.gz'])
    expect(opened?.skipped).toEqual(['run/S1_R2.fq.gz', 'local.fq.gz'])
    app.unmount()
  })
})
