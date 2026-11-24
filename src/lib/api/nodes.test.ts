import { afterEach, describe, expect, it, vi } from 'vitest'
import { getNodeJobs } from './nodes'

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
})
