import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

const listGroupMetadata = vi.fn()
vi.mock('./useAruna', () => ({ useAruna: () => ({ userInfo: ref(null), realm: ref({ id: 'realm' }), listGroupMetadata }) }))
const { usePathPrefixes } = await import('./usePathPrefixes')

const page = (from: number, count: number) => ({ documents: Array.from({ length: count }, (_, index) => ({ document_path: `folder-${from + index}/dataset` })) })

describe('the dataset folders of a group', () => {
  it('reads the folders of the datasets past the first hundred on request', async () => {
    listGroupMetadata.mockResolvedValueOnce(page(0, 100)).mockResolvedValueOnce(page(100, 1))
    const prefixes = usePathPrefixes(ref('g1'))
    await vi.waitFor(() => expect(prefixes.loading.value).toBe(false))
    expect(prefixes.more.value).toBe(true)
    expect(prefixes.documentPaths.value).not.toContain('folder-100/dataset')

    await prefixes.loadMore()
    expect(listGroupMetadata).toHaveBeenLastCalledWith('g1', { limit: 100, offset: 100 })
    expect(prefixes.documentPaths.value).toContain('folder-100/dataset')
    expect(prefixes.more.value).toBe(false)
  })
})
