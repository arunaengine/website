import { computed, defineComponent, h, inject, provide, reactive, ref, watch, type ComputedRef, type Ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Distribution from '@/lib/distribution'
import * as GroupAdmin from '@/lib/groupAdmin'
import * as Utils from '@/lib/utils'
import { countedFromCopy, type GroupDetailResponse } from '@/lib/api'
import { compileClientComponent, content, element, flush, mountApp, moduleDefault, nodes } from '@/test/clientRender'

const route = reactive<{ params: Record<string, string>; query: Record<string, string> }>({
  params: { bucketId: 'reef-survey' },
  query: {},
})

function groupDetail(admin: boolean): GroupDetailResponse {
  return {
    display_name: 'Reef survey',
    group_id: 'g-1',
    realm_id: 'r-1',
    roles: admin
      ? [
          {
            role_id: 'role-1',
            name: 'Admins',
            permissions: { '/r-1/g/g-1/admin': 'write', '/r-1/g/g-1/admin/**': 'write' },
            assigned_users: ['u-1'],
          },
        ]
      : [],
  }
}

const isRealmAdmin = ref(false)
// The set the node reports for the open bucket; null for an ordinary bucket.
const setView = ref<unknown>(null)
const setState = ref('ordinary')
const setError = ref<string | null>(null)
const reloadSet = vi.fn()
const group = ref<GroupDetailResponse>(groupDetail(false))
const sessionEpoch = ref(0)
// The S3 session the person has open, which names a group when the link does not.
const activeContext = ref<{ groupId: string } | null>({ groupId: 'g-1' })
// Without a node in the link, the connected node holds the only bucket of the name.
const LOCAL_HIT = { bucket: 'reef-survey', node_id: 'node-local', group_id: 'g-1' }
const searchBuckets = vi.fn(async (..._args: unknown[]): Promise<object> => ({ hits: [LOCAL_HIT] as object[], nodes_failed: 0, failed_nodes: [] }))
const getGroup = vi.fn((..._args: unknown[]) => Promise.resolve(group.value))
const replace = vi.fn(async (to: { query: Record<string, string> }) => {
  route.query = to.query
})
const setActiveGroup = vi.fn()
const push = vi.fn()
// The group of the top-bar switcher.
const activeGroupId = ref('')
const bucketUsage = vi.fn((..._args: unknown[]) => Promise.resolve(usage.value))
// The bucket kind the node names; a table bucket has no distribution to ask for.
const tableKind = ref<'table' | 'ordinary' | null>('ordinary')
// Every bucket and node the page asked the distribution of.
const distributionAsks: unknown[][] = []
const usage = ref({ logical_bytes: 2048, objects: 52, versions: 60, delete_markers: 0, open_multipart_uploads: 0, complete: true })

const IconStub = defineComponent((_, { attrs }) => () => h('i', attrs))
const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const PageHeaderStub = defineComponent({
  props: { title: String, description: String },
  setup: (props, { slots }) => () =>
    h('header', [h('h1', props.title), h('p', slots.description?.() ?? props.description), slots.breadcrumbs?.(), slots.actions?.()]),
})
const TabsStub = defineComponent({
  props: { modelValue: String },
  setup(props, { slots }) {
    provide('active-tab', computed(() => props.modelValue))
    return () => h('div', slots.default?.())
  },
})
const TabsContentStub = defineComponent({
  props: { value: String },
  setup(props, { slots }) {
    const active = inject<ComputedRef<string>>('active-tab')
    return () => (active?.value === props.value ? h('div', slots.default?.()) : null)
  },
})
const TabsTriggerStub = defineComponent({
  props: { value: String },
  setup: (props, { slots }) => () => h('button', { 'data-tab': props.value }, slots.default?.()),
})
const Marker = (text: string) => defineComponent({ setup: () => () => h('section', text) })

const view = compileClientComponent(new URL('./BucketStorageView.vue', import.meta.url), {
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [h('h2', props.title), slots.actions?.()]) })),
  '@/components/storage/BucketSafetyCells.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })),
  vue: VueRuntime,
  '@/lib/api': { countedFromCopy },
  '@/components/dashboard/OverviewCell.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('section', [props.label, slots.value?.(), slots.default?.()]) })),
  '@/components/data/TabRow.vue': moduleDefault(Slotted('nav')),
  '@/components/data/tabActions': { provideTabActions: () => undefined },
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  'vue-router': { RouterLink: Slotted('a'), useRoute: () => route, useRouter: () => ({ replace, push }) },
  '@lucide/vue': new Proxy({}, { get: () => IconStub }),
  '@/components/dashboard/PageHeader.vue': moduleDefault(PageHeaderStub),
  '@/components/ui/Badge.vue': moduleDefault(Slotted('span')),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/DocsLink.vue': moduleDefault(Slotted('a')),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/RefreshButton.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Spinner.vue': moduleDefault(Marker('finding the node')),
  '@/components/ui/Tabs.vue': moduleDefault(TabsStub),
  '@/components/ui/TabsContent.vue': moduleDefault(TabsContentStub),
  '@/components/ui/TabsList.vue': moduleDefault(Slotted('div')),
  '@/components/ui/TabsTrigger.vue': moduleDefault(TabsTriggerStub),
  '@/components/storage/BucketAccessTab.vue': moduleDefault(Marker('public rules')),
  '@/components/storage/DistributionOverview.vue': moduleDefault(Marker('stored on')),
  '@/components/storage/BucketSources.vue': moduleDefault(Marker('sources of files')),
  '@/components/storage/SetDeleteSection.vue': moduleDefault(Marker('deleting a bucket on more nodes')),
  '@/components/storage/BucketMetadataSection.vue': moduleDefault(Marker('bucket metadata')),
  '@/components/data/LinkedDatasets.vue': moduleDefault(Marker('datasets that link this bucket')),
  '@/components/distributed/GrantGuide.vue': moduleDefault(Marker('grant on every node')),
  '@/components/storage/BucketNodesTab.vue': moduleDefault(Marker('nodes of the bucket')),
  '@/composables/useTableBuckets': {
    useTableBuckets: () => ({ ensureBucket: () => undefined, kindOf: () => tableKind.value, failure: () => null }),
  },
  '@/composables/useBucketDistribution': {
    // Like the real one, a known single-node bucket or a kind still read asks the node nothing.
    useBucketDistribution: (bucket: Ref<string>, node: Ref<string | null>, ordinary?: Ref<boolean | null>) => {
      watch([bucket, node, () => ordinary?.value], ([name, held, known]) => name && known === false && distributionAsks.push([name, held]), { immediate: true })
      return { view: setView, state: setState, error: setError, reload: reloadSet }
    },
  },
  '@/components/storage/BucketBackendTab.vue': moduleDefault(Marker('backend rules')),
  '@/components/storage/BucketDeleteSection.vue': moduleDefault(defineComponent({
    props: { tableBucket: Boolean },
    setup: (props) => () => h('section', { 'data-table-bucket': String(props.tableBucket) }, 'bucket deletion'),
  })),
  '@/components/storage/BucketComplianceSection.vue': moduleDefault(Marker('compliance on this node')),
  '@/components/storage/BucketEncryptionTab.vue': moduleDefault(Marker('encryption state')),
  '@/components/storage/BucketPolicySection.vue': moduleDefault(Marker('where copies may be stored')),
  '@/components/storage/BucketCheckSection.vue': moduleDefault(Marker('check files')),
  '@/components/storage/BucketLinkNote.vue': moduleDefault(Marker('linked folder')),
  '@/lib/utils': Utils,
  '@/components/storage/TransfersTab.vue': moduleDefault(Marker('transfer rows')),
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: (key: string) => !hiddenFeatures.has(key) }) },
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ groups: ref([]), writable: ref([{ group_id: 'g1' }]), canWrite: () => writes.on }) },
  '@/composables/useBucketCount': await import('@/composables/useBucketCount'),
  '@/composables/useAruna': {
    useAruna: () => ({
      currentUser: ref({ id: 'u-1' }),
      getGroup,
      getBucketUsage: bucketUsage,
      isRealmAdmin,
      myGroups: ref([{ id: 'g-1' }, { id: 'g-2' }, { id: 'g-owner' }]),
      searchBuckets,
      sessionEpoch,
    }),
  },
  '@/composables/useGroupSelection': { activeGroupId, setActiveGroup },
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({ isLocalNode: (id: string) => id === 'node-local', localNodeId: ref('node-local'), displayName: () => 'Node B' }),
  },
  '@/composables/useRouteTab': {
    useRouteTab: (allowed: readonly string[], fallback: string) =>
      computed({
        get: () => (allowed.includes(route.query.tab ?? '') ? route.query.tab : fallback),
        set: (next: string) => {
          route.query = next === fallback ? {} : { tab: next }
        },
      }),
  },
  '@/composables/useS3': { useS3: () => ({ activeContext }) },
  '@/lib/distribution': Distribution,
  '@/lib/groupAdmin': GroupAdmin,
})

const hiddenFeatures = new Set<string>()
const writes = { on: true }
let previous: { unmount: () => void } | null = null

async function render(options: { admin?: boolean; group?: GroupDetailResponse; realmAdmin?: boolean; stored?: unknown; query?: Record<string, string> } = {}) {
  setView.value = options.stored ?? null
  setState.value = options.stored ? 'ready' : 'ordinary'
  setError.value = null
  group.value = options.group ?? groupDetail(options.admin ?? false)
  isRealmAdmin.value = options.realmAdmin ?? false
  // Only the newest page stays mounted, so the shared route drives no earlier one.
  previous?.unmount()
  route.query = options.query ?? {}
  const { app, root } = await mountApp(view)
  previous = app
  return root
}

function tabs(root: Awaited<ReturnType<typeof render>>): string[] {
  const found: string[] = []
  const walk = (node: { props: Record<string, unknown>; children: unknown[] }) => {
    if (typeof node.props['data-tab'] === 'string') found.push(node.props['data-tab'] as string)
    for (const child of node.children as typeof node[]) walk(child)
  }
  walk(root as never)
  return found
}

function tabLabels(root: Awaited<ReturnType<typeof render>>): string[] {
  return nodes(root as never)
    .filter((node) => typeof node.props['data-tab'] === 'string')
    .map((node) => content(node).trim())
}

describe('bucket storage page', () => {
  it('finds the node of a bucket the link names without one before it shows settings', async () => {
    searchBuckets.mockResolvedValueOnce({ hits: [{ bucket: 'reef-survey', node_id: 'node-b', group_id: 'g-1' }] })
    bucketUsage.mockClear()
    distributionAsks.length = 0
    const root = await render({ query: { tab: 'encryption' } })
    await flush()

    expect(bucketUsage.mock.calls).toEqual([['reef-survey', 'node-b']])
    expect(distributionAsks).toEqual([['reef-survey', 'node-b']])

    expect(searchBuckets).toHaveBeenLastCalledWith('reef-survey', { limit: 50, groupId: 'g-1', cursor: undefined, signal: undefined })
    expect(replace).toHaveBeenLastCalledWith({ query: { tab: 'encryption', node: 'node-b', group: 'g-1' } })
    expect(content(root)).toContain('encryption state')
    expect(content(root)).not.toContain('finding the node')
  })

  it('says a failed node search and searches again on Retry, asking nothing before', async () => {
    // Pages of earlier tests stay mounted on the shared route, so the search fails for all of them.
    searchBuckets.mockRejectedValue(new Error('search is down'))
    bucketUsage.mockClear()
    distributionAsks.length = 0
    const root = await render()
    await flush()
    expect(content(root)).toContain('The node of this bucket could not be found: search is down')
    expect(tabs(root)).toEqual([])
    expect(bucketUsage).not.toHaveBeenCalled()
    expect(distributionAsks).toEqual([])
    searchBuckets.mockResolvedValue({ hits: [{ bucket: 'reef-survey', node_id: 'node-b', group_id: 'g-1' }] })
    const retry = nodes(root as never).find((node) => node.tag === 'button' && content(node).includes('Retry'))!
    ;(retry.props.onClick as () => void)()
    await flush()
    await flush()
    expect(content(root)).not.toContain('could not be found')
    expect(bucketUsage.mock.calls).toContainEqual(['reef-survey', 'node-b'])
    searchBuckets.mockResolvedValue({ hits: [LOCAL_HIT], nodes_failed: 0, failed_nodes: [] })
  })

  it('asks for the node when two ordinary buckets share the name, and asks nothing before', async () => {
    searchBuckets.mockResolvedValueOnce({
      hits: [LOCAL_HIT, { bucket: 'reef-survey', node_id: 'node-b', group_id: 'g-1' }],
      nodes_failed: 0,
      failed_nodes: [],
    })
    bucketUsage.mockClear()
    distributionAsks.length = 0
    replace.mockClear()
    const root = await render({ admin: true })
    await flush()

    expect(content(root)).toContain('Multiple matches. Choose a node')
    expect(tabs(root)).toEqual([])
    expect(content(root)).not.toContain('bucket deletion')
    expect(bucketUsage).not.toHaveBeenCalled()
    expect(distributionAsks).toEqual([])
    expect(replace).not.toHaveBeenCalled()
    const choicesShown = nodes(root as never).filter((node) => node.tag === 'button' && content(node).includes('Node B'))
    expect(choicesShown).toHaveLength(2)

    ;(choicesShown[1]!.props.onClick as () => void)()
    await flush()
    await flush()
    expect(replace).toHaveBeenLastCalledWith({ query: { node: 'node-b', group: 'g-1' } })
    expect(bucketUsage.mock.calls).toEqual([['reef-survey', 'node-b']])
    expect(content(root)).toContain('bucket deletion')
  })

  it('opens a distributed bucket found on several nodes as one bucket', async () => {
    const member = (node: string) => ({ bucket: 'reef-survey', node_id: node, group_id: 'g-1', set_id: 'set-1' })
    searchBuckets.mockResolvedValueOnce({ hits: [member('node-b'), member('node-local')], nodes_failed: 0, failed_nodes: [] })
    replace.mockClear()
    const root = await render()
    await flush()

    expect(content(root)).not.toContain('Several buckets have this name')
    expect(replace).not.toHaveBeenCalled()
    expect(tabs(root)).toContain('overview')
  })

  it('offers no settings and no deletion while a node did not answer the search', async () => {
    searchBuckets.mockResolvedValueOnce({ hits: [LOCAL_HIT], nodes_failed: 1, failed_nodes: ['node-c'] })
    bucketUsage.mockClear()
    replace.mockClear()
    const root = await render({ admin: true })
    await flush()

    expect(content(root)).toContain('Some nodes unavailable')
    expect(tabs(root)).toEqual([])
    expect(content(root)).not.toContain('bucket deletion')
    expect(bucketUsage).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()

    const again = nodes(root as never).find((node) => node.tag === 'button' && content(node).includes('Search again'))!
    ;(again.props.onClick as () => void)()
    await flush()
    await flush()
    expect(content(root)).not.toContain('Not every node answered')
    expect(content(root)).toContain('bucket deletion')
  })

  it('offers no settings and no deletion when the search finds no bucket of the name', async () => {
    // The group's search and the realm-wide search after it both find nothing.
    searchBuckets.mockResolvedValueOnce({ hits: [], nodes_failed: 0, failed_nodes: [] })
    searchBuckets.mockResolvedValueOnce({ hits: [], nodes_failed: 0, failed_nodes: [] })
    const root = await render({ admin: true })
    await flush()

    expect(content(root)).toContain('No matching bucket')
    expect(tabs(root)).toEqual([])
    expect(content(root)).not.toContain('bucket deletion')
  })

  it('searches again in the group the link changes to', async () => {
    const root = await render()
    await flush()
    searchBuckets.mockClear()
    searchBuckets.mockResolvedValueOnce({ hits: [{ bucket: 'reef-survey', node_id: 'node-local', group_id: 'g-2' }], nodes_failed: 0, failed_nodes: [] })
    route.query = { group: 'g-2' }
    await flush()
    await flush()

    expect(searchBuckets).toHaveBeenCalledTimes(1)
    expect(searchBuckets).toHaveBeenCalledWith('reef-survey', expect.objectContaining({ groupId: 'g-2' }))
    expect(content(root)).not.toContain('No matching bucket')
  })

  it('finds the owner by a realm-wide search when the group of the link does not hold the bucket', async () => {
    searchBuckets.mockClear()
    replace.mockClear()
    setActiveGroup.mockClear()
    searchBuckets.mockResolvedValueOnce({ hits: [], nodes_failed: 0, failed_nodes: [] })
    searchBuckets.mockResolvedValueOnce({ hits: [{ bucket: 'reef-survey', node_id: 'node-b', group_id: 'g-owner' }], nodes_failed: 0, failed_nodes: [] })
    const root = await render({ query: { group: 'g-reader' } })
    for (let index = 0; index < 3; index++) await flush()

    expect(searchBuckets.mock.calls[0]).toEqual(['reef-survey', { limit: 50, groupId: 'g-reader', cursor: undefined, signal: undefined }])
    expect(searchBuckets.mock.calls[1]).toEqual(['reef-survey', { limit: 50, groupId: undefined, cursor: undefined, signal: undefined }])
    expect(replace).toHaveBeenCalledWith({ query: { group: 'g-owner', node: 'node-b' } })
    expect(setActiveGroup).toHaveBeenLastCalledWith('g-owner')
    expect(content(root)).not.toContain('No matching bucket')
  })

  it('keeps the group of the link when the user is not a member of the owner\'s group', async () => {
    searchBuckets.mockClear()
    replace.mockClear()
    setActiveGroup.mockClear()
    searchBuckets.mockResolvedValueOnce({ hits: [], nodes_failed: 0, failed_nodes: [] })
    searchBuckets.mockResolvedValueOnce({ hits: [{ bucket: 'reef-survey', node_id: 'node-b', group_id: 'g-stranger' }], nodes_failed: 0, failed_nodes: [] })
    await render({ query: { group: 'g-reader' } })
    for (let index = 0; index < 3; index++) await flush()

    expect(replace).toHaveBeenCalledWith({ query: { group: 'g-reader', node: 'node-b' } })
    expect(setActiveGroup).not.toHaveBeenCalledWith('g-stranger')
  })

  it('opens the bucket list of a group picked in the top bar', async () => {
    push.mockClear()
    activeGroupId.value = 'g-1'
    await render({ query: { group: 'g-1' } })
    for (let index = 0; index < 3; index++) await flush()
    expect(push).not.toHaveBeenCalled()

    activeGroupId.value = 'g-2'
    await flush()
    expect(push).toHaveBeenCalledWith({ name: 'buckets', query: { group: 'g-2' } })
  })

  it('hands the table bucket kind to the bucket deletion', async () => {
    tableKind.value = 'table'
    try {
      const root = await render({ admin: true, query: { group: 'g-1' } })
      for (let index = 0; index < 3; index++) await flush()
      expect(element(root, (node) => node.props['data-table-bucket'] !== undefined).props['data-table-bucket']).toBe('true')
    } finally {
      tableKind.value = 'ordinary'
    }
    const root = await render({ admin: true, query: { group: 'g-1' } })
    for (let index = 0; index < 3; index++) await flush()
    expect(element(root, (node) => node.props['data-table-bucket'] !== undefined).props['data-table-bucket']).toBe('false')
  })

  it('stays when the switcher only follows the group of the page', async () => {
    push.mockClear()
    activeGroupId.value = 'g-2'
    await render({ query: { group: 'g-1' } })
    for (let index = 0; index < 3; index++) await flush()
    activeGroupId.value = 'g-1'
    await flush()
    expect(push).not.toHaveBeenCalled()
  })

  it('asks no distribution for a table bucket', async () => {
    tableKind.value = 'table'
    distributionAsks.length = 0
    try {
      await render()
      await flush()
      expect(distributionAsks).toEqual([])
    } finally {
      tableKind.value = 'ordinary'
    }
  })

  it('names the group of the one bucket on this node when neither the link nor a session does', async () => {
    activeContext.value = null
    searchBuckets.mockClear()
    replace.mockClear()
    getGroup.mockClear()
    try {
      const root = await render({ admin: true })
      for (let index = 0; index < 3; index++) await flush()
      expect(searchBuckets.mock.calls[0]).toEqual(['reef-survey', { limit: 50, groupId: undefined, cursor: undefined, signal: undefined }])
      expect(replace).toHaveBeenCalledWith({ query: { group: 'g-1' } })
      expect(route.query).toEqual({ group: 'g-1' })
      expect(getGroup).toHaveBeenCalledWith('g-1')
      expect(tabs(root)).toEqual(expect.arrayContaining(['access', 'storage']))
      expect(content(root)).toContain('bucket deletion')
    } finally {
      activeContext.value = { groupId: 'g-1' }
    }
  })

  it('says a failed group read instead of hiding the admin tabs unseen, and reads it again on Retry', async () => {
    getGroup.mockRejectedValueOnce(new Error('group is down'))
    const root = await render({ admin: true })
    await flush()
    expect(content(root)).toContain('The group of this bucket could not be read, so its admin settings are hidden: group is down')
    expect(tabs(root)).not.toContain('storage')
    const retry = nodes(root as never).find((node) => node.tag === 'button' && content(node).includes('Retry'))!
    ;(retry.props.onClick as () => void)()
    await flush()
    expect(content(root)).not.toContain('could not be read')
    expect(tabs(root)).toContain('storage')
  })

  it('keeps the policy tabs from a reader', async () => {
    const root = await render()

    expect(content(root)).toContain('Bucket settings')
    expect(tabs(root)).toEqual(['overview', 'access', 'encryption', 'transfers'])
    expect(content(root)).toContain('bucket metadata')
  })

  it('opens the tab named in the query', async () => {
    expect(content(await render({ query: { tab: 'transfers' } }))).toContain('transfer rows')
    expect(content(await render({ query: { tab: 'encryption' } }))).toContain('encryption state')
    expect(content(await render({ admin: true, query: { tab: 'backend' } }))).toContain('backend rules')
  })

  it('falls back to the overview when the query names a tab this viewer lacks', async () => {
    const root = await render({ query: { tab: 'placement' } })

    expect(content(root)).toContain('bucket metadata')
    expect(content(root)).not.toContain('where copies may be stored')
  })

  it('offers the backend and placement tabs to a group admin', async () => {
    const root = await render({ admin: true, query: { tab: 'placement' } })

    expect(tabs(root)).toEqual(['overview', 'storage', 'access', 'encryption', 'transfers'])
    expect(content(root)).toContain('where copies may be stored')
    expect(content(root)).not.toContain('compliance on this node')
  })

  it('offers the storage rules but no placement to a role with admin/**', async () => {
    const detail = groupDetail(true)
    detail.roles[0]!.permissions = { '/r-1/g/g-1/admin/**': 'write' }
    const root = await render({ group: detail, query: { tab: 'backend' } })

    expect(content(root)).toContain('backend rules')
    expect(content(root)).not.toContain('where copies may be stored')
  })

  it('opens a deep-linked placement tab whose trigger the user hid', async () => {
    hiddenFeatures.add('placement')
    const root = await render({ admin: true, query: { tab: 'placement' } })
    hiddenFeatures.clear()

    expect(tabs(root)).not.toContain('placement')
    expect(content(root)).toContain('where copies may be stored')
  })

  it('offers a realm admin placement but not the group routing rules', async () => {
    const root = await render({ realmAdmin: true, query: { tab: 'placement' } })

    expect(tabs(root)).toEqual(['overview', 'storage', 'access', 'encryption', 'transfers'])
    expect(content(root)).toContain('where copies may be stored')
    expect(content(root)).toContain('compliance on this node')
  })

  it('names every section the way the settings page calls it', async () => {
    const root = await render({ admin: true })

    expect(tabLabels(root)).toEqual(['Overview', 'Storage', 'Access', 'Encryption', 'Sources and transfers'])
  })

  it('ends the overview with the bucket deletion and opens the access tab', async () => {
    expect(content(await render({ admin: true }))).toContain('bucket deletion')
    expect(content(await render({ query: { tab: 'access' } }))).toContain('public rules')
  })

  it('offers no bucket deletion to a person who may not write in the bucket group', async () => {
    writes.on = false
    try {
      expect(content(await render({ query: { group: 'g-1' } }))).not.toContain('bucket deletion')
    } finally {
      writes.on = true
    }
    expect(content(await render({ query: { group: 'g-1' } }))).toContain('bucket deletion')
  })

  it('keeps the settings tabs for a bucket hosted elsewhere, since its node answers for them', async () => {
    const root = await render({ admin: true, realmAdmin: true, query: { node: 'node-far', tab: 'transfers' } })

    expect(tabs(root)).toEqual(['overview', 'storage', 'access', 'encryption', 'transfers'])
    expect(content(root)).toContain('transfer rows')
  })

  it('adds the nodes tab and the grant guide for a bucket the node reports on several nodes', async () => {
    const stored = { name: 'reef-survey', members: [{ nodeId: 'a' }, { nodeId: 'b' }], ranges: [], live: { recommendedGrant: '/r/g/g-1/data/*/reef-survey/**' } }

    const root = await render({ stored })
    expect(tabs(root)).toEqual(['overview', 'nodes', 'access', 'encryption', 'transfers'])
    expect(content(root)).toContain('stored on')
    expect(content(root)).toContain('deleting a bucket on more nodes')
    expect(content(root)).not.toContain('bucket deletion')
    expect(content(await render({ stored, query: { tab: 'nodes' } }))).toContain('nodes of the bucket')
    expect(content(await render({ stored, query: { tab: 'access' } }))).toContain('grant on every node')
  })

  it('offers no ordinary deletion while the storage is loading or unreadable, and says why', async () => {
    const root = await render({ admin: true })
    setState.value = 'loading'
    await flush()
    expect(content(root)).not.toContain('bucket deletion')

    setState.value = 'unavailable'
    setError.value = 'node busy'
    await flush()
    expect(content(root)).toContain('How this bucket is stored could not be read: node busy')
    expect(content(root)).not.toContain('bucket deletion')
  })

  it('offers no storage or placement rules until the nodes of the bucket are known, and asks for them again', async () => {
    const root = await render({ admin: true, query: { tab: 'storage' } })
    setState.value = 'loading'
    await flush()
    expect(content(root)).not.toContain('where copies may be stored')

    setState.value = 'unavailable'
    setError.value = 'node busy'
    await flush()
    expect(content(root)).toContain('How this bucket is stored could not be read: node busy')
    expect(content(root)).not.toContain('where copies may be stored')
    expect(content(root)).not.toContain('backend rules')

    reloadSet.mockImplementationOnce(() => {
      setState.value = 'ordinary'
      setError.value = null
    })
    const retry = nodes(root as never).find((node) => node.tag === 'button' && content(node).includes('Retry'))!
    ;(retry.props.onClick as () => void)()
    await flush()
    expect(content(root)).toContain('where copies may be stored')
    expect(content(root)).toContain('backend rules')
    expect(content(root)).not.toContain('could not be read')
  })

  it('shows the database section on the overview', async () => {
    expect(content(await render())).toContain('bucket metadata')
  })

  it('keeps an ordinary bucket without the nodes tab', async () => {
    expect(tabs(await render())).not.toContain('nodes')
  })

  it('names the node of a bucket once, in the header, also where its size is not known', async () => {
    expect(content(await render()).split('Node B')).toHaveLength(2)
    bucketUsage.mockImplementationOnce(() => Promise.reject(new Error('no answer')))
    expect(content(await render())).toContain('Bucket settingsStored on Node B')
  })

  it('says when the numbers of a distributed bucket came from a copy', async () => {
    const spread = { ...usage.value, versions: 52, referenced_bytes: 0, ranges: 2 }
    bucketUsage.mockImplementationOnce(() => Promise.resolve(spread))
    const lagging = content(await render())
    expect(lagging).toContain('Counted from a copy, may be behind')
    expect(lagging).not.toContain('Nothing referenced')
    expect(lagging).not.toContain('No older versions')

    bucketUsage.mockImplementationOnce(() => Promise.resolve({ ...spread, current: true }))
    const current = content(await render())
    expect(current).not.toContain('Counted from a copy')
    expect(current).toContain('No older versions')
  })

  it('keeps the usage of the current session only', async () => {
    let early!: (value: unknown) => void
    bucketUsage.mockImplementationOnce(() => new Promise((resolve) => { early = resolve as never }))
    const root = await render()
    bucketUsage.mockImplementation(() => Promise.resolve({ ...usage.value, logical_bytes: 4096, objects: 7 }))
    sessionEpoch.value++
    await flush()
    early({ ...usage.value, logical_bytes: 999, objects: 1 })
    await flush()

    expect(content(root)).toContain('Node B')
    expect(content(root)).not.toContain('1 file,')
    bucketUsage.mockImplementation(() => Promise.resolve(usage.value))
  })

  it('keeps the file check under Storage and the sources with the transfers', async () => {
    const storage = await render({ admin: true, query: { tab: 'storage' } })
    expect(content(storage)).toContain('check files')
    expect(content(storage)).toContain('backend rules')
    const transfers = content(await render({ query: { tab: 'transfers' } }))
    expect(transfers).toContain('sources of files')
    expect(transfers).toContain('transfer rows')
  })
})
