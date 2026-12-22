import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, type Mounted } from '@/test/clientRender'
import * as Utils from '@/lib/utils'
import type { BucketSearchResponse } from '@/lib/api'

// The search page as a person opens it: the real search state behind the real result sections.
const route = reactive({ query: { q: 'bakta' } as Record<string, string> })
const currentUser = ref<{ id: string; favouriteMetadataIds?: string[] } | null>(null)
const searchActive = ref(true)
const bucketAnswer = ref<BucketSearchResponse>({ hits: [], nodes_queried: 3, nodes_failed: 0, failed_nodes: [], next_cursor: null })
const searchBuckets = vi.fn(async () => bucketAnswer.value)
const searchAllUsers = vi.fn(async () => [{ user_id: 'u2', name: 'Bakta Keeper' }])
const getMetadataItem = vi.fn()
const empty = () => ref([])
const tablesAsked = vi.fn()

const aruna = {
  metadata: empty(),
  profiles: empty(),
  currentUser,
  toggleFavourite: vi.fn(),
  myGroups: empty(),
  discoverableGroups: empty(),
  searchAllUsers,
  searchBuckets,
  getMetadataItem,
  toMetadataDoc: (item: { document_id: string }) => ({ ulid: item.document_id }),
  realm: ref({ shortName: 'Realm' }),
}

vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ replace: vi.fn(async () => {}) }) }))
vi.mock('@/composables/useAruna', () => ({ useAruna: () => aruna, buildObjectSearchExportArtifact: vi.fn(), profileReferenceIri: () => null }))
vi.mock('@/composables/aruna/state', () => ({ signedInEpoch: ref(0) }))
vi.mock('@/composables/useMetadataSearch', () => ({
  useMetadataSearch: () => ({
    active: searchActive, pending: ref(false), paging: ref(false), restarting: ref(false), error: ref(null), pageError: ref(null), searched: ref(true),
    results: empty(), nodesQueried: ref(1), nodesFailed: ref(0), truncated: ref(false), partial: ref(false), capped: ref(false), page: ref(1),
    pageCount: ref(1), hasNextPage: ref(false), depthCapped: ref(false), cursorEnabled: true, goToPage: vi.fn(), retry: vi.fn(),
  }),
}))
vi.mock('@/composables/useUnifiedSearch', () => ({
  coverageComplete: () => true,
  useUnifiedSearch: () => ({ objects: empty(), objectCursor: ref(null), objectCoverage: ref(null), objectError: ref(null), objectSearched: ref(false), requestMs: ref(0), pending: ref(false), loadingSection: ref(null), loadMore: vi.fn(), retry: vi.fn() }),
}))
vi.mock('@/composables/useSearchSettings', () => ({ useSearchSettings: () => ({ objectSearchMode: ref('names') }) }))
vi.mock('@/composables/useCatalogBrowse', () => ({
  useCatalogBrowse: () => ({ key: () => 'page', hasCached: () => false, load: async () => {}, page: ref(null), error: ref(null) }),
}))

const SearchState = await import('@/composables/useDatasetSearch')

const Pass = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const DatasetResults = compileClientComponent(new URL('./DatasetResults.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: defineComponent((_, { slots }) => () => h('a', slots.default?.())) },
  '@/components/ui/Badge.vue': moduleDefault(Pass),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String, description: String }, setup: (props) => () => h('div', `${props.title}. ${props.description}`) })),
  '@/components/ui/Notice.vue': moduleDefault(Pass),
  '@/components/groups/GroupMark.vue': moduleDefault({ render: () => null }),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String, count: String }, setup: (props, { slots }) => () => h('header', [props.title, props.count, slots.actions?.()]) })),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props) => () => h('span', props.label) })),
  '@/components/datasets/DatasetHits.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/datasets/DatasetObjectResults.vue': moduleDefault(defineComponent(() => () => null)),
  '@/composables/useAruna': { useAruna: () => aruna },
  '@/composables/useTableBuckets': { useTableBuckets: () => ({ ensure: tablesAsked, kindOf: (name: string) => (name === 'lake' ? 'table' : 'ordinary') }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => id, isLocalNode: () => true }) },
  '@/composables/useDatasetSearch': SearchState,
  '@/lib/utils': Utils,
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
})

let state: ReturnType<typeof SearchState.useDatasetSearch>
const SearchPage = defineComponent(() => {
  state = SearchState.useDatasetSearch(ref(null))
  return () => h(DatasetResults, { state })
})

let mounted: Mounted | null = null
async function open(): Promise<Mounted> {
  mounted = await mountApp(SearchPage)
  return mounted
}
const text = (root: Mounted['root']) => content(root).replace(/\s+/g, ' ')

beforeEach(() => {
  route.query = { q: 'bakta' }
  currentUser.value = { id: 'u1' }
  searchActive.value = true
  bucketAnswer.value = { hits: [], nodes_queried: 3, nodes_failed: 0, failed_nodes: [], next_cursor: null }
  searchBuckets.mockClear()
  searchAllUsers.mockClear()
  getMetadataItem.mockReset()
  vi.stubGlobal('window', { scrollTo: vi.fn() })
  // The bucket and user searches wait out a debounce; the test moves that clock by hand.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  mounted?.app.unmount()
  mounted = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('search page results', () => {
  it('searches buckets and users once the profile answers after the page opened', async () => {
    currentUser.value = null
    bucketAnswer.value = { ...bucketAnswer.value, hits: [{ arn: 'arn:b', bucket: 'bakta-db', node_id: 'n1', group_id: 'g1', created_at: '' }] }
    const { root } = await open()
    await vi.advanceTimersByTimeAsync(300)
    expect(searchBuckets).not.toHaveBeenCalled()

    currentUser.value = { id: 'u1' }
    await vi.waitFor(() => expect(text(root)).toContain('bakta-db'))
    await vi.waitFor(() => expect(text(root)).toContain('Bakta Keeper'))
    expect(searchBuckets).toHaveBeenCalledWith('bakta', { limit: 50, cursor: undefined })
    expect(tablesAsked).toHaveBeenCalledWith('g1', 'n1')
    expect(searchAllUsers).toHaveBeenCalledWith('bakta', expect.any(Function))
  })

  it('shows buckets under All when some nodes did not answer and nothing matched on the rest', async () => {
    bucketAnswer.value = { hits: [], nodes_queried: 3, nodes_failed: 1, failed_nodes: ['n3'], next_cursor: null }
    const { root } = await open()
    await vi.waitFor(() => expect(text(root)).toContain('2 of 3 nodes answered'))

    expect(text(root)).toContain('No bucket matched on the nodes that answered.')
    await click(button(root, 'Buckets'))
    await flush()
    expect(state.kindFilter.value).toBe('buckets')
    expect(text(root)).toContain('2 of 3 nodes answered')
    expect(text(root)).not.toContain('No matching buckets')
    expect(text(root)).not.toContain("No bucket on the realm's nodes matched")
  })

  it('asks for a second character instead of a no match answer for a one character query', async () => {
    bucketAnswer.value = { hits: [], nodes_queried: 3, nodes_failed: 1, failed_nodes: ['n3'], next_cursor: null }
    const { root } = await open()
    await vi.waitFor(() => expect(text(root)).toContain('2 of 3 nodes answered'))
    searchBuckets.mockClear()
    searchAllUsers.mockClear()

    state.q.value = ' b '
    await vi.advanceTimersByTimeAsync(300)
    await flush()
    expect(text(root)).not.toContain('nodes answered')
    expect(text(root)).not.toContain('Type at least 2 characters')
    await click(button(root, 'Buckets'))
    expect(text(root)).not.toContain('No matching buckets')
    expect(text(root)).toContain('Bucket search needs at least 2 characters')
    await click(button(root, 'Users'))
    expect(text(root)).not.toContain('No matching users')
    expect(text(root)).toContain('User search needs at least 2 characters')
    expect(text(root)).not.toContain('to search buckets')
    expect(searchBuckets).not.toHaveBeenCalled()
    expect(searchAllUsers).not.toHaveBeenCalled()
  })

  it('counts favorites that failed to load instead of listing the rest as complete', async () => {
    route.query = { q: '' }
    searchActive.value = false
    currentUser.value = { id: 'u1', favouriteMetadataIds: ['d1', 'd2'] }
    getMetadataItem.mockImplementation(async (id: string) => {
      if (id === 'd2') throw new Error('The node did not answer.')
      return { document_id: id }
    })
    await open()

    state.favouritesOnly.value = true
    await vi.waitFor(() => expect(state.favouriteProblem.value).toBe('1 favorite could not be loaded.'))
    expect(state.hits.value.map((doc) => doc.ulid)).toEqual(['d1'])
  })
})
