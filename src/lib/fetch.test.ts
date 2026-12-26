import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithRetry, fetchWithTimeout, retryAfterMs } from './fetch'

function rateLimited(retryAfter?: string): Response {
  const headers = new Headers()
  if (retryAfter !== undefined) headers.set('Retry-After', retryAfter)
  return new Response('{"error":"too many requests"}', { status: 429, headers })
}

function stubFetch(responses: Response[]) {
  const calls: string[] = []
  const spy = vi.fn(async (_input: unknown, init: RequestInit = {}) => {
    calls.push((init.method ?? 'GET').toUpperCase())
    return responses.shift() ?? new Response(null, { status: 500 })
  })
  vi.stubGlobal('fetch', spy)
  return { calls, spy }
}

// Like WebKit: an aborted fetch rejects with the engine's own error, not the signal reason.
function webkitFetch() {
  vi.stubGlobal('fetch', vi.fn((_input: unknown, init: RequestInit = {}) => new Promise<Response>((_, reject) => {
    init.signal?.addEventListener('abort', () => reject(new DOMException('Fetch is aborted', 'AbortError')))
  })))
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('fetchWithTimeout', () => {
  it('reports its own timeout when the engine drops the reason', async () => {
    vi.useFakeTimers()
    webkitFetch()
    const failure = fetchWithTimeout('https://example.test/x', {}, 1000).catch((err: unknown) => err)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await failure).toMatchObject({ name: 'TimeoutError', message: 'Request timed out.' })
  })

  it('leaves a caller cancel as the engine reports it', async () => {
    webkitFetch()
    const caller = new AbortController()
    const failure = fetchWithTimeout('https://example.test/x', { signal: caller.signal }, 1000).catch((err: unknown) => err)
    caller.abort()
    expect(await failure).toMatchObject({ name: 'AbortError', message: 'Fetch is aborted' })
  })
})

describe('fetchWithTimeout stream', () => {
  it('times only the head and leaves the body to the caller signal', async () => {
    vi.useFakeTimers()
    let seen: AbortSignal | undefined
    const response = new Response('body', { status: 200 })
    vi.stubGlobal('fetch', vi.fn(async (_input: unknown, init: RequestInit) => {
      seen = init.signal ?? undefined
      return response
    }))
    const caller = new AbortController()

    const result = await fetchWithTimeout('https://example.test/x', { signal: caller.signal }, 1000, true)
    await vi.advanceTimersByTimeAsync(5000)

    expect([result.bodyUsed, seen?.aborted]).toEqual([false, false])
    caller.abort()
    expect(seen?.aborted).toBe(true)
  })
})

describe('retryAfterMs', () => {
  it('reads delay seconds', () => {
    expect(retryAfterMs(rateLimited('2'))).toBe(2000)
  })

  it('rejects waits beyond the cap', () => {
    // Parking a request for a minute would look like a hang.
    expect(retryAfterMs(rateLimited('60'))).toBeNull()
  })

  it('reads an http date', () => {
    const at = new Date(Date.now() + 3000).toUTCString()
    const wait = retryAfterMs(rateLimited(at))
    expect(wait).toBeGreaterThan(1000)
    expect(wait).toBeLessThanOrEqual(4000)
  })

  it('treats a past date as ready', () => {
    expect(retryAfterMs(rateLimited(new Date(Date.now() - 5000).toUTCString()))).toBe(0)
  })

  it('ignores a missing or unparseable header', () => {
    expect(retryAfterMs(rateLimited())).toBeNull()
    expect(retryAfterMs(rateLimited('soon'))).toBeNull()
  })
})

describe('fetchWithRetry', () => {
  it('retries a rate-limited get once', async () => {
    const { calls } = stubFetch([rateLimited('0'), new Response('{}', { status: 200 })])
    const response = await fetchWithRetry('https://example.test/x', {}, 1000)
    expect(response.status).toBe(200)
    expect(calls).toEqual(['GET', 'GET'])
  })

  it('gives up after one retry', async () => {
    const { calls } = stubFetch([rateLimited('0'), rateLimited('0')])
    const response = await fetchWithRetry('https://example.test/x', {}, 1000)
    expect(response.status).toBe(429)
    expect(calls).toHaveLength(2)
  })

  it('never replays a write', async () => {
    const { calls } = stubFetch([rateLimited('0')])
    const response = await fetchWithRetry('https://example.test/x', { method: 'PUT' }, 1000)
    expect(response.status).toBe(429)
    expect(calls).toEqual(['PUT'])
  })

  it('does not retry without a usable retry-after', async () => {
    const { calls } = stubFetch([rateLimited()])
    const response = await fetchWithRetry('https://example.test/x', {}, 1000)
    expect(response.status).toBe(429)
    expect(calls).toHaveLength(1)
  })

  const busy = (code?: string, retryAfter = '0') => new Response(JSON.stringify({ code }), { status: 503, headers: { 'Retry-After': retryAfter } })
  const done = () => new Response('{}', { status: 200 })

  it('asks a busy node up to three times more for a read', async () => {
    const { calls } = stubFetch([busy(), busy(), busy(), done()])
    expect((await fetchWithRetry('https://example.test/x', {}, 1000)).status).toBe(200)
    expect(calls).toHaveLength(4)
    const second = stubFetch([busy(), busy(), busy(), busy(), done()])
    expect((await fetchWithRetry('https://example.test/x', {}, 1000)).status).toBe(503)
    expect(second.calls).toHaveLength(4)
  })

  it('sends a change again only when the node says that it stored nothing', async () => {
    const { calls } = stubFetch([busy('node_busy'), done()])
    expect((await fetchWithRetry('https://example.test/x', { method: 'POST', body: '{}' }, 1000)).status).toBe(200)
    expect(calls).toEqual(['POST', 'POST'])
    for (const code of [undefined, 'no_management_node']) {
      const unclear = stubFetch([busy(code), done()])
      const response = await fetchWithRetry('https://example.test/x', { method: 'POST', body: '{}' }, 1000)
      expect([response.status, (await response.json()).code]).toEqual([503, code])
      expect(unclear.calls).toEqual(['POST'])
    }
  })

  it('does not send a change again after the person left the page', async () => {
    const page = { href: '' }
    vi.stubGlobal('location', page)
    vi.useFakeTimers()
    try {
      for (const left of ['before the answer', 'while waiting']) {
        page.href = 'https://portal.test/app/datasets/new'
        const { calls } = stubFetch([busy('node_busy', '5'), done()])
        const answer = fetchWithRetry('https://example.test/x', { method: 'POST', body: '{}' }, 1000)
        if (left === 'while waiting') await vi.advanceTimersByTimeAsync(1_000)
        page.href = 'https://portal.test/app/datasets'
        await vi.advanceTimersByTimeAsync(5_000)
        const response = await answer
        expect([left, response.status, (await response.json()).code]).toEqual([left, 503, 'node_busy'])
        expect(calls).toEqual(['POST'])
      }
    } finally {
      vi.useRealTimers()
      vi.stubGlobal('location', undefined)
    }
  })

  it('waits as long as the node says, but no more than five seconds in all', async () => {
    vi.useFakeTimers()
    try {
      const { calls } = stubFetch([busy(undefined, '3'), busy(undefined, '3'), done()])
      const answer = fetchWithRetry('https://example.test/x', {}, 1000)
      await vi.advanceTimersByTimeAsync(2_999)
      expect(calls).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect((await answer).status).toBe(503)
      expect(calls).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('hands a busy answer back at once where the caller asks for it', async () => {
    const { calls } = stubFetch([busy(), done()])
    expect((await fetchWithRetry('https://example.test/x', {}, 1000, false, false)).status).toBe(503)
    expect(calls).toHaveLength(1)
  })

  it('passes other statuses straight through', async () => {
    const { calls } = stubFetch([new Response('{}', { status: 503 })])
    const response = await fetchWithRetry('https://example.test/x', {}, 1000)
    expect(response.status).toBe(503)
    expect(calls).toHaveLength(1)
  })
})
