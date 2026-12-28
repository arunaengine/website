import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { compileClientComponent, element, flush, moduleDefault, mountApp, typeValue } from '@/test/clientRender'
import * as Api from '@/lib/api'
import * as Utils from '@/lib/utils'

const saving = ref(false)
let answer: () => void = () => {}
const createGroup = vi.fn((name: string) => {
  saving.value = true
  return new Promise((resolve) => (answer = () => {
    saving.value = false
    resolve({ group_id: 'g1', display_name: name })
  }))
})

const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', {
    ...attrs,
    value: props.modelValue,
    onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value),
  }),
})
const dialogParts = ['Dialog', 'DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription', 'DialogFooter', 'DialogClose', 'DiscardDraftConfirm', 'Button', 'Notice']
const CreateGroupDialog = compileClientComponent(new URL('./CreateGroupDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/lib/api': Api,
  '@/lib/utils': Utils,
  '@/composables/useAruna': { useAruna: () => ({ createGroup, saving }) },
  ...Object.fromEntries(dialogParts.map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Passthrough)])),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
})

it('makes one group when Enter is pressed twice', async () => {
  const created = vi.fn()
  const { root, app } = await mountApp(defineComponent(() => () => h(CreateGroupDialog, { open: true, onCreated: created })))
  const field = element(root, (node) => node.tag === 'input')
  const enter = () => (field.props.onKeyup as (event: { key: string }) => unknown)({ key: 'Enter' })
  await typeValue(field, 'Reef lab')
  void enter()
  void enter()
  expect(createGroup.mock.calls).toEqual([['Reef lab']])
  answer()
  await flush()
  expect(created).toHaveBeenCalledOnce()
  app.unmount()
})
