import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import type { ApiClientOptions } from '@/lib/api/client'
import type { CursorPage, WorkflowRunSnapshot, WorkflowTask } from '@/lib/api/workflows'

const sessionEpoch = ref(1)
const D1 = 'a'.repeat(64)
const D2 = 'b'.repeat(64)

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())),
})
const Empty = defineComponent(() => () => null)
const Chips = defineComponent({
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('div', (props.options as Array<{ value: string; label: string; count?: number }>).map((option) =>
    h('button', { 'data-chip': option.value, 'aria-pressed': option.value === props.modelValue, onClick: () => emit('update:modelValue', option.value) }, `${option.label} ${option.count ?? ''}`))),
})

const run = (id: string, extra: Partial<WorkflowRunSnapshot> = {}): WorkflowRunSnapshot => ({
  run_id: id,
  group_id: 'g1',
  workflow_id: 'wf',
  version: '1',
  state: 'succeeded',
  created_at: '2026-11-24T10:00:00Z',
  finished_at: '2026-11-24T10:01:00Z',
  values: { threads: 4 },
  ...extra,
})
const task = (id: string, step: string, extra: Partial<WorkflowTask> = {}): WorkflowTask => ({
  task_id: id,
  step,
  state: 'succeeded',
  started_at: '2026-11-24T10:00:00Z',
  finished_at: '2026-11-24T10:00:10Z',
  staged_bytes: 0,
  ...extra,
})

const snapshots = new Map<string, WorkflowRunSnapshot>()
const taskPages = new Map<string, Array<CursorPage<WorkflowTask>>>()
const getWorkflowRunSnapshot = vi.fn(async (id: string, client: ApiClientOptions) => {
  void client
  return snapshots.get(id)!
})
const listWorkflowTasks = vi.fn(async (id: string, query: { cursor?: string }) => taskPages.get(id)![query.cursor ? Number(query.cursor) : 0])
const nodeClientReady = vi.fn(async (node: string | null) => ({ baseUrl: `https://${node ?? 'serving'}.test/api/v1` }))
const route = reactive({ params: { firstId: 'A', secondId: 'B' } as Record<string, string>, query: { firstNode: 'node-2', secondNode: 'node-3' } as Record<string, string> })
const router = { replace: vi.fn((next: { query: Record<string, string> }) => (route.query = next.query)) }

const view = compileClientComponent(new URL('../../../views/WorkflowCompareView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a'), useRoute: () => route, useRouter: () => router },
  '@/components/compute/starts/MiddleText.vue': moduleDefault(defineComponent({ props: { text: String }, setup: (props) => () => h('span', props.text) })),
  '@/components/dashboard/PageHeader.vue': moduleDefault(Plain('header')),
  '@/components/ui/Badge.vue': moduleDefault(Plain('b')),
  '@/components/ui/EmptyState.vue': moduleDefault(Empty),
  '@/components/ui/ErrorPanel.vue': moduleDefault(defineComponent({ props: { message: String }, setup: (props) => () => h('div', { 'data-error': '' }, props.message) })),
  '@/components/ui/FilterChips.vue': moduleDefault(Chips),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/FactTile.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('div', [props.label, slots.default?.()]) })),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('h2', props.title) })),
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(Empty),
  '@/composables/aruna/state': { nodeClientReady },
  '@/composables/useAruna': { useAruna: () => ({ sessionEpoch }) },
  '@/composables/usePagedList': await import('@/composables/usePagedList'),
  '@/lib/api': await import('@/lib/api'),
  '@/lib/api/workflows': { getWorkflowRunSnapshot, listWorkflowTasks },
  '@/lib/formatCount': await import('@/lib/formatCount'),
  '@/lib/workflows/compare': await import('@/lib/workflows/compare'),
  '@/lib/workflows/runState': await import('@/lib/workflows/runState'),
  '@/lib/utils': await import('@/lib/utils'),
})

const settle = async () => {
  for (let index = 0; index < 30; index++) await Promise.resolve()
  await flush()
}
const pairs = (root: HostNode) => nodes(root).filter((node) => node.props['data-pairing'] !== undefined)

beforeEach(() => {
  sessionEpoch.value = 1
  route.params = { firstId: 'A', secondId: 'B' }
  route.query = { firstNode: 'node-2', secondNode: 'node-3' }
  router.replace.mockClear()
  getWorkflowRunSnapshot.mockClear()
  listWorkflowTasks.mockClear()
  nodeClientReady.mockClear()
  snapshots.set('A', run('A'))
  snapshots.set('B', run('B', { version: '2', values: { threads: 8 }, finished_at: '2026-11-24T10:01:30Z' }))
  taskPages.set('A', [
    { items: [task('1', 'index', { outputs: [{ name: 'idx', digest: D1 }] }), task('2', 'align', { outputs: [{ name: 'bam', digest: D1 }], staged_bytes: 1024 })], next_cursor: '1' },
    { items: [task('3', 'qc')], next_cursor: null },
  ])
  taskPages.set('B', [
    { items: [task('11', 'index', { outputs: [{ name: 'idx', digest: D1 }] }), task('12', 'align', { outputs: [{ name: 'bam', digest: D2 }], staged_bytes: 3072 }), task('14', 'report')], next_cursor: null },
  ])
})

describe('comparing two runs', () => {
  it('reads each run and all its tasks from the node that holds it', async () => {
    const mounted = await mountApp(view)
    await settle()

    const askedNodes = getWorkflowRunSnapshot.mock.calls.map(([id, client]) => [id, client.baseUrl])
    expect(askedNodes).toEqual([['A', 'https://node-2.test/api/v1'], ['B', 'https://node-3.test/api/v1']])
    expect(listWorkflowTasks).toHaveBeenCalledTimes(3)
    expect(pairs(mounted.root).map((row) => [row.props['data-pair'], row.props['data-pairing']])).toEqual([
      ['index#', 'same'],
      ['align#', 'outputs'],
      ['qc#', 'first'],
      ['report#', 'second'],
    ])
    mounted.app.unmount()
  })

  it('shows the output verdict, the differing values and the time and transfer deltas', async () => {
    const mounted = await mountApp(view)
    await settle()
    const text = content(mounted.root)

    const verdict = nodes(mounted.root).find((node) => node.props['data-verdict'] !== undefined)!
    expect(verdict.props.title).toBe('Outputs differ')
    expect(content(verdict)).toContain('1 of 2 outputs')
    expect(nodes(mounted.root).find((node) => node.props['data-change'] === '/threads')).toBeTruthy()
    expect(text).toContain('wf@1')
    expect(text).toContain('wf@2')
    const deltas = nodes(mounted.root).filter((node) => node.props['data-delta'] !== undefined).map((node) => content(node))
    expect(deltas).toEqual(['+30s', 'Same', '+2 KiB'])
    expect(text).toContain('Output bam has other content')
    mounted.app.unmount()
  })

  it('filters the task pairs by the chip in the URL', async () => {
    route.query = { ...route.query, filter: 'second' }
    const mounted = await mountApp(view)
    await settle()
    expect(pairs(mounted.root).map((row) => row.props['data-pair'])).toEqual(['report#'])
    const chip = nodes(mounted.root).find((node) => node.props['data-chip'] === 'outputs')!
    expect(content(chip)).toBe('Outputs differ 1')
    ;(chip.props.onClick as () => void)()
    await settle()
    expect(router.replace).toHaveBeenLastCalledWith({ query: { firstNode: 'node-2', secondNode: 'node-3', filter: 'outputs' } })
    expect(pairs(mounted.root).map((row) => row.props['data-pair'])).toEqual(['align#'])
    mounted.app.unmount()
  })

  it('drops answers that arrive after the session changed', async () => {
    let release: () => void = () => undefined
    // The first answer for run A comes late and from the old session, naming another workflow.
    getWorkflowRunSnapshot.mockImplementationOnce(async (id: string) => {
      await new Promise<void>((resolve) => (release = resolve))
      return run(id, { workflow_id: 'other' })
    })
    const mounted = await mountApp(view)
    await settle()
    sessionEpoch.value = 2
    await settle()
    release()
    await settle()

    expect(content(mounted.root)).not.toContain('different workflows')
    expect(pairs(mounted.root)).toHaveLength(4)
    mounted.app.unmount()
  })
})
