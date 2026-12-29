import { describe, expect, it, vi } from 'vitest'
import { kindVisible, searchAllBuckets } from './useDatasetSearch'

describe('result section visibility', () => {
  it('hides a silent object section', () => {
    // Under "All" the dataset section carries the one empty answer.
    expect(kindVisible('objects', 'all', 'sample', false)).toBe(false)
    expect(kindVisible('datasets', 'all', 'sample', false)).toBe(true)
  })

  it('keeps an object answer visible', () => {
    // Hits, a failed search and incomplete coverage all count as an answer.
    expect(kindVisible('objects', 'all', 'sample', true)).toBe(true)
  })

  it('always shows the picked kind', () => {
    expect(kindVisible('objects', 'objects', 'sample', false)).toBe(true)
    expect(kindVisible('groups', 'objects', 'sample', false)).toBe(false)
    expect(kindVisible('datasets', 'people', 'sample', false)).toBe(false)
  })

  it('lists only datasets without a query', () => {
    expect(kindVisible('datasets', 'all', '', false)).toBe(true)
    expect(kindVisible('objects', 'objects', '', true)).toBe(false)
  })
})

describe('the bucket search of the search page', () => {
  it('reads every page, each node bucket once, and leaves scratch buckets out', async () => {
    const hit = (bucket: string, node: string) => ({ bucket, node_id: node, group_id: 'g1' })
    const search = vi.fn()
      .mockResolvedValueOnce({ hits: [hit('bakta-1', 'n1'), hit('ws-scratch', 'n1')], nodes_queried: 3, nodes_failed: 0, failed_nodes: [], next_cursor: 'c2' })
      .mockResolvedValueOnce({ hits: [hit('bakta-11', 'n2'), hit('bakta-1', 'n1')], nodes_queried: 3, nodes_failed: 1, failed_nodes: ['n3'], next_cursor: null })

    const found = await searchAllBuckets(search, 'bakta')

    expect(found.hits.map((entry) => `${entry.node_id}/${entry.bucket}`)).toEqual(['n1/bakta-1', 'n2/bakta-11'])
    expect(found).toMatchObject({ queried: 3, failed: 1 })
    expect(search.mock.calls.map((call) => call[1].cursor)).toEqual([undefined, 'c2'])
  })

  it('refuses a cursor the node answers twice', async () => {
    const search = vi.fn().mockResolvedValue({ hits: [], nodes_queried: 1, nodes_failed: 0, failed_nodes: [], next_cursor: 'same' })
    await expect(searchAllBuckets(search, 'bakta')).rejects.toThrow('same page')
  })
})

describe('the export of found files', () => {
  it('is named partial, as its content says, while more pages follow', async () => {
    vi.resetModules()
    const { ref, effectScope } = await import('vue')
    const empty = () => ref([])
    const coverage = ref({ complete: true, truncated: true })
    vi.doMock('vue-router', () => ({ useRoute: () => ({ query: { q: 'bakta' } }), useRouter: () => ({ replace: vi.fn(async () => {}) }) }))
    vi.doMock('@/composables/useAruna', () => ({
      profileReferenceIri: () => null,
      buildObjectSearchExportArtifact: () => ({}),
      useAruna: () => ({
        metadata: empty(), profiles: empty(), currentUser: ref(null), toggleFavourite: vi.fn(), myGroups: empty(), discoverableGroups: empty(),
        searchAllUsers: vi.fn(async () => ({ users: [] })), searchBuckets: vi.fn(async () => ({ hits: [], nodes_queried: 0, nodes_failed: 0, next_cursor: null })),
        getMetadataItem: vi.fn(), toMetadataDoc: vi.fn(), realm: ref({ shortName: 'Realm' }),
      }),
    }))
    vi.doMock('@/composables/useMetadataSearch', () => ({
      useMetadataSearch: () => ({
        active: ref(true), pending: ref(false), paging: ref(false), restarting: ref(false), error: ref(null), pageError: ref(null), searched: ref(true),
        results: empty(), nodesQueried: ref(1), nodesFailed: ref(0), truncated: ref(false), partial: ref(false), capped: ref(false), page: ref(1),
        pageCount: ref(1), hasNextPage: ref(false), depthCapped: ref(false), cursorEnabled: true, goToPage: vi.fn(), retry: vi.fn(),
      }),
    }))
    vi.doMock('@/composables/useUnifiedSearch', () => ({
      coverageComplete: (value: { complete: boolean }) => value.complete,
      useUnifiedSearch: () => ({ objects: ref([{ key: 'a.txt' }]), objectCursor: ref('next'), objectCoverage: coverage, objectError: ref(null), objectSearched: ref(true), requestMs: ref(0), pending: ref(false), loadingSection: ref(null), loadMore: vi.fn(), retry: vi.fn() }),
    }))
    vi.doMock('@/composables/useSearchSettings', () => ({ useSearchSettings: () => ({ objectSearchMode: ref('names') }) }))
    vi.doMock('@/composables/useCatalogBrowse', () => ({ useCatalogBrowse: () => ({ page: vi.fn(async () => ({ items: [], total: 0 })), cached: vi.fn(() => null) }) }))
    const link = { href: '', download: '', click: vi.fn() }
    vi.stubGlobal('document', { createElement: () => link })
    const { useDatasetSearch } = await import('./useDatasetSearch')
    const scope = effectScope()
    const state = scope.run(() => useDatasetSearch(ref(null)))!

    state.downloadObjectResults()
    expect(link.download).toBe('object-search-partial-results-with-manifest.json')
    expect(state.objectExportPartial.value).toBe(true)
    coverage.value = { complete: true, truncated: false }
    state.downloadObjectResults()
    expect(link.download).toBe('object-search-results.json')
    scope.stop()
    vi.unstubAllGlobals()
    vi.doUnmock('vue-router')
  })
})

describe('the dataset pages of the search page', () => {
  it('shows the first page again when another result type is chosen', async () => {
    vi.resetModules()
    const { ref, nextTick, effectScope } = await import('vue')
    const goToPage = vi.fn()
    const empty = () => ref([])
    vi.doMock('vue-router', () => ({ useRoute: () => ({ query: { q: 'bakta', profile: 'doc-b' } }), useRouter: () => ({ replace: vi.fn(async () => {}) }) }))
    vi.doMock('@/composables/useAruna', () => ({
      profileReferenceIri: (profile?: { documentId: string }) => profile && `https://w3id.org/aruna/profile/${profile.documentId}`,
      useAruna: () => ({
        metadata: empty(), profiles: ref(['doc-a', 'doc-b'].map((documentId) => ({ id: 'shared', documentId, name: documentId }))), currentUser: ref(null), toggleFavourite: vi.fn(), myGroups: empty(), discoverableGroups: empty(),
        searchAllUsers: vi.fn(async () => ({ users: [] })), searchBuckets: vi.fn(async () => ({ hits: [], nodes_queried: 0, nodes_failed: 0, next_cursor: null })),
        getMetadataItem: vi.fn(), toMetadataDoc: vi.fn(), realm: ref({ shortName: 'Realm' }),
      }),
    }))
    const asked = vi.fn()
    vi.doMock('@/composables/useMetadataSearch', () => ({
      useMetadataSearch: (_q: unknown, scope: { conformsTo: { value: string | null } }) => (asked(scope.conformsTo.value), {
        active: ref(true), pending: ref(false), paging: ref(false), restarting: ref(false), error: ref(null), pageError: ref(null), searched: ref(true),
        results: empty(), nodesQueried: ref(1), nodesFailed: ref(0), truncated: ref(false), partial: ref(false), capped: ref(false), page: ref(3),
        pageCount: ref(3), hasNextPage: ref(false), depthCapped: ref(false), cursorEnabled: true, goToPage, retry: vi.fn(),
      }),
    }))
    vi.doMock('@/composables/useUnifiedSearch', () => ({
      coverageComplete: () => true,
      useUnifiedSearch: () => ({ objects: empty(), objectCursor: ref(null), objectCoverage: ref(null), objectError: ref(null), objectSearched: ref(false), requestMs: ref(0), pending: ref(false), loadingSection: ref(null), loadMore: vi.fn(), retry: vi.fn() }),
    }))
    vi.doMock('@/composables/useSearchSettings', () => ({ useSearchSettings: () => ({ objectSearchMode: ref('names') }) }))
    vi.doMock('@/composables/useCatalogBrowse', () => ({ useCatalogBrowse: () => ({ page: vi.fn(async () => ({ items: [], total: 0 })), cached: vi.fn(() => null) }) }))
    const { useDatasetSearch } = await import('./useDatasetSearch')
    const scope = effectScope()
    const state = scope.run(() => useDatasetSearch(ref(null)))!

    // The filter names one of two profiles that share a path name.
    expect(asked).toHaveBeenCalledWith('https://w3id.org/aruna/profile/doc-b')
    state.kindFilter.value = 'datasets'
    await nextTick()
    expect(goToPage).toHaveBeenCalledWith(1)
    scope.stop()
    vi.doUnmock('vue-router')
  })

  it('does not filter by a shared path name when an old link matches more than one profile, and explains why', async () => {
    vi.resetModules()
    const { ref, effectScope } = await import('vue')
    const empty = () => ref([])
    const docA = { ulid: 'd1', realmId: 'g1', profileIds: ['soil'], conformsToIds: ['https://w3id.org/aruna/profile/doc-a'] }
    const docB = { ulid: 'd2', realmId: 'g2', profileIds: ['soil'], conformsToIds: ['https://w3id.org/aruna/profile/doc-b'] }
    const docOther = { ulid: 'd3', realmId: 'g3', profileIds: ['other'], conformsToIds: ['https://w3id.org/aruna/profile/doc-c'] }
    vi.doMock('vue-router', () => ({ useRoute: () => ({ query: { q: 'sample', profile: 'soil' } }), useRouter: () => ({ replace: vi.fn(async () => {}) }) }))
    vi.doMock('@/composables/useAruna', () => ({
      profileReferenceIri: (profile?: { documentId: string }) => profile && `https://w3id.org/aruna/profile/${profile.documentId}`,
      useAruna: () => ({
        metadata: empty(),
        profiles: ref([
          { id: 'soil', documentId: 'doc-a', name: 'Soil A' },
          { id: 'soil', documentId: 'doc-b', name: 'Soil B' },
        ]),
        currentUser: ref(null),
        toggleFavourite: vi.fn(),
        myGroups: empty(),
        discoverableGroups: empty(),
        searchAllUsers: vi.fn(async () => ({ users: [] })),
        searchBuckets: vi.fn(async () => ({ hits: [], nodes_queried: 0, nodes_failed: 0, next_cursor: null })),
        getMetadataItem: vi.fn(),
        toMetadataDoc: vi.fn(),
        realm: ref({ shortName: 'Realm' }),
      }),
    }))
    const asked = vi.fn()
    vi.doMock('@/composables/useMetadataSearch', () => ({
      useMetadataSearch: (_q: unknown, scope: { conformsTo: { value: string | null } }) => (asked(scope.conformsTo.value), {
        active: ref(true), pending: ref(false), paging: ref(false), restarting: ref(false), error: ref(null), pageError: ref(null), searched: ref(true),
        results: ref([
          { hit: { document_id: 'd1' }, doc: docA },
          { hit: { document_id: 'd2' }, doc: docB },
          { hit: { document_id: 'd3' }, doc: docOther },
        ]),
        nodesQueried: ref(1), nodesFailed: ref(0), truncated: ref(false), partial: ref(false), capped: ref(false), page: ref(1),
        pageCount: ref(1), hasNextPage: ref(false), depthCapped: ref(false), cursorEnabled: true, goToPage: vi.fn(), retry: vi.fn(),
      }),
    }))
    vi.doMock('@/composables/useUnifiedSearch', () => ({
      coverageComplete: () => true,
      useUnifiedSearch: () => ({ objects: empty(), objectCursor: ref(null), objectCoverage: ref(null), objectError: ref(null), objectSearched: ref(false), requestMs: ref(0), pending: ref(false), loadingSection: ref(null), loadMore: vi.fn(), retry: vi.fn() }),
    }))
    vi.doMock('@/composables/useSearchSettings', () => ({ useSearchSettings: () => ({ objectSearchMode: ref('names') }) }))
    vi.doMock('@/composables/useCatalogBrowse', () => ({ useCatalogBrowse: () => ({ key: () => 'p', hasCached: () => false, load: async () => {}, page: ref(null), error: ref(null) }) }))

    const { useDatasetSearch } = await import('./useDatasetSearch')

    const scope = effectScope()
    const state = scope.run(() => useDatasetSearch(ref(null)))!
    expect(asked).toHaveBeenCalledWith(null)
    expect(state.visibleResults.value.map((line) => line.hit.document_id)).toEqual(['d1', 'd2', 'd3'])
    expect((state as unknown as { profileNotice: { value: string | null } }).profileNotice.value).toContain('soil')
    scope.stop()
    vi.doUnmock('vue-router')
  })
})

describe('the list and its refresh', () => {
  async function open(options: { searching: boolean; favourites?: string[] }) {
    vi.resetModules()
    const { ref, effectScope } = await import('vue')
    const empty = () => ref([])
    const currentUser = ref({ id: 'u1', favouriteMetadataIds: options.favourites ?? [] })
    const calls = {
      people: vi.fn(async () => []), buckets: vi.fn(async () => ({ hits: [], nodes_queried: 1, nodes_failed: 0, next_cursor: null })),
      item: vi.fn(() => new Promise(() => {})), list: vi.fn(async () => {}), search: vi.fn(), files: vi.fn(),
    }
    const pending = ref(false)
    vi.stubGlobal('window', { scrollTo: vi.fn() })
    vi.doMock('@vueuse/core', () => ({ useDebounceFn: (fn: unknown) => fn }))
    vi.doMock('vue-router', () => ({ useRoute: () => ({ query: options.searching ? { q: 'bakta' } : {} }), useRouter: () => ({ replace: vi.fn(async () => {}) }) }))
    vi.doMock('@/composables/useAruna', () => ({
      profileReferenceIri: () => null,
      useAruna: () => ({
        metadata: empty(), profiles: empty(), currentUser, toggleFavourite: vi.fn(), myGroups: empty(), discoverableGroups: empty(),
        searchAllUsers: calls.people, searchBuckets: calls.buckets, getMetadataItem: calls.item, toMetadataDoc: vi.fn(),
      }),
    }))
    vi.doMock('@/composables/useMetadataSearch', () => ({
      useMetadataSearch: () => ({
        active: ref(options.searching), pending, paging: ref(false), restarting: ref(false), error: ref(null), pageError: ref(null), searched: ref(true),
        results: empty(), nodesQueried: ref(1), nodesFailed: ref(0), truncated: ref(false), partial: ref(false), capped: ref(false), page: ref(1),
        pageCount: ref(1), hasNextPage: ref(false), depthCapped: ref(false), cursorEnabled: true, goToPage: vi.fn(), retry: calls.search,
      }),
    }))
    vi.doMock('@/composables/useUnifiedSearch', () => ({
      coverageComplete: () => true,
      useUnifiedSearch: () => ({ objects: empty(), objectCursor: ref(null), objectCoverage: ref(null), objectError: ref(null), objectSearched: ref(false), requestMs: ref(0), pending: ref(false), loadingSection: ref(null), loadMore: vi.fn(), retry: calls.files }),
    }))
    vi.doMock('@/composables/useSearchSettings', () => ({ useSearchSettings: () => ({ objectSearchMode: ref('names') }) }))
    vi.doMock('@/composables/useCatalogBrowse', () => ({ useCatalogBrowse: () => ({ key: () => 'p', hasCached: () => false, load: calls.list, page: ref(null), error: ref(null) }) }))
    const { useDatasetSearch } = await import('./useDatasetSearch')
    const scope = effectScope()
    const state = scope.run(() => useDatasetSearch(ref(null)))!
    await vi.waitFor(() => expect(state.browseBusy.value || state.bucketsSearching.value || state.peopleSearching.value).toBe(false))
    return { state, calls, currentUser, pending, close: () => { scope.stop(); vi.unstubAllGlobals(); vi.doUnmock('vue-router'); vi.doUnmock('@vueuse/core') } }
  }
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
  const favourites = { profile: null, type: [], group: null, favourites: true }

  it('turns its pages after the favorites were switched off while they were read', async () => {
    const { state, calls, close } = await open({ searching: false, favourites: ['d1'] })
    state.filterModel.value = favourites
    await settle()
    expect(calls.item).toHaveBeenCalledWith('d1')
    expect(state.browseBusy.value).toBe(true)
    state.filterModel.value = { ...favourites, favourites: false }
    await settle()
    state.goToPage(2)
    expect(state.browsePage.value).toBe(2)
    close()
  })

  it('is not busy once the last favorite is gone while they were read', async () => {
    const { state, currentUser, close } = await open({ searching: false, favourites: ['d1'] })
    state.filterModel.value = favourites
    await settle()
    currentUser.value = { id: 'u1', favouriteMetadataIds: [] }
    await settle()
    expect(state.browseBusy.value).toBe(false)
    close()
  })

  it('repeats every part of a search that is shown and says that it is busy', async () => {
    const { state, calls, pending, close } = await open({ searching: true })
    vi.clearAllMocks()
    state.refreshShown()
    expect(state.refreshBusy.value).toBe(true)
    await settle()
    expect(calls.search).toHaveBeenCalledOnce()
    expect(calls.files).toHaveBeenCalledOnce()
    expect(calls.buckets).toHaveBeenCalledOnce()
    expect(calls.people).toHaveBeenCalledOnce()
    expect(calls.list).not.toHaveBeenCalled()
    expect(state.refreshBusy.value).toBe(false)
    pending.value = true
    expect(state.refreshBusy.value).toBe(true)
    close()
  })

  it('reads the list again without a search', async () => {
    const { state, calls, close } = await open({ searching: false })
    vi.clearAllMocks()
    state.refreshShown()
    expect(state.refreshBusy.value).toBe(true)
    await settle()
    expect(calls.list).toHaveBeenCalledWith(expect.anything(), true)
    expect(calls.search).not.toHaveBeenCalled()
    expect(state.refreshBusy.value).toBe(false)
    close()
  })
})
