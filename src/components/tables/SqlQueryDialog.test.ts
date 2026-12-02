import { defineComponent, h, reactive, ref } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as FormatCount from '@/lib/formatCount'
import * as SqlSources from '@/lib/sqlSources'
import * as Utils from '@/lib/utils'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue, type HostNode } from '@/test/clientRender'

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
const SelectStub = defineComponent({
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () =>
    h('select', { ...attrs, value: props.modelValue, onChange: (value: string) => emit('update:modelValue', value) }, (props.options as { value: string }[]).map((option) => option.value).join('|')),
})

const query = {
  running: ref(false),
  rows: ref<unknown>(null),
  stored: ref(null),
  job: ref(null),
  error: ref(null),
  canceled: ref(false),
  elapsedMs: ref<number | null>(null),
  run: vi.fn(),
  download: vi.fn(),
  submit: vi.fn(),
  cancel: vi.fn(),
  reset: vi.fn(),
}
const epoch = ref(1)
const runs = ref<'on' | 'off' | 'unknown'>('on')
const groupWrite = ref(true)
const saveBlob = vi.fn()
const confirm = vi.fn(async (_name: string): Promise<string | null> => null)
const Dialog = compileClientComponent(new URL('./SqlQueryDialog.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: defineComponent((_, { slots }) => () => h('a', slots.default?.())) },
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DetailList.vue': moduleDefault(Slotted('dl')),
  '@/components/ui/Dialog.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slotted('p')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slotted('header')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Slotted('button')),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Slotted('span')),
  '@/components/ui/IconButton.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/RefusalNote.vue': moduleDefault(defineComponent({ props: { message: String }, setup: (props) => () => h('p', { role: 'alert' }, props.message) })),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/SearchableSelect.vue': moduleDefault(SelectStub),
  '@/components/ui/Spinner.vue': moduleDefault(Slotted('i')),
  '@/components/ui/Textarea.vue': moduleDefault(InputStub),
  '@/components/assistant/AskAiButton.vue': moduleDefault(defineComponent({ props: { prompt: String, subject: String }, setup: (props) => () => h('button', { 'data-ask': props.subject }, props.prompt) })),
  '@/components/tables/sqlBridge': await import('@/components/tables/sqlBridge'),
  '@/composables/useAssistantSql': await import('@/composables/useAssistantSql'),
  '@/components/tables/ResultGrid.vue': moduleDefault(defineComponent({ props: { rows: Array }, setup: (props) => () => h('table', `${props.rows?.length} result rows`) })),
  '@/composables/useSqlQuery': { useSqlQuery: () => query },
  '@/composables/useKeyedRead': { saveBlob },
  '@/composables/useTableDownload': { EXPORT_CHOICES: (await import('@/composables/useTableDownload')).EXPORT_CHOICES },
  '@/composables/useNodeBuckets': { useNodeBuckets: () => ({ names: ref(['results']), error: ref(null), confirm }) },
  '@/composables/aruna/state': { sessionEpoch: epoch },
  '@/composables/aruna/effectiveFeatures': { loadFeatures: async () => {}, featureInEffect: () => runs.value },
  '@/composables/useS3': { useS3: () => ({ canWriteGroup: () => groupWrite.value }) },
  '@/lib/formatCount': FormatCount,
  '@/lib/sqlSources': SqlSources,
  '@/lib/utils': Utils,
})

async function mount(seed: SqlSources.SqlSeed) {
  const props = reactive({ open: true, bucket: 'raw', nodeId: 'node-2', groupId: 'g1', seed })
  const { root, app } = await mountApp(defineComponent(() => () =>
    h(Dialog, { ...props, 'onUpdate:open': (value: boolean) => (props.open = value) })))
  await flush()
  const field = (label: string) => element(root, (node) => node.props['aria-label'] === label)
  const runButton = () => nodes(root).filter((node) => node.tag === 'button' && ['Run', 'Submit job'].includes(content(node).trim())).at(-1) as HostNode
  return { root, app, props, field, runButton }
}

const { useAssistantSql } = await import('@/composables/useAssistantSql')

describe('SQL dialog with the assistant', () => {
  beforeEach(() => {
    query.run.mockReset()
    query.rows.value = null
  })

  it('lends the assistant the open dialog: reads it, writes the statement and a table name, runs a preview', async () => {
    const { root, props, field } = await mount({ alias: 't1', source: { key: 'runs/a.parquet' } })
    const bridge = useAssistantSql().bridge.value!
    expect(bridge.summary()).toMatchObject({ bucket: 'raw', node: 'node-2', sql: 'SELECT * FROM t1 LIMIT 100', sources: [{ alias: 't1', kind: 'key', location: 'runs/a.parquet', format: null }], last: null })
    expect(nodes(root).some((node) => node.props['data-ask'] === 'SQL over raw')).toBe(true)

    expect(bridge.setQuery('DROP TABLE t1')).toContain('Only a read-only statement')
    expect(bridge.setQuery('SELECT count(*) AS n FROM t1')).toBeNull()
    await flush()
    expect(field('SQL statement').props.value).toBe('SELECT count(*) AS n FROM t1')
    expect(bridge.addSource({ alias: 't2', kind: 'prefix', location: 'runs/2026/', format: 'csv' })).toBeNull()
    expect(bridge.addSource({ alias: 't2', kind: 'key', location: 'x.csv' })).toContain('is used already')

    query.run.mockImplementationOnce(async () => {
      query.rows.value = { columns: [{ name: 'n', data_type: 'Int64', nullable: false }], rows: [{ n: 7 }], row_count: 1, truncated: false }
    })
    expect(await bridge.preview()).toEqual({ columns: [{ name: 'n', type: 'Int64' }], rows: [{ n: 7 }], row_count: 1, truncated: false })
    expect(query.run.mock.calls[0][0]).toEqual({ sql: 'SELECT count(*) AS n FROM t1', tables: { t1: { key: 'runs/a.parquet' }, t2: { prefix: 'runs/2026/', format: 'csv' } } })
    expect(bridge.summary().last).toEqual({ columns: [{ name: 'n', type: 'Int64' }], rows: 1, truncated: false })

    props.open = false
    await flush()
    expect(useAssistantSql().bridge.value).toBeNull()
  })
})

describe('SQL dialog', () => {
  beforeEach(() => {
    for (const fn of [query.run, query.download, query.submit, query.cancel, query.reset, saveBlob]) fn.mockClear()
    query.rows.value = null
  })

  it('sends the exact file version the query was opened for, and drops it for another key', async () => {
    const { field, runButton } = await mount({ alias: 't1', source: { key: 'runs/a b.parquet ', version_id: 'v1' } })
    await click(runButton())
    expect(query.run.mock.calls[0][0].tables).toEqual({ t1: { key: 'runs/a b.parquet ', version_id: 'v1' } })

    await typeValue(field('Location of table 1'), 'runs/c.parquet')
    await click(runButton())
    expect(query.run.mock.calls[1][0].tables).toEqual({ t1: { key: 'runs/c.parquet' } })
  })

  it('names every select with its own label, also the format, bucket and result format ones', async () => {
    const { root, field } = await mount({ alias: 't1', source: { prefix: 'runs/', format: 'parquet' } })
    ;(field('Answer').props.onChange as (value: string) => void)('stored')
    await flush()
    const names = nodes(root).filter((node) => node.tag === 'select').map((node) => node.props['aria-label'])
    expect(names).toEqual(['Source of table 1', 'Format of table 1', 'Answer', 'Into bucket', 'Result format'])
    expect(content(field('Format of table 1'))).toBe('parquet|csv|tsv|json_lines|arrow_ipc|xlsx')
    expect(content(field('Result format'))).toBe('parquet|csv|tsv|xlsx|arrow_ipc')
  })

  it('saves the whole answer in the format picked from Download', async () => {
    const file = { blob: new Blob(['x']), filename: 'result.xlsx' }
    query.download.mockResolvedValueOnce(file)
    const { root } = await mount({ alias: 't1', source: { key: 'a.parquet' } })
    const item = (label: string) => nodes(root).find((node) => node.tag === 'button' && content(node).trim() === label) as HostNode
    expect(['CSV (.csv)', 'TSV (.tsv)', 'Excel (.xlsx)', 'Parquet (.parquet)', 'Arrow IPC (.arrows)'].every((label) => item(label))).toBe(true)

    await click(item('Excel (.xlsx)'))

    expect(query.download).toHaveBeenCalledWith({ sql: 'SELECT * FROM t1 LIMIT 100', tables: { t1: { key: 'a.parquet' } } }, 'xlsx')
    expect(saveBlob).toHaveBeenCalledWith(file.blob, 'result.xlsx')

    query.download.mockResolvedValueOnce({ blob: file.blob, filename: 'result.arrows' })
    await click(item('Arrow IPC (.arrows)'))
    expect(query.download).toHaveBeenLastCalledWith({ sql: 'SELECT * FROM t1 LIMIT 100', tables: { t1: { key: 'a.parquet' } } }, 'arrow_ipc')
  })

  it('offers a job for a Parquet file but not for a CSV file', async () => {
    const parquet = await mount({ alias: 't1', source: { key: 'a.parquet' } })
    expect(content(parquet.field('Answer'))).toBe('inline|stored|job')

    const csv = await mount({ alias: 't1', source: { key: 'a.csv' } })
    expect(content(csv.field('Answer'))).toBe('inline|stored')
  })

  it('offers no job without runs in effect or WRITE on the group', async () => {
    for (const [state, writes] of [['off', true], ['unknown', true], ['on', false]] as const) {
      runs.value = state
      groupWrite.value = writes
      try {
        const { field } = await mount({ alias: 't1', source: { key: 'a.parquet' } })
        expect(content(field('Answer'))).toBe('inline|stored')
      } finally {
        runs.value = 'on'
        groupWrite.value = true
      }
    }
  })

  it('submits no job for another account or a dialog that is gone', async () => {
    for (const leave of ['account', 'unmount'] as const) {
      let answer: (value: string | null) => void = () => {}
      confirm.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      const { app, field, runButton } = await mount({ alias: 't1', source: { key: 'a.parquet' } })
      ;(field('Answer').props.onChange as (value: string) => void)('job')
      await flush()
      ;(field('Into bucket').props.onChange as (value: string) => void)('results')
      await flush()
      void click(runButton())
      await flush()

      if (leave === 'account') epoch.value += 1
      else app.unmount()
      await flush()
      answer(null)
      await flush()

      expect(confirm).toHaveBeenCalledWith('results')
      expect(query.submit).not.toHaveBeenCalled()
      confirm.mockClear()
    }
  })

  it('closes when another bucket opens and starts empty when it opens again', async () => {
    const { root, props, runButton } = await mount({ alias: 't1', source: { key: 'a.parquet' } })
    await click(runButton())
    query.rows.value = { columns: [], rows: [{}], row_count: 1, truncated: false }
    await flush()
    expect(content(root)).toContain('1 result rows')
    expect(content(root)).toMatch(/1\u00a0row in/)

    props.bucket = 'other'
    await flush()
    expect(props.open).toBe(false)
    expect(query.reset).toHaveBeenCalled()

    props.open = true
    await flush()
    // The answer belongs to a request this opening never sent.
    expect(content(root)).not.toContain('result rows')
  })
})
