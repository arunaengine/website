import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

const listPlacementPolicies = vi.fn()
vi.mock('@/lib/placementPolicies', async (original) => ({ ...(await original<object>()), listPlacementPolicies: (...args: unknown[]) => listPlacementPolicies(...args) }))
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ apiBaseUrl: ref('https://a.test/api/v1'), authToken: ref('t'), sessionEpoch: ref(1) }) }))
vi.mock('@/composables/aruna/state', () => ({ nodeClientReady: vi.fn() }))

const { usePlacementPolicies } = await import('./usePlacementPolicies')

const policy = (index: number) => ({ policy_id: `p${index}`, digest: `d${index}`, name: `Policy ${index}` })

describe('the policies a bucket or file can take', () => {
  it('reads every page for the group, so a policy past the fiftieth is offered', async () => {
    listPlacementPolicies
      .mockResolvedValueOnce({ policies: Array.from({ length: 50 }, (_, index) => policy(index + 1)), next_cursor: 'c50', complete: true })
      .mockResolvedValueOnce({ policies: [policy(51)], next_cursor: null, complete: true })

    const found = await usePlacementPolicies().listPoliciesForGroup('g1')

    expect(found.map((entry) => entry.policy_id)).toContain('p51')
    expect(listPlacementPolicies.mock.calls.map((call) => call[0])).toEqual([
      { limit: 50, groupId: 'g1', cursor: undefined },
      { limit: 50, groupId: 'g1', cursor: 'c50' },
    ])
  })
})
