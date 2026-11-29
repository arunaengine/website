import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './client'
import { createMount, discardRetained, listRetained, publishRetained, readAll, revokeHost, smbTunnelEnabled } from './mounts'

const NODE = { baseUrl: 'https://node-b.test/api/v1', token: 'bearer-1' }

interface Call {
  url: URL
  method: string
  body: unknown
}

function stubFetch(answers: Array<() => Response>) {
  const calls: Call[] = []
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  vi.stubGlobal('fetch', vi.fn(async (input: URL, init: RequestInit) => {
    calls.push({ url: new URL(String(input)), method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined })
    return answers[calls.length - 1]!()
  }))
  return calls
}

const json = (payload: unknown, status = 200) => () => new Response(JSON.stringify(payload), { status })
const empty = () => new Response(null, { status: 204 })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('file server client', () => {
  it('reads every page of retained writes from the node that holds the bucket', async () => {
    const calls = stubFetch([
      json({ items: [{ stage_id: 'S1' }], next_cursor: 'S1' }),
      json({ items: [{ stage_id: 'S2' }], next_cursor: null }),
    ])
    const items = await readAll((cursor) => listRetained('lab data', 'AK1', NODE, cursor))
    expect(items.map((item) => item.stage_id)).toEqual(['S1', 'S2'])
    expect(calls.map((call) => call.url.origin + call.url.pathname)).toEqual([
      'https://node-b.test/api/v1/data/buckets/lab%20data/nfs/stages',
      'https://node-b.test/api/v1/data/buckets/lab%20data/nfs/stages',
    ])
    expect(calls[1]!.url.searchParams.get('cursor')).toBe('S1')
    expect(calls[0]!.url.searchParams.get('access_key')).toBe('AK1')
  })

  it('fails the whole read when a later page fails', async () => {
    stubFetch([json({ items: [{ stage_id: 'S1' }], next_cursor: 'S1' }), json({ error: 'Storage unavailable' }, 503)])
    await expect(readAll((cursor) => listRetained('lab', 'AK1', NODE, cursor))).rejects.toBeInstanceOf(ApiError)
  })

  it('names the generation as the fence of publish and discard', async () => {
    const calls = stubFetch([json({ version_id: 'V2', key: 'recovered/a.csv' }), empty])
    await publishRetained('lab', 'S1', { access_key: 'AK1', generation: 3, destination_key: 'recovered/a.csv' }, NODE)
    await discardRetained('lab', { stage_id: 'S2', generation: 7 }, 'AK1', NODE)
    expect(calls[0]).toMatchObject({ method: 'POST', body: { access_key: 'AK1', generation: 3, destination_key: 'recovered/a.csv' } })
    expect(calls[0]!.url.pathname).toBe('/api/v1/data/buckets/lab/nfs/stages/S1/publish')
    expect(calls[1]!.method).toBe('DELETE')
    expect(Object.fromEntries(calls[1]!.url.searchParams)).toEqual({ access_key: 'AK1', generation: '7' })
  })

  it('sends a refused mount once and keeps the node reason', async () => {
    const calls = stubFetch([json({ error: 'distributed buckets are not served by the file servers', code: 'distributed_bucket' }, 422)])
    const request = { host_id: 'H', access_key: 'AK1', group_id: 'G', bucket: 'lab', read_only: true, allowed_networks: [], display_uid: 1000, display_gid: 1000, mode: 0o555 }
    const refused = await createMount(request, NODE).catch((error: unknown) => error)
    expect(refused).toMatchObject({ status: 422, code: 'distributed_bucket' })
    expect(calls).toHaveLength(1)
  })

  it('asks the node passed in whether it takes the SMB tunnel, and keeps an unknown answer unknown', async () => {
    const calls = stubFetch([empty, json({ error: 'SMB WebSocket tunnel is not enabled on this node' }, 503), json({ error: 'not found' }, 404), json({ error: 'boom' }, 500)])
    expect(await smbTunnelEnabled(NODE)).toBe(true)
    expect(calls[0]).toMatchObject({ method: 'HEAD' })
    expect(calls[0]!.url.href).toBe('https://node-b.test/api/v1/data/vfs/smb/tunnel')
    expect(await smbTunnelEnabled(NODE)).toBe(false)
    expect(await smbTunnelEnabled(NODE)).toBe(false)
    await expect(smbTunnelEnabled(NODE)).rejects.toBeInstanceOf(ApiError)
  })

  it('revokes a computer on the node passed in', async () => {
    const calls = stubFetch([empty])
    await revokeHost('01HOST', { baseUrl: 'https://node-c.test/api/v1', token: 'bearer-1' })
    expect(calls[0]!.url.href).toBe('https://node-c.test/api/v1/data/nfs/hosts/01HOST')
  })
})
