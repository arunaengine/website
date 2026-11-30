import { afterEach, describe, expect, it, vi } from 'vitest'
import { probeNode } from './node-probe'

afterEach(() => vi.unstubAllGlobals())

describe('node probe', () => {
  it('asks for usage with the session and hides a refused figure', async () => {
    const calls: Array<{ url: string; auth?: string }> = []
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
      calls.push({ url, auth: init?.headers?.Authorization })
      if (url.endsWith('/system/usage')) return { ok: false, status: 401, statusText: 'Unauthorized', json: async () => ({}) }
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({ api_version: '3' }) }
    }))

    const probe = await probeNode('https://node-2.test/api/v1', 'session')

    expect(probe.state).toBe('ok')
    expect(probe.usage).toBeNull()
    expect(calls.find((call) => call.url.endsWith('/system/usage'))?.auth).toBe('Bearer session')
    // The two timed samples go without the session; one more read carries it for the start time.
    expect(calls.filter((call) => call.url.endsWith('/system/info')).map((call) => call.auth)).toEqual([undefined, undefined, 'Bearer session'])
  })

  it('reads the start a node names to a realm token, and keeps the open info without a session', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
      const node = init?.headers?.Authorization ? { started_at: '2026-11-01T00:00:00Z' } : {}
      return { ok: url.endsWith('/system/info'), status: 200, statusText: 'OK', json: async () => ({ api_version: '3', node }) }
    }))

    expect((await probeNode('https://node-2.test/api/v1', 'session')).info?.node.started_at).toBe('2026-11-01T00:00:00Z')
    expect((await probeNode('https://node-2.test/api/v1')).info?.node.started_at).toBeUndefined()
  })

  it('does not ask for usage without a sign-in, which the node would refuse', async () => {
    const calls: string[] = []
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url)
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({ api_version: '3' }) }
    }))

    const probe = await probeNode('https://node-2.test/api/v1', null)

    expect(probe.state).toBe('ok')
    expect(probe.usage).toBeNull()
    expect(calls.some((url) => url.endsWith('/system/usage'))).toBe(false)
  })

  it('counts an answer of another node at the address as unreachable', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, statusText: 'OK', json: async () => ({ node: { peer_id: 'node-9' } }) })))

    expect((await probeNode('https://node-2.test/api/v1', null, 'node-2')).state).toBe('unreachable')
    expect((await probeNode('https://node-2.test/api/v1', null, 'node-9')).state).toBe('ok')
  })
})
