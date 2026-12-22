import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as FormatCount from '@/lib/formatCount'
import { ApiError, failureText } from '@/lib/api/client'
import { click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, typeValue, type HostNode } from '@/test/clientRender'

const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
// The confirmation shows its title, its content, its error and a Drop button while it is open.
const Confirm = defineComponent({
  props: { open: Boolean, title: String, blocked: Boolean, error: String },
  emits: ['confirm', 'update:open'],
  setup: (props, { emit, slots }) => () => (props.open
    ? h('div', { role: 'dialog' }, [
      props.title,
      slots.default?.(),
      props.error,
      h('button', { disabled: props.blocked, onClick: () => emit('confirm') }, 'Confirm drop'),
      h('button', { onClick: () => emit('update:open', false) }, 'Cancel drop'),
    ])
    : null),
})

const dropTable = vi.fn(async () => {})
const dropNamespace = vi.fn(async () => {})
const loadTable = vi.fn(async () => ({ metadataLocation: 's3://lake/m.json', metadata: { 'table-uuid': 'uuid-1' } }))
const reload = vi.fn()
const namespaces = ref([{ name: 'lab', tables: ['samples'] }, { name: 'empty', tables: [] }])
const writable = ref(true)
const tables = ref([{ namespace: 'lab', table: 'samples' }])
const download = vi.fn()
const facts = { rows: '1200', bytes: null, changedMs: null }
// The import dialog shows which start it was opened with while it is open.
const ImportDialog = defineComponent({
  props: { open: Boolean, mode: String, namespaces: Array },
  setup: (props) => () => (props.open ? h('div', { role: 'dialog' }, `import ${props.mode} into ${(props.namespaces as string[]).join(',')}`) : null),
})

const Panel = compileClientComponent(new URL('./TableBucketPanel.vue', import.meta.url), {
  '@/components/ui/RefreshButton.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', [h('p', props.title), slots.default?.()]) })),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [h('h2', props.title), slots.actions?.()]) })),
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
  '@/components/ui/Input.vue': moduleDefault(defineComponent({
    props: { modelValue: String },
    emits: ['update:modelValue'],
    setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
  })),
  '@/composables/usePagedList': await import('@/composables/usePagedList'),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/RefusalNote.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/tables/CatalogDialog.vue': moduleDefault(Empty),
  '@/components/tables/SqlQueryDialog.vue': moduleDefault(Empty),
  '@/components/assistant/AskAiButton.vue': moduleDefault(Empty),
  '@/components/tables/TableActionDialog.vue': moduleDefault(Empty),
  '@/components/tables/TableDetailsDialog.vue': moduleDefault(Empty),
  '@/components/tables/TableImportDialog.vue': moduleDefault(ImportDialog),
  '@/components/tables/useTableFacts': { useTableFacts: () => () => facts },
  '@/lib/utils': await import('@/lib/utils'),
  '@/composables/useTableDownload': {
    EXPORT_CHOICES: [{ format: 'csv', label: 'CSV (.csv)' }, { format: 'xlsx', label: 'Excel (.xlsx)' }],
    useTableDownload: () => ({ downloading: ref(null), error: ref(null), download }),
  },
  '@/composables/aruna/effectiveFeatures': { featureInEffect: () => 'off', loadFeatures: async () => {} },
  '@/composables/aruna/state': { nodeClientReady: async () => ({ baseUrl: 'https://node-2.test/api/v1' }), sessionEpoch: ref(1) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ nodeById: () => null, localNodeId: ref('node-1') }) },
  '@/composables/useS3': { useS3: () => ({ canWrite: () => writable.value, canWriteGroup: () => false }) },
  '@/composables/useTableExplorer': {
    useTableExplorer: () => ({
      state: ref('ready'),
      error: ref(null),
      namespaces,
      tables,
      partial: ref(false),
      reload,
    }),
  },
  '@/lib/api/tables': { dropTable, dropNamespace, loadTable },
  '@/lib/api/client': { ApiError, failureText },
  '@/lib/formatCount': FormatCount,
  '@/lib/tableSteps': { allowedSteps: () => [] },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const buttons = (root: HostNode, label: string) => nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === label)

it('names the rows of a table and what its node did not report', async () => {
  const { root } = await mountApp(Panel, { props: { bucket: 'lake', nodeId: 'node-2', groupId: 'g1' } })
  expect(content(root)).toContain('Rows 1,200')
  expect(content(root)).toContain('Size Unknown')
})

it('searches the tables by name once they fill more than one page', async () => {
  const search = (root: HostNode) => nodes(root).find((node) => node.props['aria-label'] === 'Find a table')
  const { root } = await mountApp(Panel, { props: { bucket: 'lake', nodeId: 'node-2', groupId: 'g1' } })
  expect(search(root)).toBeUndefined()
  tables.value = Array.from({ length: 11 }, (_, index) => ({ namespace: 'lab', table: `plate_${index + 1}` }))
  try {
    await flush()
    expect(content(root)).not.toContain('lab.plate_11')
    await typeValue(search(root)!, 'PLATE_11')
    expect(content(root)).toContain('lab.plate_11')
    expect(content(root)).not.toContain('lab.plate_2')
  } finally {
    tables.value = [{ namespace: 'lab', table: 'samples' }]
  }
})

describe('dropping tables and namespaces', () => {
  it('drops a table and an empty namespace only after a confirmation, then reads the tables again', async () => {
    const { root } = await mountApp(defineComponent(() => () => h(Panel, { bucket: 'lake', nodeId: 'node-2', groupId: 'g1' })))
    await flush()

    await click(buttons(root, 'Drop table')[0])
    expect(content(root)).toContain('Drop table lab.samples')
    expect(dropTable).not.toHaveBeenCalled()
    await click(buttons(root, 'Confirm drop')[0])
    expect(dropTable).toHaveBeenCalledWith('lake', 'lab', 'samples', { baseUrl: 'https://node-2.test/api/v1' }, 'uuid-1')
    expect(reload).toHaveBeenCalledTimes(1)

    await click(buttons(root, 'Drop')[0])
    expect(content(root)).toContain('Drop namespace empty')
    await click(buttons(root, 'Confirm drop')[0])
    expect(dropNamespace).toHaveBeenCalledWith('lake', 'empty', { baseUrl: 'https://node-2.test/api/v1' })
  })

  it('drops only the table read when the drop was asked, not one read for an earlier ask', async () => {
    const answers: Array<(id: string) => void> = []
    loadTable.mockImplementation(() => new Promise((resolve) => answers.push((id) => resolve({ metadataLocation: 's3://lake/m.json', metadata: { 'table-uuid': id } }))))
    dropTable.mockClear()
    const { root } = await mountApp(defineComponent(() => () => h(Panel, { bucket: 'lake', nodeId: 'node-2', groupId: 'g1' })))
    await flush()

    await click(buttons(root, 'Drop table')[0])
    await click(buttons(root, 'Cancel drop')[0])
    await click(buttons(root, 'Drop table')[0])
    expect(buttons(root, 'Confirm drop')[0].props.disabled).toBe(true)
    answers[0]!('old-uuid')
    await flush()
    expect(buttons(root, 'Confirm drop')[0].props.disabled).toBe(true)
    answers[1]!('new-uuid')
    await flush()
    expect(buttons(root, 'Confirm drop')[0].props.disabled).toBe(false)
    await click(buttons(root, 'Confirm drop')[0])

    expect(dropTable).toHaveBeenCalledWith('lake', 'lab', 'samples', { baseUrl: 'https://node-2.test/api/v1' }, 'new-uuid')
    loadTable.mockReset()
    loadTable.mockImplementation(async () => ({ metadataLocation: 's3://lake/m.json', metadata: { 'table-uuid': 'uuid-1' } }))
  })

  it('keeps the confirmation open with a clear note when the table changed before the drop', async () => {
    dropTable.mockRejectedValueOnce(new ApiError(409, 'the table changed before it was dropped', 'CommitFailedException'))
    reload.mockClear()
    const { root } = await mountApp(defineComponent(() => () => h(Panel, { bucket: 'lake', nodeId: 'node-2', groupId: 'g1' })))
    await flush()

    await click(buttons(root, 'Drop table')[0])
    await click(buttons(root, 'Confirm drop')[0])

    expect(content(root)).toContain('Drop table lab.samples')
    expect(content(root)).toContain('The table changed after you opened this, so it was not dropped.')
    expect(buttons(root, 'Confirm drop')[0].props.disabled).toBe(true)
    expect(reload).not.toHaveBeenCalled()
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

describe('importing and downloading tables', () => {
  const mount = async () => {
    const { root } = await mountApp(defineComponent(() => () => h(Panel, { bucket: 'lake', nodeId: 'node-2', groupId: 'g1' })))
    await flush()
    return root
  }

  it('downloads a table in the format picked from its own Download menu', async () => {
    const root = await mount()

    // The formats sit directly in a menu of their own, not in a submenu that opens on hover.
    const menu = nodes(root).find((node) => node.props['data-download'] !== undefined)!
    expect(menu.props['aria-label']).toBe('Download lab.samples')
    const formats = nodes(menu.parent!.parent!).filter((node) => node.tag === 'button' && content(node).includes('(.'))
    expect(formats.map((node) => content(node).trim())).toEqual(['CSV (.csv)', 'Excel (.xlsx)'])
    expect(buttons(root, 'Excel (.xlsx)')).toHaveLength(1)

    await click(buttons(root, 'Excel (.xlsx)')[0])

    expect(download).toHaveBeenCalledWith({ namespace: 'lab', table: 'samples' }, 'xlsx')
  })

  it('offers an import of a file and an empty table when the bucket holds no table yet', async () => {
    tables.value = []
    try {
      const root = await mount()
      expect(content(root)).toContain('No tables')

      await click(buttons(root, 'New empty table')[0])
      expect(content(root)).toContain('import empty into lab,empty')
      await click(buttons(root, 'Import')[0])
      expect(content(root)).toContain('import file into lab,empty')
    } finally {
      tables.value = [{ namespace: 'lab', table: 'samples' }]
    }
  })

  it('offers no import to a session that may not write the tables', async () => {
    writable.value = false
    tables.value = []
    try {
      const root = await mount()
      expect(buttons(root, 'Import')).toHaveLength(0)
      expect(buttons(root, 'Import file')).toHaveLength(0)
      expect(content(root)).toContain('No tables')
    } finally {
      writable.value = true
      tables.value = [{ namespace: 'lab', table: 'samples' }]
    }
  })
})
