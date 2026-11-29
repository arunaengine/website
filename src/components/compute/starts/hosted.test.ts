import { effectScope, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api/client'

const listAutomations = vi.fn()
const changeAutomation = vi.fn()
const deleteAutomation = vi.fn()

vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async (nodeId: string | null) => ({ baseUrl: nodeId ?? 'here' }) }))
vi.mock('./nodes', async (original) => ({
  ...(await original<typeof import('./nodes')>()),
  useHostNodes: () => ref([{ nodeId: null, name: 'Giessen main' }, { nodeId: 'n3', name: 'Frankfurt compute' }]),
}))
vi.mock('@/lib/api/automations', async (original) => ({
  ...(await original<typeof import('@/lib/api/automations')>()),
  listAutomations: (...args: unknown[]) => listAutomations(...args),
  changeAutomation: (...args: unknown[]) => changeAutomation(...args),
  deleteAutomation: (...args: unknown[]) => deleteAutomation(...args),
}))

const { useHostedWorkflows } = await import('./hosted')

const flow = (id: string, extra = {}) => ({ automation_id: id, name: id, host_node: 'n3', lifecycle: 'active', revision: 5, ...extra })
const settle = async () => {
  for (let turn = 0; turn < 5; turn++) await nextTick()
  await new Promise((done) => setTimeout(done, 0))
}

afterEach(() => vi.clearAllMocks())

describe('the workflows of a group that start by themselves', () => {
  it('lists those of every node, and names a node that did not answer', async () => {
    listAutomations.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => {
      if (client.baseUrl === 'here') throw new TypeError('Failed to fetch')
      return { items: [flow('A1'), flow('A2', { lifecycle: 'removed' })], next_cursor: null }
    })
    const scope = effectScope()
    const hosted = scope.run(() => useHostedWorkflows(ref('g')))!
    await settle()
    expect(hosted.items.value.map((item) => item.automation_id)).toEqual(['A1'])
    expect(hosted.failed.value.map((node) => node.name)).toEqual(['Giessen main'])
    scope.stop()
  })

  it('pauses on its host with the revision it read and keeps the record the node answered', async () => {
    listAutomations.mockResolvedValue({ items: [flow('A1')], next_cursor: null })
    changeAutomation.mockResolvedValue(flow('A1', { lifecycle: 'paused', revision: 6 }))
    const scope = effectScope()
    const hosted = scope.run(() => useHostedWorkflows(ref('g')))!
    await settle()
    const result = await hosted.change(hosted.items.value[0]!, 'pause')
    expect(changeAutomation).toHaveBeenCalledWith('A1', 'pause', 5, { baseUrl: 'n3' })
    expect(result.ok).toBe(true)
    expect(hosted.items.value[0]).toMatchObject({ lifecycle: 'paused', revision: 6 })
    scope.stop()
  })

  it('says why a delete was refused and keeps the workflow', async () => {
    listAutomations.mockResolvedValue({ items: [flow('A1')], next_cursor: null })
    deleteAutomation.mockRejectedValue(new ApiError(409, 'x', undefined, { error: 'cannot delete automation while active firings exist' }))
    const scope = effectScope()
    const hosted = scope.run(() => useHostedWorkflows(ref('g')))!
    await settle()
    expect(await hosted.change(hosted.items.value[0]!, 'delete')).toEqual({ ok: false, text: 'Runs of this workflow still go on. Cancel them or let them end, then delete it.' })
    await settle()
    expect(hosted.items.value).toHaveLength(1)
    expect(deleteAutomation).toHaveBeenCalledTimes(1)
    scope.stop()
  })
})
