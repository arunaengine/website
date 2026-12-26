import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Distribution from '@/lib/distribution'
import { button, click, compileClientComponent, content, moduleDefault, mountApp } from '@/test/clientRender'

const retryDistributedAdmission = vi.fn(async () => ({ set_id: 's1', active: true, members: [] }))
const Empty = defineComponent(() => () => null)
const Slotted = (tag: string) => defineComponent({ props: { title: String }, setup: (props, { attrs, slots }) => () => h(tag, attrs, [props.title, slots.default?.()]) })
const shared = {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
}
const AdmissionRetry = compileClientComponent(new URL('../distributed/AdmissionRetry.vue', import.meta.url), {
  ...shared,
  '@/composables/useAruna': { useAruna: () => ({ retryDistributedAdmission }) },
  '@/lib/api': { apiErrorMessage: String },
})
const Tab = compileClientComponent(new URL('./BucketNodesTab.vue', import.meta.url), {
  ...shared,
  ...Object.fromEntries(['BucketActions', 'DegradedNotice', 'DeletionNotice', 'TransferStatus', 'MemberTable', 'RangeTable', 'RowList'].map((name) => [`@/components/distributed/${name}.vue`, moduleDefault(Empty)])),
  '@/components/distributed/AdmissionRetry.vue': moduleDefault(AdmissionRetry),
  '@/components/ui/RefreshButton.vue': moduleDefault(Empty),
  '@/components/ui/SectionHeading.vue': moduleDefault(Empty),
  '@/components/ui/StatCard.vue': moduleDefault(Empty),
  '@/lib/distribution': Distribution,
})

const bucket = (admitted: boolean, member = true): Distribution.DistributedBucket => ({
  name: 'bakrep',
  preset: 'mirror',
  members: [{ memberId: 'm1', nodeId: 'n1', state: 'ready', strategy: 'copy', coverage: 'all', admitted: true }, { memberId: 'm2', nodeId: 'n2', state: 'ready', strategy: 'copy', coverage: 'all', admitted: member }],
  ranges: [{ id: 'r1', lower: '', upper: '', coordinator: 'n1', epoch: 1, replicas: ['n2'], filling: [{ memberId: 'm2', admitted }] }],
  live: { setId: 's1', groupId: 'g1', pending: false, serving: true, conflicted: false, changesUnavailable: false, recommendedGrant: '', transfers: [], deletion: null, publicationsClosed: false },
})

async function render(data: Distribution.DistributedBucket, admin = true) {
  const { root } = await mountApp(defineComponent(() => () => h(Tab, { bucket: ref(data).value, admin })))
  return root
}

describe('the nodes of a bucket', () => {
  it('offers the admission again for a new copy its node has not admitted', async () => {
    const root = await render(bucket(false))
    expect(content(root)).toContain('Some new copies are not admitted')
    await click(button(root, 'Retry admission'))
    expect(retryDistributedAdmission).toHaveBeenCalledWith('g1', 's1')

    expect(content(await render(bucket(false), false))).not.toContain('Retry admission')
    expect(content(await render(bucket(true)))).not.toContain('Retry admission')
    expect(content(await render(bucket(true, false)))).toContain('Some members are not admitted')
  })
})
