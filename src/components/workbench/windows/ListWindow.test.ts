import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref, shallowRef } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element as find, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { checkModel, evaluate, parseExpression, type Fields, type Row } from '../expression'
import { namingOf } from '../sources'

vi.mock('@/composables/aruna/state', async (importOriginal) => ({ ...(await importOriginal<object>()), nodeClientReady: vi.fn() }))
const Element = await import('../element')

const Empty = defineComponent(() => () => null)
const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Pager = defineComponent({
  props: { page: Number, total: Number },
  emits: ['update:page'],
  setup: (props, { emit }) => () => h('nav', { 'data-pager': props.total }, [h('button', { onClick: () => emit('update:page', (props.page ?? 1) + 1) }, 'Next page')]),
})
const Chips = defineComponent({
  props: { modelValue: String, options: Array },
  setup: (props, { attrs }) => () => h('div', { 'data-chips-value': props.modelValue }, (props.options as Array<{ value: string; label: string; count?: number }>).map((option) =>
    h('button', { 'data-chip': option.value, onClick: () => (attrs['onUpdate:modelValue'] as (value: string) => void)(option.value) }, option.count === undefined ? option.label : `${option.label} ${option.count}`))),
})
const Item = defineComponent({
  props: { row: Object, steps: String },
  emits: ['record'],
  setup: (props, { emit }) => () => h('li', { 'data-list-row': '', 'data-steps': props.steps }, [String((props.row as Row).name), h('button', { onClick: () => emit('record', String((props.row as Row).name)) }, 'Record')]),
})

const FIELDS: Fields = { name: 'text', kind: 'text', state: 'text', node: 'text', started: 'date', ended: 'date', minutes: 'minutes' }
const runs: Row[] = Array.from({ length: 14 }, (_, index) => ({
  name: `run ${String(index).padStart(2, '0')}`, kind: 'Workflow run', state: index < 4 ? 'Failed' : index < 6 ? 'Running' : 'Completed', node: 'Giessen compute 1', started: null, ended: null, minutes: index,
}))
const sourceRows = shallowRef(runs)

// One element window: its settings, what its view shows and its window frame.
const expr = ref('')
const counts = ref(false)
const steps = ref(false)
const partial = ref(false)
const missing = ref<string[]>([])
const focused = ref(false)
const windowId = ref('w1')
const wide = shallowRef(true)
const setSettings = vi.fn()
const model = computed(() => checkModel(parseExpression(expr.value), FIELDS, 'runs'))
const view = {
  naming: computed(() => namingOf('runs', 'Plant genomics')),
  checked: model,
  fields: computed(() => FIELDS),
  missing,
  note: ref<string | null>(null),
  stage: computed(() => ({ stage: 'shown', result: evaluate(model.value, sourceRows.value, FIELDS), partial: partial.value })),
}
const settings = computed(() => ({ expr: expr.value, counts: counts.value, steps: steps.value }))
const win = { natural: ref<number | null>(null), fallback: ref(''), focused, subtitle: ref<string | null>(null), spec: computed(() => ({ id: windowId.value, settings: settings.value })), setSettings, groupId: ref('g1') }
const element = { win, view, settings, panel: ref(false), change: vi.fn() }
const push = vi.fn()
const metadataAtPath = vi.fn()
const getRun = vi.fn()
const getWorkflowRunSnapshot = vi.fn()

const ListWindow = compileClientComponent(new URL('./ListWindow.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRouter: () => ({ push }) },
  '@vueuse/core': { useMediaQuery: () => wide },
  '@/components/ui/FilterChips.vue': moduleDefault(Chips),
  '@/components/ui/ListPager.vue': moduleDefault(Pager),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/compute/TaskDetailPanel.vue': moduleDefault(Empty),
  '@/components/preview/PreviewPane.vue': moduleDefault(Empty),
  '@/composables/aruna/state': { nodeClientReady: vi.fn(), sessionEpoch: ref(1) },
  '@/composables/useAruna': { useAruna: () => ({ metadataAtPath, getRun }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ targets: ref([]) }) },
  '@/composables/useS3': { S3_SOURCE: Symbol('s3'), useS3: () => ({}) },
  '@/composables/s3/session': { referenceForContext: vi.fn(() => null), referenceForNode: vi.fn(), sessionForReference: vi.fn(() => null) },
  '@/lib/api/workflows': { getWorkflowRunSnapshot },
  '@/lib/automations/listing': await import('@/lib/automations/listing'),
  '@/lib/formatCount': await import('@/lib/formatCount'),
  '@/lib/utils': await import('@/lib/utils'),
  '../element': { replacing: Element.replacing, useElementWindow: () => element },
  '../expression': await import('../expression'),
  '../elements/list': await import('../elements/list'),
  '../elements/fit': await import('../elements/fit'),
  '../measure': { naturalHeight: () => null, useBoxSize: () => ({ width: ref(300), height: ref(400) }) },
  '../sources': { thingOf: (row: Row) => (steps.value ? { kind: 'run', nodeId: null, run: { run_id: row.name, state: 'running' } } : null), useSourceRows: () => ({ rows: computed(() => runs) }) },
  '../elements/ElementTools.vue': moduleDefault(Empty),
  '../elements/StageNote.vue': moduleDefault(Empty),
  '../ListItem.vue': moduleDefault(Item),
})

const listed = (root: HostNode) => nodes(root).filter((node) => node.tag === 'li').map((node) => content(node).replace('Record', ''))
const foot = (root: HostNode) => content(find(root, (node) => 'data-foot' in node.props))

async function show(text: string, change: () => void = () => {}) {
  expr.value = text
  sourceRows.value = runs
  counts.value = false
  steps.value = false
  partial.value = false
  missing.value = []
  focused.value = true
  windowId.value = 'w1'
  wide.value = true
  setSettings.mockClear()
  push.mockClear()
  change()
  const mounted = await mountApp(ListWindow)
  await flush()
  return mounted
}

describe('a List on the Desk', () => {
  it('shows every row in full screen, with the pager past ten', async () => {
    const mounted = await show('select * from runs order by minutes')
    expect(listed(mounted.root)).toHaveLength(10)
    expect(find(mounted.root, (node) => node.tag === 'nav').props['data-pager']).toBe(14)
    await click(find(mounted.root, (node) => node.tag === 'button' && content(node) === 'Next page'))
    expect(listed(mounted.root)).toEqual(['run 10', 'run 11', 'run 12', 'run 13'])
    mounted.app.unmount()
  })

  it('previews five rows and says how many show, in the foot where the title has no room', async () => {
    const mounted = await show('select * from runs order by minutes limit 12', () => {
      windowId.value = 'preview'
      focused.value = false
      wide.value = false
    })
    expect(listed(mounted.root)).toEqual(['run 00', 'run 01', 'run 02', 'run 03', 'run 04'])
    expect(foot(mounted.root)).toBe('5 of 12 runs The first 12 of 14 runs.')
    expect(win.subtitle.value).toBeNull()
    mounted.app.unmount()
  })

  it('counts the runs by state in chips and writes a picked chip into the expression', async () => {
    const mounted = await show('select * from runs', () => (counts.value = true))
    const chips = nodes(mounted.root).filter((node) => node.props['data-chip'] !== undefined).map(content)
    expect(chips).toEqual(expect.arrayContaining(['All 14', 'In progress 2', 'Failed 4', 'Completed 8']))
    await click(find(mounted.root, (node) => node.props['data-chip'] === 'failed'))
    const [patch] = setSettings.mock.calls[0] as [{ expr: string; counts: boolean }]
    expect(patch.counts).toBe(true)
    expect(checkModel(parseExpression(patch.expr), FIELDS, 'runs').where).toEqual([expect.objectContaining({ field: 'state' })])
    mounted.app.unmount()
  })

  it('shows no counts while a node did not answer, and says what the rows are', async () => {
    const mounted = await show("select * from runs where state = 'Queued'", () => {
      counts.value = true
      partial.value = true
      missing.value = ['Giessen compute 2']
    })
    const chips = nodes(mounted.root).filter((node) => node.props['data-chip'] !== undefined).map(content)
    expect(chips.slice(0, 4)).toEqual(['All', 'In progress', 'Failed', 'Completed'])
    expect(content(find(mounted.root, (node) => 'data-partial' in node.props))).toBe('Giessen compute 2 did not answer. These are the rows of the nodes that answered.')
    expect(content(find(mounted.root, (node) => 'data-empty' in node.props))).toContain('The nodes that answered have no runs that match.')
    mounted.app.unmount()
  })

  it('says how many steps of a running run completed, without a total the node does not give', async () => {
    getWorkflowRunSnapshot.mockResolvedValue({ steps: [{ step: 'align', state: 'succeeded' }, { step: 'count', state: 'running' }] })
    const mounted = await show("select * from runs where state = 'Running' limit 1", () => (steps.value = true))
    await flush()
    expect(nodes(mounted.root).filter((node) => node.tag === 'li').map((node) => node.props['data-steps'])).toEqual(['1 step completed'])
    mounted.app.unmount()
  })

  it('updates the completed steps of a running run when the rows refresh', async () => {
    getWorkflowRunSnapshot.mockReset()
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [{ step: 'align', state: 'succeeded' }] })
      .mockResolvedValueOnce({
        steps: [
          { step: 'align', state: 'succeeded' },
          { step: 'count', state: 'succeeded' },
          { step: 'report', state: 'running' },
        ],
      })
    const mounted = await show("select * from runs where state = 'Running' limit 1", () => (steps.value = true))
    const stepLine = () => nodes(mounted.root).filter((node) => node.tag === 'li').map((node) => node.props['data-steps'])
    expect(stepLine()).toEqual([null])

    sourceRows.value = [...runs]
    await flush()
    expect(stepLine()).toEqual(['1 step completed'])

    sourceRows.value = [...runs]
    await flush()
    expect(stepLine()).toEqual(['2 steps completed'])
    expect(getWorkflowRunSnapshot).toHaveBeenCalledTimes(3)
    mounted.app.unmount()
  })

  it('finishes a refresh of the steps when fewer rows are in view meanwhile', async () => {
    const step = { step: 'align', state: 'succeeded' }
    getWorkflowRunSnapshot.mockReset().mockResolvedValue({ steps: [step] })
    const busy = runs.map((row) => ({ ...row, state: 'Running' }))
    const mounted = await show('select * from runs order by minutes', () => {
      sourceRows.value = busy
      steps.value = true
    })
    const stepLine = () => nodes(mounted.root).filter((node) => node.tag === 'li').map((node) => node.props['data-steps'])
    expect(stepLine()[0]).toBe('1 step completed')

    let answer!: (snapshot: unknown) => void
    getWorkflowRunSnapshot.mockReturnValueOnce(new Promise((resolve) => (answer = resolve))).mockResolvedValue({ steps: [step, { ...step, step: 'count' }] })
    sourceRows.value = [...busy]
    await flush()
    windowId.value = 'preview'
    await flush()
    answer({ steps: [step, { ...step, step: 'count' }] })
    for (let row = 0; row < 10; row++) await flush()
    expect(stepLine()).toEqual(Array(5).fill('2 steps completed'))
    mounted.app.unmount()
  })

  it('opens the record of a run, and says so when the run has none', async () => {
    metadataAtPath.mockResolvedValueOnce({ document_id: 'D1' }).mockResolvedValueOnce(null)
    getRun.mockResolvedValue({ run_crate: null })
    const mounted = await show('select * from runs order by minutes limit 2')
    const records = () => nodes(mounted.root).filter((node) => node.tag === 'button' && content(node) === 'Record')
    await click(records()[0]!)
    await flush()
    expect(metadataAtPath).toHaveBeenCalledWith('runs/run 00')
    expect(push).toHaveBeenCalledWith({ name: 'dataset', params: { id: 'D1' } })

    await click(records()[1]!)
    await flush()
    expect(foot(mounted.root)).toBe('This run has no run record yet.')
    mounted.app.unmount()
  })
})
