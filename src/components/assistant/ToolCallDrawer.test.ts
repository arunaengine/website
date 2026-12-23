import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as callSummary from '@/lib/assistant/callSummary'
import type { ToolCallView } from '@/lib/assistant/types'

const CardStub = defineComponent({ props: { call: { type: Object, required: true } }, setup: (props) => () => h('div', { 'data-card': (props.call as ToolCallView).id }) })
const DotsStub = defineComponent({ props: { label: String }, setup: (props) => () => h('p', { 'data-working': '' }, props.label) })
const FoldRow = compileClientComponent(new URL('./FoldRow.vue', import.meta.url), { vue: VueRuntime })
const ToolCallDrawer = compileClientComponent(new URL('./ToolCallDrawer.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/assistant/FoldRow.vue': moduleDefault(FoldRow),
  '@/components/assistant/ToolCallCard.vue': moduleDefault(CardStub),
  '@/components/assistant/WorkingDots.vue': moduleDefault(DotsStub),
  '@/lib/assistant/callSummary': callSummary,
})

const call = (id: string, name: string, over: Partial<ToolCallView> = {}): ToolCallView => ({ id, name, input: {}, state: 'done', ...over })
const has = (root: HostNode, name: string) => nodes(root).filter((node) => name in node.props)

describe('ToolCallDrawer', () => {
  it('says in one line what was looked at, without the names of tools', async () => {
    const { root } = await mountApp(ToolCallDrawer, { props: { calls: [call('a', 'list_groups'), call('b', 'list_buckets')] } })
    expect(content(root).trim()).toBe('Read your groups and your buckets')
    expect(has(root, 'data-card')).toHaveLength(0)
  })

  it('names the present step while one runs, and the whole line after it', async () => {
    const calls = ref([call('a', 'list_groups'), call('b', 'search', { input: { q: 'soil' }, state: 'running' })])
    const { root } = await mountApp(defineComponent(() => () => h(ToolCallDrawer, { calls: calls.value, live: true })))
    expect(content(has(root, 'data-working')[0]!)).toBe('Searching for “soil”')
    calls.value = calls.value.map((entry) => ({ ...entry, state: 'done' }))
    await flush()
    expect(content(root).trim()).toBe('Read your groups, searched for “soil”')
  })

  it('does not say that a step of an ended answer still runs', async () => {
    const { root } = await mountApp(ToolCallDrawer, { props: { calls: [call('a', 'list_groups', { state: 'running' })] } })
    expect(has(root, 'data-working')).toHaveLength(0)
  })

  it('opens the steps, and each step its raw data', async () => {
    const { root } = await mountApp(ToolCallDrawer, { props: { calls: [call('a', 'list_groups'), call('b', 'list_buckets')] } })
    await click(button(root, 'Read your groups and'))
    expect(has(root, 'data-card')).toHaveLength(0)
    await click(button(root, 'Read your buckets'))
    expect(has(root, 'data-card').map((node) => node.props['data-card'])).toEqual(['b'])
    await click(button(root, 'Read your buckets'))
    expect(has(root, 'data-card')).toHaveLength(0)
  })

  it('shows a failed step with its reason while the line is closed', async () => {
    const { root } = await mountApp(ToolCallDrawer, { props: { calls: [call('a', 'list_groups'), call('b', 'list_buckets', { output: { error: 'The request failed: "node away"' } })] } })
    const failed = has(root, 'data-step-failed')
    expect(failed).toHaveLength(1)
    expect(content(failed[0]!).replace(/\s+/g, ' ').trim()).toBe('Failed: reading your buckets. node away')
    // What failed is not told as done, and still opens its raw data.
    expect(content(root)).toContain('Read your groups')
    expect(content(root)).not.toContain('your groups and')
    await click(button(failed[0]!, 'Failed'))
    expect(has(root, 'data-card').map((node) => node.props['data-card'])).toEqual(['b'])
  })

  it('has no line of what worked when nothing did', async () => {
    const { root } = await mountApp(ToolCallDrawer, { props: { calls: [call('b', 'list_buckets', { state: 'error', error: 'away' })] } })
    expect(nodes(root).filter((node) => node.tag === 'button')).toHaveLength(1)
  })
})
