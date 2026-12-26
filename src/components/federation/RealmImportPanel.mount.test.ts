import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, typeValue, type HostNode } from '@/test/clientRender'

const Empty = defineComponent(() => () => null)
const Slot = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const InputStub = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const Picker = defineComponent({
  emits: ['pick'],
  setup: (_, { emit }) => () => ['Giessen', 'Bielefeld'].map((name) => h('button', { onClick: () => emit('pick', { realmId: name, name }) }, `Pick ${name}`)),
})
const Target = defineComponent({
  emits: ['update:groupId', 'update:bucket'],
  setup: (_, { emit }) => () => ['imports', 'archive'].map((name) => h('button', { onClick: () => { emit('update:groupId', 'g1'); emit('update:bucket', name) } }, `Bucket ${name}`)),
})

const flow = {
  phase: ref('idle'), failure: ref<string | null>(null), submitted: ref(null), jobClient: ref(null), files: ref(null), canRetry: ref(false),
  start: vi.fn(async () => {
    flow.phase.value = 'failed'
    flow.canRetry.value = true
  }),
  retry: vi.fn(),
  reset: vi.fn(),
}
const RealmImportPanel = compileClientComponent(new URL('./RealmImportPanel.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Slot },
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slot),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Slot),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/federation/RealmPicker.vue': moduleDefault(Picker),
  '@/components/federation/RealmTag.vue': moduleDefault(Empty),
  '@/components/metadata/TransferJobStatus.vue': moduleDefault(Empty),
  '@/components/metadata/TransferReport.vue': moduleDefault(Empty),
  '@/components/metadata/TransferTarget.vue': moduleDefault(Target),
  '@/composables/useAruna': { useAruna: () => ({ groups: ref([{ id: 'g1', name: 'Lab' }]), realm: ref({ id: 'here' }), apiBaseUrl: ref('') }) },
  '@/composables/useJobs': { useJobDetail: () => ({ job: ref(null), loadState: ref('idle'), loadError: ref(null), lastPollError: ref(null), load: vi.fn(), cancel: vi.fn(), cancelling: ref(false) }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ nodeById: () => null, displayName: String }) },
  '@/composables/useRealmImport': { useRealmImport: () => flow },
  '@/lib/jobs': { isTerminalJobState: () => false },
  '@/lib/rocrateArchive': { importJobResult: () => null },
})

const press = (root: HostNode, label: string) => click(element(root, (node) => node.tag === 'button' && content(node).includes(label)))

it('offers the retry only for the target and the realm the import was started with', async () => {
  const { root, app } = await mountApp(RealmImportPanel, { props: { active: true } })
  const path = () => element(root, (node) => node.props.id === 'realm-import-path')
  await press(root, 'Pick Giessen')
  await press(root, 'Bucket imports')
  await typeValue(path(), 'datasets/river')
  await press(root, 'Choose dataset at Giessen')
  await flush()
  expect(content(root)).toContain('Retry file copy')

  await press(root, 'Bucket archive')
  expect(content(root)).not.toContain('Retry file copy')
  await press(root, 'Bucket imports')
  expect(content(root)).toContain('Retry file copy')
  await typeValue(path(), 'datasets/other')
  expect(content(root)).not.toContain('Retry file copy')
  await typeValue(path(), 'datasets/river')
  await press(root, 'Change')
  await press(root, 'Pick Bielefeld')
  expect(content(root)).not.toContain('Retry file copy')

  // The changed form starts a new import, which asks the source realm again.
  await press(root, 'Choose dataset at Bielefeld')
  expect(flow.start).toHaveBeenLastCalledWith(expect.objectContaining({ home: { realmId: 'Bielefeld', name: 'Bielefeld' }, bucket: 'imports' }))
  expect(flow.retry).not.toHaveBeenCalled()
  app.unmount()
})
