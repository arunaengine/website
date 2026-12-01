import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './client'
import { getNodeJobs, promoteNode } from './nodes'

afterEach(() => vi.unstubAllGlobals())

describe('getNodeJobs', () => {
  it('names the kinds only when asked for some', async () => {
    const urls: string[] = []
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    vi.stubGlobal('fetch', vi.fn(async (input: URL) => {
      urls.push(String(input))
      return new Response(JSON.stringify({ jobs: [], hidden: 0 }), { status: 200 })
    }))
    const client = { baseUrl: 'https://node.test/api/v1' }

    await getNodeJobs(client, undefined, ['session', 'workflow_run'])
    await getNodeJobs(client)
    await getNodeJobs(client, undefined, [])

    expect(urls).toEqual([
      'https://node.test/api/v1/system/jobs?kind=session%2Cworkflow_run',
      'https://node.test/api/v1/system/jobs',
      'https://node.test/api/v1/system/jobs',
    ])
  })

  it('fails instead of looping when the node repeats a page of its jobs', async () => {
    const urls: string[] = []
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    vi.stubGlobal('fetch', vi.fn(async (input: URL) => {
      urls.push(String(input))
      return new Response(JSON.stringify({ jobs: [], hidden: 1, next_cursor: 'p2' }), { status: 200 })
    }))

    await expect(getNodeJobs({ baseUrl: 'https://node.test/api/v1' }, undefined, ['session'])).rejects.toThrow('The node repeated a page of its running jobs.')
    expect(urls).toEqual(['https://node.test/api/v1/system/jobs?kind=session', 'https://node.test/api/v1/system/jobs?kind=session&cursor=p2'])
  })
})

describe('promoteNode', () => {
  it('posts once and keeps the code of a lost answer', async () => {
    const calls: Array<{ url: string; method?: string }> = []
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    const answers = [
      new Response(JSON.stringify({ ready: false }), { status: 202 }),
      new Response(JSON.stringify({ error: 'lost', code: 'realm_key_uncertain' }), { status: 502 }),
    ]
    vi.stubGlobal('fetch', vi.fn(async (input: URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method })
      return answers.shift()!
    }))
    const client = { baseUrl: 'https://node.test/api/v1', token: 't' }

    expect(await promoteNode(client, 'ab/cd')).toEqual({ ready: false })
    const lost = await promoteNode(client, 'ab').catch((error: unknown) => error)

    expect(lost).toBeInstanceOf(ApiError)
    expect((lost as ApiError).status).toBe(502)
    expect((lost as ApiError).code).toBe('realm_key_uncertain')
    expect(calls).toEqual([
      { url: 'https://node.test/api/v1/system/realm/nodes/ab%2Fcd/promote', method: 'POST' },
      { url: 'https://node.test/api/v1/system/realm/nodes/ab/promote', method: 'POST' },
    ])
  })
})
