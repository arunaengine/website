import { effectScope, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const aruna = vi.hoisted(() => ({ searchMetadata: vi.fn() }))
vi.mock('@/composables/useAruna', async () => {
  const { ref: vueRef } = await import('vue')
  const state = { metadata: vueRef([]), searchMetadata: aruna.searchMetadata, apiBaseUrl: vueRef('https://node-1.test/api/v1'), sessionEpoch: vueRef(1) }
  return { useAruna: () => state }
})
vi.mock('@/lib/config', () => ({ featureEnabled: (flag: string) => flag === 'searchCursor' }))
vi.mock('@/composables/aruna/state', async () => ({ signedInEpoch: (await import('vue')).ref(1) }))

const { useMetadataSearch } = await import('./useMetadataSearch')

const hit = (id: string) => ({ document_id: id, title: id })
const page = (ids: string[], next: string | null) => ({ hits: ids.map(hit), next_cursor: next, nodes_queried: 1, nodes_failed: 0 })
const settle = async () => {
  for (let tick = 0; tick < 20; tick++) await nextTick()
}

function open(term: string) {
  const scope = effectScope()
  const search = scope.run(() => useMetadataSearch(ref(term), {}, { cached: false }))!
  return { search, stop: () => scope.stop() }
}

beforeEach(() => {
  aruna.searchMetadata.mockReset()
  vi.stubGlobal('window', { setTimeout, clearTimeout })
})

describe('metadata search paging', () => {
  it('follows an advancing cursor through pages that hold no hit', async () => {
    aruna.searchMetadata
      .mockResolvedValueOnce(page([], 'c1'))
      .mockResolvedValueOnce(page(['d1'], 'c2'))
      .mockResolvedValueOnce(page([], 'c3'))
      .mockResolvedValueOnce(page(['d2'], null))
    const { search, stop } = open('reads one')
    await settle()

    expect(search.results.value.map((line) => line.hit.document_id)).toEqual(['d1'])
    expect(search.hasNextPage.value).toBe(true)
    search.goToPage(2)
    await settle()
    expect(search.page.value).toBe(2)
    expect(search.results.value.map((line) => line.hit.document_id)).toEqual(['d2'])
    expect(aruna.searchMetadata.mock.calls.map((call) => call[1].cursor)).toEqual([undefined, 'c1', 'c2', 'c3'])
    stop()
  })

  it('walks past the fortieth page while the node serves a cursor', async () => {
    let served = 0
    aruna.searchMetadata.mockImplementation(async () => {
      served += 1
      return page([`d${served}`], `c${served}`)
    })
    const { search, stop } = open('reads two')
    await settle()

    search.goToPage(45)
    for (let round = 0; round < 10; round++) await settle()
    expect(search.page.value).toBe(45)
    expect(search.results.value.map((line) => line.hit.document_id)).toEqual(['d45'])
    expect(search.hasNextPage.value).toBe(true)
    expect(search.depthCapped.value).toBe(false)
    stop()
  })

  it('ends at a page with nothing new once its cursor stops advancing', async () => {
    aruna.searchMetadata
      .mockResolvedValueOnce(page(['d1'], 'c1'))
      .mockResolvedValueOnce(page(['d1'], 'c1'))
    const { search, stop } = open('reads three')
    await settle()

    search.goToPage(2)
    await settle()
    expect(search.page.value).toBe(1)
    expect(search.hasNextPage.value).toBe(false)
    stop()
  })
})
