import { defineComponent, h, onMounted, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, element, flush, mountApp, moduleDefault } from '@/test/clientRender'

const IconStub = defineComponent((_, { attrs }) => () => h('i', attrs))
const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
// Each list reports an empty bucket once, when it is first shown.
const listed = ref(0)
const EmptyList = defineComponent({
  emits: ['count', 'available'],
  setup: (_, { emit }) => {
    onMounted(() => emit('count', listed.value))
    return () => h('section')
  },
})
const RowStub = defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('p', [props.label, slots.default?.(), slots.action?.()]) })

const tab = compileClientComponent(new URL('./TransfersTab.vue', import.meta.url), {
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [h('h2', props.title), slots.actions?.()]) })),
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => IconStub }),
  '@/components/data/AddDataDialog.vue': moduleDefault(defineComponent({ props: { nodeId: String }, setup: (props) => () => h('div', { 'data-add-node': props.nodeId }) })),
  '@/components/data/SyncBucketDialog.vue': moduleDefault(Slotted('div')),
  '@/components/storage/SettingRow.vue': moduleDefault(RowStub),
  '@/components/storage/StagingJobRows.vue': moduleDefault(EmptyList),
  '@/components/storage/TransferAdd.vue': moduleDefault(defineComponent({ props: { staging: Boolean }, setup: (props) => () => h('button', props.staging ? 'Add transfer, stage from connector' : 'Add transfer') })),
  '@/components/storage/SyncsTab.vue': moduleDefault(EmptyList),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Slotted('button')),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Slotted('span')),
  '@/components/ui/InfoHint.vue': moduleDefault(Slotted('i')),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/OptionToggle.vue': moduleDefault(Slotted('div')),
  '@/components/ui/RefreshButton.vue': moduleDefault(Slotted('button')),
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => id }) },
  '@/lib/config': { featureEnabled: () => true },
})

describe('transfers tab', () => {
  it('forgets the counts of the previous bucket', async () => {
    const bucket = ref('reef')
    const host = defineComponent({ setup: () => () => h(tab, { bucket: bucket.value, nodeId: null, groupId: 'g-1' }) })
    const { root } = await mountApp(host)
    expect(content(root)).toContain('My transfers None')

    bucket.value = 'archive'
    await flush()

    expect(content(root)).not.toContain('My transfers None')
  })

  it('keeps linked storage out of the transfers and shows no filter for an empty list', async () => {
    const { root } = await mountApp(defineComponent({ setup: () => () => h(tab, { bucket: 'reef', nodeId: null, groupId: 'g-1' }) }))
    expect(content(root)).not.toContain('Linked folders')
    // One way to add, in the empty row.
    expect(content(root).split('Add transfer')).toHaveLength(2)
    expect(content(root)).not.toContain('Link a storage folder')
    // With nothing to filter the choices stay away.
    expect(() => element(root, (node) => node.props['aria-label'] === 'Which transfers to show')).toThrow()
  })

  it('filters between syncs and staging once there is a transfer', async () => {
    listed.value = 1
    const { root } = await mountApp(defineComponent({ setup: () => () => h(tab, { bucket: 'reef', nodeId: null, groupId: 'g-1' }) }))
    listed.value = 0
    expect(element(root, (node) => node.props['aria-label'] === 'Which transfers to show')).toBeDefined()
  })

  it('keeps the filter for a bucket on another node, whose node lists its staging jobs', async () => {
    listed.value = 1
    const { root } = await mountApp(defineComponent({ setup: () => () => h(tab, { bucket: 'reef', nodeId: 'n-2', ownerNodes: ['n-2'], groupId: 'g-1' }) }))
    listed.value = 0
    expect(element(root, (node) => node.props['aria-label'] === 'Which transfers to show')).toBeTruthy()
  })

  it('offers connector staging for a bucket on another node and stages it there', async () => {
    const { root } = await mountApp(defineComponent({ setup: () => () => h(tab, { bucket: 'reef', nodeId: 'n-2', ownerNodes: ['n-2'], groupId: 'g-1' }) }))
    expect(content(root)).toContain('stage from connector')
    expect(element(root, (node) => node.props['data-add-node'] !== undefined).props['data-add-node']).toBe('n-2')
  })
})
