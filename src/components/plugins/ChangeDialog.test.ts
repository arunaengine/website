import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, element, flush, moduleDefault, mountApp } from '@/test/clientRender'
import { ApiError } from '@/lib/api/client'
import type { InstallView } from '@/lib/api/plugins'
import * as Rules from '@/lib/plugins/rules'
import * as Words from '@/lib/plugins/words'

const previewInstall = vi.fn()
const putGrants = vi.fn(async () => ({}))
const putVersion = vi.fn(async () => ({ install: { version: '2.0.0' }, missing: [] }))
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
  '@/lib/api/plugins': { previewInstall, putGrants, putVersion },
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

it('saves settings only over the revision it was opened with and keeps untouched text', async () => {
  const install = { id: 'I1', plugin: 'qc', digest: 'sha256:v1', status: 'active', revision: 4, settings: { sep: ' | ', limit: 3 }, summary: { title: 'QC', permissions: [] } } as unknown as InstallView
  const shown = VueRuntime.shallowRef(install)
  putVersion.mockClear()
  const { root, app } = await mountApp(defineComponent(() => () => h(ChangeDialog, { open: true, kind: 'settings', install: shown.value, group: GROUP, groupName: 'Reef' })))
  shown.value = { ...install, revision: 5 }
  await flush()
  await click(button(root, 'Save'))
  await flush()

  expect(putVersion.mock.calls).toEqual([['I1', 'sha256:v1', { sep: ' | ', limit: 3 }, CLIENT, 4]])
  app.unmount()
})

it('drops removed settings when updating to a newer version', async () => {
  const summary = { id: 'I1', plugin: 'qc', title: 'QC', version: '1.0.0', digest: 'sha256:v1', group: GROUP, permissions: [], connections: [], triggers: [], secrets: [], warnings: [], tasks: [] }
  // The node names one unknown setting at a time.
  const old = Array.from({ length: 9 }, (_, index) => `old_${index}`)
  for (const name of old) previewInstall.mockRejectedValueOnce(new ApiError(400, `settings: \`${name}\` is not a field of this plugin`))
  previewInstall.mockResolvedValueOnce({ ...summary, version: '2.0.0', digest: 'sha256:v2' })
  const install = { id: 'I1', plugin: 'qc', version: '1.0.0', digest: 'sha256:v1', group: GROUP, status: 'active', revision: 4, settings: { ...Object.fromEntries(old.map((name) => [name, true])), keep: 'yes' }, summary } as unknown as InstallView
  const newest = { name: 'qc', version: '2.0.0', title: 'QC', digest: 'sha256:v2', size: 100, published_by: 'u1', published_at_ms: 1 }
  const { root, app } = await mountApp(ChangeDialog, { props: { open: true, kind: 'update', install, newest, group: GROUP, groupName: 'Reef' } })
  for (let round = 0; round < 5; round++) await flush()
  await click(button(root, 'Update'))
  await flush()

  expect(putVersion).toHaveBeenCalledWith('I1', 'sha256:v2', { keep: 'yes' }, CLIENT, 4)
  app.unmount()
})
