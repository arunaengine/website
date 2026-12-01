import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Tes from '@/lib/tes'
import * as Distribution from '@/lib/distribution'
import { ApiError, type DistributedResponse } from '@/lib/api'
import { button, click, compileClientComponent, content, element, flush, mountApp, moduleDefault } from '@/test/clientRender'

const Passthrough = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
const s3State = { endpoint: ref<string | null>('https://s3.test'), hasActiveKey: ref(true), ensureSession: vi.fn(async () => {}) }
const V1 = '01K8W1B3D5F7H9KMQ1S3V5X7Z1'
const V2 = '01K8W1B3D5F7H9KMQ1S3V5X7Z2'
const listBucketObjects = vi.fn(async () => ({ bucket: 'far-db', objects: [{ key: 'db/6.0/y.tsv', version_id: V2 }], prefixes: [] }))
const currentUser = ref<{ id: string } | null>(null)
const myGroups = ref<Array<{ id: string; name: string }>>([])
const sessionEpoch = ref(0)
const getBucketDistribution = vi.fn(async (_bucket: string, _signal?: AbortSignal, _node?: string | null): Promise<DistributedResponse> => {
  throw new ApiError(404, 'Not found')
})
const searchBuckets = vi.fn(async (_q: string, _options: unknown) => ({ hits: [] as unknown[], nodes_queried: 0, nodes_failed: 0, failed_nodes: [] as string[] }))

const component = compileClientComponent(new URL('./TesDataRefDialog.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Passthrough },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Dialog.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogClose.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogFooter.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/Switch.vue': moduleDefault(Empty),
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })),
  '@/components/ui/Input.vue': moduleDefault(Empty),
  '@/components/ui/OptionToggle.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs }) => () => h('div', { ...attrs, role: 'radiogroup' }) })),
  '@/components/data/ObjectBrowserPanel.vue': moduleDefault(defineComponent({
    props: { bucket: String, groupId: String },
    emits: ['add'],
    setup: (props, { emit }) => () => h('section', [
      `browser ${props.bucket ?? 'any'} ${props.groupId ?? ''}`,
      h('button', {
        onClick: () => emit('add', { bucket: 'refs', objects: [{ key: 'k12.fna', name: 'k12.fna' }], folders: [{ prefix: 'db/', name: 'db' }], nodeId: null }),
      }, 'Add from browser'),
    ]),
  })),
  '@/components/data/CreateCredentialDialog.vue': moduleDefault(Empty),
  '@/components/data/BucketSearchBox.vue': moduleDefault(Empty),
  '@/components/compute/RemoteObjectPicker.vue': moduleDefault(defineComponent({
    props: { bucket: String, nodeId: String },
    emits: ['add'],
    setup: (props, { emit }) => () => h('button', {
      onClick: () => emit('add', { files: [{ key: 'db/x.tsv', versionId: V1, name: 'x.tsv' }], folders: [{ prefix: 'db/6.0/', name: '6.0' }] }),
    }, `pick ${props.bucket} ${props.nodeId}`),
  })),
  '@/components/data/add/DatabasesTab.vue': moduleDefault(defineComponent({
    emits: ['choose'],
    setup: (_, { emit }) => () => h('div', [
      h('button', { onClick: () => emit('choose', 'far-db', 'n2', 'g2') }, 'Far database'),
      h('button', { onClick: () => emit('choose', 'spire', 'n1', 'g3') }, 'Local database'),
    ]),
  })),
  '@/composables/useS3': { useS3: () => s3State },
  '@/composables/useAruna': { useAruna: () => ({ currentUser, myGroups, getBucketDistribution, nodeInfo: ref({ node: { realm_id: 'realm' } }), listBucketObjects, searchBuckets, sessionEpoch }) },
  // The chooser as the rows of one search page that its host keeps.
  '@/components/compute/workflows/BucketChooser.vue': moduleDefault(defineComponent({
    props: { keep: Function },
    emits: ['choose'],
    setup: (props, { emit }) => {
      const hits = ref<Array<{ bucket: string; node_id: string; group_id: string }>>([])
      void searchBuckets('', {}).then((answer) => (hits.value = answer.hits as typeof hits.value)).catch(() => undefined)
      return () => h('div', hits.value.filter((hit) => (props.keep as (hit: unknown) => boolean)(hit) && hit.node_id !== 'device-1').map((hit) =>
        h('button', { onClick: () => emit('choose', { bucket: hit.bucket, nodeId: hit.node_id, groupId: hit.group_id }) }, `${hit.bucket} node ${hit.node_id}`)))
    },
  })),
  '@/components/ui/NodeLabel.vue': moduleDefault(defineComponent({ props: { nodeId: String }, setup: (props) => () => h('span', `node ${props.nodeId}`) })),
  '@/composables/useGroupSelection': { activeGroupId: ref('') },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ isLocalNode: (id: string) => id === 'n1', isTarget: (id: string) => id !== 'device-1', localNodeId: ref('n1') }) },
  '@/lib/utils': { errorMessage: (cause: unknown) => String(cause) },
  '@/lib/tes': Tes,
  '@/lib/api': { ApiError },
  '@/lib/distribution': Distribution,
})

describe('TES input picker my buckets', () => {
  it('lists my groups\' buckets on other nodes and browses one there', async () => {
    currentUser.value = { id: 'u1' }
    myGroups.value = [{ id: 'g1', name: 'demo' }]
    const hit = (bucket: string, node: string, group: string) => ({ arn: '', bucket, node_id: node, group_id: group, created_at: '' })
    searchBuckets.mockResolvedValue({ hits: [hit('here', 'n1', 'g1'), hit('far', 'n2', 'g1'), hit('foreign', 'n2', 'g9'), hit('laptop-notes', 'device-1', 'g1')], nodes_queried: 2, nodes_failed: 0, failed_nodes: [] })
    const { root } = await mountApp(component, { props: { open: true, mode: 'input' } })
    await flush()

    const text = content(root)
    expect(text).toContain('On other nodes')
    expect(text).toContain('far')
    expect(text).not.toContain('foreign')
    expect(text).not.toContain('laptop-notes')
    expect(text).not.toMatch(/here\s*demo/)
    await click(button(root, 'far'))
    expect(content(root)).toContain('pick far n2')
    currentUser.value = null
    myGroups.value = []
  })
})

describe('TES input picker my buckets node', () => {
  it('names the node the browser listed on every pick, so the run reads it there', async () => {
    const added: unknown[] = []
    const { root } = await mountApp(component, { props: { open: true, mode: 'input', onAdd: (entry: unknown) => added.push(entry) } })
    await flush()

    await click(button(root, 'Add from browser'))
    await flush()
    expect(added).toEqual([
      { kind: 'file', url: 's3://refs/k12.fna', path: '/inputs/k12.fna', name: 'k12.fna', nodeId: 'n1' },
      { kind: 'folder', bucket: 'refs', prefix: 'db/', name: 'db', basePath: '/inputs/db/', files: [], directory: true, nodeId: 'n1' },
    ])
  })
})

describe('TES input picker on a node without my buckets', () => {
  it('searches my buckets of every node in place of an empty browser', async () => {
    currentUser.value = { id: 'u1' }
    myGroups.value = [{ id: 'g1', name: 'demo' }]
    const hit = (bucket: string, node: string) => ({ arn: '', bucket, node_id: node, group_id: 'g1', created_at: '' })
    searchBuckets.mockResolvedValue({ hits: [hit('laptop', 'n2'), hit('refs', 'n3'), hit('refs', 'n2')], nodes_queried: 3, nodes_failed: 0, failed_nodes: [] })
    const { root } = await mountApp(component, { props: { open: true, mode: 'input' } })
    await flush()

    const text = content(root)
    expect(text).not.toContain('browser any')
    expect(text).toContain('Your buckets')
    expect(text).toContain('refs node n3')
    expect(text).toContain('refs node n2')
    currentUser.value = null
    myGroups.value = []
  })

  it('keeps the browser while a page of the probe leaves more buckets unread', async () => {
    currentUser.value = { id: 'u1' }
    myGroups.value = [{ id: 'g1', name: 'demo' }]
    searchBuckets.mockResolvedValue({ hits: [{ arn: '', bucket: 'far', node_id: 'n2', group_id: 'g1', created_at: '' }], nodes_queried: 3, nodes_failed: 0, failed_nodes: [], next_cursor: 'more' } as never)
    const { root } = await mountApp(component, { props: { open: true, mode: 'input' } })
    await flush()

    expect(content(root)).toContain('browser any')
    expect(content(root)).toContain('On other nodes')
    currentUser.value = null
    myGroups.value = []
  })
})

describe('TES input picker sessions', () => {
  it('drops a probe that answers after the account changed', async () => {
    currentUser.value = { id: 'u1' }
    myGroups.value = [{ id: 'g1', name: 'demo' }]
    let answer!: (value: unknown) => void
    searchBuckets.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve as never }))
    const { root } = await mountApp(component, { props: { open: true, mode: 'input' } })
    searchBuckets.mockImplementation(() => new Promise(() => undefined))
    sessionEpoch.value++
    await flush()
    answer({ hits: [{ arn: '', bucket: 'far', node_id: 'n2', group_id: 'g1', created_at: '' }], nodes_queried: 1, nodes_failed: 0, failed_nodes: [] })
    await flush()

    expect(content(root)).toContain('On other nodes')
    expect(content(root)).toContain('browser any')
    currentUser.value = null
    myGroups.value = []
  })
})

describe('TES input picker databases', () => {
  it('pins picks of a database on another node to that node and version', async () => {
    const added: unknown[] = []
    const { root } = await mountApp(component, { props: { open: true, mode: 'input', onAdd: (entry: unknown) => added.push(entry) } })
    ;(element(root, (node) => node.props.role === 'radiogroup').props['onUpdate:modelValue'] as (value: string) => void)('databases')
    await flush()

    await click(button(root, 'Far database'))
    await click(button(root, 'pick far-db n2'))
    await flush()
    expect(listBucketObjects).toHaveBeenCalledWith('far-db', { prefix: 'db/6.0/', cursor: undefined, limit: 1000 }, 'n2')
    expect(added).toEqual([
      { kind: 'file', url: `arn:aruna:realm:n2:s3/far-db/db/x.tsv@${V1}`, path: '/inputs/x.tsv', name: 'x.tsv' },
      { kind: 'file', url: `arn:aruna:realm:n2:s3/far-db/db/6.0/y.tsv@${V2}`, path: '/inputs/6.0/y.tsv', name: '6.0/y.tsv' },
    ])
  })

  it('leaves folder markers of a folder on another node out of its files', async () => {
    listBucketObjects.mockResolvedValueOnce({
      bucket: 'far-db',
      objects: [{ key: 'db/6.0/', version_id: V1 }, { key: 'db/6.0/sub/', version_id: V1 }, { key: 'db/6.0/sub/y.tsv', version_id: V2 }],
      prefixes: [],
    })
    const added: unknown[] = []
    const { root } = await mountApp(component, { props: { open: true, mode: 'input', onAdd: (entry: unknown) => added.push(entry) } })
    ;(element(root, (node) => node.props.role === 'radiogroup').props['onUpdate:modelValue'] as (value: string) => void)('databases')
    await flush()

    await click(button(root, 'Far database'))
    await click(button(root, 'pick far-db n2'))
    await flush()
    expect(added).toEqual([
      { kind: 'file', url: `arn:aruna:realm:n2:s3/far-db/db/x.tsv@${V1}`, path: '/inputs/x.tsv', name: 'x.tsv' },
      { kind: 'file', url: `arn:aruna:realm:n2:s3/far-db/db/6.0/sub/y.tsv@${V2}`, path: '/inputs/6.0/sub/y.tsv', name: '6.0/sub/y.tsv' },
    ])
  })

  it('refuses a folder of another node when a later page comes from a lagging copy', async () => {
    listBucketObjects.mockClear()
    listBucketObjects
      .mockResolvedValueOnce({ bucket: 'far-db', objects: [{ key: 'db/6.0/a.tsv', version_id: V1 }], prefixes: [], next_cursor: 'page-2' } as never)
      .mockResolvedValueOnce({ bucket: 'far-db', objects: [{ key: 'db/6.0/b.tsv', version_id: V2 }], prefixes: [], stale_ranges: ['db/6.0/'] } as never)
    const added: unknown[] = []
    const { root } = await mountApp(component, { props: { open: true, mode: 'input', onAdd: (entry: unknown) => added.push(entry) } })
    ;(element(root, (node) => node.props.role === 'radiogroup').props['onUpdate:modelValue'] as (value: string) => void)('databases')
    await flush()

    await click(button(root, 'Far database'))
    await click(button(root, 'pick far-db n2'))
    await flush()
    expect(listBucketObjects).toHaveBeenLastCalledWith('far-db', { prefix: 'db/6.0/', cursor: 'page-2', limit: 1000 }, 'n2')
    expect(added).toEqual([])
    expect(content(root)).toContain('listed from a copy that may miss recent files')
  })

  it('pins each pick of a distributed bucket on the node that holds its range', async () => {
    getBucketDistribution.mockResolvedValueOnce({
      set_id: 's1', bucket: 'far-db', group_id: 'g2', publisher: 'n3', revision: 1, phase: 'active', serving: true, conflicted: false,
      configuration_changes_unavailable: false, degraded: false, recommended_grant: '',
      members: [
        { member_id: 'm2', node_id: 'n2', state: 'ready', coverage: 'assigned', strategy: 'copy', admitted: true },
        { member_id: 'm3', node_id: 'n3', state: 'ready', coverage: 'assigned', strategy: 'copy', admitted: true },
      ],
      ranges: [
        { range_id: 'r1', lower: '', upper: 'db/w', coordinator: 'm3', epoch: 1, replicas: [], degraded: false },
        { range_id: 'r2', lower: 'db/w', coordinator: 'm2', epoch: 1, replicas: [], degraded: false },
      ],
    })
    const added: unknown[] = []
    const { root } = await mountApp(component, { props: { open: true, mode: 'input', onAdd: (entry: unknown) => added.push(entry) } })
    ;(element(root, (node) => node.props.role === 'radiogroup').props['onUpdate:modelValue'] as (value: string) => void)('databases')
    await flush()

    await click(button(root, 'Far database'))
    await click(button(root, 'pick far-db n2'))
    await flush()
    expect(getBucketDistribution).toHaveBeenLastCalledWith('far-db', undefined, 'n2')
    expect(added).toEqual([
      { kind: 'file', url: `arn:aruna:realm:n2:s3/far-db/db/x.tsv@${V1}`, path: '/inputs/x.tsv', name: 'x.tsv' },
      { kind: 'file', url: `arn:aruna:realm:n3:s3/far-db/db/6.0/y.tsv@${V2}`, path: '/inputs/6.0/y.tsv', name: '6.0/y.tsv' },
    ])
  })

  it('drops a pick whose distribution answers after the account changed', async () => {
    let answer!: () => void
    getBucketDistribution.mockImplementationOnce(() => new Promise((_, reject) => (answer = () => reject(new ApiError(404, 'Not found')))))
    const added: unknown[] = []
    const { root } = await mountApp(component, { props: { open: true, mode: 'input', onAdd: (entry: unknown) => added.push(entry) } })
    ;(element(root, (node) => node.props.role === 'radiogroup').props['onUpdate:modelValue'] as (value: string) => void)('databases')
    await flush()

    await click(button(root, 'Far database'))
    await click(button(root, 'pick far-db n2'))
    sessionEpoch.value++
    answer()
    for (let round = 0; round < 5; round++) await flush()
    expect(added).toEqual([])
  })

  it('drops a pick whose distribution answers after the picker closed', async () => {
    let answer!: () => void
    getBucketDistribution.mockImplementationOnce(() => new Promise((_, reject) => (answer = () => reject(new ApiError(404, 'Not found')))))
    const added: unknown[] = []
    const open = ref(true)
    const host = defineComponent(() => () => h(component, { open: open.value, mode: 'input', onAdd: (entry: unknown) => added.push(entry) }))
    const { root } = await mountApp(host)
    ;(element(root, (node) => node.props.role === 'radiogroup').props['onUpdate:modelValue'] as (value: string) => void)('databases')
    await flush()

    await click(button(root, 'Far database'))
    await click(button(root, 'pick far-db n2'))
    open.value = false
    await flush()
    answer()
    for (let round = 0; round < 5; round++) await flush()
    expect(added).toEqual([])
  })

  it('keeps a folder of a database on this node as one folder input', async () => {
    const added: unknown[] = []
    const { root } = await mountApp(component, { props: { open: true, mode: 'input', onAdd: (entry: unknown) => added.push(entry) } })
    ;(element(root, (node) => node.props.role === 'radiogroup').props['onUpdate:modelValue'] as (value: string) => void)('databases')
    await flush()

    await click(button(root, 'Local database'))
    await click(button(root, 'pick spire n1'))
    await flush()
    expect(added[1]).toEqual({ kind: 'folder', bucket: 'spire', prefix: 'db/6.0/', name: '6.0', basePath: '/inputs/6.0/', files: [], directory: true, nodeId: 'n1' })
  })

  it('offers databases without an S3 session, which only my buckets need', async () => {
    s3State.endpoint.value = null
    s3State.hasActiveKey.value = false
    const { root } = await mountApp(component, { props: { open: true, mode: 'input' } })
    expect(content(root)).toContain('does not advertise an S3 endpoint')
    ;(element(root, (node) => node.props.role === 'radiogroup').props['onUpdate:modelValue'] as (value: string) => void)('databases')
    await flush()

    expect(content(root)).not.toContain('does not advertise an S3 endpoint')
    await click(button(root, 'Far database'))
    expect(content(root)).toContain('pick far-db n2')
    s3State.endpoint.value = 'https://s3.test'
    s3State.hasActiveKey.value = true
  })

  it('opens no S3 session itself and leaves it to the browser of my buckets', async () => {
    currentUser.value = { id: 'u1' }
    myGroups.value = [{ id: 'g1', name: 'demo' }]
    s3State.hasActiveKey.value = false
    s3State.ensureSession.mockClear()
    searchBuckets.mockResolvedValue({ hits: [{ arn: '', bucket: 'here', node_id: 'n1', group_id: 'g1', created_at: '' }], nodes_queried: 1, nodes_failed: 0, failed_nodes: [] })
    const { root } = await mountApp(component, { props: { open: true, mode: 'input' } })
    await flush()

    expect(content(root)).toContain('browser any')
    expect(content(root)).not.toContain('S3 credentials are required')
    expect(s3State.ensureSession).not.toHaveBeenCalled()
    s3State.hasActiveKey.value = true
    currentUser.value = null
    myGroups.value = []
  })
})
