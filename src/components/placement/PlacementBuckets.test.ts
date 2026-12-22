import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as PagedList from '@/composables/usePagedList'
import * as Picker from '@/composables/usePicker'
import * as Distribution from '@/lib/distribution'
import * as Workspaces from '@/lib/workspaces'
import { click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Utils from '@/lib/utils'

const Slotted = (tag = 'div') => moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) }))
const push = vi.fn()
const searchBuckets = vi.fn()
const getBucketPlacement = vi.fn()

const Buckets = compileClientComponent(new URL('./PlacementBuckets.vue', import.meta.url), {
  vue: VueRuntime,
  '@/lib/utils': Utils,
  'vue-router': { useRouter: () => ({ push }) },
  '@vueuse/core': { useDebounceFn: (fn: unknown) => fn },
  '@/components/placement/BucketPolicyDialog.vue': moduleDefault(defineComponent({ props: { bucket: String }, setup: (props) => () => h('dialog', `Policies of ${props.bucket}`) })),
  ...Object.fromEntries(['EmptyState', 'Input', 'ListPager', 'Notice', 'SectionHeading', 'Spinner'].map((name) => [`@/components/ui/${name}.vue`, Slotted()])),
  '@/components/ui/Button.vue': Slotted('button'),
  '@/composables/useAruna': { useAruna: () => ({ searchBuckets, sessionEpoch: ref(1), myGroups: ref([{ id: 'g1', name: 'Lab' }]), discoverableGroups: ref([]) }) },
  '@/composables/usePagedList': PagedList,
  '@/composables/usePicker': Picker,
  '@/composables/usePlacementPolicies': { usePlacementPolicies: () => ({ getBucketPlacement, policyName: (policy: { name: string }) => policy.name }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ isTarget: () => true, isLocalNode: (id: string) => id === 'n1', displayName: (id: string) => id }) },
  '@/lib/distribution': Distribution,
  '@/lib/workspaces': Workspaces,
})
const hit = (bucket: string, node: string, set?: string) => ({ bucket, node_id: node, group_id: 'g1', set_id: set ?? null, arn: '', created_at: '' })

describe('the buckets of data placement', () => {
  it('names each policy, keeps a failed read unknown and opens the choice or the settings', async () => {
    searchBuckets.mockResolvedValue({ hits: [hit('raw', 'n1'), hit('open', 'n2'), hit('down', 'n3'), hit('wide', 'n1', 's1'), hit('wide', 'n2', 's1')], nodes_failed: 0, next_cursor: null })
    getBucketPlacement.mockImplementation(async (bucket: string) => {
      if (bucket === 'down') throw new Error('no answer')
      return { policies: bucket === 'raw' ? [{ policy_id: 'p', digest: 'd', name: 'Keep in Hesse' }] : [] }
    })
    const { root } = await mountApp(Buckets, { props: { ready: true } })
    await flush()
    await flush()
    const rows = nodes(root).filter((node) => node.props['data-bucket-policy'] !== undefined)
    expect(rows).toHaveLength(4)
    expect(content(rows[0]!)).toContain('Policy: Keep in Hesse')
    expect(content(rows[1]!)).toContain('Policy: None')
    expect(content(root)).not.toContain('No policies on this page')
    expect(content(rows[2]!)).toContain('Not reported')
    expect(getBucketPlacement).toHaveBeenCalledWith('raw', null)
    expect(getBucketPlacement).toHaveBeenCalledWith('open', 'n2')

    await click(rows[0]!)
    expect(content(root)).toContain('Policies of raw')
    await click(rows[3]!)
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ name: 'bucket-storage', params: { bucketId: 'wide' } }))
  })

  it('says once that no bucket of the page has a policy, and only when every node answered', async () => {
    searchBuckets.mockResolvedValue({ hits: [hit('raw', 'n1'), hit('open', 'n2')], nodes_failed: 0, next_cursor: null })
    getBucketPlacement.mockResolvedValue({ policies: [] })
    const { root } = await mountApp(Buckets, { props: { ready: true } })
    await flush()
    await flush()
    expect(content(root)).toContain('No policies on this page')
    expect(content(root)).not.toContain('Policy: None')

    getBucketPlacement.mockImplementation(async (bucket: string) => { if (bucket === 'open') throw new Error('no answer'); return { policies: [] } })
    const partial = await mountApp(Buckets, { props: { ready: true } })
    await flush()
    await flush()
    expect(content(partial.root)).not.toContain('No policies on this page')
    expect(content(partial.root)).toContain('Policy: Not reported')
  })
})
