import { describe, expect, it } from 'vitest'
import { messageParts, questionsOf } from './messageParts'
import type { ChatMessage, RenderView, ToolCallView } from './types'

const chart = { kind: 'chart', title: 'Sizes', chart: 'bar', labels: [], series: [] } as RenderView
const actions = { kind: 'actions', title: 'Next', actions: [] } as RenderView
const question = { kind: 'question', title: 'Which?', answers: [], free: true } as RenderView
const call = (id: string, name: string, at?: number, over: Partial<ToolCallView> = {}): ToolCallView => ({ id, name, input: {}, state: 'done', ...(at === undefined ? {} : { at }), ...over })
const message = (text: string, calls: ToolCallView[]): ChatMessage => ({ id: 'm', role: 'assistant', text, calls, at: 1 })
const said = (parts: ReturnType<typeof messageParts>) => parts.map((part) => (part.kind === 'text' ? part.text : part.kind === 'card' ? `[${part.call.id}]` : `${part.kind}:${part.calls.map((entry) => entry.id).join('+')}`))

describe('messageParts', () => {
  it('puts each piece where it came up and shares one line for all quiet steps', () => {
    const text = 'Looking.\n\nHere it is.\n\nDone.'
    const calls = [call('a', 'list_groups', 8), call('b', 'list_buckets', 8), call('c', 'show_chart', 21, { view: chart }), call('d', 'write_object', 21), call('e', 'search', 21), call('f', 'delete_object', 21)]
    expect(said(messageParts(message(text, calls)))).toEqual(['Looking.', 'steps:a+b+e', 'Here it is.', '[c]', 'changes:d+f', 'Done.'])
  })

  it('leaves every piece that stands in its place while more is written', () => {
    const calls = [call('a', 'list_groups', 8)]
    const before = messageParts(message('Looking.\n\nHe', calls), true)
    const after = messageParts(message('Looking.\n\nHere it is.', [...calls, call('c', 'show_chart', 21, { view: chart })]), true)
    expect(after.slice(0, 3).map((part) => part.key)).toEqual(before.map((part) => part.key))
  })

  it('counts a call that asked, was declined or was approved as a change, whatever its name', () => {
    const calls = [call('a', 'tune_probe', 0, { state: 'approval' }), call('b', 'tune_probe', 0, { state: 'denied' }), call('c', 'tune_probe', 0, { decision: 'approved' }), call('d', 'tune_probe', 0)]
    expect(said(messageParts(message('', calls)))).toEqual(['changes:a+b+c', 'steps:d'])
  })

  it('keeps next steps for the end of a finished answer and questions out of the pieces', () => {
    const calls = [call('n', 'recommend_actions', 0, { view: actions }), call('q', 'ask_question', 0, { view: question })]
    expect(said(messageParts(message('Text.', calls), true))).toEqual(['Text.'])
    expect(said(messageParts(message('Text.', calls)))).toEqual(['Text.', '[n]'])
    expect(questionsOf(message('Text.', calls)).map((entry) => entry.id)).toEqual(['q'])
  })

  it('lays out a chat stored before calls kept their place: steps, text, then the rest', () => {
    const calls = [call('c', 'show_chart', undefined, { view: chart }), call('a', 'list_groups'), call('d', 'write_object')]
    expect(said(messageParts(message('Text.', calls)))).toEqual(['steps:a', 'Text.', '[c]', 'changes:d'])
  })

  it('survives a place behind the end of a shortened text', () => {
    expect(said(messageParts(message('Short.', [call('d', 'write_object', 9_000)])))).toEqual(['Short.', 'changes:d'])
  })
})
