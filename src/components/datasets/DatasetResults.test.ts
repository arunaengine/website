import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { beforeAll, describe, expect, it, vi } from 'vitest'

const currentUser = ref<{ id: string } | null>(null)
const shownKind = ref('')
const Empty = defineComponent(() => () => null)
const state = {
  partial: ref(false),
  nodesQueried: ref(0),
  nodesFailed: ref(0),
  textQuery: ref('bakta'),
  kindFilter: ref('all'),
  groupMatches: ref([]),
  bucketResults: ref([]),
  bucketNodesQueried: ref(0),
  bucketNodesFailed: ref(0),
  bucketsSearching: ref(false),
  bucketsError: ref(null),
  bucketsPartial: ref(false),
  peopleResults: ref([]),
  peopleSearching: ref(false),
  peopleError: ref<string | null>(null),
  retrySearch: vi.fn(),
  retryPeople: vi.fn(),
  showKind: (kind: string) => kind === shownKind.value,
}

let DatasetResults: ReturnType<typeof defineComponent>

beforeAll(async () => {
  vi.doMock('vue-router', () => ({ RouterLink: defineComponent((_, { slots }) => () => h('a', slots.default?.())) }))
  vi.doMock('@/composables/useAruna', () => ({ useAruna: () => ({ realm: ref({ name: 'Realm' }), currentUser }) }))
  vi.doMock('@/composables/useRealmNodes', () => ({ useRealmNodes: () => ({ displayName: (id: string) => id, isLocalNode: () => true }) }))
  vi.doMock('@/components/datasets/DatasetHits.vue', () => ({ default: Empty }))
  vi.doMock('@/components/datasets/DatasetObjectResults.vue', () => ({ default: Empty }))
  DatasetResults = (await import('./DatasetResults.vue')).default
})

const render = () => renderToString(createSSRApp(DatasetResults, { state }))

describe('dataset search results', () => {
  it('offers no result types a visitor cannot search', async () => {
    currentUser.value = null
    const html = await render()
    for (const label of ['Data objects', 'Buckets', 'Groups', 'Users']) expect(html).not.toContain(label)
  })

  it('offers every result type with a session', async () => {
    currentUser.value = { id: 'u1' }
    const html = await render()
    for (const label of ['Datasets', 'Data objects', 'Buckets', 'Groups', 'Users']) expect(html).toContain(label)
  })

  it('reports a failed user search instead of no matches', async () => {
    currentUser.value = { id: 'u1' }
    state.kindFilter.value = 'people'
    shownKind.value = 'people'
    state.peopleError.value = 'The node did not answer.'
    const html = await render()
    expect(html).toContain('The node did not answer.')
    expect(html).toContain('Retry')
    expect(html).not.toContain('No matching users')

    state.peopleError.value = null
    expect(await render()).toContain('No matching users')
    state.kindFilter.value = 'all'
    shownKind.value = ''
  })
})
