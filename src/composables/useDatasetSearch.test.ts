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
})
