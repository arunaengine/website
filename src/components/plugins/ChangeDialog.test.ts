import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, element, flush, moduleDefault, mountApp } from '@/test/clientRender'
import type { InstallView } from '@/lib/api/plugins'
import * as Rules from '@/lib/plugins/rules'
import * as Words from '@/lib/plugins/words'

const putGrants = vi.fn(async () => ({}))
const CLIENT = { baseUrl: 'https://node.test', token: 'T' }
const GROUP = '/R/g/G1'

const Empty = defineComponent(() => () => null)
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const DialogStub = defineComponent({ props: { open: Boolean }, setup: (props, { slots }) => () => (props.open ? h('div', [slots.header?.(), slots.default?.(), slots.footer?.()]) : null) })
const RightsStub = defineComponent({
  props: { modelValue: { type: Object, required: true } },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('ul', Object.entries(props.modelValue).map(([right, text]) =>
    h('input', { 'data-right': right, value: text, onInput: (value: string) => emit('update:modelValue', { ...props.modelValue, [right]: value }) }))),
})

const ChangeDialog = compileClientComponent(new URL('./ChangeDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DetailDialog.vue': moduleDefault(DialogStub),
  '@/components/ui/Input.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Empty),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  './RightsFields.vue': moduleDefault(RightsStub),
  './usePlugins': { pluginClient: async () => CLIENT },
  '@/composables/aruna/state': { sessionEpoch: ref(1) },
  '@/lib/api/plugins': { previewInstall: vi.fn(), putGrants, putVersion: vi.fn() },
  '@/lib/plugins/rules': Rules,
  '@/lib/plugins/words': Words,
})

it('narrows one right and does not grant another that nobody granted', async () => {
  // The node calls every right required, also one an update added as optional.
  const permissions = [{ permission: 'read', required: true, granted: [`${GROUP}/**`] }, { permission: 'write', required: true, granted: [] }]
  const install = { id: 'I1', plugin: 'qc', status: 'active', revision: 4, summary: { title: 'QC', permissions } } as unknown as InstallView
  const done = vi.fn()
  const { root, app } = await mountApp(ChangeDialog, { props: { open: true, kind: 'rights', install, group: GROUP, groupName: 'Reef', onDone: done } })
  const field = (right: string) => element(root, (node) => node.props['data-right'] === right)
  expect([field('read').props.value, field('write').props.value]).toEqual(['/**', ''])

  ;(field('read').props.onInput as (value: string) => void)('/data/qc/**')
  await flush()
  await click(button(root, 'Save'))
  await flush()

  // With the revision the form was read at, the node refuses it once the plugin has changed.
  expect(putGrants.mock.calls).toEqual([['I1', { read: [`${GROUP}/data/qc/**`], write: [] }, CLIENT, 4]])
  expect(done).toHaveBeenCalledWith('success', 'Saved the rights of QC.')
  app.unmount()
})
