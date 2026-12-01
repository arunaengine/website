import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { blankPlan } from '@/lib/automations/plan'

const sessionEpoch = ref(1)
const getWorkflowSchema = vi.fn<(id: string, version: string) => Promise<Record<string, unknown>>>()
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
const Frame = defineComponent({
  props: { open: Boolean, primary: String },
  emits: ['primary'],
  setup: (props, { slots, emit }) => () => (props.open ? h('section', [slots.default?.(), h('button', { onClick: () => emit('primary') }, props.primary)]) : null),
})

const parts = {
  vue: VueRuntime,
  '@/components/ui/Input.vue': moduleDefault(Plain('input')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Select.vue': moduleDefault(Plain('select')),
  '@/components/ui/Switch.vue': moduleDefault(Plain('button')),
  '@/components/ui/Textarea.vue': moduleDefault(Plain('textarea')),
  '@/lib/automations/bindings': await import('@/lib/automations/bindings'),
  '@/lib/workflows/schemaForm': await import('@/lib/workflows/schemaForm'),
}
const StageInputs = compileClientComponent(new URL('./StageInputs.vue', import.meta.url), parts)
const StageDialog = compileClientComponent(new URL('./StageDialog.vue', import.meta.url), {
  ...parts,
  '@/components/compute/workflows/BucketField.vue': moduleDefault(Empty),
  '@/composables/aruna/state': { sessionEpoch, nodeClientReady: async () => ({}) },
  '@/lib/api/workflows': { getWorkflowSchema: (id: string, version: string) => getWorkflowSchema(id, version) },
  '@/lib/automations/plan': await import('@/lib/automations/plan'),
  '@/lib/automations/words': await import('@/lib/automations/words'),
  './fields': await import('./fields'),
  './icons': { STEP_ICONS: {} },
  './PartDialog.vue': moduleDefault(Frame),
  './StageInputs.vue': moduleDefault(StageInputs),
  '@lucide/vue': { Wrench: Empty },
})

const SCHEMA = {
  type: 'object',
  $defs: { io: { title: 'Input/output options', type: 'object', required: ['input'], properties: { input: { type: 'string', format: 'file-path' }, save_reference: { type: 'boolean' } } } },
  allOf: [{ $ref: '#/$defs/io' }],
}
const stage = (version: number) => ({ name: 'count', needs: [], when: 'passed' as const, kind: 'run' as const, workflow_id: 'W1', version, output_bucket: 'results', values_json: '{"extra":"kept"}' })

function props(version = 2, onApply = vi.fn()) {
  return { open: true, stage: stage(version), adding: false, own: null, plan: { ...blankPlan(), stages: [stage(version)] }, hasOwn: false, editable: true, groupId: 'g1', nodeOf: () => null, workflows: [{ id: 'W1', name: 'Count', latest: 2 }], onApply }
}
const source = (root: HostNode, title: string) => nodes(root).find((node) => node.props['aria-label'] === `Source of ${title}`)!
async function choose(node: HostNode, value: string) {
  ;(node.props['onUpdate:modelValue'] as (value: string) => void)(value)
  await flush()
}

describe('the inputs of a workflow step', () => {
  it('lists the inputs of the chosen version, binds one to a start prompt and keeps other keys', async () => {
    getWorkflowSchema.mockResolvedValueOnce(SCHEMA)
    const onApply = vi.fn()
    const { root } = await mountApp(StageDialog, { props: props(2, onApply) })
    await flush()
    expect(getWorkflowSchema).toHaveBeenCalledWith('W1', '2')
    expect(content(root)).toContain('1 optional input')
    expect(content(root)).toContain('Also set in the raw JSON and kept as they are: extra.')
    await choose(source(root, 'Input'), 'ask')
    await choose(source(root, 'Save reference'), 'value')
    await click(nodes(root).find((node) => node.tag === 'button' && content(node) === 'Done')!)
    const applied = onApply.mock.calls[0]![0] as { values_json: string }
    expect(JSON.parse(applied.values_json)).toEqual({ extra: 'kept', input: '{{trigger.input}}', save_reference: false })
  })

  it('retries the same version after a failed schema read', async () => {
    getWorkflowSchema.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(SCHEMA)
    const { root } = await mountApp(StageDialog, { props: props() })
    await flush()
    await click(nodes(root).find((node) => content(node) === 'Retry' && node.tag === 'button')!)
    await flush()
    expect(source(root, 'Input')).toBeDefined()
  })

  it('shows the inputs of the version chosen last, never an earlier answer', async () => {
    let first!: (schema: Record<string, unknown>) => void
    getWorkflowSchema.mockReturnValueOnce(new Promise((resolve) => (first = resolve)))
    getWorkflowSchema.mockResolvedValueOnce({ type: 'object', properties: { genome: { type: 'string' } } })
    const { root } = await mountApp(StageDialog, { props: props(1) })
    await flush()
    await choose(nodes(root).find((node) => node.props['aria-label'] === 'Version')!, '2')
    first(SCHEMA)
    await flush()
    expect(nodes(root).some((node) => node.props['data-input'] === 'genome')).toBe(true)
    expect(nodes(root).some((node) => node.props['data-input'] === 'input')).toBe(false)
  })
})
