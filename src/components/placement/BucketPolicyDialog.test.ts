import { defineComponent, h } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as PagedList from '@/composables/usePagedList'
import * as PlacementPolicies from '@/lib/placementPolicies'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, type HostNode } from '@/test/clientRender'
import * as Utils from '@/lib/utils'

const Slotted = (tag = 'div') => moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) }))
const Message = moduleDefault(defineComponent({ props: { message: String }, setup: (props) => () => h('p', props.message) }))

const getBucketPlacement = vi.fn()
const putBucketPlacement = vi.fn()
const listPoliciesForGroup = vi.fn()

const Dialog = compileClientComponent(new URL('./BucketPolicyDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/lib/utils': Utils,
  'vue-router': { RouterLink: (Slotted('a') as { default: object }).default },
  ...Object.fromEntries(['Dialog', 'DialogContent', 'DialogDescription', 'DialogFooter', 'DialogHeader', 'DialogTitle', 'EmptyState', 'ListPager', 'Notice', 'Skeleton'].map((name) => [`@/components/ui/${name}.vue`, Slotted()])),
  '@/components/ui/Button.vue': Slotted('button'),
  '@/components/ui/ErrorPanel.vue': Message,
  '@/components/ui/RefusalNote.vue': Message,
  '@/composables/usePagedList': PagedList,
  '@/composables/usePlacementPolicies': { usePlacementPolicies: () => ({ getBucketPlacement, putBucketPlacement, listPoliciesForGroup, policyName: (ref: { policy_id: string }) => ref.policy_id }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => id, isLocalNode: (id: string) => id === 'n1' }) },
  '@/lib/placementPolicies': PlacementPolicies,
})

const [A, B] = ['a'.repeat(64), 'b'.repeat(64)]
const policy = (policy_id: string, digest: string, name: string) => ({ policy_id, digest, name, owner_group_id: null, allowed: [{ node_id: 'n2', labels: [] }] })

async function mounted() {
  const saved: unknown[] = []
  const { root } = await mountApp(Dialog, { props: { bucket: 'raw', nodeId: 'n2', groupId: 'g1', groupName: 'Lab', onSaved: (policies: unknown) => saved.push(policies) } })
  await flush()
  return { root, saved }
}
const choice = (root: HostNode, name: string) => element(root, (node) => node.props['aria-pressed'] !== undefined && content(node).includes(name))

describe('the policies of one bucket', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    getBucketPlacement.mockResolvedValue({ bucket: 'raw', generation: 4, policies: [{ policy_id: 'hidden', digest: A }] })
    listPoliciesForGroup.mockResolvedValue([policy('hesse', B, 'Keep in Hesse')])
  })

  it('adds a policy on the node of the bucket and keeps one this node does not list', async () => {
    putBucketPlacement.mockImplementation(async (_bucket: string, body: { policies: unknown[] }) => ({ bucket: 'raw', generation: 5, policies: body.policies }))
    const { root, saved } = await mounted()
    expect(choice(root, 'hidden').props['aria-pressed']).toBe(true)
    expect(button(root, 'Save').props.disabled).toBe(true)

    await click(choice(root, 'Keep in Hesse'))
    await click(button(root, 'Save'))
    const policies = [{ policy_id: 'hidden', digest: A }, { policy_id: 'hesse', digest: B }]
    expect(putBucketPlacement).toHaveBeenCalledWith('raw', { policies, expected_generation: 4 }, 'n2')
    expect(saved).toEqual([policies])
  })

  it('shows a refused save and reports nothing as saved', async () => {
    putBucketPlacement.mockRejectedValue(new Error('Somebody else changed it'))
    const { root, saved } = await mounted()
    await click(choice(root, 'hidden'))
    await click(button(root, 'Save'))
    await flush()
    expect(content(root)).toContain('Somebody else changed it')
    expect(saved).toEqual([])
  })

  it('offers no choice while the policies of the bucket are not known', async () => {
    getBucketPlacement.mockRejectedValue(new Error('The node did not answer'))
    const { root } = await mounted()
    expect(content(root)).toContain('The node did not answer')
    expect(content(root)).not.toContain('Keep in Hesse')
    expect(button(root, 'Save').props.disabled).toBe(true)
  })
})
