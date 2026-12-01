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
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/Input.vue': moduleDefault(Field),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Select.vue': moduleDefault(Field),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/useAruna': { useAruna: () => ({ sessionEpoch: ref(1) }) },
  '@/composables/usePagedList': await import('@/composables/usePagedList'),
  // Lena writes in g1; in g2 she may only read.
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ groups: ref([{ group_id: 'g1', display_name: 'Plant genomics' }, { group_id: 'g2', display_name: 'Soil microbiome' }]), canWrite: (id: string) => id === 'g1' }) },
  '@/composables/useS3': { useS3: () => ({ referenceForNode: async () => null, putTextObject }) },
  '@/lib/formatCount': await import('@/lib/formatCount'),
  '@/lib/utils': await import('@/lib/utils'),
  '@/lib/workflows/sampleSheet': await import('@/lib/workflows/sampleSheet'),
  '@/lib/workflows/schemaForm': await import('@/lib/workflows/schemaForm'),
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

  it('opens with one neutral line for blank required cells and lists them by row once a cell is edited', async () => {
    const required = { ...SCHEMA, items: { ...SCHEMA.items, required: ['sample', 'fastq_1', 'condition'], properties: { ...SCHEMA.items.properties, condition: { type: 'string' } } } }
    const mounted = await mountApp(Sheet, { props: { open: true, field: { title: 'Samples', sheetSchema: required }, files: FILES, groupId: 'g1' } })
    await flush()
    const write = () => nodes(mounted.root).find((node) => node.tag === 'button' && content(node).includes('Write and use sheet'))!
    const errors = () => nodes(mounted.root).filter((node) => node.tag === 'aside')
    expect(content(nodes(mounted.root).find((node) => 'data-sheet-need' in node.props)!)).toBe('Fill in Condition for each row to write the sample sheet.')
    expect(errors()).toHaveLength(0)
    expect(write().props.disabled).toBe(true)
    // Mounted open, as the launch page mounts it, its first reset runs without an error.
    expect(mounted.errors).toEqual([])

    await set(byLabel(mounted.root, 'condition of row 1'), 'control')
    expect(nodes(mounted.root).some((node) => 'data-sheet-need' in node.props)).toBe(false)
    expect(errors()[0]?.props.lines).toEqual(['Row 2: condition is required.', 'Row 3: condition is required.'])
    expect(write().props.disabled).toBe(true)
    mounted.app.unmount()
  })

  it('lists the blanks by row once a required cell is left blank', async () => {
    const required = { ...SCHEMA, items: { ...SCHEMA.items, required: ['sample', 'fastq_1', 'condition'], properties: { ...SCHEMA.items.properties, condition: { type: 'string' } } } }
    const mounted = await mountApp(Sheet, { props: { open: true, field: { title: 'Samples', sheetSchema: required }, files: FILES, groupId: 'g1' } })
    await flush()
    ;(byLabel(mounted.root, 'condition of row 2').props.onBlur as () => void)()
    await flush()
    expect(nodes(mounted.root).filter((node) => node.tag === 'aside')[0]?.props.lines).toHaveLength(3)
    mounted.app.unmount()
  })

  it('shows a person who may only read the paired files as a preview, with nothing to edit or write', async () => {
    const required = { ...SCHEMA, items: { ...SCHEMA.items, required: ['sample', 'fastq_1', 'condition'], properties: { ...SCHEMA.items.properties, condition: { type: 'string' } } } }
    const mounted = await mountApp(Sheet, { props: { open: true, field: { title: 'Samples', sheetSchema: required }, files: FILES, groupId: 'g2' } })
    await flush()
    const text = content(mounted.root)

    expect(nodes(mounted.root).filter((node) => node.tag === 'input')).toHaveLength(0)
    expect(nodes(mounted.root).some((node) => 'data-fill-columns' in node.props || 'data-sheet-need' in node.props)).toBe(false)
    expect(nodes(mounted.root).filter((node) => node.tag === 'aside')).toHaveLength(0)
    expect(text).not.toContain('Write the sheet to')
    expect(text).not.toContain('Write and use sheet')
    expect(text).toContain('Close')
    expect(content(nodes(mounted.root).find((node) => 'data-sheet-read-only' in node.props)!)).toBe('You may read these files but not write a sample sheet in Soil microbiome.')
    expect(text).toContain('Not set')
    mounted.app.unmount()
  })

  it('writes each read with its exact version and names the holder the run does not read on', async () => {
    putTextObject.mockClear()
    const binds: unknown[][] = []
    const mounted = await mountApp(Sheet, { props: { open: true, field: { title: 'Samples', sheetSchema: SCHEMA }, files: FILES.slice(0, 2), groupId: 'g1', targetNode: 'node-3', onBind: (...args: unknown[]) => binds.push(args) } })
    await flush()
    const write = nodes(mounted.root).find((node) => node.tag === 'button' && content(node).includes('Write and use sheet'))!
    ;(write.props.onClick as () => void)()
    await flush()

    const [bucket, , text] = putTextObject.mock.calls[0] as unknown as [string, string, string]
    expect(bucket).toBe('raw')
    expect(text.split('\n')[1]).toBe('a,aruna://raw/a_R1.fastq.gz?version=v-a_R1.fastq.gz&node=node-1,aruna://raw/a_R2.fastq.gz?version=v-a_R2.fastq.gz&node=node-1,')
    expect(binds[0]?.[1]).toEqual(FILES.slice(0, 2))
    mounted.app.unmount()
  })
})
