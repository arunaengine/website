import * as VueRuntime from 'vue'
import { defineComponent, h, type Component } from 'vue'
import { describe, expect, it } from 'vitest'
import { button, click, compileClientComponent, content, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as callSummary from '@/lib/assistant/callSummary'
import * as messageParts from '@/lib/assistant/messageParts'
import type { ChatMessage, RenderView, ToolCallView } from '@/lib/assistant/types'
import * as utils from '@/lib/utils'

/** A stand-in that says what it is and which calls or words it got. */
const Mark = (kind: string, words: (attrs: Record<string, any>) => string): Component =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs }) => () => h('div', { 'data-kind': kind, ...attrs }, `${kind}:${words(attrs)}`) })
const ids = (attrs: Record<string, any>) => (attrs.calls as ToolCallView[]).map((call) => call.id).join('+')
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const FoldRow = compileClientComponent(new URL('./FoldRow.vue', import.meta.url), { vue: VueRuntime })
const AssistantMessage = compileClientComponent(new URL('./AssistantMessage.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/assistant/AssistantMarkdown.vue': moduleDefault(Mark('text', (attrs) => attrs.text)),
  '@/components/assistant/cards/QuestionCard.vue': moduleDefault(Mark('question', (attrs) => attrs['call-id'])),
  '@/components/assistant/ChangeLine.vue': moduleDefault(Mark('change', (attrs) => attrs.call.id)),
  '@/components/assistant/FoldRow.vue': moduleDefault(FoldRow),
  '@/components/assistant/MessageCard.vue': moduleDefault(Mark('card', (attrs) => attrs.view.kind)),
  '@/components/assistant/ToolCallDrawer.vue': moduleDefault(Mark('steps', ids)),
  '@/components/assistant/WorkingDots.vue': moduleDefault(Mark('working', (attrs) => attrs.label)),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/CopyButton.vue': moduleDefault(Mark('copy', (attrs) => attrs.value)),
  '@/components/ui/Notice.vue': moduleDefault(defineComponent((_, { attrs, slots }) => () => h('p', { 'data-notice': attrs.tone }, slots.default?.()))),
  '@/lib/assistant/callSummary': callSummary,
  '@/lib/assistant/messageParts': messageParts,
  '@/lib/utils': utils,
})

const chart = { kind: 'chart' } as RenderView
const call = (id: string, name: string, at: number, over: Partial<ToolCallView> = {}): ToolCallView => ({ id, name, input: {}, state: 'done', at, ...over })
const message = (over: Partial<ChatMessage>): ChatMessage => ({ id: 'm', role: 'assistant', text: '', calls: [], at: Date.now(), ...over })
const show = async (over: Partial<ChatMessage>, props: Record<string, unknown> = {}) => (await mountApp(AssistantMessage, { props: { message: message(over), ...props } })).root
const pieces = (root: HostNode) => nodes(root).flatMap((node) => ('data-kind' in node.props ? [content(node)] : []))

describe('AssistantMessage', () => {
  it('reads as one piece in the order it came: text, steps, card, change, text', async () => {
    const root = await show({ text: 'Looking.\n\nHere.\n\nDone.', calls: [call('a', 'list_groups', 8), call('c', 'show_chart', 15, { view: chart }), call('d', 'write_object', 15)] })
    expect(pieces(root)).toEqual(['text:Looking.', 'steps:a', 'text:Here.', 'card:chart', 'change:d', 'text:Done.', 'copy:Looking.\n\nHere.\n\nDone.'])
  })

  it('tells only the text that is still being written so', async () => {
    const texts = async (live: boolean) => nodes(await show({ text: 'Looking.\n\nSo **fa', calls: [call('a', 'list_groups', 8)] }, { live })).filter((node) => node.props['data-kind'] === 'text').map((node) => node.props.writing)
    expect(await texts(true)).toEqual([false, true])
    expect(await texts(false)).toEqual([false, false])
  })

  it('says at its foot what is under way, once, and offers the copy after it', async () => {
    const running = call('a', 'list_groups', 0, { state: 'running' })
    expect(pieces(await show({}, { live: true, workingLabel: 'Thinking' }))).toEqual(['working:Thinking'])
    // These lines name what runs themselves.
    expect(pieces(await show({ calls: [running] }, { live: true, workingLabel: 'Reading your groups' }))).toEqual(['steps:a'])
    expect(pieces(await show({ calls: [call('w', 'write_object', 0, { state: 'running' })] }, { live: true, workingLabel: 'Writing file' }))).toEqual(['change:w'])
    expect(pieces(await show({ text: 'So far.', calls: [running] }, { live: true, workingLabel: 'Reading your groups' }))).toEqual(['steps:a', 'text:So far.', 'working:Reading your groups'])
    expect(pieces(await show({ text: 'So far.' }, { live: true, waiting: true }))).toEqual(['text:So far.'])
    expect(pieces(await show({ text: 'All.' }))).toEqual(['text:All.', 'copy:All.'])
  })

  it('folds a long row of settled changes and keeps what failed or was answered in view', async () => {
    const settled = ['p', 'q', 'r', 's'].map((id) => call(id, 'write_object', 0))
    const root = await show({ calls: [...settled, call('x', 'write_object', 0, { output: { error: 'no' } }), call('n', 'write_object', 0, { state: 'denied', decision: 'declined', note: 'Other' })] })
    expect(pieces(root)).toEqual(['change:x', 'change:n'])
    await click(button(root, '4 changes'))
    expect(pieces(root)).toEqual(['change:p', 'change:q', 'change:r', 'change:s', 'change:x', 'change:n'])
  })

  it('puts the open question last and the time once', async () => {
    const root = await show({ text: 'Which one?', calls: [call('q', 'ask_question', 0, { view: { kind: 'question', title: 'Which?', answers: [], free: true } })] })
    expect(pieces(root).slice(0, 2)).toEqual(['text:Which one?', 'question:q'])
    expect(nodes(root).filter((node) => node.tag === 'time')).toHaveLength(1)
  })

  it('offers a retry on a failed answer, not on a used-up day', async () => {
    expect(content(await show({ error: '500: boom' }, { retryable: true }))).toContain('Retry')
    expect(content(await show({ error: 'All used', limited: true }, { retryable: true }))).not.toContain('Retry')
    expect(content(await show({ error: '500: boom' }))).not.toContain('Retry')
  })

  it('names the model that answered on the page', async () => {
    const model = { providerId: 'p', providerLabel: 'OpenAI', model: 'gpt-x' }
    expect(content(await show({ text: 'Hi', model }, { size: 'full' }))).toContain('gpt-x via OpenAI')
    expect(content(await show({ text: 'Hi', model }))).not.toContain('gpt-x via OpenAI')
  })
})
