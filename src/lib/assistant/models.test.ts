import { describe, expect, it, vi } from 'vitest'
import { proxyAddress, proxyFetch } from './models'

describe('assistant proxy address', () => {
  it('makes a relative API base absolute against the page and keeps an absolute one', () => {
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    try {
      expect(proxyAddress('/api/v1', 'p1')).toBe('https://portal.test/api/v1/system/assistant/providers/p1/proxy')
      expect(proxyAddress('https://node.test/api/v1/', 'p1')).toBe('https://node.test/api/v1/system/assistant/providers/p1/proxy')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('assistant proxy fetch', () => {
  it('sends only the browser-to-node headers the REST CORS policy accepts', async () => {
    let captured: RequestInit | undefined
    const fetcher: typeof globalThis.fetch = vi.fn(async (_input, init) => {
      captured = init
      return new Response(null, { status: 204 })
    })
    const request = proxyFetch({ apiBaseUrl: '/api/v1', token: 'aruna-token', fetch: fetcher })

    await request('http://127.0.0.1:43001/proxy/responses', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer proxied',
        'Anthropic-Version': '2023-06-01',
        'Content-Type': 'application/json',
        'User-Agent': 'ai-sdk/openai/test',
        'x-api-key': 'proxied',
      },
    })

    const headers = new Headers(captured?.headers)
    expect(headers.get('authorization')).toBe('Bearer aruna-token')
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('user-agent')).toBeNull()
    expect(headers.get('x-api-key')).toBeNull()
    expect(headers.get('anthropic-version')).toBeNull()
  })

  it('names an unreachable node proxy without masking cancellation', async () => {
    const unreachable = proxyFetch({
      apiBaseUrl: '/api/v1',
      token: 'aruna-token',
      fetch: vi.fn(async () => { throw new TypeError('NetworkError when attempting to fetch resource.') }),
    })
    await expect(unreachable('http://127.0.0.1:43001/proxy/responses')).rejects.toThrow(
      'The Aruna assistant proxy could not be reached.',
    )

    const canceled = proxyFetch({
      apiBaseUrl: '/api/v1',
      token: 'aruna-token',
      fetch: vi.fn(async () => { throw new DOMException('aborted', 'AbortError') }),
    })
    await expect(canceled('http://127.0.0.1:43001/proxy/responses')).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('realm assistant session', () => {
  it('names the chat only when a session is given', async () => {
    const seen: (string | null)[] = []
    const fetcher: typeof globalThis.fetch = vi.fn(async (_input, init) => {
      seen.push(new Headers(init?.headers).get('x-session-id'))
      return new Response(null, { status: 204 })
    })
    const chatId = '3f0c8a52-6c1e-4c39-9f1b-1d2a4b5c6d7e'

    await proxyFetch({ apiBaseUrl: '/api/v1', token: 't', sessionId: chatId, fetch: fetcher })('http://n/proxy')
    await proxyFetch({ apiBaseUrl: '/api/v1', token: 't', fetch: fetcher })('http://n/proxy')

    expect(seen).toEqual([chatId, null])
  })
})
