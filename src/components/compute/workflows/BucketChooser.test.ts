import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as PagedList from '@/composables/usePagedList'
import * as Picker from '@/composables/usePicker'
import * as Features from '@/lib/features'
import * as Utils from '@/lib/utils'
import * as Workspaces from '@/lib/workspaces'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue } from '@/test/clientRender'

const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
const Input = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const NodeLabel = defineComponent({ props: { nodeId: String }, setup: (props) => () => h('span', `on ${props.nodeId}`) })

const searchBuckets = vi.fn()
// Buckets named `tables-*` are table buckets; their kind is read on the node that holds them.
const tableBuckets = { ensureBucket: vi.fn(), kindOf: (bucket: string) => (bucket.startsWith('tables-') ? 'table' : 'ordinary') }
// Workflows are off on n2 and not known on n4.
const loadFeatures = vi.fn()
const Chooser = compileClientComponent(new URL('./BucketChooser.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/IconTile.vue': moduleDefault(Empty),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/composables/usePagedList': PagedList,
  '@vueuse/core': { useDebounceFn: (fn: unknown) => fn },
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Input.vue': moduleDefault(Input),
  '@/components/ui/NodeLabel.vue': moduleDefault(NodeLabel),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/aruna/effectiveFeatures': { loadFeatures, featureInEffect: (_key: string, _group: string, node: string) => (node === 'n2' ? 'off' : node === 'n4' ? 'unknown' : 'on') },
  '@/lib/features': Features,
  '@/lib/utils': Utils,
  '@/composables/useAruna': { useAruna: () => ({ searchBuckets, sessionEpoch: ref(1), myGroups: ref([{ id: 'g1', name: 'Lab' }]) }) },
  '@/composables/usePicker': Picker,
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ isTarget: (node: string) => node !== 'device-1' }) },
  '@/composables/useTableBuckets': { useTableBuckets: () => tableBuckets },
  '@/lib/workspaces': Workspaces,
})

const hit = (bucket: string, node: string) => ({ bucket, node_id: node, group_id: 'g1' })

describe('the bucket chooser of workflows', () => {
  it('finds a bucket past the first thousand by asking the nodes for its name', async () => {
    searchBuckets.mockImplementation(async (query: string) => (query
      ? { hits: [hit('sample-1234', 'n2')], nodes_failed: 0, next_cursor: null }
      : { hits: Array.from({ length: 50 }, (_, index) => hit(`sample-${index}`, 'n2')), nodes_failed: 0, next_cursor: 'c50' }))
    const chosen: unknown[] = []
    const { root } = await mountApp(defineComponent(() => () => h(Chooser, { groupId: 'g1', onChoose: (value: unknown) => chosen.push(value) })))
    await flush()
    expect(content(root)).toContain('Buckets, part 1')

    await typeValue(element(root, (node) => node.tag === 'input'), 'sample-1234')
    await flush()
    expect(searchBuckets).toHaveBeenLastCalledWith('sample-1234', expect.objectContaining({ groupId: 'g1', cursor: undefined }))
    await click(element(root, (node) => node.props['data-bucket-choice'] !== undefined && content(node).includes('sample-1234')))
    expect(chosen).toEqual([{ bucket: 'sample-1234', nodeId: 'n2', groupId: 'g1' }])
  })

  it('keeps two buckets of one name on different nodes apart through the choice', async () => {
    searchBuckets.mockResolvedValue({ hits: [hit('raw', 'n2'), hit('raw', 'n3')], nodes_failed: 0, next_cursor: null })
    const chosen: Array<{ nodeId: string }> = []
    const { root } = await mountApp(defineComponent(() => () => h(Chooser, { onChoose: (value: { nodeId: string }) => chosen.push(value) })))
    await flush()

    const rows = nodes(root).filter((node) => node.props['data-bucket-choice'] !== undefined && content(node).includes('raw'))
    expect(rows.map(content)).toEqual([expect.stringContaining('on n2'), expect.stringContaining('on n3')])
    await click(rows[1]!)
    expect(chosen).toEqual([{ bucket: 'raw', nodeId: 'n3', groupId: 'g1' }])
  })

  it('leaves out buckets on a node where the feature is off and says so', async () => {
    searchBuckets.mockResolvedValue({ hits: [hit('raw', 'n2'), hit('results', 'n3'), hit('other', 'n4')], nodes_failed: 0, next_cursor: null })
    const { root } = await mountApp(defineComponent(() => () => h(Chooser, { groupId: 'g1', feature: 'workflows' })))
    await flush()
    const rows = nodes(root).filter((node) => node.props['data-bucket-choice'] !== undefined).map(content)
    expect(rows).toEqual([expect.stringContaining('results'), expect.stringContaining('other')])
    expect(content(root)).toContain('1 bucket is left out: Workflows are off on its node.')
    expect(loadFeatures).toHaveBeenCalledWith('g1', 'n2')
  })

  it('lists the buckets of this computer through its own node and leaves table buckets out', async () => {
    const device = { baseUrl: 'http://127.0.0.1:7100/api/v1', token: 'device' }
    searchBuckets.mockResolvedValue({ hits: [hit('desk', 'device-1'), hit('tables-desk', 'device-1'), hit('raw', 'n2')], nodes_failed: 0, next_cursor: null })
    const { root } = await mountApp(defineComponent(() => () => h(Chooser, { groupId: 'g1', client: device, nodeId: 'device-1', ordinary: true })))
    await flush()

    expect(searchBuckets).toHaveBeenLastCalledWith('', expect.objectContaining({ groupId: 'g1', client: device }))
    const rows = nodes(root).filter((node) => node.props['data-bucket-choice'] !== undefined)
    expect(rows.map(content)).toEqual([expect.stringContaining('desk')])
    expect(tableBuckets.ensureBucket).toHaveBeenCalledWith('tables-desk', 'g1', 'device-1')
  })

  it('keeps a realm list without a client to the realm nodes, never this computer', async () => {
    searchBuckets.mockResolvedValue({ hits: [hit('desk', 'device-1'), hit('raw', 'n2'), hit('tables-raw', 'n2')], nodes_failed: 0, next_cursor: null })
    const { root } = await mountApp(defineComponent(() => () => h(Chooser, { groupId: 'g1', ordinary: true })))
    await flush()

    expect(searchBuckets).toHaveBeenLastCalledWith('', expect.objectContaining({ client: undefined }))
    const rows = nodes(root).filter((node) => node.props['data-bucket-choice'] !== undefined)
    expect(rows.map(content)).toEqual([expect.stringContaining('raw')])
  })
})
