import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as FormatCount from '@/lib/formatCount'
import * as SqlSources from '@/lib/sqlSources'
import { ApiError } from '@/lib/api/client'
import { stepFailure } from '@/composables/useTableExplorer'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue, type HostNode } from '@/test/clientRender'

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const ButtonStub = defineComponent({
  inheritAttrs: false,
  props: { disabled: Boolean },
  setup: (props, { attrs, slots }) => () => h('button', { ...attrs, disabled: props.disabled }, slots.default?.()),
})
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' }, invalid: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () =>
    h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const SelectStub = defineComponent({
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () =>
    h('select', { ...attrs, value: props.modelValue, onChange: (value: string) => emit('update:modelValue', value) }, (props.options as { label: string }[]).map((option) => option.label).join('|')),
})

const runTableAction = vi.fn()
const epoch = ref(1)
// The node names each chosen bucket again before a step is sent; a refusal stops the step.
const confirm = vi.fn(async (_name: string): Promise<string | null> => null)
const bucketNames = ref<string[] | null>(['raw', 'scratch'])
const Dialog = compileClientComponent(new URL('./TableActionDialog.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: defineComponent({ props: { to: Object }, setup: (props, { slots }) => () => h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()) }) },
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DetailList.vue': moduleDefault(defineComponent({ props: { items: Array }, setup: (props) => () => h('dl', (props.items as { label: string; value: string }[]).map((item) => `${item.label}: ${item.value}`).join('; ')) })),
  '@/components/ui/Dialog.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogClose.vue': moduleDefault(Slotted('span')),
  '@/components/ui/DialogContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slotted('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slotted('footer')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slotted('header')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/RefusalNote.vue': moduleDefault(defineComponent({ props: { message: String }, setup: (props) => () => h('p', { role: 'alert' }, props.message) })),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/SearchableSelect.vue': moduleDefault(SelectStub),
  '@/components/ui/Spinner.vue': moduleDefault(Slotted('i')),
  '@/composables/aruna/state': { sessionEpoch: epoch },
  '@/composables/useTableExplorer': { runTableAction, stepFailure },
  '@/composables/useNodeBuckets': { useNodeBuckets: () => ({ names: bucketNames, error: ref(null), confirm }) },
  '@/lib/formatCount': FormatCount,
  '@/lib/sqlSources': SqlSources,
})

const target = { namespace: 'lab', table: 'samples' }

async function mount(kind: string, bucket = ref('lake')) {
  const open = ref(true)
  const { root, app } = await mountApp(defineComponent(() => () =>
    h(Dialog, { open: open.value, kind, bucket: bucket.value, nodeId: 'node-2', groupId: 'g1', target, 'onUpdate:open': (value: boolean) => (open.value = value) })))
  await flush()
  const field = (label: string) => element(root, (node) => node.props['aria-label'] === label)
  const choose = async (label: string, value: string) => {
    ;(field(label).props.onChange as (value: string) => void)(value)
    await flush()
  }
  const submit = (label: string) => nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === label).at(-1) as HostNode
  return { root, app, field, choose, submit, open }
}

describe('table maintenance steps', () => {
  beforeEach(() => {
    runTableAction.mockReset()
    confirm.mockClear()
    bucketNames.value = ['raw', 'scratch']
  })

  it('ingests the Parquet files below a folder through a job on the table node', async () => {
    runTableAction.mockResolvedValueOnce({ job_id: 'j1', state: 'queued', output_bucket: 'scratch', output_prefix: '_query_jobs/x/' })
    const { root, field, choose, submit } = await mount('ingest')
    await choose('Source bucket', 'raw')
    await typeValue(field('Folder'), 'readings/2026-11/')
    await typeValue(field('Sort by columns'), 'sensor_id, time')
    await choose('Workspace bucket', 'scratch')
    await typeValue(field('File size in MiB'), '256')
    await click(submit('Ingest files'))

    expect(runTableAction).toHaveBeenCalledWith({ bucket: 'lake', nodeId: 'node-2' }, target, {
      kind: 'ingest',
      body: {
        source_bucket: 'raw',
        source: { prefix: 'readings/2026-11/', format: 'parquet' },
        sort_by: ['sensor_id', 'time'],
        lookup: [],
        workspace: 'scratch',
        target_bytes: 256 * 1024 * 1024,
      },
    }, expect.any(Function))
    expect(content(root)).toContain('The job is queued.')
    expect(element(root, (node) => node.tag === 'a').props['data-to']).toBe(JSON.stringify({ name: 'task', params: { taskId: 'j1' } }))
  })

  it('says that an empty folder reads the whole bucket', async () => {
    const { root, field, choose } = await mount('ingest')
    expect(content(root)).toContain('Left empty, every file of the bucket is read.')
    await typeValue(field('Folder'), 'readings/')
    expect(content(root)).not.toContain('Left empty')
    await typeValue(field('Folder'), '')
    await choose('Files', 'key')
    expect(content(root)).not.toContain('Left empty')
  })

  it('takes only a release label the node takes', async () => {
    const { field, submit } = await mount('release')
    for (const bad of ['.hidden', 'a'.repeat(129), 'v 2', 'v2/x', 'r\u00e9lease']) {
      await typeValue(field('Release label'), bad)
      expect(submit('Publish a release').props.disabled).toBe(true)
    }
    for (const good of ['v2', 'a'.repeat(128), '2026.11_rc-1', 'v.']) {
      await typeValue(field('Release label'), good)
      expect(submit('Publish a release').props.disabled).toBe(false)
    }
  })

  it('ingests the workbooks below a folder in the format picked for them', async () => {
    runTableAction.mockResolvedValueOnce({ job_id: 'j2', state: 'queued', output_bucket: 'scratch', output_prefix: '_query_jobs/y/' })
    const { field, choose, submit } = await mount('ingest')
    expect(content(field('File format'))).toBe('Parquet|CSV|TSV|JSON Lines|Arrow IPC|Excel (.xlsx)')
    await choose('Source bucket', 'raw')
    await typeValue(field('Folder'), 'plates/')
    await choose('File format', 'xlsx')
    await choose('Workspace bucket', 'scratch')
    await click(submit('Ingest files'))

    const sent = runTableAction.mock.calls[0][2] as { body: { source: unknown } }
    expect(sent.body.source).toEqual({ prefix: 'plates/', format: 'xlsx' })
  })

  it('says a compact without an answer may have run and does not send it again', async () => {
    runTableAction.mockRejectedValueOnce(new ApiError(502, 'Bad gateway'))
    const { root, choose, submit } = await mount('compact')
    await choose('Workspace bucket', 'scratch')
    await click(submit('Compact the table'))

    expect(content(element(root, (node) => node.props.role === 'alert'))).toBe('The node answered 502 before it finished. It may have taken effect.\nCheck the table before you send it again.')
    expect(runTableAction).toHaveBeenCalledTimes(1)
  })

  it('keeps the node\'s refusal of a release in its own words', async () => {
    runTableAction.mockRejectedValueOnce(new ApiError(403, 'No permission to release'))
    const { root, field, submit } = await mount('release')
    await typeValue(field('Release label'), '../v2')
    expect(submit('Publish a release').props.disabled).toBe(true)
    await typeValue(field('Release label'), 'v2')
    await click(submit('Publish a release'))

    expect(runTableAction).toHaveBeenCalledWith({ bucket: 'lake', nodeId: 'node-2' }, target, { kind: 'release', label: 'v2' }, expect.any(Function))
    expect(content(root)).toContain('No permission to release')
  })

  it('sends no step once the node no longer names a chosen bucket as ordinary', async () => {
    confirm.mockResolvedValueOnce(null).mockResolvedValueOnce('scratch is not known as an ordinary bucket on this node.')
    const { root, field, choose, submit } = await mount('ingest')
    await choose('Source bucket', 'raw')
    await typeValue(field('Folder'), 'in/')
    await choose('Workspace bucket', 'scratch')
    await click(submit('Ingest files'))

    expect(confirm.mock.calls.map((call) => call[0])).toEqual(['raw', 'scratch'])
    expect(runTableAction).not.toHaveBeenCalled()
    expect(content(root)).toContain('scratch is not known as an ordinary bucket on this node.')
  })

  it('closes and sends nothing when another bucket opens while the step is prepared', async () => {
    let answer: (value: string | null) => void = () => {}
    confirm.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const bucket = ref('lake')
    const { choose, submit, open } = await mount('compact', bucket)
    await choose('Workspace bucket', 'scratch')
    void click(submit('Compact the table'))
    await flush()

    bucket.value = 'sensors'
    await flush()
    answer(null)
    await flush()

    expect(open.value).toBe(false)
    expect(runTableAction).not.toHaveBeenCalled()
  })

  it('sends nothing once the dialog is gone while the bucket is confirmed', async () => {
    let answer: (value: string | null) => void = () => {}
    confirm.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { app, choose, submit } = await mount('compact')
    await choose('Workspace bucket', 'scratch')
    void click(submit('Compact the table'))
    await flush()

    app.unmount()
    answer(null)
    await flush()

    expect(runTableAction).not.toHaveBeenCalled()
  })

  it('closes and sends nothing when the account changes while the bucket is confirmed', async () => {
    let answer: (value: string | null) => void = () => {}
    confirm.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { choose, submit, open } = await mount('compact')
    await choose('Workspace bucket', 'scratch')
    void click(submit('Compact the table'))
    await flush()

    epoch.value += 1
    await flush()
    answer(null)
    await flush()

    expect(open.value).toBe(false)
    expect(runTableAction).not.toHaveBeenCalled()
  })

  it.each(['ingest', 'compact', 'release', 'collect'])('stays open for %s when it opens on a table in the same click', async (kind) => {
    const open = ref(false)
    const table = ref<typeof target | null>(null)
    const { root } = await mountApp(defineComponent(() => () =>
      h(Dialog, { open: open.value, kind, bucket: 'lake', nodeId: 'node-2', groupId: 'g1', target: table.value, 'onUpdate:open': (value: boolean) => (open.value = value) })))
    table.value = target
    open.value = true
    await flush()

    expect(open.value).toBe(true)
    expect(content(root)).toContain(kind === 'ingest' ? 'Ingest files' : kind === 'compact' ? 'Compact the table' : kind === 'release' ? 'Publish a release' : 'Collect unreferenced files')
  })

  it('offers no job step without an ordinary bucket of the group on the node', async () => {
    bucketNames.value = []
    const { root, submit } = await mount('compact')

    expect(content(root)).toContain('The group has no ordinary bucket on this node to work in.')
    expect(submit('Compact the table').props.disabled).toBe(true)
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Workspace bucket')).toBe(false)
  })
})
