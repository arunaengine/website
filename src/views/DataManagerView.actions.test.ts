import { readFileSync } from 'node:fs'
import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as BucketName from '@/lib/bucketName'
import * as BucketPlace from '@/lib/bucketPlace'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode, type Mounted } from '@/test/clientRender'

// The Data view's own actions, run workflow and new folder, mounted over a manager double.
const viewSource = readFileSync(new URL('./DataManagerView.vue', import.meta.url), 'utf8')
const childPaths = [...viewSource.matchAll(/^import \w+ from '(@\/components\/[^']+\.vue)'/gm)].map((match) => match[1])

// Every child shows its slots and keeps the listeners the view passes; dialogs only while open.
const slotted = (name: string) => defineComponent({
  name,
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('div', { ...attrs, 'data-stub': name }, Object.values(slots).map((slot) => slot?.())),
})
const whileOpen = (name: string) => defineComponent({
  name,
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('div', { ...attrs, 'data-stub': name }, attrs.open ? slots.default?.() : []),
})
const overrides: Record<string, ReturnType<typeof defineComponent>> = {
  '@/components/ui/Button.vue': defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) }),
  '@/components/ui/Input.vue': defineComponent({ inheritAttrs: false, setup: (_, { attrs }) => () => h('input', attrs) }),
  '@/components/ui/Dialog.vue': whileOpen('Dialog'),
  '@/components/ui/Sheet.vue': whileOpen('Sheet'),
}

const sessionEpoch = ref(0)
const endpoint = ref<string | null>('https://s3.test')
const s3 = {
  connectedEndpoint: endpoint,
  activeKey: ref({ accessKeyId: 'AK1' }),
  canWrite: vi.fn(() => true),
  headObject: vi.fn(),
  createFolder: vi.fn(),
}
let manager: Record<string, unknown> = {}
// Whether the view lets the bucket's node be asked for its distribution: null waits.
let distributionAsked: { value: boolean | null } = { value: null }

const DataManagerView = compileClientComponent(new URL('./DataManagerView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: defineComponent((_, { slots }) => () => h('a', slots.default?.())) },
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => h('i')) }),
  ...Object.fromEntries(childPaths.map((path) => [path, moduleDefault(overrides[path] ?? slotted(path.split('/').pop()!.replace('.vue', '')))])),
  '@vueuse/core': { useElementSize: () => ({ width: ref(1130), height: ref(0) }) },
  '@/composables/useAruna': { useAruna: () => ({ bootstrapped: ref(true), currentUser: ref({ id: 'u1' }), myGroups: ref([]), sessionEpoch }) },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/useDataManager': { useDataManager: () => manager },
  '@/composables/useTableBuckets': { useTableBuckets: () => ({ ensure: () => {}, kindOf: () => null }) },
  '@/composables/useBucketDistribution': {
    useBucketDistribution: (_bucket: unknown, _node: unknown, ordinary: { value: boolean | null }) => {
      distributionAsked = ordinary
      return { view: ref(null), state: ref('unavailable') }
    },
  },
  '@/composables/usePageContext': { providePageContext: () => {} },
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ canWrite: () => true }) },
  '@/composables/useS3': { useS3: () => s3, s3ErrorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)) },
  '@/lib/bucketName': BucketName,
  '@/lib/desktop': { isDesktop: () => false },
  '@/lib/bucketPlace': BucketPlace,
})

// An open bucket `reef` under `raw/` on node n2; any field the view reads that is not set is an empty ref.
function fakeManager() {
  const known: Record<string, unknown> = {
    route: { name: 'bucket', query: {} },
    router: { replace: vi.fn(), push: vi.fn() },
    bucket: ref('reef'),
    s3Prefix: ref('raw/'),
    remoteNodeId: ref<string | null>('n2'),
    activeGroupId: ref('g1'),
    selectedGroupId: ref('g1'),
    realmNodes: { localNodeId: ref('n1'), isLocalNode: (id: string) => id === 'n1' },
    canWriteCurrentPrefix: ref(true),
    bucketKind: ref('ordinary'),
    kindWriteReason: ref<string | null>(null),
    reloadBucketKind: vi.fn(async () => 'ordinary'),
    loadObjects: vi.fn(async () => {}),
    detailsKey: ref(''),
    references: { entries: ref([]), reload: vi.fn() },
    bucketNodeChoice: ref(null),
    bucketList: { refresh: vi.fn() },
    allBuckets: { reload: vi.fn(), needsName: ref(false) },
    loadSyncOverview: vi.fn(),
    hasGroups: ref(true),
    groupsLoading: ref(false),
    viewReady: ref(true),
    contextBusy: ref(false),
    contextReady: ref(true),
  }
  const empty = new Map<PropertyKey, unknown>()
  return new Proxy(known, {
    get: (target, key) => {
      if (key in target) return target[key as string]
      if (!empty.has(key)) empty.set(key, ref(null))
      return empty.get(key)
    },
  })
}

let mounted: Mounted | null = null
async function open(): Promise<HostNode> {
  manager = fakeManager()
  mounted = await mountApp(DataManagerView)
  return mounted.root
}
const known = <T>(key: string) => manager[key] as T
const stubOf = (root: HostNode, name: string) => element(root, (node) => node.props['data-stub'] === name)
const picker = (root: HostNode) => stubOf(root, 'WorkflowPickerDialog').props as { open: boolean; items: unknown[] }
const deferred = <T>() => {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}
async function runWorkflow(root: HostNode, sources: Array<{ key: string; folder: boolean }>) {
  const run = (stubOf(root, 'ObjectBrowser').props.onRunWorkflow as (picked: typeof sources) => Promise<void>)(sources)
  await flush()
  return { run }
}

beforeEach(() => {
  sessionEpoch.value = 0
  s3.headObject.mockReset()
  s3.createFolder.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  mounted?.app.unmount()
  mounted = null
})

describe('Data view run workflow', () => {
  it('pins each picked file to the version its node holds now and keeps folders unpinned', async () => {
    s3.headObject.mockImplementation(async (_bucket: string, key: string) => ({ versionId: `v-${key}`, size: 12, contentType: 'text/plain' }))
    const root = await open()

    await runWorkflow(root, [{ key: 'raw/a.fq', folder: false }, { key: 'raw/sub/', folder: true }, { key: 'raw/b.fq', folder: false }])
    await flush()

    expect(s3.headObject.mock.calls).toEqual([['reef', 'raw/a.fq', 'n2'], ['reef', 'raw/b.fq', 'n2']])
    expect(picker(root).open).toBe(true)
    expect(picker(root).items).toEqual([
      { kind: 'folder', bucket: 'reef', key: 'raw/sub/', version_id: '', source_node_id: 'n2' },
      { kind: 'file', bucket: 'reef', key: 'raw/a.fq', version_id: 'v-raw/a.fq', source_node_id: 'n2', size_bytes: 12, media_type: 'text/plain' },
      { kind: 'file', bucket: 'reef', key: 'raw/b.fq', version_id: 'v-raw/b.fq', source_node_id: 'n2', size_bytes: 12, media_type: 'text/plain' },
    ])
  })

  it('opens no launch when a picked file has no version to pin', async () => {
    s3.headObject.mockImplementation(async (_bucket: string, key: string) => ({ versionId: key === 'raw/b.fq' ? undefined : 'v1' }))
    const root = await open()

    await runWorkflow(root, [{ key: 'raw/a.fq', folder: false }, { key: 'raw/b.fq', folder: false }])
    await flush()

    expect(picker(root).open).toBe(false)
    const notice = nodes(root).find((node) => node.props['data-stub'] === 'Notice' && node.props.tone === 'error')
    expect(content(notice!)).toContain('raw/b.fq has no version to pin.')
  })

  it('drops the versions read when another bucket opens while they load', async () => {
    const head = deferred<{ versionId: string }>()
    s3.headObject.mockReturnValue(head.promise)
    const root = await open()

    const { run } = await runWorkflow(root, [{ key: 'raw/a.fq', folder: false }])
    expect(content(root)).toContain('Reading the exact versions of the picked files')
    known<{ value: string }>('bucket').value = 'other'
    await flush()
    head.resolve({ versionId: 'v1' })
    await run
    await flush()

    expect(picker(root).open).toBe(false)
    expect(picker(root).items).toEqual([])
    expect(content(root)).not.toContain('Reading the exact versions')
  })

  it('drops the versions read when the session changes while they load', async () => {
    const head = deferred<{ versionId: string }>()
    s3.headObject.mockReturnValue(head.promise)
    const root = await open()

    const { run } = await runWorkflow(root, [{ key: 'raw/a.fq', folder: false }])
    sessionEpoch.value++
    await flush()
    head.resolve({ versionId: 'v1' })
    await run
    await flush()

    expect(picker(root).open).toBe(false)
    expect(picker(root).items).toEqual([])
  })
})

describe('Data view new folder', () => {
  async function askFolder(root: HostNode, name: string) {
    await (stubOf(root, 'ObjectBrowser').props.onNewFolder as () => void)()
    await flush()
    const field = element(root, (node) => node.tag === 'input' && node.props.placeholder === 'folder-name')
    ;(field.props['onUpdate:modelValue'] as (value: string) => void)(name)
    await flush()
    return element(root, (node) => node.tag === 'button' && content(node).trim() === 'Create')
  }
  const dialogOpen = (root: HostNode) => Boolean(stubOf(root, 'Dialog').props.open)

  it('writes the folder to the node of the open bucket once its kind is read again, then lists again', async () => {
    const root = await open()

    await click(await askFolder(root, ' results '))
    await flush()

    expect(known<{ mock: { calls: unknown[] } }>('reloadBucketKind').mock.calls).toHaveLength(1)
    expect(s3.createFolder).toHaveBeenCalledWith('reef', 'raw/', 'results', 'n2')
    expect(dialogOpen(root)).toBe(false)
    expect(known<{ mock: { calls: unknown[] } }>('loadObjects').mock.calls).toHaveLength(1)
  })

  it('writes nothing when the node now names the bucket a table bucket', async () => {
    const root = await open()
    known<{ mockResolvedValue: (value: string) => void }>('reloadBucketKind').mockResolvedValue('table')
    known<{ value: string }>('kindWriteReason').value = 'Files of a table bucket change only through its catalog.'

    await click(await askFolder(root, 'results'))
    await flush()

    expect(s3.createFolder).not.toHaveBeenCalled()
    expect(dialogOpen(root)).toBe(true)
    expect(content(stubOf(root, 'Dialog'))).toContain('Files of a table bucket change only through its catalog.')
  })

  it('writes nothing when another bucket opened while its kind was read again', async () => {
    const root = await open()
    const kind = deferred<string>()
    known<{ mockReturnValue: (value: Promise<string>) => void }>('reloadBucketKind').mockReturnValue(kind.promise)

    const pending = click(await askFolder(root, 'results'))
    known<{ value: string }>('bucket').value = 'other'
    await flush()
    kind.resolve('ordinary')
    await pending
    await flush()

    expect(s3.createFolder).not.toHaveBeenCalled()
  })

  it('says why the node refused the folder and keeps the dialog open', async () => {
    s3.createFolder.mockRejectedValue(new Error('Access denied'))
    const root = await open()

    await click(await askFolder(root, 'results'))
    await flush()

    expect(dialogOpen(root)).toBe(true)
    expect(content(stubOf(root, 'Dialog'))).toContain('Access denied')
    expect(known<{ mock: { calls: unknown[] } }>('loadObjects').mock.calls).toHaveLength(0)
  })
})

describe('Data view distribution read', () => {
  it('asks the node about a bucket the realm list does not name only once its listing answered', async () => {
    await open()
    const listedOnce = known<{ value: boolean }>('listedOnce')
    Object.assign(known<Record<string, unknown>>('allBuckets'), { hits: ref([]), loading: ref(false) })
    listedOnce.value = false
    await flush()
    expect(distributionAsked.value).toBeNull()

    listedOnce.value = true
    await flush()
    expect(distributionAsked.value).toBe(false)

    known<{ value: boolean }>('bucketMissing').value = true
    await flush()
    expect(distributionAsked.value).toBe(true)
  })
})
