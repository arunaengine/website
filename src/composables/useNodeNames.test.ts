import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  request: vi.fn(async () => ({})),
  apiRequest: vi.fn(async () => ({})),
  loadInfo: vi.fn(async () => undefined),
  realmInfo: { value: { nodes: [{ node_id: 'dev1', display_name: 'Old' }, { node_id: 'n1', display_name: 'Giessen' }] } },
}))
vi.mock('@/composables/aruna/state', () => ({ request: mocks.request, authToken: { value: 'token' } }))
vi.mock('@/lib/api', () => ({ apiRequest: mocks.apiRequest }))
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ loadInfo: mocks.loadInfo, realmInfo: mocks.realmInfo }) }))
const { useNodeNames } = await import('./useNodeNames')

describe('useNodeNames', () => {
  it('names a node through the realm route and a device through its owner route, then reads the realm again', async () => {
    const { renameNode, renameDevice } = useNodeNames()
    await renameNode('node 1', 'Giessen storage 1')
    await renameDevice('dev1', null)

    expect(mocks.request).toHaveBeenNthCalledWith(1, '/system/realm/nodes/node%201', { method: 'PATCH', body: '{"display_name":"Giessen storage 1"}' })
    expect(mocks.request).toHaveBeenNthCalledWith(2, '/access/users/me/devices/dev1', { method: 'PATCH', body: '{"display_name":null}' })
    expect(mocks.loadInfo).toHaveBeenCalledTimes(2)
  })

  it('names a device on another node and shows the name without the silent connected node', async () => {
    mocks.request.mockClear()
    mocks.loadInfo.mockClear()
    await useNodeNames().renameDevice('dev1', 'Lab laptop', 'https://mgmt.test/api/v1')
    expect(mocks.apiRequest).toHaveBeenCalledWith('/access/users/me/devices/dev1', { method: 'PATCH', body: '{"display_name":"Lab laptop"}' }, { baseUrl: 'https://mgmt.test/api/v1', token: 'token' })
    expect(mocks.realmInfo.value.nodes.map((node) => node.display_name)).toEqual(['Lab laptop', 'Giessen'])
    expect([mocks.request, mocks.loadInfo].map((call) => call.mock.calls.length)).toEqual([0, 0])
  })

  it('passes a refusal on and reads nothing then', async () => {
    mocks.request.mockRejectedValueOnce(new Error('forbidden'))
    mocks.loadInfo.mockClear()
    await expect(useNodeNames().renameNode('n1', 'x')).rejects.toThrow('forbidden')
    expect(mocks.loadInfo).not.toHaveBeenCalled()
  })
})
