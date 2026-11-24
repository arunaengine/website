import { afterEach, describe, expect, it, vi } from 'vitest'
import { getEffectiveFeatures } from './effectiveFeatures'

afterEach(() => vi.unstubAllGlobals())

describe('getEffectiveFeatures', () => {
  it('names the group only when one is given', async () => {
    const urls: string[] = []
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    vi.stubGlobal('fetch', vi.fn(async (input: URL) => {
      urls.push(String(input))
      return new Response(JSON.stringify({ node_id: 'n1', group_id: null, features: {} }), { status: 200 })
    }))
    const client = { baseUrl: 'https://node.test/api/v1' }

    await getEffectiveFeatures('01JABCDEF0123456789ABCDEFG', client)
    await getEffectiveFeatures(undefined, client)
    await getEffectiveFeatures(null, client)

    expect(urls).toEqual([
      'https://node.test/api/v1/system/realm/features/effective?group_id=01JABCDEF0123456789ABCDEFG',
      'https://node.test/api/v1/system/realm/features/effective',
      'https://node.test/api/v1/system/realm/features/effective',
    ])
  })
})
