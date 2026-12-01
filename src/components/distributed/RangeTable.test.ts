import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as PagedList from '@/composables/usePagedList'
import * as Distribution from '@/lib/distribution'
import * as Utils from '@/lib/utils'

const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Pager = defineComponent({
  props: { page: Number, pageSize: Number, total: Number },
  emits: ['update:page'],
  setup: (props, { emit }) => () => h('nav', { 'data-pager': props.total }, [h('button', { 'data-pager-next': '', onClick: () => emit('update:page', (props.page ?? 1) + 1) })]),
})

const Table = compileClientComponent(new URL('./RangeTable.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Plain('b')),
  '@/components/ui/ListPager.vue': moduleDefault(Pager),
  '@/components/ui/NodeLabel.vue': moduleDefault(defineComponent({ props: { nodeId: String }, setup: (props) => () => h('span', props.nodeId) })),
  '@/composables/usePagedList': PagedList,
  '@/lib/distribution': Distribution,
  '@/lib/utils': Utils,
})

const ranges = (count: number): Distribution.DistributedRange[] => Array.from({ length: count }, (_, index) => ({
  id: `r-${String(index).padStart(3, '0')}`, lower: '', upper: '', coordinator: 'n1', epoch: 1, replicas: [],
}))
const rows = (root: HostNode) => nodes(root).filter((node) => node.props['data-range-row'] !== undefined)

describe('the key ranges of a distributed bucket', () => {
  it('pages more than ten ranges with the Data-style pager', async () => {
    const { root, app } = await mountApp(Table, { props: { ranges: ranges(23) } })
    expect(rows(root)).toHaveLength(10)
    expect(content(root)).not.toMatch(/Show all|Show fewer/)
    const pager = nodes(root).find((node) => node.props['data-pager'] === 23)!
    const next = nodes(pager).find((node) => node.props['data-pager-next'] !== undefined)!
    await (next.props.onClick as () => void)()
    await flush()
    await (next.props.onClick as () => void)()
    await flush()
    expect(rows(root).map((row) => content(nodes(row).find((node) => node.tag === 'td')!))).toEqual(['r-020', 'r-021', 'r-022'])
    app.unmount()
  })

  it('shows ten ranges or fewer without a pager', async () => {
    const { root, app } = await mountApp(Table, { props: { ranges: ranges(10) } })
    expect(rows(root)).toHaveLength(10)
    expect(nodes(root).some((node) => node.props['data-pager'] !== undefined)).toBe(false)
    app.unmount()
  })
})
