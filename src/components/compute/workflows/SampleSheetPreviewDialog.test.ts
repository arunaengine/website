import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())),
})
const Empty = defineComponent(() => () => null)
const Field = defineComponent({
  props: { modelValue: String },
  setup: (props, { attrs }) => () => h('input', { ...attrs, value: props.modelValue }),
})
const Dialog = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('section', [slots.header?.(), slots.default?.(), slots.footer?.()]) : null),
})
const putTextObject = vi.fn(async () => ({ versionId: 'v-sheet' }))

const Sheet = compileClientComponent(new URL('./SampleSheetPreviewDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/DetailDialog.vue': moduleDefault(Dialog),
  '@/components/ui/Input.vue': moduleDefault(Field),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Select.vue': moduleDefault(Field),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/useAruna': { useAruna: () => ({ sessionEpoch: ref(1) }) },
  '@/composables/usePagedList': await import('@/composables/usePagedList'),
  '@/composables/useS3': { useS3: () => ({ referenceForNode: async () => null, putTextObject }) },
  '@/lib/formatCount': await import('@/lib/formatCount'),
  '@/lib/utils': await import('@/lib/utils'),
  '@/lib/workflows/sampleSheet': await import('@/lib/workflows/sampleSheet'),
})

const SCHEMA = { type: 'array', items: { type: 'object', required: ['sample', 'fastq_1'], properties: { sample: { type: 'string' }, fastq_1: { type: 'string', format: 'file-path' }, fastq_2: { type: 'string', format: 'file-path' }, condition: { type: 'string', enum: ['control', 'drought'] } } } }
const read = (key: string) => ({ bucket: 'raw', key, version_id: `v-${key}`, source_node_id: 'node-1' })
const FILES = ['a_R1.fastq.gz', 'a_R2.fastq.gz', 'b_R1.fastq.gz', 'b_R2.fastq.gz', 'c_R1.fastq.gz'].map(read)
const byLabel = (root: HostNode, label: string) => nodes(root).find((node) => node.tag === 'input' && node.props['aria-label'] === label)!
const set = async (node: HostNode, value: string) => {
  ;(node.props['onUpdate:modelValue'] as (value: string) => void)(value)
  await flush()
}

describe('the sample sheet review', () => {
  it('fills one column for every row without a value and keeps the rows that have one', async () => {
    const mounted = await mountApp(Sheet, { props: { open: true, field: { title: 'Samples', sheetSchema: SCHEMA }, files: FILES, groupId: 'g1' } })
    await flush()
    await set(byLabel(mounted.root, 'condition of row 2'), 'control')
    await set(byLabel(mounted.root, 'condition for every row without one'), 'drought')
    const fill = nodes(mounted.root).find((node) => node.tag === 'button' && content(node) === 'Fill')!
    ;(fill.props.onClick as () => void)()
    await flush()

    expect(['condition of row 1', 'condition of row 2', 'condition of row 3'].map((label) => byLabel(mounted.root, label).props.value)).toEqual(['drought', 'control', 'drought'])
    mounted.app.unmount()
  })
})
