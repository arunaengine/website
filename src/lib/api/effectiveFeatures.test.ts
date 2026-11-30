import { afterEach, describe, expect, it, vi } from 'vitest'
import { getEffectiveFeatures, setFeaturePolicy } from './effectiveFeatures'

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

describe('setFeaturePolicy', () => {
  it('sends the expected revision only when one is known', async () => {
    const bodies: unknown[] = []
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    vi.stubGlobal('fetch', vi.fn(async (_input: URL, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify({ features: {} }), { status: 200 })
    }))
    const client = { baseUrl: 'https://node.test/api/v1' }

    await setFeaturePolicy({ features: {}, revision: 3 }, client, 3)
    await setFeaturePolicy({ features: {} }, client)

    expect(bodies).toEqual([{ features: {}, expected_revision: 3 }, { features: {} }])
  })
})
