import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import * as Picker from '@/composables/usePicker'
import * as ComposedModel from '@/lib/workflows/composedModel'
import * as PortCompat from '@/lib/workflows/portCompat'
import * as SchemaForm from '@/lib/workflows/schemaForm'
import { button, click, compileClientComponent, content, element, input, moduleDefault, mountApp, nodes, typeValue } from '@/test/clientRender'

const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Dialog = defineComponent({ setup: (_, { slots }) => () => h('div', [slots.header?.(), slots.default?.(), slots.footer?.()]) })
const LabelButton = defineComponent({ inheritAttrs: false, props: { label: String }, setup: (props, { attrs }) => () => h('button', { ...attrs, 'aria-label': props.label }) })
const Field = defineComponent({
  inheritAttrs: false,
  props: { modelValue: [String, Number] },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})

const StepConfigDialog = compileClientComponent(new URL('./StepConfigDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@vueuse/core': { useDebounceFn: (run: unknown) => run },
  ...Object.fromEntries(['Badge', 'NodeLabel', 'Notice', 'OptionToggle', 'Select', 'Switch', 'Tabs', 'TabsContent', 'TabsList', 'TabsTrigger', 'Textarea', 'DialogDescription', 'DialogTitle']
    .map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Plain('div'))])),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/DetailDialog.vue': moduleDefault(Dialog),
  '@/components/ui/IconButton.vue': moduleDefault(LabelButton),
  '@/components/ui/Input.vue': moduleDefault(Field),
  '@/lib/api/workflows': { languageLabel: (name: string) => name, listEdamFormats: async () => ({ items: [] }) },
  '@/composables/aruna/state': { nodeClientReady: async () => ({}), sessionEpoch: ref(0) },
  '@/composables/usePicker': Picker,
  '@/lib/workflows/portCompat': PortCompat,
  '@/lib/workflows/composedModel': ComposedModel,
  '@/lib/workflows/schemaForm': SchemaForm,
})

describe('the parameters of a step', () => {
  it('adds, fills and removes the items of a list and saves them as a list', async () => {
    const parameters = { type: 'object', properties: {
      samples: { type: 'array', items: { type: 'string' } },
      depths: { type: 'array', items: { type: 'integer' } },
      records: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' } } } },
      options: { type: ['object', 'null'], required: ['lanes'], properties: { lanes: { type: 'array', items: { type: 'string' } } } },
    } }
    const { model, id } = ComposedModel.addStep(ComposedModel.blankModel(), { id: 'lab/tool', version: '1', title: 'Tool', inputs: [], outputs: [], parameters })
    const applied: ComposedModel.ComposedModel[] = []
    const { app, root } = await mountApp(StepConfigDialog, { props: { open: true, model, nodeId: id, onApply: (next: ComposedModel.ComposedModel) => applied.push(next) } })
    const add = (at: number) => click(nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === 'Add item')[at]!)
    const fill = (label: string, value: string) => typeValue(input(root, 'aria-label', label), value)

    expect(content(root)).not.toContain('This tool has no parameters.')
    await add(0)
    await add(0)
    await fill('Samples 1', 's1')
    await fill('Samples 2', 's2')
    expect(content(root)).toContain('2 items')
    await click(element(root, (node) => node.props['aria-label'] === 'Remove Samples 1'))
    await add(1)
    await fill('Depths 1', '30')
    await add(2)
    await fill('Records 1', '{"name":"a"}')
    await click(button(root, 'Done'))

    expect(applied[0]?.steps[0]?.parameters).toEqual({ samples: ['s2'], depths: [30], records: [{ name: 'a' }] })

    // A list the step did not have is not saved as an empty one, and neither is its group.
    app.unmount()
    const again = await mountApp(StepConfigDialog, { props: { open: true, model, nodeId: id, onApply: (next: ComposedModel.ComposedModel) => applied.push(next) } })
    for (const [at, item] of [[0, 'Samples 1'], [3, 'Lanes 1']] as const) {
      await click(nodes(again.root).filter((node) => node.tag === 'button' && content(node).trim() === 'Add item')[at]!)
      await click(element(again.root, (node) => node.props['aria-label'] === `Remove ${item}`))
    }
    await click(button(again.root, 'Done'))
    expect(applied.at(-1)?.steps[0]?.parameters ?? {}).toEqual({})
    again.app.unmount()

    // A group that the step was saved with as empty or as null stays so.
    for (const options of [{}, null]) {
      const saved = { ...model, steps: model.steps.map((step) => ({ ...step, parameters: { options } })) }
      const kept = await mountApp(StepConfigDialog, { props: { open: true, model: saved, nodeId: id, onApply: (next: ComposedModel.ComposedModel) => applied.push(next) } })
      await click(nodes(kept.root).filter((node) => node.tag === 'button' && content(node).trim() === 'Add item')[3]!)
      await click(element(kept.root, (node) => node.props['aria-label'] === 'Remove Lanes 1'))
      await click(button(kept.root, 'Done'))
      expect(applied.at(-1)?.steps[0]?.parameters).toEqual({ options })
      kept.app.unmount()
    }
  })
})
