import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Picker from '@/composables/usePicker'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, typeValue } from '@/test/clientRender'

const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
const Input = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('input', { value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const doc = (index: number) => ({ document_id: `d${index}`, graph_iri: `urn:d${index}`, document_path: `datasets/d${index}` })
const listMetadataPage = vi.fn(async (query: { offset: number }) => ({ documents: query.offset === 0 ? Array.from({ length: 25 }, (_, index) => doc(index)) : [doc(25)] }))
const searchMetadata = vi.fn(async (_q: string, options: { cursor?: string }) => ({
  hits: [options.cursor ? { document_id: 'd9001', graph_iri: 'urn:d9001', document_path: 'datasets/rare-late', title: 'Rare late' } : { document_id: 'd5', graph_iri: 'urn:d5', document_path: 'datasets/rare', title: 'Rare' }],
  nodes_queried: 2,
  nodes_failed: 0,
  next_cursor: options.cursor ? null : 'c2',
}))

const Dialog = compileClientComponent(new URL('./SubcratePickerDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  ...Object.fromEntries(['Dialog', 'DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription', 'DialogFooter', 'DialogClose', 'Notice'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Slotted('div'))])),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Input.vue': moduleDefault(Input),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/useAruna': { useAruna: () => ({ metadataItems: ref([]), toMetadataDoc: (item: { document_path: string }) => ({ title: item.document_path }), getMetadataItem: vi.fn(), searchMetadata }) },
  '@/composables/aruna/catalog': { listMetadataPage },
  '@/composables/usePicker': Picker,
  '@vueuse/core': { useDebounceFn: (fn: unknown) => fn },
  '@/lib/graphIri': { graphIriFor: (id: string) => `urn:${id}` },
  '@/lib/utils': { errorMessage: String },
})

describe('the dataset link picker', () => {
  it('pages the catalog by offset and a search by cursor, and links choices of several pages', async () => {
    const chosen: unknown[] = []
    const { root } = await mountApp(defineComponent(() => () => h(Dialog, { open: true, onSelect: (items: unknown) => chosen.push(items) })))
    await flush()
    await click(button(root, 'datasets/d3'))
    await click(button(root, 'Next'))
    await flush()
    expect(listMetadataPage).toHaveBeenLastCalledWith({ limit: 25, offset: 25 }, undefined, expect.anything())
    expect(content(root)).toContain('datasets/d25')

    await typeValue(element(root, (node) => node.tag === 'input'), 'rare')
    await flush()
    await click(button(root, 'Next'))
    await flush()
    expect(searchMetadata).toHaveBeenLastCalledWith('rare', expect.objectContaining({ cursor: 'c2' }))
    await click(button(root, 'Rare late'))
    expect(content(root)).toContain('2 chosen')
  })
})
