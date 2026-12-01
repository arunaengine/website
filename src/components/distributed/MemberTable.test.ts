import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Distribution from '@/lib/distribution'
import * as StateBadge from '@/lib/stateBadge'

const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Table = compileClientComponent(new URL('./MemberTable.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Plain('b')),
  '@/components/ui/NodeLabel.vue': moduleDefault(defineComponent({ props: { nodeId: String }, setup: (props) => () => h('span', props.nodeId) })),
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ nodeById: () => null }) },
  '@/lib/distribution': Distribution,
  '@/lib/stateBadge': StateBadge,
})

const member = (memberId: string, nodeId: string, state: Distribution.MemberState): Distribution.DistributedMember => ({ memberId, nodeId, state, strategy: 'copy', coverage: 'all' })
const range = (id: string, coordinator: [string, string], replica: [string, string]): Distribution.DistributedRange => ({
  id, lower: '', upper: '', epoch: 1, coordinator: coordinator[1], coordinatorId: coordinator[0], replicas: [replica[1]], replicaIds: [replica[0]],
})

describe('the members of a distributed bucket', () => {
  it('shows two members on one node as two rows, each with its own ranges', async () => {
    // n1 left as m1 and joined again as m2; only m2 writes and keeps a copy.
    const bucket: Distribution.DistributedBucket = {
      name: 'spire',
      preset: 'sharding-replicas',
      members: [member('m1', 'n1', 'leaving'), member('m2', 'n1', 'ready'), member('m3', 'n2', 'ready')],
      ranges: [range('r1', ['m2', 'n1'], ['m3', 'n2']), range('r2', ['m3', 'n2'], ['m2', 'n1'])],
    }
    const { root, app } = await mountApp(Table, { props: { bucket } })
    const rows = nodes(root).filter((node) => node.props['data-member-row'] !== undefined)
    const cells = rows.map((row) => nodes(row).filter((node) => node.tag === 'td').map((cell) => content(cell).trim()))

    expect(cells.map((row) => [row[0], row[5], row[6]])).toEqual([
      ['n1', '0 ranges', '0 ranges'],
      ['n1', '1 range', '1 range'],
      ['n2', '1 range', '1 range'],
    ])
    app.unmount()
  })
})
