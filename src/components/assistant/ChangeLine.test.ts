import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as approvalText from '@/lib/assistant/approvalText'
import * as callSummary from '@/lib/assistant/callSummary'
import type { ToolCallView } from '@/lib/assistant/types'

const leave = vi.fn()
const Link = (kind: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('a', { ...attrs, 'data-link': kind }, slots.default?.()) })
const PillStub = defineComponent({ props: { state: String, tone: String }, setup: (props) => () => h('i', { 'data-pill': props.tone }, props.state) })
const ChangeLine = compileClientComponent(new URL('./ChangeLine.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Link('route') },
  '@/components/assistant/ObjectLink.vue': moduleDefault(Link('file')),
  '@/components/assistant/ToolCallCard.vue': moduleDefault(defineComponent(() => () => h('pre', { 'data-raw': '' }))),
  '@/components/assistant/things': { thingIcon: () => ({ render: () => null }) },
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props) => () => h('i', { 'data-spinner': props.label }) })),
  '@/components/ui/StatusPill.vue': moduleDefault(PillStub),
  '@/composables/useAssistantObject': { useAssistantObject: () => ({ leave }) },
  '@/lib/assistant/approvalText': approvalText,
  '@/lib/assistant/callSummary': callSummary,
})

const base: ToolCallView = { id: 'c', name: 'write_object', input: { bucket: 'soil', key: 'a/b.txt', text: 'x' }, state: 'done' }
async function show(over: Partial<ToolCallView>, live = false) {
  const { root } = await mountApp(ChangeLine, { props: { call: { ...base, ...over }, live } })
  const pill = nodes(root).find((node) => 'data-pill' in node.props)
  return { root, text: content(root).replace(/\s+/g, ' ').trim(), pill: pill ? content(pill) : null }
}

describe('ChangeLine', () => {
  it.each([
    [{ state: 'approval' as const }, true, 'Write file “b.txt”', 'Waiting'],
    [{ state: 'running' as const, decision: 'approved' as const }, true, 'Writing file “b.txt”', null],
    [{ decision: 'approved' as const }, false, 'Wrote file “b.txt”', 'Approved'],
    [{}, false, 'Wrote file “b.txt”', null],
    [{ state: 'denied' as const, decision: 'declined' as const }, false, 'Write file “b.txt”', 'Declined'],
    // Nobody declined a call that ended with its turn or that a reload found still open.
    [{ state: 'denied' as const }, false, 'Write file “b.txt”', 'Not run'],
    [{ state: 'approval' as const }, false, 'Write file “b.txt”', 'Not run'],
    [{ state: 'running' as const }, false, 'Write file “b.txt”', 'Outcome unknown'],
  ])('says %o', async (over, live, words, pill) => {
    const shown = await show(over, live)
    expect(shown.text).toContain(words)
    expect(shown.pill).toBe(pill)
  })

  it('leads to what the answer of the tool names', async () => {
    const file = await show({ output: { bucket: 'soil', key: 'a/b.txt' } })
    expect(content(element(file.root, (node) => node.props['data-link'] === 'file'))).toBe('Open file')
    const dataset = await show({ name: 'create_dataset', input: {}, output: { document_id: '01ABC' } })
    await click(element(dataset.root, (node) => node.props['data-link'] === 'route'))
    expect(leave).toHaveBeenCalledOnce()
  })

  it('says why a change failed and what helps, and calls it neither done nor approved', async () => {
    const { text, pill } = await show({ decision: 'approved', output: { error: 'Not authorized' } })
    expect(text).toContain('Could not write file “b.txt”')
    expect(text).toContain('Not authorizedAsk a group admin for access.')
    expect(pill).toBe('Failed')
  })

  it('keeps the name a deleted thing had, and the words written in place of an approval', async () => {
    const { root, text } = await show({ name: 'delete_dataset', input: { id: 'd' }, state: 'denied', decision: 'declined', about: { thing: 'dataset', action: 'Delete dataset', name: 'Soil reads' }, note: 'Keep it' })
    expect(text).toContain('Delete dataset “Soil reads”')
    expect(content(element(root, (node) => 'data-note' in node.props))).toBe('Keep it')
  })

  it('opens the call as it was sent, or the changes a builder worded', async () => {
    const { root } = await show({})
    expect(nodes(root).some((node) => 'data-raw' in node.props)).toBe(false)
    await click(element(root, (node) => node.tag === 'button'))
    expect(nodes(root).some((node) => 'data-raw' in node.props)).toBe(true)

    const worded = await show({ changes: ['Every day at 02:00 CET.'] })
    expect(content(worded.root)).not.toContain('02:00')
    await click(element(worded.root, (node) => node.tag === 'button'))
    expect(content(worded.root)).toContain('Every day at 02:00 CET.')
    expect(nodes(worded.root).some((node) => 'data-raw' in node.props)).toBe(false)
  })
})
