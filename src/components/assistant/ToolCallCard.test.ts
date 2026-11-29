import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, moduleDefault, mountApp } from '@/test/clientRender'
import { callSummary } from '@/lib/assistant/callSummary'
import type { ToolCallView } from '@/lib/assistant/types'

const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })
const Stub = (tag: string) => defineComponent({ setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) })
const ToolCallCard = compileClientComponent(new URL('./ToolCallCard.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': icons,
  '@/components/ui/Badge.vue': moduleDefault(Stub('span')),
  '@/components/ui/Button.vue': moduleDefault(Stub('button')),
  '@/lib/assistant/callSummary': { callSummary },
})

const STUDIO: ToolCallView = {
  id: 'c1',
  name: 'set_workflow_trigger',
  input: { trigger: { kind: 'schedule', at: '02:00' } },
  state: 'approval',
  title: 'Trigger',
  changes: ['Every day at 02:00 CET.', 'In place of: Someone starts it with the Run button.'],
}

describe('ToolCallCard', () => {
  it('shows a worded change under its plain title, without the tool name, its input or its raw result', async () => {
    const { root } = await mountApp(ToolCallCard, { props: { call: STUDIO, awaitingDelete: true } })
    const text = content(root)

    expect(text).toContain('Trigger')
    expect(text).toContain('Every day at 02:00 CET.')
    expect(text).toContain('Apply these 2 changes?')
    expect(text).not.toContain('set_workflow_trigger')
    expect(text).not.toContain('"kind"')

    const done = await mountApp(ToolCallCard, { props: { call: { ...STUDIO, state: 'done', output: { applied: ['x'], draft: {} } } } })
    expect(content(done.root)).not.toContain('"applied"')
  })

  it('keeps the look of other tools: their summary, their name and their input', async () => {
    const call: ToolCallView = { id: 'c2', name: 'set_run_field', input: { field: 'name', value: 'counts' }, state: 'approval' }
    const { root } = await mountApp(ToolCallCard, { props: { call } })
    const text = content(root)

    expect(text).toContain(callSummary(call.name, call.input))
    expect(text).toContain('set_run_field')
    expect(text).toContain('"value": "counts"')
    expect(text).toContain('Run this tool?')
  })
})
