import { defineComponent, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'
import { flush, mountApp } from '@/test/clientRender'

// A cached session: activating a group the browser already holds resolves at once.
const activeContext = ref<Record<string, unknown> | null>(null)
const endpointUrl = ref('https://s3.example')
const searchBuckets = vi.fn(async (_q: string, _options?: unknown) => ({
  hits: [
    { bucket: 'laptop-old', node_id: 'n-local', group_id: 'g-a' },
    { bucket: 'laptop', node_id: 'n-2', group_id: 'g-a' },
  ],
  nodes_queried: 2,
  nodes_failed: 0,
  failed_nodes: [],
}))
const s3 = {
  activeContext,
  activeKey: ref({ accessKeyId: 'k' }),
  activateContext: vi.fn(async (_node: string | null, groupId: string) => {
    activeContext.value = { userId: 'u-1', nodeId: 'n-local', groupId, session: { accessKeyId: `k-${groupId}` } }
  }),
  nodeIdFor: () => 'n-local',
  contextMismatch: () => null,
  endpointForNode: () => endpointUrl.value,
  endpoint: () => 'https://s3.example',
  canRead: () => true,
  canWrite: () => true,
  canWritePrefix: () => true,
  canDeletePrefix: () => true,
  // The serving node lacks the bucket; another node of the group holds it.
  listObjects: vi.fn(async (_bucket: string, _prefix: string, _token: unknown, node: string | null) => {
    if (!node) throw new Error('That bucket does not exist.')
    return { folders: [], objects: [] }
  }),
  listDeletedObjects: vi.fn(async () => ({ deleted: [], truncated: false })),
  headBucket: vi.fn(async () => undefined),
}

vi.mock('./useS3', () => ({
  useS3: () => s3,
  s3ErrorMessage: (err: Error) => err.message,
  isS3AuthError: (err: { status?: number }) => err?.status === 403,
  isS3BucketMissingError: (err: { status?: number }) => err?.status !== 403,
  isS3SessionRejected: () => false,
  isS3NetworkError: () => false,
}))
vi.mock('./useAruna', () => ({
  useAruna: () => ({
    apiBaseUrl: ref('https://api.example'),
    authToken: ref('t'),
    currentUser: ref({ id: 'u-1' }),
    myGroups: ref([{ id: 'g-a', name: 'A' }, { id: 'g-b', name: 'B' }]),
    getGroupUsage: vi.fn(async () => null),
    listGroupConnectors: vi.fn(async () => ({ connectors: [] })),
    listSyncRelationships: vi.fn(async () => ({ outgoing: [], incoming: [] })),
    nodeInfo: ref(null),
    realmInfo: ref(null),
    searchBuckets,
    sessionEpoch: ref(1),
  }),
}))
vi.mock('./useBuckets', () => ({
  useBuckets: () => ({
    buckets: ref([{ name: 'reef' }, { name: 'archive' }]),
    loaded: ref(true),
    loading: ref(false),
    refreshing: ref(false),
    error: ref(null),
    authError: ref(false),
    ensure: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
  }),
}))
vi.mock('./useBucketShortcuts', () => ({
  useBucketShortcuts: () => ({ pinned: ref([]), recent: ref([]), recordRecent: vi.fn(), remove: vi.fn() }),
}))
vi.mock('./useGroupSelection', () => ({
  useGroupContext: () => ({ groupsLoading: ref(false), hasGroups: ref(true) }),
}))
vi.mock('./usePublicAccess', () => ({ usePublicAccess: () => ({ isPublic: () => false }) }))
vi.mock('./useRealmNodes', () => ({
  useRealmNodes: () => ({
    isLocalNode: (id: string) => id === 'n-local',
    displayName: (id: string) => id,
    localNodeId: ref('n-local'),
  }),
}))
vi.mock('./useStagingReferences', () => ({
  useStagingReferences: () => ({
    entries: ref([]),
    referencedByKey: ref(new Map()),
    stats: ref({ count: 0, bytes: 0, groups: [] }),
    reload: vi.fn(async () => undefined),
  }),
}))
vi.mock('./useUploadQueue', () => ({ useUploadQueue: () => ({ enqueue: vi.fn(), lastCompleted: ref(null) }) }))

const { useDataManager } = await import('./useDataManager')

const View = defineComponent({ render: () => null })

describe('bucket address with another group', () => {
  async function open(query: Record<string, string>) {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/buckets', name: 'buckets', component: View },
        { path: '/buckets/:bucketId', name: 'bucket', component: View },
      ],
    })
    await router.push({ name: 'bucket', params: { bucketId: 'laptop' }, query })
    let manager: ReturnType<typeof useDataManager> | null = null
    const host = defineComponent({
      setup: () => {
        manager = useDataManager()
        return () => null
      },
    })
    const { app } = await mountApp(host, { router })
    for (let round = 0; round < 12; round++) await new Promise((resolve) => setTimeout(resolve, 0))
    return { router, manager: manager!, app }
  }

  it('opens the bucket in the owning group the user belongs to, on the node that holds it', async () => {
    s3.activateContext.mockClear()
    const { router, app } = await open({ group: 'g-b', prefix: 'runs/' })

    expect(searchBuckets).toHaveBeenCalledWith('laptop', expect.objectContaining({ groupId: 'g-b' }))
    expect(searchBuckets).toHaveBeenCalledWith('laptop', expect.objectContaining({ groupId: undefined }))
    expect(router.currentRoute.value.query).toEqual({ group: 'g-a', prefix: 'runs/', node: 'n-2' })
    expect(s3.activateContext).toHaveBeenLastCalledWith('n-2', 'g-a')
    app.unmount()
    await flush()
  })

  it('moves a refused listing to the group that owns the bucket', async () => {
    const original = s3.listObjects.getMockImplementation()!
    s3.listObjects.mockImplementation(async () => {
      if (activeContext.value?.groupId === 'g-b') throw Object.assign(new Error('Access Denied'), { status: 403 })
      return { folders: [], objects: [] }
    })
    const { router, manager, app } = await open({ group: 'g-b', node: 'n-2' })

    expect(router.currentRoute.value.query).toEqual({ group: 'g-a', node: 'n-2' })
    expect(manager.listAuthError.value).toBe(false)
    expect(manager.listError.value).toBeNull()
    s3.listObjects.mockImplementation(original)
    app.unmount()
    await flush()
  })

  it('shows no missing-bucket error while the search for the owner is out', async () => {
    const answer = searchBuckets.getMockImplementation()!
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    searchBuckets.mockImplementation(async (q: string, options?: unknown) => {
      await held
      return answer(q, options)
    })
    const { router, manager, app } = await open({ group: 'g-b' })

    expect(manager.listError.value).toBeNull()
    expect(manager.bucketMissing.value).toBe(false)
    expect(manager.listLoading.value).toBe(true)
    release()
    for (let round = 0; round < 12; round++) await new Promise((resolve) => setTimeout(resolve, 0))
    expect(router.currentRoute.value.query).toEqual({ group: 'g-a', node: 'n-2' })
    expect(manager.listError.value).toBeNull()
    searchBuckets.mockImplementation(answer)
    app.unmount()
    await flush()
  })

  it('keeps the address when the owning group is not one of the user\'s', async () => {
    const answer = searchBuckets.getMockImplementation()!
    searchBuckets.mockImplementation(async () => ({ hits: [{ bucket: 'laptop', node_id: 'n-2', group_id: 'g-other' }], nodes_queried: 2, nodes_failed: 0, failed_nodes: [] }))
    const { router, manager, app } = await open({ group: 'g-b' })

    expect(router.currentRoute.value.query).toEqual({ group: 'g-b' })
    expect(manager.bucketMissing.value).toBe(true)
    expect(manager.listError.value).toBe('That bucket does not exist.')
    expect(manager.listLoading.value).toBe(false)
    searchBuckets.mockImplementation(answer)
    app.unmount()
    await flush()
  })

  it('leaves a remote bucket for the picker when the user switches group', async () => {
    const original = s3.listObjects.getMockImplementation()!
    s3.listObjects.mockImplementation(async () => {
      if (activeContext.value?.groupId === 'g-b') throw Object.assign(new Error('Access Denied'), { status: 403 })
      return { folders: [], objects: [] }
    })
    const { router, manager, app } = await open({ group: 'g-a', node: 'n-2' })

    manager.selectedGroupId.value = 'g-b'
    for (let round = 0; round < 12; round++) await new Promise((resolve) => setTimeout(resolve, 0))

    expect(router.currentRoute.value.name).toBe('buckets')
    expect(router.currentRoute.value.query).toEqual({ group: 'g-b' })
    expect(manager.selectedGroupId.value).toBe('g-b')
    s3.listObjects.mockImplementation(original)
    app.unmount()
    await flush()
  })
})
