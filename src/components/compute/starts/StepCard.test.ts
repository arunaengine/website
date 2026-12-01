import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, element, flush, moduleDefault, mountApp } from '@/test/clientRender'

const Plain = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const Empty = defineComponent(() => () => null)
const Link = defineComponent({ props: { to: Object }, setup: (props, { attrs, slots }) => () => h('a', { ...attrs, to: props.to }, slots.default?.()) })

const StepCard = compileClientComponent(new URL('./StepCard.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Link },
  '@/components/ui/Button.vue': moduleDefault(Plain),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Plain),
  '@/components/ui/StatusPill.vue': moduleDefault(Empty),
  './failed': { useFailedTask: () => ({ found: ref(null), state: ref('idle') }) },
  './MiddleText.vue': moduleDefault(defineComponent({ props: { text: String }, setup: (props) => () => h('span', props.text) })),
  '@/lib/crate/dataIdentity': await import('@/lib/crate/dataIdentity'),
  '@/lib/formatCount': await import('@/lib/formatCount'),
  '@/lib/automations/rights': await import('@/lib/automations/rights'),
  '@/lib/automations/states': await import('@/lib/automations/states'),
  '@/lib/automations/steps': await import('@/lib/automations/steps'),
  '@/lib/automations/words': await import('@/lib/automations/words'),
  '@/lib/utils': await import('@/lib/utils'),
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const receipt = (patch: Record<string, unknown> = {}) => ({
  workflow_run_id: null, outputs_count: 0, copied: [], dataset_id: null, notified: null, approved_by: null, rejected_by: null, expires_at: null, preview: null, ...patch,
})
const stage = (patch: Record<string, unknown>) => ({ name: 'align', state: 'succeeded', attempt: 1, started_at: '2026-11-30T08:00:00Z', finished_at: '2026-11-30T09:00:00Z', error: null, receipt: receipt(), ...patch })
const run = { firing_id: 'F1', automation_id: 'A1', group_id: 'g1', state: 'succeeded', stages: [], resolutions: [] }
const copied = { source_key: 'out/counts.tsv', source_version: 'v1', dest_bucket: 'shared', dest_key: 'weekly/counts.tsv', dest_version: 'v2', bytes: 10 }

async function mountStep(props: Record<string, unknown>) {
  return mountApp(StepCard, { props: { run, step: null, access: { admin: false }, features: { automations: true }, nowMs: 0, names: {}, ...props } })
}

describe('the folder links of a step', () => {
  it('opens the results of a run step on the node that hosts the start, never a bucket of the same name here', async () => {
    const mounted = await mountStep({
      stage: stage({ receipt: receipt({ workflow_run_id: 'R1', outputs_count: 2 }) }),
      step: { kind: 'run', workflow_id: 'W1', version: '1', output_bucket: 'results', output_prefix: 'weekly/' },
      hostNode: 'n3',
    })
    await flush()
    const written = element(mounted.root, (node) => 'data-step-written' in node.props)
    expect(written.props.to).toEqual({ name: 'bucket', params: { bucketId: 'results' }, query: { prefix: 'weekly', group: 'g1', node: 'n3' } })
    mounted.app.unmount()
  })

  it('opens copied files and the target of a copy that needs attention on the hosting node', async () => {
    const done = await mountStep({ stage: stage({ receipt: receipt({ copied: [copied] }) }), hostNode: 'n3' })
    await flush()
    expect(element(done.root, (node) => 'data-step-folder' in node.props).props.to).toEqual({ name: 'bucket', params: { bucketId: 'shared' }, query: { prefix: 'weekly', group: 'g1', node: 'n3' } })
    done.app.unmount()

    const open = await mountStep({ stage: stage({ state: 'needs_attention', error: 'copy unconfirmed', receipt: receipt({ copied: [copied] }) }), hostNode: 'n3' })
    await flush()
    const target = element(open.root, (node) => 'data-step-target' in node.props)
    expect(element(target, (node) => 'data-step-folder' in node.props).props.to).toMatchObject({ query: { node: 'n3' } })
    open.app.unmount()
  })

  it('leaves the node out for a start on the connected node', async () => {
    const mounted = await mountStep({ stage: stage({ receipt: receipt({ copied: [copied] }) }), hostNode: null })
    await flush()
    expect(element(mounted.root, (node) => 'data-step-folder' in node.props).props.to).toEqual({ name: 'bucket', params: { bucketId: 'shared' }, query: { prefix: 'weekly', group: 'g1' } })
    mounted.app.unmount()
  })
})
