import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, element, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import { cn } from '@/lib/utils'

const IconStub = defineComponent((_, { attrs }) => () => h('i', attrs))
const SlotStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()),
})
const RootStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('div', { ...attrs, role: 'root' }, slots.default?.()),
})
// Mirrors the radix-vue rule that made the empty option throw.
const ItemStub = defineComponent({
  props: { value: { type: String, required: true } },
  setup: (props, { slots }) => {
    if (props.value === '') throw new Error('A <SelectItem /> must have a value prop that is not an empty string')
    return () => h('div', { role: 'option', 'data-value': props.value }, slots.default?.())
  },
})

const Select = compileClientComponent(new URL('./Select.vue', import.meta.url), {
  vue: VueRuntime,
  'radix-vue': {
    SelectRoot: RootStub,
    SelectTrigger: SlotStub,
    SelectValue: SlotStub,
    SelectPortal: SlotStub,
    SelectContent: SlotStub,
    SelectViewport: SlotStub,
    SelectItem: ItemStub,
    SelectItemText: SlotStub,
    SelectItemIndicator: SlotStub,
    SelectIcon: SlotStub,
    useForwardPropsEmits: (props: Record<string, unknown>) => VueRuntime.computed(() => ({ ...props })),
  },
  '@lucide/vue': new Proxy({}, { get: () => IconStub }),
  '@/lib/utils': { cn },
})

const options = [
  { value: '', label: 'No profile' },
  { value: 'p1', label: 'Profile one' },
]

describe('Select', () => {
  it('renders an empty option without an empty item value and round-trips it', async () => {
    const updates: string[] = []
    const { root, errors } = await mountApp(Select, {
      props: { options, modelValue: 'p1', 'onUpdate:modelValue': (value: string) => updates.push(value) },
    })
    expect(errors).toEqual([])

    const items = nodes(root).filter((node) => node.props.role === 'option')
    expect(items.map((node) => node.props['data-value'])).toHaveLength(2)
    expect(items.every((node) => node.props['data-value'] !== '')).toBe(true)

    const rootNode = element(root, (node) => node.props.role === 'root')
    const emptyItem = items[0].props['data-value'] as string
    ;(rootNode.props['onUpdate:modelValue'] as (value: string) => void)(emptyItem)
    ;(rootNode.props['onUpdate:modelValue'] as (value: string) => void)('p1')
    await flush()

    expect(updates).toEqual(['', 'p1'])
  })

  it('leaves an empty model value alone when no option is empty, so the placeholder shows', async () => {
    const { root, errors } = await mountApp(Select, {
      props: { options: [{ value: 'p1', label: 'Profile one' }], modelValue: '', placeholder: 'Pick a profile' },
    })
    expect(errors).toEqual([])

    expect(element(root, (node) => node.props.role === 'root').props.modelValue).toBe('')
  })

  it('opens the list above the assistant panel when raised', async () => {
    const { root, errors } = await mountApp(Select, { props: { options, modelValue: 'p1', raised: true } })
    expect(errors).toEqual([])

    const content = nodes(root).map((node) => String(node.props.class ?? '')).join(' ')
    expect(content).toContain('z-[var(--z-assistant-modal)]')
  })

  it('hands the root none of its own props, which a form would set on a native select', async () => {
    const { root } = await mountApp(Select, { props: { options, modelValue: 'p1', placeholder: 'Pick', label: 'State', ariaLabel: 'State', invalid: 'error', raised: true, name: 'state' } })

    const rootProps = element(root, (node) => node.props.role === 'root').props
    for (const key of ['options', 'placeholder', 'label', 'ariaLabel', 'invalid', 'raised']) expect(rootProps).not.toHaveProperty(key)
    expect(rootProps.name).toBe('state')
  })

  it('shows the empty option as selected for an empty model value', async () => {
    const { root, errors } = await mountApp(Select, { props: { options, modelValue: '' } })
    expect(errors).toEqual([])

    const rootNode = element(root, (node) => node.props.role === 'root')
    const emptyItem = element(root, (node) => node.props.role === 'option').props['data-value']
    expect(rootNode.props.modelValue).toBe(emptyItem)
    expect(rootNode.props.modelValue).not.toBe('')
  })
})
