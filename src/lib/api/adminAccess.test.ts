import { afterEach, describe, expect, it, vi } from 'vitest'
import { listGroupStatistics } from './adminAccess'

afterEach(() => vi.unstubAllGlobals())

const group = (index: number) => ({ group_id: `g${index}`, display_name: `Group ${index}` })

describe('listGroupStatistics', () => {
  it('reads every page by offset until a short page ends it', async () => {
    const urls: URL[] = []
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    vi.stubGlobal('fetch', vi.fn(async (input: URL) => {
      urls.push(new URL(String(input)))
      const offset = Number(new URL(String(input)).searchParams.get('offset'))
      const count = offset === 0 ? 500 : 3
      return new Response(JSON.stringify({ groups: Array.from({ length: count }, (_, index) => group(offset + index)) }), { status: 200 })
    }))

    const listed = await listGroupStatistics({ baseUrl: 'https://node.test/api/v1' })

    expect(listed.groups).toHaveLength(503)
    expect(listed.groups.at(-1)?.group_id).toBe('g502')
    expect(urls.map((url) => [url.searchParams.get('offset'), url.searchParams.get('limit')])).toEqual([['0', '500'], ['500', '500']])
  })
})
