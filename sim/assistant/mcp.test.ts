// Checks the simulated MCP endpoint with the SDK client the portal uses, routed into `handle`.
import { describe, expect, it } from 'vitest'
import { connectMcp } from '../../src/lib/assistant/mcpClient'
import { simulation, tokenOf } from '../datasets/testing'
import type { Simulation } from '../node'

const MCP_URL = 'http://127.0.0.1:5173/__sim/nodes/n1/mcp'

// The portal's client takes the global fetch; here it reaches the simulation, never a socket.
async function withFetch<T>(sim: Simulation, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => sim.handle(new Request(input, init))) as typeof fetch
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

describe('mcp endpoint', () => {
  it('serves the node tools to the portal client', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    await withFetch(sim, async () => {
      const client = await connectMcp(MCP_URL, token)
      const tools = await client.listTools()
      expect(tools.map((tool) => tool.name)).toEqual([
        'list_groups', 'list_buckets', 'list_objects', 'get_bucket_usage', 'aggregate_objects', 'get_group_usage', 'search_datasets', 'get_dataset', 'list_workflows', 'inspect_workflow',
        'search', 'list_jobs', 'get_job', 'create_dataset', 'write_object', 'run_script',
        'automation_create', 'automation_update', 'automation_get', 'automation_check', 'automation_request_approval', 'automation_pause',
      ])
      expect(tools.filter((tool) => tool.name.startsWith('automation_') && tool.annotations?.readOnlyHint).map((tool) => tool.name)).toEqual(['automation_get', 'automation_check'])
      expect(tools.find((tool) => tool.name === 'create_dataset')?.annotations?.readOnlyHint).toBe(false)
      expect(tools.find((tool) => tool.name === 'search')?.annotations?.readOnlyHint).toBe(true)
      const groups = (await client.callTool('list_groups', {})) as { groups: Array<{ display_name: string }> }
      const lena = sim.state.world.people.find((person) => person.name === 'Lena Fischer')!
      const expected = sim.state.world.groups.filter((group) => group.members.includes(lena.id)).map((group) => group.name)
      expect(groups.groups.map((group) => group.display_name)).toEqual(expected)
      await client.close()
    })
  })

  it('refuses a missing session and a bucket of another group', async () => {
    const sim = simulation()
    const refused = await sim.handle(new Request(MCP_URL, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } }))
    expect(refused.status).toBe(401)
    const lena = sim.state.world.people.find((person) => person.name === 'Lena Fischer')!
    const foreign = sim.state.world.buckets.find((bucket) => !sim.state.world.groups.find((group) => group.id === bucket.groupId)!.members.includes(lena.id))!
    await withFetch(sim, async () => {
      const client = await connectMcp(MCP_URL, tokenOf(sim, 'Lena Fischer'))
      const answer = (await client.callTool('write_object', { bucket: foreign.name, key: 'notes/x.txt', text: 'x' })) as { error: string }
      expect(answer.error).toContain('Not found')
      expect(sim.state.store.head(foreign, 'notes/x.txt')).toBeNull()
      await client.close()
    })
  })
})
