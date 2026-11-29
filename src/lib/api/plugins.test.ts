import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './client'
import { listInstalls, publishPlugin, putVersion, startRun } from './plugins'

afterEach(() => vi.unstubAllGlobals())

const client = { baseUrl: 'https://node.test/api/v1', token: 't' }

function stub(answers: Array<[number, unknown]>) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  vi.stubGlobal('fetch', vi.fn(async (input: URL, init: RequestInit) => {
    calls.push({ url: String(input), init })
    const [status, body] = answers.shift() ?? [500, { error: 'no answer left' }]
    return new Response(JSON.stringify(body), { status })
  }))
  return calls
}

describe('plugin requests', () => {
  it('sends an artifact as wasm bytes', async () => {
    const calls = stub([[201, { name: 'a', version: '1.0.0' }]])
    const bytes = new Uint8Array([0, 0x61, 0x73, 0x6d]).buffer
    await publishPlugin(bytes, client)
    expect(calls[0]!.url).toBe('https://node.test/api/v1/plugins')
    expect(new Headers(calls[0]!.init.headers).get('Content-Type')).toBe('application/wasm')
    expect(calls[0]!.init.body).toBe(bytes)
  })

  it('reads every page of the installs of a group', async () => {
    const calls = stub([[200, { installs: [{ id: 'a' }], next: 'a' }], [200, { installs: [{ id: 'b' }], next: null }]])
    const installs = await listInstalls('G1', client)
    expect(installs.map((install) => install.id)).toEqual(['a', 'b'])
    expect(calls.map((call) => new URL(call.url).searchParams.get('cursor'))).toEqual([null, 'a'])
    expect(new URL(calls[0]!.url).searchParams.get('group')).toBe('G1')
  })

  it('names settings only when they change', async () => {
    const calls = stub([[200, { install: {}, missing: [] }], [200, { install: {}, missing: [] }]])
    await putVersion('I1', 'sha256:1', null, client)
    await putVersion('I1', 'sha256:1', { channel: '#a' }, client)
    expect(calls.map((call) => JSON.parse(String(call.init.body)))).toEqual([{ version: 'sha256:1' }, { version: 'sha256:1', settings: { channel: '#a' } }])
  })

  it('sends a run once, also when the relay loses the answer', async () => {
    const calls = stub([[502, { error: 'Relaying to a management node failed', code: 'relay_failed' }]])
    await expect(startRun('I1', { dataset: 'x' }, client)).rejects.toBeInstanceOf(ApiError)
    expect(calls).toHaveLength(1)
  })
})
