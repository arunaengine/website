import * as VueRuntime from 'vue'
import { defineComponent, h, nextTick, reactive } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'

const PagerStub = defineComponent({
  props: { page: Number, pageSize: Number, total: Number },
  emits: ['update:page'],
  setup: (props, { emit }) => () =>
    h('nav', { 'data-total': String(props.total), onClick: () => emit('update:page', (props.page ?? 1) + 1) }, `page ${props.page}`),
})

const Grid = compileClientComponent(new URL('./ResultGrid.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/ListPager.vue': moduleDefault(PagerStub),
})

const COLUMNS = [
  { name: 'id', data_type: 'Int64' },
  { name: 'meta', data_type: 'Struct' },
]

const rowsOf = (count: number) => Array.from({ length: count }, (_, index) => ({ id: index + 1, meta: { tag: `t${index + 1}` } }))
const cells = (root: HostNode) => nodes(root).filter((node) => node.tag === 'td').map((node) => content(node))

async function render(rows: Record<string, unknown>[]) {
  const props = reactive({ columns: COLUMNS, rows, label: 'Query rows' })
  const host = defineComponent(() => () => h(Grid, props))
  const { root } = await mountApp(host)
  return { root, props }
}

describe('query result grid', () => {
  it('names each column with its type and shows null and nested values plainly', async () => {
    const { root } = await render([{ id: null, meta: { tag: 'a', depth: [1, 2] } }])

    expect(content(element(root, (node) => node.tag === 'thead'))).toBe('idInt64metaStruct')
    expect(cells(root)).toEqual(['null', '{"tag":"a","depth":[1,2]}'])
    expect(element(root, (node) => node.tag === 'table').props['aria-label']).toBe('Query rows')
  })

  it('shows at most ten rows and pages only past ten', async () => {
    const few = await render(rowsOf(10))
    expect(nodes(few.root).some((node) => node.tag === 'nav')).toBe(false)

    const { root } = await render(rowsOf(12))
    expect(element(root, (node) => node.tag === 'nav').props['data-total']).toBe('12')
    expect(cells(root).filter((_, index) => index % 2 === 0)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'])
    ;(element(root, (node) => node.tag === 'nav').props.onClick as () => void)()
    await flush()
    expect(cells(root).filter((_, index) => index % 2 === 0)).toEqual(['11', '12'])
  })

  it('goes back to the first page for new rows', async () => {
    const { root, props } = await render(rowsOf(12))
    ;(element(root, (node) => node.tag === 'nav').props.onClick as () => void)()
    await flush()
    props.rows = rowsOf(15)
    await nextTick()
    await flush()
    expect(content(element(root, (node) => node.tag === 'nav'))).toBe('page 1')
  })
})
