import { defineComponent, h } from 'vue'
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

const Preview = compileClientComponent(new URL('./WorkflowPlanPreview.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Plain('b')),
  '@/components/ui/ListPager.vue': moduleDefault(Pager),
  '@/components/ui/NodeLabel.vue': moduleDefault(NodeLabel),
  '@/components/ui/Notice.vue': moduleDefault(Notice),
  '@/components/ui/OptionToggle.vue': moduleDefault(Empty),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ targets: { value: [] }, displayName: (id: string) => id }) },
  '@/composables/useWorkflowLaunch': {},
  '@/lib/api/workflows': {},
  '@/lib/formatCount': FormatCount,
  '@/lib/workflows/runState': RunState,
})

const GIB = 1024 ** 3
const step = (name: string, patch: Partial<WorkflowStepPlan> = {}): WorkflowStepPlan => ({ step: name, node_id: 'node-2', mode: 'compute_to_data', bytes: 0, ...patch })
const plan = (tasks: WorkflowStepPlan[], complete = true): WorkflowRunPlan => ({ complete, tasks, diagnostics: [] })

async function render(shown: WorkflowRunPlan) {
  const mounted = await mountApp(Preview, { props: { plan: shown, state: 'ready' } })
  await flush()
  const banner = nodes(mounted.root).find((node) => node.props['data-plan-banner'] !== undefined)
  const staged = nodes(mounted.root).find((node) => node.props['data-staged'] !== undefined)
  return { mounted, text: content(mounted.root), banner: banner ? content(banner) : '', staged: staged ? content(staged) : '' }
}

describe('the plan preview', () => {
  it('says compute goes to the data and names the node with NodeLabel', async () => {
    const { mounted, banner, text } = await render(plan([step('align'), step('count')]))

    expect(banner).toBe('Compute to data')
    expect(nodes(mounted.root).filter((node) => node.props['data-node-label'] === 'node-2').length).toBeGreaterThan(0)
    expect(text).toContain('Estimated at planning time, not measured.')
    mounted.app.unmount()
  })

  it('says data moves to the compute with binary units that stay with their number', async () => {
    const { mounted, banner, staged } = await render(plan([step('align', { mode: 'data_to_compute', bytes: 1.5 * GIB, node_id: 'node-3' })]))

    expect(banner).toBe('Data to compute')
    expect(staged).toBe('1.5 GiB')
    mounted.app.unmount()
  })

  it('calls a plan with both directions mixed and counts the cached steps', async () => {
    const { mounted, banner, text } = await render(plan([
      step('align'),
      step('call', { mode: 'data_to_compute', bytes: 2 * GIB }),
      step('qc', { cached: true, bytes: null }),
    ]))

    expect(banner).toBe('Mixed placement')
    expect(text).toContain('1 of 3 steps')
    mounted.app.unmount()
  })

  it('flags a partial plan and never shows an unknown size as zero', async () => {
    const { mounted, banner, staged, text } = await render(plan([step('align', { bytes: undefined }), step('scatter', { mode: 'placed_at_runtime', bytes: null, node_id: null, task_count: null })], false))

    expect(banner).toContain('Partial plan')
    expect(staged).toBe('Unknown')
    expect(text).not.toMatch(/0[\s ]B/)
    expect(text).toContain('tasks known at run time')
    expect(text).toContain('Estimated at planning time, not measured.')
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
