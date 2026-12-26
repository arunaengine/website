import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, typeValue } from '@/test/clientRender'
import * as Versions from '@/lib/versions'

const Slot = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const InputStub = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('input', { value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const SelectStub = defineComponent({
  props: { modelValue: String, options: Array },
  setup: (props) => () => h('p', (props.options as Array<{ value: string; label: string }>).filter((option) => option.value === props.modelValue).map((option) => `Chosen ${option.label};`)),
})
const createBranch = vi.fn(async () => ({}))
const createTag = vi.fn(async () => ({}))
const NameDialog = compileClientComponent(new URL('./NameDialog.vue', import.meta.url), {
  vue: VueRuntime,
  ...Object.fromEntries(['Dialog', 'DialogClose', 'DialogContent', 'DialogDescription', 'DialogFooter', 'DialogHeader', 'DialogTitle', 'Button', 'Notice'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Slot)])),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/SearchableSelect.vue': moduleDefault(SelectStub),
  '@/lib/api': { createBranch, createTag },
  '@/lib/versions': Versions,
})
const history = {
  documentId: ref('d1'), client: () => ({}),
  branches: ref([{ name: 'main', version: 'main-version' }, { name: 'v1', version: 'branch-version' }]),
  tags: ref([{ name: 'v1', version: 'tag-version' }]),
}

it.each([
  ['v1', 'Chosen v1;', 'branch-version'],
  ['tag:v1', 'Chosen Tag v1;', 'tag-version'],
  ['0123456789abcdef', 'Chosen Version', '0123456789abcdef'],
])('starts a branch at the version behind %s, also when a branch and a tag share a name', async (source, chosen, version) => {
  createBranch.mockClear()
  const { root, app } = await mountApp(NameDialog, { props: { open: true, history, kind: 'branch', source } })
  expect(content(root)).toContain(chosen)
  await typeValue(element(root, (node) => node.tag === 'input'), 'draft/new')
  ;(element(root, (node) => node.tag === 'form').props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault: () => {} })
  await flush()
  expect(createBranch).toHaveBeenCalledWith('d1', { name: 'draft/new', from: version }, {})
  app.unmount()
})
