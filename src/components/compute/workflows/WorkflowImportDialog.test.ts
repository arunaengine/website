import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, element, flush, moduleDefault, mountApp, typeValue } from '@/test/clientRender'
import * as PagedList from '@/composables/usePagedList'

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()),
})
const Empty = defineComponent(() => () => null)
const DetailDialog = defineComponent({
  props: { open: Boolean, fit: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('section', [slots.header?.(), slots.default?.(), slots.footer?.()]) : null),
})
const Input = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const OptionToggle = defineComponent({
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('div', (props.options as { value: string; label: string }[]).map((option) => h('button', { onClick: () => emit('update:modelValue', option.value) }, option.label))),
})

const searchBuckets = vi.fn(async (..._args: unknown[]) => ({ hits: [{ bucket: 'pipelines', node_id: 'node-3', group_id: 'g1' }] }))
const nodeClientReady = vi.fn(async (node: string | null) => ({ node }))
const createWorkflow = vi.fn(async (..._args: unknown[]) => ({ workflow_id: 'wf-1', version: '1' }))
const checkWorkflowVersion = vi.fn(async (..._args: unknown[]) => ({ ok: true, diagnostics: [] }))

const Dialog = compileClientComponent(new URL('./WorkflowImportDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/DetailDialog.vue': moduleDefault(DetailDialog),
  '@/components/ui/Input.vue': moduleDefault(Input),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/OptionToggle.vue': moduleDefault(OptionToggle),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/aruna/state': { nodeClientReady },
  '@/composables/useAruna': { useAruna: () => ({ searchBuckets, sessionEpoch: ref(1) }) },
  '@/composables/usePagedList': PagedList,
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ isLocalNode: (id: string) => id === 'node-1' }) },
  '@/lib/api': { apiErrorMessage: (cause: Error) => cause.message },
  '@/lib/api/workflows': { checkWorkflowVersion, createWorkflow, extractTools: vi.fn(), validateWorkflow: vi.fn(), WORKFLOW_LANGUAGES: [{ value: 'nextflow', label: 'Nextflow' }] },
  '@/composables/useWorkflowStudio': { ENTRYPOINTS: { nextflow: 'main.nf' } },
  '@lucide/vue': { Database: Empty, FileUp: Empty, GitBranch: Empty },
})

describe('importing a workflow from a bucket', () => {
  it('sends the import to the node that holds the bucket', async () => {
    const mounted = await mountApp(Dialog, { props: { open: true, groupId: 'g1' } })
    await click(button(mounted.root, 'From dataset'))
    await typeValue(element(mounted.root, (node) => node.props.placeholder === 'rnaseq'), 'Align')
    await typeValue(element(mounted.root, (node) => node.props.placeholder === 'pipelines'), 'pipelines')
    await click(button(mounted.root, 'Import'))
    await flush()

    expect(searchBuckets).toHaveBeenCalledWith('pipelines', { limit: 50, groupId: 'g1' })
    expect(nodeClientReady).toHaveBeenCalledWith('node-3', 1)
    expect(createWorkflow).toHaveBeenCalledWith(expect.objectContaining({ objects: expect.objectContaining({ bucket: 'pipelines' }) }), { node: 'node-3' })
    expect(checkWorkflowVersion).toHaveBeenCalledWith('wf-1', '1', { node: 'node-3' })
    expect(mounted.errors).toEqual([])
  })
})
