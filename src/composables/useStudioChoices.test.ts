import { effectScope, nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { Automation } from '@/lib/api/automations'
import type { WorkflowSummary } from '@/lib/api/workflows'
import { copySources, useStudioChoices } from './useStudioChoices'

const searchBuckets = vi.fn()
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ searchBuckets, sessionEpoch: ref(1), nodeInfo: ref({ node: { peer_id: 'n1' } }) }) }))
vi.mock('@/composables/useRealm', () => ({ useRealm: () => ({ realmId: ref('realm') }) }))
vi.mock('@/composables/aruna/state', () => ({ nodeClientReady: () => new Promise(() => undefined) }))
vi.mock('@/components/compute/starts/hosted', () => ({ useHostedWorkflows: () => ({ items: ref([]), loaded: ref(true), failed: ref([]) }) }))

const workflow = (workflow_id: string, latest_version: string | null, automation_id: string | null = null) =>
  ({ workflow_id, name: workflow_id, latest_version, automation_id }) as WorkflowSummary
const automation = (automation_id: string, workflow_id: string | null, host_node = 'n3') =>
  ({ automation_id, name: automation_id, workflow_id, host_node }) as Automation

describe('the sources of a copy', () => {
  it('offers a workflow with triggers and steps but no tools of its own', () => {
    const list = [workflow('tools', '2'), workflow('steps only', null, 'automation'), workflow('empty', null), workflow('own', '1')]
    expect(copySources(list, [], 'own').map((entry) => entry.id)).toEqual(['tools', 'steps only'])
  })

  it('offers each workflow once, an automation by itself with the node that holds it', () => {
    const list = [workflow('quality', '3', 'nightly'), workflow('counts', '1')]
    const automations = [automation('nightly', 'quality'), automation('counts start', 'counts'), automation('share', null)]
    expect(copySources(list, automations, null)).toEqual([
      { id: 'quality', name: 'quality', automation: false, node: null },
      { id: 'counts', name: 'counts', automation: false, node: null },
      { id: 'share', name: 'share', automation: true, node: 'n3' },
    ])
  })
})

describe('the buckets of the Studio', () => {
  const hit = (bucket: string, node_id: string) => ({ bucket, node_id, group_id: 'g1' })

  it('reads one page, finds a later name by asking the nodes and names the chosen node of a repeated name', async () => {
    searchBuckets.mockImplementation(async (query: string, options: { cursor?: string }) => {
      if (!query) return { hits: [hit('first', 'n1')], nodes_failed: 0, next_cursor: 'more' }
      return options.cursor ? { hits: [hit('raw', 'n3')], nodes_failed: 0, next_cursor: null } : { hits: [hit('raw-old', 'n1'), hit('raw', 'n2')], nodes_failed: 0, next_cursor: 'c2' }
    })
    const scope = effectScope()
    const choices = scope.run(() => useStudioChoices(ref('g1'), () => null))!
    await vi.waitFor(() => expect(choices.bucketState.value).toBe('ready'))
    expect(searchBuckets).toHaveBeenCalledTimes(1)
    expect(choices.bucketNames.value).toEqual(['first'])
    // Runs write on the node that keeps the workflow: the connected one until the address names another.
    expect([choices.host.value, choices.hostBuckets.value]).toEqual(['n1', ['first']])

    expect((await choices.find('raw')).map((entry) => entry.node_id)).toEqual(['n2', 'n3'])
    expect(choices.pathOf.value('raw', 'in/')).toBeNull()
    choices.remember({ bucket: 'raw', nodeId: 'n3', groupId: 'g1' })
    await nextTick()
    expect(choices.pathOf.value('raw', 'in/')).toBe('/realm/g/g1/data/n3/raw/in/**')
    // A form that was cancelled chose nothing, also after an earlier one chose another node.
    choices.settle(false)
    expect([choices.picked('raw'), choices.nodeOf('raw')]).toEqual([false, null])
    choices.remember({ bucket: 'raw', nodeId: 'n3', groupId: 'g1' })
    choices.settle(true)
    choices.remember({ bucket: 'raw', nodeId: 'n2', groupId: 'g1' })
    expect(choices.nodeOf('raw')).toBe('n2')
    choices.settle(false)
    expect([choices.picked('raw'), choices.picked('first'), choices.nodeOf('raw')]).toEqual([true, false, 'n3'])
    expect(choices.hostBuckets.value).toEqual(['first'])
    const there = scope.run(() => useStudioChoices(ref('g1'), () => 'n3'))!
    await vi.waitFor(() => expect(there.bucketState.value).toBe('ready'))
    expect(there.hostBuckets.value).toEqual([])
    scope.stop()
  })
})
