import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as FormatCount from '@/lib/formatCount'
import { failureText } from '@/lib/api/client'
import { click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'

const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
// The confirmation shows its title and a Drop button while it is open.
const Confirm = defineComponent({
  props: { open: Boolean, title: String },
  emits: ['confirm', 'update:open'],
  setup: (props, { emit }) => () => (props.open ? h('div', { role: 'dialog' }, [props.title, h('button', { onClick: () => emit('confirm') }, 'Confirm drop')]) : null),
})

const dropTable = vi.fn(async () => {})
const dropNamespace = vi.fn(async () => {})
const reload = vi.fn()
const namespaces = ref([{ name: 'lab', tables: ['samples'] }, { name: 'empty', tables: [] }])
const writable = ref(true)

const Panel = compileClientComponent(new URL('./TableBucketPanel.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(Confirm),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Slotted('button')),
  '@/components/ui/DropdownMenuLabel.vue': moduleDefault(Slotted('span')),
  '@/components/ui/DropdownMenuSeparator.vue': moduleDefault(Empty),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Slotted('span')),
  '@/components/ui/IconButton.vue': moduleDefault(Slotted('button')),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/RefusalNote.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/tables/CatalogDialog.vue': moduleDefault(Empty),
  '@/components/tables/SqlQueryDialog.vue': moduleDefault(Empty),
  '@/components/tables/TableActionDialog.vue': moduleDefault(Empty),
  '@/components/tables/TableDetailsDialog.vue': moduleDefault(Empty),
  '@/composables/aruna/effectiveFeatures': { featureInEffect: () => 'off', loadFeatures: async () => {} },
  '@/composables/aruna/state': { nodeClientReady: async () => ({ baseUrl: 'https://node-2.test/api/v1' }), sessionEpoch: ref(1) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ nodeById: () => null, localNodeId: ref('node-1') }) },
  '@/composables/useS3': { useS3: () => ({ canWrite: () => writable.value, canWriteGroup: () => false }) },
  '@/composables/useTableExplorer': {
    useTableExplorer: () => ({
      state: ref('ready'),
      error: ref(null),
      namespaces,
      tables: ref([{ namespace: 'lab', table: 'samples' }]),
      partial: ref(false),
      reload,
    }),
  },
  '@/lib/api/tables': { dropTable, dropNamespace },
  '@/lib/api/client': { failureText },
  '@/lib/formatCount': FormatCount,
  '@/lib/tableSteps': { allowedSteps: () => [] },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const buttons = (root: HostNode, label: string) => nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === label)

describe('dropping tables and namespaces', () => {
  it('drops a table and an empty namespace only after a confirmation, then reads the tables again', async () => {
    const { root } = await mountApp(defineComponent(() => () => h(Panel, { bucket: 'lake', nodeId: 'node-2', groupId: 'g1' })))
    await flush()

    await click(buttons(root, 'Drop table')[0])
    expect(content(root)).toContain('Drop table lab.samples')
    expect(dropTable).not.toHaveBeenCalled()
    await click(buttons(root, 'Confirm drop')[0])
    expect(dropTable).toHaveBeenCalledWith('lake', 'lab', 'samples', { baseUrl: 'https://node-2.test/api/v1' })
    expect(reload).toHaveBeenCalledTimes(1)

    await click(buttons(root, 'Drop')[0])
    expect(content(root)).toContain('Drop namespace empty')
    await click(buttons(root, 'Confirm drop')[0])
    expect(dropNamespace).toHaveBeenCalledWith('lake', 'empty', { baseUrl: 'https://node-2.test/api/v1' })
  })

  it('offers no drop to a session that may not write the tables', async () => {
    writable.value = false
    const { root } = await mountApp(defineComponent(() => () => h(Panel, { bucket: 'lake', nodeId: 'node-2', groupId: 'g1' })))
    await flush()

    expect(buttons(root, 'Drop table')).toHaveLength(0)
    expect(buttons(root, 'Drop')).toHaveLength(0)
    writable.value = true
  })
})
