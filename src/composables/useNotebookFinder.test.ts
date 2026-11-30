import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const group = ref('g1')
const epoch = ref(0)
const searchBuckets = vi.fn()
const searchObjects = vi.fn()
vi.mock('@/composables/useGroupSelection', () => ({ activeGroupId: group }))
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ sessionEpoch: epoch, searchBuckets, searchObjects }) }))
vi.mock('@/composables/useRealmNodes', () => ({
  useRealmNodes: () => ({ isTarget: (id: string) => id !== 'laptop', isLocalNode: (id: string) => id === 'node-1' }),
}))

const { useNotebookFinder } = await import('./useNotebookFinder')

const objectHit = (bucket: string, key: string, issuer_node_id: string, updated_at = '2026-10-01T00:00:00Z') =>
  ({ bucket, key, issuer_node_id, group_id: 'g1', updated_at })
const coverage = (complete: boolean, failed: string[] = []) => ({ complete, failed_partitions: failed })

beforeEach(() => {
  searchBuckets.mockReset()
  searchObjects.mockReset()
})

describe('the notebook finder', () => {
  it('finds notebooks on every node from the search, page by page, and names their node', async () => {
    searchObjects.mockImplementation(async (_q: string, options: { cursor?: string }) => {
      if (!options.cursor) {
        return { hits: [objectHit('lab', 'a.ipynb', 'node-1', '2026-10-03T00:00:00Z'), objectHit('far', 'nb/b.ipynb', 'node-2'), { ...objectHit('far', 'z.ipynb', 'node-2'), group_id: 'g2' }], next_cursor: 'p2', coverage: coverage(false, ['node-3']) }
      }
      return { hits: [objectHit('far', 'c.ipynb', 'node-2'), objectHit('far', 'c.ipynb', 'node-4'), objectHit('mine', 'x.ipynb', 'laptop'), objectHit('lab', 'ipynb-notes.txt', 'node-1')], next_cursor: null, coverage: coverage(true) }
    })
    const finder = useNotebookFinder()
    await finder.load()

    expect(finder.state.value).toBe('ready')
    expect(searchBuckets).not.toHaveBeenCalled()
    expect(searchObjects).toHaveBeenCalledWith('ipynb', { limit: 100, cursor: 'p2' })
    expect(finder.buckets.value).toEqual(['lab', 'far'])
    expect(finder.notebooks.value.map((entry) => [entry.bucket, entry.key, entry.nodeId])).toEqual([
      ['lab', 'a.ipynb', null],
      ['far', 'nb/b.ipynb', 'node-2'],
      ['far', 'c.ipynb', 'node-2'],
      ['far', 'c.ipynb', 'node-4'],
    ])
    expect(finder.nodes.value.get('far')).toBe('node-2')
    expect(finder.unlisted.value).toEqual(['node-3'])
    expect(finder.partial.value).toEqual([])
  })

  it('marks the buckets searched in part when a page left out ranges of a distributed bucket', async () => {
    searchObjects.mockResolvedValue({ hits: [objectHit('shared', 's.ipynb', 'node-2')], next_cursor: null, coverage: coverage(false) })
    const finder = useNotebookFinder()
    await finder.load()
    expect(finder.partial.value).toEqual(['shared'])
  })

  it('finds the upper-case spellings of the ending once each', async () => {
    searchObjects.mockImplementation(async (query: string) => ({
      hits: query === 'ipynb'
        ? [objectHit('lab', 'low.ipynb', 'node-1')]
        : [objectHit('lab', query === 'IPYNB' ? 'UP.IPYNB' : 'Mixed.Ipynb', 'node-1'), objectHit('lab', 'low.ipynb', 'node-1')],
      next_cursor: null,
      coverage: coverage(true),
    }))
    const finder = useNotebookFinder()
    await finder.load()

    expect(searchObjects.mock.calls.map((call) => call[0]).sort()).toEqual(['IPYNB', 'Ipynb', 'ipynb'])
    expect(finder.notebooks.value.map((entry) => entry.key).sort()).toEqual(['Mixed.Ipynb', 'UP.IPYNB', 'low.ipynb'])
  })

  it('lets the finders of one page share one search while it runs', async () => {
    searchObjects.mockResolvedValue({ hits: [objectHit('lab', 'a.ipynb', 'node-1')], next_cursor: null, coverage: coverage(true) })
    const catalog = useNotebookFinder()
    const sessions = useNotebookFinder()
    const panel = useNotebookFinder()

    await Promise.all([catalog.load(), sessions.load(), panel.load()])

    expect(searchObjects).toHaveBeenCalledTimes(3)
    for (const finder of [catalog, sessions, panel]) expect(finder.notebooks.value.map((entry) => entry.key)).toEqual(['a.ipynb'])
  })

  it('drops the answer of a load that a newer one replaced', async () => {
    const releases: Array<() => void> = []
    searchObjects.mockImplementationOnce(() => new Promise((resolve) => releases.push(() => resolve({ hits: [objectHit('old', 'old.ipynb', 'node-1')], next_cursor: null, coverage: coverage(true) }))))
    searchObjects.mockResolvedValue({ hits: [objectHit('new', 'new.ipynb', 'node-1')], next_cursor: null, coverage: coverage(true) })
    const finder = useNotebookFinder()
    const first = finder.load()
    group.value = 'g1'
    epoch.value++
    await finder.load()
    for (const release of releases) release()
    await first

    expect(finder.buckets.value).toEqual(['new'])
    expect(finder.notebooks.value.map((entry) => entry.key)).toEqual(['new.ipynb'])
  })
})
