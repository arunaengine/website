import { defineComponent, h, reactive, ref } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as FormatCount from '@/lib/formatCount'
import * as Utils from '@/lib/utils'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Pager = defineComponent({ props: { total: Number }, setup: (props) => () => h('nav', { 'data-pager': props.total }) })

const inspectObject = vi.fn()
const sessionEpoch = ref(1)
// The same guard the component uses: true while nothing newer was asked and the scope stays.
function guard(scope: () => string) {
  let generation = 0
  return () => {
    const asked = ++generation
    const key = scope()
    return () => asked === generation && key === scope()
  }
}
const Inspect = compileClientComponent(new URL('./FileInspect.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/DetailList.vue': moduleDefault(Slotted('dl')),
  '@/components/ui/ListPager.vue': moduleDefault(Pager),
  '@/components/ui/RefusalNote.vue': moduleDefault(Slotted('p')),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent(() => () => h('i', 'reading'))),
  '@/components/tables/ResultGrid.vue': moduleDefault(Slotted('table')),
  '@/components/tables/SqlQueryDialog.vue': moduleDefault(Slotted('aside')),
  '@/composables/aruna/state': { nodeClientReady: async (nodeId: string) => ({ baseUrl: `https://${nodeId}/api/v1` }), sessionEpoch },
  '@/composables/useTableExplorer': { guard },
  '@/lib/api/client': { failureText: (error: Error) => error.message },
  '@/lib/api/tables': { inspectObject },
  '@/lib/formatCount': FormatCount,
  '@/lib/utils': Utils,
})

const report = (columns: number) => ({
  format: 'parquet', compression: 'none', row_count: 3, row_groups: [], rows: [],
  columns: Array.from({ length: columns }, (_, index) => ({ name: `c${index + 1}`, data_type: 'Int64', nullable: false })),
})

async function mount() {
  const props = reactive({ active: true, bucket: 'raw', objectKey: 'a.parquet', nodeId: 'node-2', groupId: 'g1', versionId: 'v1' })
  const { root } = await mountApp(defineComponent(() => () => h(Inspect, { ...props })))
  await flush()
  return { root, props }
}

describe('file inspection', () => {
  beforeEach(() => inspectObject.mockReset())

  it('reads the exact version on the node that holds it and pages more than 10 columns', async () => {
    inspectObject.mockResolvedValueOnce(report(12))
    const { root } = await mount()
    await flush()

    expect(inspectObject).toHaveBeenCalledWith('raw', { key: 'a.parquet', versionId: 'v1', rows: 100 }, { baseUrl: 'https://node-2/api/v1' })
    expect(nodes(root).filter((node) => node.tag === 'td' && /^c\d+$/.test(content(node)))).toHaveLength(10)
    expect(nodes(root).some((node) => node.props['data-pager'] === 12)).toBe(true)
  })

  it('drops the answer of a tab that closed and shows no other file\'s answer', async () => {
    let answer: (value: unknown) => void = () => {}
    inspectObject.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { root, props } = await mount()

    props.active = false
    await flush()
    answer(report(2))
    await flush()
    expect(content(root)).not.toContain('c1')

    inspectObject.mockResolvedValueOnce(report(1))
    props.objectKey = 'b.parquet'
    props.active = true
    await flush()
    await flush()
    expect(inspectObject).toHaveBeenLastCalledWith('raw', { key: 'b.parquet', versionId: 'v1', rows: 100 }, { baseUrl: 'https://node-2/api/v1' })
    expect(content(root)).toContain('c1')
  })

  it('says a CSV file is not counted instead of naming a total', async () => {
    inspectObject.mockResolvedValueOnce({ ...report(1), format: 'csv', row_count: null })
    const { root } = await mount()
    await flush()

    const facts = nodes(root).find((node) => node.tag === 'dl')!.props.items as Array<{ label: string; value: string }>
    expect(facts).toContainEqual({ label: 'Rows', value: 'Not counted for this format; rows are read 100 at a time' })
  })

  it('pages the rows of the file by offset, keeping the version shown', async () => {
    const rows = (from: number, count: number) => Array.from({ length: count }, (_, index) => ({ c1: from + index }))
    inspectObject.mockResolvedValueOnce({ ...report(1), row_count: 150, rows: rows(0, 100) })
    const { root } = await mount()
    await flush()
    const press = async (text: string) => {
      ;(nodes(root).find((node) => node.tag === 'button' && content(node).includes(text))!.props.onClick as () => void)()
      for (let tick = 0; tick < 4; tick++) await flush()
    }
    expect(content(root)).toContain('First rows')

    inspectObject.mockResolvedValueOnce({ ...report(1), row_count: 150, rows: rows(100, 50) })
    await press('Later rows')
    expect(inspectObject).toHaveBeenLastCalledWith('raw', { key: 'a.parquet', versionId: 'v1', offset: 100, rows: 100 }, { baseUrl: 'https://node-2/api/v1' })
    expect(content(root)).toContain('Rows 101 to 150')
    expect(nodes(root).some((node) => node.tag === 'button' && content(node).includes('Later rows'))).toBe(false)

    inspectObject.mockResolvedValueOnce({ ...report(1), row_count: 150, rows: rows(0, 100) })
    await press('Earlier rows')
    expect(inspectObject).toHaveBeenLastCalledWith('raw', { key: 'a.parquet', versionId: 'v1', offset: 0, rows: 100 }, { baseUrl: 'https://node-2/api/v1' })
    expect(content(root)).toContain('First rows')
  })
})
