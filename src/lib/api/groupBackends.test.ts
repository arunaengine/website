import { afterEach, describe, expect, it, vi } from 'vitest'
import { getGroupBackends, getImportRoots } from './groupBackends'

const NODE = { baseUrl: 'https://node-b.test/api/v1', token: 'bearer-1' }

function stubFetch(answers: unknown[]) {
  const urls: URL[] = []
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  vi.stubGlobal('fetch', vi.fn(async (input: URL) => {
    urls.push(new URL(String(input)))
    return new Response(JSON.stringify(answers[urls.length - 1]), { status: 200 })
  }))
  return urls
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('group storage lists', () => {
  it('reads every page of the backends, past an empty filtered page', async () => {
    const urls = stubFetch([
      { backends: [{ backend_id: 'b1' }], next_cursor: 'c1' },
      { backends: [], next_cursor: 'c2' },
      { backends: [{ backend_id: 'b2' }] },
    ])

    const answer = await getGroupBackends('g 1', NODE)

    expect(answer.backends.map((entry) => entry.backend_id)).toEqual(['b1', 'b2'])
    expect(urls.map((url) => url.pathname)).toEqual(Array(3).fill('/api/v1/data/groups/g%201/storage/backends'))
    expect(urls.map((url) => url.searchParams.get('cursor'))).toEqual([null, 'c1', 'c2'])
  })

  it('reads every page of the import roots', async () => {
    const urls = stubFetch([
      { roots: [{ name: 'projects', writable: false }], next_cursor: 'projects' },
      { roots: [{ name: 'scratch', writable: true }], next_cursor: null },
    ])

    const answer = await getImportRoots('g1', NODE)

    expect(answer.roots.map((root) => root.name)).toEqual(['projects', 'scratch'])
    expect(urls.map((url) => url.searchParams.get('cursor'))).toEqual([null, 'projects'])
  })

  it('fails instead of looping when a cursor repeats', async () => {
    stubFetch([
      { roots: [], next_cursor: 'a' },
      { roots: [], next_cursor: 'b' },
      { roots: [], next_cursor: 'a' },
    ])

    await expect(getImportRoots('g1', NODE)).rejects.toThrow('The node repeated a page of the storage list.')
  })
})
