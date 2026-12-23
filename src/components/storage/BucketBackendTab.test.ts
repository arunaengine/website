import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Storage from '@/lib/storage'
import type { StorageRoutingRule } from '@/lib/api'
import { compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'

const Slotted = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, [slots.default?.(), slots.actions?.()]) })
const Empty = defineComponent(() => () => null)
const getGroupRouting = vi.fn()
const lines = ref<unknown[]>([])
const listGroupBackends = vi.fn()
// The rules the node answers for the bucket; null when it refuses them.
let rules: StorageRoutingRule[] | null = []
const RoutingStub = defineComponent({
  emits: ['stored'],
  setup: (_, { emit }) => {
    VueRuntime.onMounted(() => emit('stored', rules))
    return () => null
  },
})

const Tab = compileClientComponent(new URL('./BucketBackendTab.vue', import.meta.url), {
  '@/composables/useLinkedStorage': { useLinkedStorage: () => ({ lines, rest: ref(null) }) },
  '@/components/storage/SettingRow.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('div', [props.label, slots.hint?.(), slots.default?.(), slots.action?.()]) })),
  vue: VueRuntime,
  'vue-router': { RouterLink: Slotted },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/data/BucketRoutingSection.vue': moduleDefault(RoutingStub),
  '@/components/storage/BucketStores.vue': moduleDefault(Empty),
  '@/components/ui/Button.vue': moduleDefault(Slotted),
  '@/components/ui/IconTile.vue': moduleDefault(Empty),
  '@/components/ui/SectionHeading.vue': moduleDefault(Slotted),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/composables/useAruna': { useAruna: () => ({ getGroupRouting, listGroupBackends }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => `Node ${id}`, isLocalNode: () => false, localNodeId: ref('a') }) },
  '@/lib/storage': Storage,
})

async function shown() {
  const { root, app } = await mountApp(Tab, { props: { bucket: 'reef', groupId: 'g1', nodeId: 'b' } })
  await flush()
  const text = content(root)
  app.unmount()
  return text
}

describe('where the next upload goes', () => {
  beforeEach(() => {
    rules = []
    getGroupRouting.mockReset().mockResolvedValue({ default_target: null })
    listGroupBackends.mockReset().mockResolvedValue({ backends: [{ backend_id: 'lab', name: 'Soil lab storage' }] })
  })

  it('names the storage of the node when neither the bucket nor the group chose one', async () => {
    expect(await shown()).toContain('All uploadsNode b Node default')
  })

  it('takes the rule for the whole bucket before the group default, never a folder rule', async () => {
    getGroupRouting.mockResolvedValue({ default_target: { class: 'archive' } })
    rules = [{ key_prefix: 'raw/', exact: false, target: { backend_id: 'lab' } }]
    expect(await shown()).toContain('Class archive Group default')
    rules = [{ key_prefix: '', exact: false, target: { backend_id: 'lab' } }]
    expect(await shown()).toContain('Soil lab storage Rule for the whole bucket')
  })

  it('names a linked folder apart from the other uploads', async () => {
    lines.value = [{ link: { import_id: 'i1', key_prefix: 'raw/' }, storage: 'Soil lab storage', place: 'soil-lab-data/sequencer' }]
    try {
      const text = await shown()
      expect(text).toContain('Other uploadsNode b Node default')
      expect(text).toContain('Linked folderraw/Soil lab storage')
    } finally {
      lines.value = []
    }
  })

  it('says Unknown when a rule or the group default could not be read', async () => {
    rules = null
    expect(await shown()).toContain('Unknown')
    rules = []
    getGroupRouting.mockRejectedValue(new Error('down'))
    expect(await shown()).toContain('Unknown')
  })
})
