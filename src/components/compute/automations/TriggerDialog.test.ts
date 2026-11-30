import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'

const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
const Frame = defineComponent({ props: { open: Boolean }, setup: (props, { slots }) => () => (props.open ? h('section', slots.default?.()) : null) })

const TriggerDialog = compileClientComponent(new URL('./TriggerDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Input.vue': moduleDefault(Plain('input')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Select.vue': moduleDefault(Plain('select')),
  '@/components/compute/workflows/BucketField.vue': moduleDefault(Empty),
  '@/lib/automations/plan': await import('@/lib/automations/plan'),
  '@/lib/automations/words': await import('@/lib/automations/words'),
  './fields': await import('./fields'),
  './icons': { TRIGGER_ICONS: {} },
  './PartDialog.vue': moduleDefault(Frame),
})

const base = { open: true, kind: 'manual', trigger: null, editable: true, groupId: 'g1', nodeOf: () => null, workflows: [], outside: false, removable: false, now: new Date('2026-12-01T10:00:00Z') }

describe('the manual trigger', () => {
  it('names what a start by hand asks for, and how to add a prompt while there is none', async () => {
    const asked = await mountApp(TriggerDialog, { props: { ...base, prompts: [{ key: 'sample', input: 'input', stage: 'count', workflowId: 'W1', version: 1 }] } })
    await flush()
    expect(content(asked.root)).toContain('Asked when started')
    expect(content(asked.root)).toContain('samplefor input of the step count')
    const none = await mountApp(TriggerDialog, { props: { ...base, prompts: [] } })
    await flush()
    expect(content(none.root)).toContain("No {{trigger.*}} inputs yet. Bind inputs to 'Ask when started' in a step to create launch prompts.")
  })
})
