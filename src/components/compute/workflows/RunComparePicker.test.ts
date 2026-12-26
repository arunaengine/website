import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { compileClientComponent, element, flush, moduleDefault, mountApp } from '@/test/clientRender'
import type { WorkflowRun } from '@/lib/api/workflows'

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())),
})
const push = vi.fn()
const run = (id: string, day: string, node_id: string): WorkflowRun => ({ run_id: id, group_id: 'g1', workflow_id: 'wf', version: '1', state: 'succeeded', created_at: `2026-11-${day}T10:00:00Z`, node_id })
const listWorkflowRuns = vi.fn(async () => ({ items: [run('A', '20', 'node-3'), run('B', '24', 'node-2')] }))

const picker = compileClientComponent(new URL('./RunComparePicker.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRouter: () => ({ push }) },
  '@lucide/vue': new Proxy({}, { get: () => Plain('i') }),
  ...Object.fromEntries(['DetailDialog', 'DialogDescription', 'DialogTitle', 'EmptyState', 'ErrorPanel', 'NodeLabel', 'Pagination', 'Spinner', 'StatusPill'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Plain('div'))])),
  '@/composables/aruna/state': { nodeClientReady: async (node: string | null) => ({ baseUrl: `https://${node ?? 'serving'}.test` }) },
  '@/composables/useAruna': { useAruna: () => ({ sessionEpoch: ref(1) }) },
  '@/lib/api': { apiErrorMessage: String },
  '@/lib/api/workflows': { listWorkflowRuns },
  '@/lib/workflows/runState': await import('@/lib/workflows/runState'),
  '@/lib/utils': await import('@/lib/utils'),
})

it('compares both runs on the node that listed them, whatever node made the other one', async () => {
  for (const [node, query] of [['node-2', { firstNode: 'node-2', secondNode: 'node-2' }], [null, {}]] as const) {
    const mounted = await mountApp(picker, { props: { open: true, run: run('B', '24', 'node-2'), node } })
    await flush()
    await (element(mounted.root, (entry) => entry.props['data-run'] === 'A').props.onClick as () => void)()
    expect(push).toHaveBeenLastCalledWith({ name: 'workflow-compare', params: { firstId: 'A', secondId: 'B' }, query })
    mounted.app.unmount()
  }
})
