import { afterEach, describe, expect, it, vi } from 'vitest'
import { mergeBranch } from './versions'

const client = { baseUrl: 'https://api.test/api/v1', token: 'tok' }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('mergeBranch', () => {
  it('names the reviewed source head in the body and the target head in If-Match', async () => {
    const calls: Array<{ url: string; body: unknown; ifMatch: string | null }> = []
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    vi.stubGlobal('fetch', vi.fn(async (input: URL, init: RequestInit) => {
      calls.push({ url: String(input), body: JSON.parse(String(init.body)), ifMatch: new Headers(init.headers).get('If-Match') })
      return new Response(JSON.stringify({ version: 'merged', fast_forward: false }), { status: 200 })
    }))

    await mergeBranch('doc-1', 'draft/a', { into: 'main', message: 'Merge', expected_source: 'source-sha' }, 'target-sha', client)

    expect(calls).toEqual([{
      url: 'https://api.test/api/v1/metadata/doc-1/branches/draft%2Fa/merge',
      body: { into: 'main', message: 'Merge', expected_source: 'source-sha' },
      ifMatch: '"target-sha"',
    }])
  })
})
