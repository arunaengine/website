import { defineComponent, h, reactive, ref } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { failureText } from '@/lib/api/client'
import * as FormatCount from '@/lib/formatCount'
import { stepFailure } from '@/lib/stepFailure'
import * as Utils from '@/lib/utils'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue, type HostNode } from '@/test/clientRender'
import type { ImportOptions, ImportPreview } from '@/lib/api/tables'

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const ButtonStub = defineComponent({
  inheritAttrs: false,
  props: { disabled: Boolean },
  setup: (props, { attrs, slots }) => () => h('button', { ...attrs, disabled: props.disabled }, slots.default?.()),
})
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () =>
    h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
// A select or toggle lists its option values and takes a new value through its change handler.
const SelectStub = defineComponent({
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () =>
    h('select', { ...attrs, value: props.modelValue, onChange: (value: string) => emit('update:modelValue', value) }, (props.options as { value: string }[]).map((option) => option.value).join('|')),
})

const client = { baseUrl: 'https://node-2.test/api/v1' }
const epoch = ref(1)
const previewTableImport = vi.fn()
const importTableFile = vi.fn()
const Dialog = compileClientComponent(new URL('./TableImportDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DetailList.vue': moduleDefault(defineComponent({ props: { items: Array }, setup: (props) => () => h('dl', (props.items as { label: string; value: string }[]).map((item) => `${item.label}: ${item.value}`).join('; ')) })),
  '@/components/ui/Dialog.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogClose.vue': moduleDefault(Slotted('span')),
  '@/components/ui/DialogContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slotted('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slotted('footer')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slotted('header')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/ui/IconButton.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/OptionToggle.vue': moduleDefault(SelectStub),
  '@/components/ui/RefusalNote.vue': moduleDefault(defineComponent({ props: { message: String }, setup: (props) => () => h('p', { role: 'alert' }, props.message) })),
  '@/components/ui/SearchableSelect.vue': moduleDefault(SelectStub),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/Spinner.vue': moduleDefault(Slotted('i')),
  '@/components/tables/ResultGrid.vue': moduleDefault(defineComponent({ props: { rows: Array }, setup: (props) => () => h('table', `${props.rows?.length} sample rows`) })),
  '@/composables/aruna/state': { nodeClientReady: async () => client, sessionEpoch: epoch },
  '@/composables/useTableExplorer': { stepFailure },
  '@/lib/api/tables': { IMPORT_LIMIT_BYTES: 32 * 1024 * 1024, importTableFile, previewTableImport },
  '@/lib/api/client': { failureText },
  '@/lib/formatCount': FormatCount,
  '@/lib/utils': Utils,
})

const workbook: ImportPreview = {
  format: 'xlsx',
  compression: 'none',
  sheets: ['plates', 'notes'],
  selected_sheet: 'plates',
  columns: [
    { name: 'well', iceberg_type: 'string', arrow_type: 'Utf8', nullable: true },
    { name: 'reading', iceberg_type: 'decimal(10, 2)', arrow_type: 'Decimal128(10, 2)', nullable: true },
  ],
  row_count: 96,
  sample_rows: [{ well: 'A1', reading: '0.25' }],
}
const created = { namespace: 'assays', table: 'plates', created_namespace: true, created_table: true, snapshot_id: '3051729675574597004', row_count: 96, bytes: 2048, columns: [], metadata_location: 'm' }

async function mount(mode: 'file' | 'empty', tables = [{ namespace: 'lab', table: 'samples' }]) {
  const props = reactive({ open: true, bucket: 'lake', nodeId: 'node-2', namespaces: ['lab'], tables })
  const done = vi.fn()
  const { root } = await mountApp(defineComponent(() => () =>
    h(Dialog, { ...props, mode, onDone: done, 'onUpdate:open': (value: boolean) => (props.open = value) })))
  await flush()
  const field = (label: string) => element(root, (node) => node.props['aria-label'] === label)
  const choose = async (label: string, value: string) => {
    ;(field(label).props.onChange as (value: string) => void)(value)
    await flush()
  }
  const tick = async (label: string, checked: boolean) => {
    ;(field(label).props.onChange as (event: unknown) => void)({ target: { checked } })
    await flush()
  }
  const pickFile = async (file: File) => {
    ;(field('File to import').props.onChange as (event: unknown) => void)({ target: { files: [file] } })
    await flush()
  }
  const action = (label: string) => nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === label).at(-1) as HostNode
  return { root, props, done, field, choose, tick, pickFile, action }
}

const sentOptions = (call = 0) => importTableFile.mock.calls[call][4] as ImportOptions

describe('table import', () => {
  beforeEach(() => {
    previewTableImport.mockReset()
    importTableFile.mockReset()
  })

  it('previews a workbook again for another sheet and header, then creates the table in a new namespace', async () => {
    previewTableImport.mockResolvedValue(workbook)
    importTableFile.mockResolvedValueOnce(created)
    const { root, done, field, choose, tick, pickFile, action } = await mount('file')
    const file = new File(['x'], 'Plates 2026.xlsx')

    await pickFile(file)
    expect(previewTableImport).toHaveBeenLastCalledWith('lake', { file, sheet: undefined, hasHeader: true }, client)
    expect(content(root)).toContain('Rows: 96')
    expect(content(root)).toContain('1 sample rows')
    await choose('Sheet', 'notes')
    expect(previewTableImport).toHaveBeenLastCalledWith('lake', { file, sheet: 'notes', hasHeader: true }, client)
    await tick('First row is header', false)
    expect(previewTableImport).toHaveBeenLastCalledWith('lake', { file, sheet: 'plates', hasHeader: false }, client)

    // A type the portal does not list stays offered, so the detected one can be kept.
    expect(content(field('Type of reading'))).toBe('decimal(10, 2)|string|long|int|double|float|boolean|date|timestamp|timestamptz|uuid|binary')
    expect(field('Table name').props.value).toBe('plates_2026')
    await choose('Namespace', '\u0000new')
    await typeValue(field('New namespace'), 'assays')
    await typeValue(field('Table name'), 'plates')
    await choose('Type of well', 'long')
    await tick('well is required', true)
    await click(action('Create table'))

    expect(importTableFile).toHaveBeenCalledTimes(1)
    expect(importTableFile.mock.calls[0].slice(0, 4)).toEqual(['lake', 'assays', 'plates', file])
    expect(sentOptions()).toEqual({
      mode: 'create',
      create_namespace: true,
      sheet: 'plates',
      has_header: false,
      columns: [{ name: 'well', iceberg_type: 'long', nullable: false }, { name: 'reading', iceberg_type: 'decimal(10, 2)', nullable: true }],
    })
    expect(done).toHaveBeenCalledTimes(1)
    expect(content(root)).toContain('The namespace and the table were created.')
    expect(content(root)).toContain('Rows imported: 96')
    expect(content(root)).toContain('Snapshot: 3051729675574597004')
  })

  it('appends a file to a picked table without column overrides', async () => {
    previewTableImport.mockResolvedValue({ ...workbook, format: 'csv', sheets: [], selected_sheet: null })
    importTableFile.mockResolvedValueOnce({ ...created, created_namespace: false, created_table: false, namespace: 'lab', table: 'samples' })
    const { root, field, choose, pickFile, action } = await mount('file')

    await pickFile(new File(['a\n1\n'], 'more.csv'))
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Sheet')).toBe(false)
    await choose('Target', 'append')
    expect(action('Append rows').props.disabled).toBe(true)
    await choose('Append to table', 'lab.samples')
    await typeValue(field('Sort by columns'), 'well, time')
    await click(action('Append rows'))

    expect(importTableFile.mock.calls[0].slice(0, 3)).toEqual(['lake', 'lab', 'samples'])
    expect(sentOptions()).toEqual({ mode: 'append', has_header: true, sort_by: ['well', 'time'] })
    expect(content(root)).toContain('The rows were appended.')
  })

  it('appends no file without data rows but still creates a table from it', async () => {
    previewTableImport.mockResolvedValue({ ...workbook, format: 'csv', sheets: [], selected_sheet: null, row_count: 0, sample_rows: [] })
    const { root, choose, pickFile, action } = await mount('file')

    await pickFile(new File(['well\n'], 'header.csv'))
    expect(action('Create table').props.disabled).toBe(false)
    await choose('Target', 'append')
    await choose('Append to table', 'lab.samples')
    expect(content(root)).toContain('The file holds no data rows, so there is nothing to append.')
    expect(action('Append rows').props.disabled).toBe(true)
    await click(action('Append rows'))
    expect(importTableFile).not.toHaveBeenCalled()
  })

  it('reads no preview of a file above 32 MiB and points to Ingest instead', async () => {
    const { root, pickFile, action } = await mount('file')
    const large = new File(['x'], 'big.parquet')
    Object.defineProperty(large, 'size', { value: 32 * 1024 * 1024 + 1 })

    await pickFile(large)

    expect(previewTableImport).not.toHaveBeenCalled()
    expect(content(root)).toContain('use Ingest files from the table menu')
    expect(action('Create table').props.disabled).toBe(true)
  })

  it('creates an empty table from a header-only CSV file with the chosen columns', async () => {
    importTableFile.mockResolvedValueOnce({ ...created, created_namespace: false, namespace: 'lab', table: 'wells', snapshot_id: null, row_count: 0, bytes: 0 })
    const { root, field, choose, tick, action } = await mount('empty')

    await typeValue(field('Table name'), 'samples')
    expect(content(root)).toContain('This table exists. Append to it instead.')
    await typeValue(field('Table name'), 'wells')
    await typeValue(field('Name of column 1'), 'id')
    await choose('Type of column 1', 'long')
    await tick('Column 1 is required', true)
    await click(action('Add a column'))
    await typeValue(field('Name of column 2'), 'id')
    expect(content(root)).toContain('Each column name is used once.')
    expect(action('Create table').props.disabled).toBe(true)
    await typeValue(field('Name of column 2'), 'plate, "A"')
    await click(action('Create table'))

    const [bucket, namespace, table, file] = importTableFile.mock.calls[0] as [string, string, string, Blob]
    expect([bucket, namespace, table]).toEqual(['lake', 'lab', 'wells'])
    expect(await file.text()).toBe('id,"plate, ""A"""\n')
    expect(sentOptions()).toEqual({
      mode: 'create',
      create_namespace: false,
      filename: 'wells.csv',
      format: 'csv',
      has_header: true,
      columns: [{ name: 'id', iceberg_type: 'long', nullable: false }, { name: 'plate, "A"', iceberg_type: 'string', nullable: true }],
    })
    expect(content(root)).toContain('Snapshot: None, the table is empty')
  })

  it('says an import without an answer may have committed and does not send it again', async () => {
    importTableFile.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { root, field, action } = await mount('empty')
    await typeValue(field('Table name'), 'wells')
    await typeValue(field('Name of column 1'), 'id')

    await click(action('Create table'))

    expect(importTableFile).toHaveBeenCalledTimes(1)
    expect(content(element(root, (node) => node.props.role === 'alert'))).toContain('It may have taken effect.')
  })

  it('closes when the account changes and takes no preview for the old one', async () => {
    let answer: (value: ImportPreview) => void = () => {}
    previewTableImport.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { root, props, pickFile } = await mount('file')

    await pickFile(new File(['x'], 'plates.xlsx'))
    epoch.value += 1
    await flush()
    answer(workbook)
    await flush()

    expect(props.open).toBe(false)
    expect(content(root)).not.toContain('Rows: 96')
  })
})
