import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import type { WorkflowRunPlan, WorkflowStepPlan } from '@/lib/api/workflows'
import * as FormatCount from '@/lib/formatCount'
import * as RunState from '@/lib/workflows/runState'

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()),
})
const NodeLabel = defineComponent({
  props: { nodeId: String },
  setup: (props) => () => h('span', { 'data-node-label': props.nodeId }, `node ${props.nodeId}`),
})
const Pager = defineComponent({
  props: { total: Number },
  setup: (props) => () => h('nav', { 'data-pager': props.total }, `pager of ${props.total}`),
})
const Notice = defineComponent({
  props: { title: String },
  setup: (props, { slots }) => () => h('aside', [props.title, slots.default?.()]),
})
const Empty = defineComponent(() => () => null)
const Toggle = defineComponent(() => () => h('div', { 'data-placement': '' }))
const targets = ref<Array<{ nodeId: string }>>([])

const Preview = compileClientComponent(new URL('./WorkflowPlanPreview.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Plain('b')),
  '@/components/ui/ListPager.vue': moduleDefault(Pager),
  '@/components/ui/NodeLabel.vue': moduleDefault(NodeLabel),
  '@/components/ui/Notice.vue': moduleDefault(Notice),
  '@/components/ui/OptionToggle.vue': moduleDefault(Toggle),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ targets, displayName: (id: string) => id }) },
  '@/composables/useWorkflowLaunch': {},
  '@/lib/api/workflows': {},
  '@/lib/formatCount': FormatCount,
  '@/lib/workflows/runState': RunState,
  '@/lib/utils': await import('@/lib/utils'),
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const GIB = 1024 ** 3
const step = (name: string, patch: Partial<WorkflowStepPlan> = {}): WorkflowStepPlan => ({ step: name, node_id: 'node-2', mode: 'compute_to_data', bytes: 0, ...patch })
const plan = (tasks: WorkflowStepPlan[], complete = true): WorkflowRunPlan => ({ complete, tasks, diagnostics: [] })

async function render(shown: WorkflowRunPlan, earlier = '', startable = true) {
  const mounted = await mountApp(Preview, { props: { plan: shown, state: 'ready', earlier, startable } })
  await flush()
  const find = (name: string) => nodes(mounted.root).find((node) => node.props[name] !== undefined)
  const text = (name: string) => (find(name) ? content(find(name)!).replace(/\s+/g, ' ').trim() : '')
  return { mounted, text: content(mounted.root), banner: text('data-plan-banner'), staged: text('data-staged'), sentence: text('data-plan-sentence') }
}

describe('the plan preview', () => {
  it('offers the choice of a node only when there is a node to pick', async () => {
    const placement = (root: Parameters<typeof nodes>[0]) => nodes(root).some((node) => node.props['data-placement'] !== undefined)
    targets.value = []
    const none = await render(plan([step('align')]))
    expect(placement(none.mounted.root)).toBe(false)
    none.mounted.app.unmount()
    targets.value = [{ nodeId: 'node-2' }]
    const one = await render(plan([step('align')]))
    expect(placement(one.mounted.root)).toBe(true)
    one.mounted.app.unmount()
    targets.value = []
  })

  it('is ready to start and says in plain words that the run stays next to its data', async () => {
    const { mounted, banner, sentence, text } = await render(plan([step('align'), step('count')]))

    expect(banner).toBe('Ready to start')
    expect(sentence).toContain('Runs on')
    expect(sentence).toContain('no input data moves')
    expect(nodes(mounted.root).filter((node) => node.props['data-node-label'] === 'node-2').length).toBeGreaterThan(0)
    expect(text).toContain('Placement and transfer sizes are estimated before the run starts, not measured.')
    expect(text).not.toMatch(/Compute to data|Data to compute|locality/i)
    mounted.app.unmount()
  })

  it('tells a person who may only read the plan nothing about starting it', async () => {
    const { mounted, banner, sentence } = await render(plan([step('align')]), '', false)
    expect(banner).not.toContain('Ready to start')
    expect(sentence).toContain('Runs on')
    mounted.app.unmount()
  })

  it('says how much input data moves, in binary units that stay with their number', async () => {
    const { mounted, staged, sentence } = await render(plan([step('align', { mode: 'data_to_compute', bytes: 1.5 * GIB, node_id: 'node-3', transfer_ms: 12_000 })]))

    expect(staged).toBe('1.5 GiB')
    expect(sentence).toContain('of input data moves there, in less than a minute.')
    mounted.app.unmount()
  })

  it('counts the steps reused from the cache and shows what earlier runs took', async () => {
    const { mounted, text } = await render(plan([
      step('align'),
      step('call', { mode: 'data_to_compute', bytes: 2 * GIB }),
      step('qc', { cached: true, bytes: null }),
    ]), '1 completed run on node-2 took 4m 00s.')

    expect(text).toContain('1 of 3 steps')
    expect(text).toContain('1 completed run on node-2 took 4m 00s.')
    mounted.app.unmount()
  })

  it('flags a partial plan and never shows an unknown size as zero', async () => {
    const { mounted, banner, sentence, text } = await render(plan([step('align', { mode: 'data_to_compute', bytes: undefined }), step('scatter', { mode: 'placed_at_runtime', bytes: null, node_id: null, task_count: null })], false))

    expect(banner).toContain('Partial plan')
    expect(sentence).toContain('An unknown amount of input data moves there.')
    expect(text).not.toMatch(/0[\s ]B/)
    expect(text).toContain('Tasks known at run time')
    mounted.app.unmount()
  })

  it('is not ready while the node finds an error in the values', async () => {
    const { mounted, banner } = await render({ ...plan([step('align')]), diagnostics: [{ message: 'must be at most 64', instance_path: '/threads', keyword: 'maximum' }] })

    expect(banner).toBe('Check the values')
    mounted.app.unmount()
  })

  it('pages the steps of a long plan', async () => {
    const many = Array.from({ length: 12 }, (_, index) => step(`step-${index}`))
    const { mounted } = await render(plan(many))

    expect(nodes(mounted.root).some((node) => node.props['data-pager'] === 12)).toBe(true)
    expect(nodes(mounted.root).filter((node) => node.tag === 'tr').length).toBe(11)
    mounted.app.unmount()
  })
})
