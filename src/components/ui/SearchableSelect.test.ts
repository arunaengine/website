import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import * as Picker from '@/composables/usePicker'
import { button, click, compileClientComponent, element, flush, moduleDefault, mountApp, typeValue } from '@/test/clientRender'

const Input = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
// The menu as the values it offers.
const shown: string[][] = []
const Select = defineComponent({
  props: { options: { type: Array, default: () => [] }, modelValue: String },
  setup: (props) => () => (shown.push((props.options as Array<{ value: string }>).map((option) => option.value)), h('div', 'menu')),
})
const SearchableSelect = compileClientComponent(new URL('./SearchableSelect.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })),
  '@/components/ui/Input.vue': moduleDefault(Input),
  '@/components/ui/Select.vue': moduleDefault(Select),
  '@/composables/usePicker': Picker,
  '@/lib/formatCount': { formatCount: String },
  '@/lib/utils': { cn: (...parts: unknown[]) => parts.filter(Boolean).join(' ') },
})

const options = Array.from({ length: 10_000 }, (_, index) => ({ value: `b${index}`, label: `bucket-${index}` }))

describe('the searchable select', () => {
  it('offers one page of a long list, finds a late option by name and keeps the chosen one', async () => {
    const { root } = await mountApp(defineComponent(() => () => h(SearchableSelect, { options, modelValue: 'b9999', ariaLabel: 'Bucket' })))
    expect(shown.at(-1)).toEqual(['b9999', ...options.slice(0, 10).map((option) => option.value)])

    await typeValue(element(root, (node) => node.tag === 'input'), 'bucket-777')
    await flush()
    expect(shown.at(-1)).toEqual(['b9999', 'b777', 'b7770', 'b7771', 'b7772', 'b7773', 'b7774', 'b7775', 'b7776', 'b7777', 'b7778'])
    await click(button(root, 'Next'))
    await flush()
    expect(shown.at(-1)).toEqual(['b9999', 'b7779'])
  })

  it('shows a short list as it is', async () => {
    await mountApp(defineComponent(() => () => h(SearchableSelect, { options: ref(options.slice(0, 3)).value, ariaLabel: 'Bucket' })))
    expect(shown.at(-1)).toEqual(['b0', 'b1', 'b2'])
  })
})
