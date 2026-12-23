import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import type { QuestionView } from '@/lib/assistant/types'

const pendingQuestion = ref<string | null>(null)
const answerQuestion = vi.fn(() => true)
const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })

// The frame's own look and its dialog are tested with the frame; here it only holds what the card gives it.
const FrameStub = defineComponent({ inheritAttrs: false, setup: (_, { slots }) => () => h('section', [slots.title?.(), slots.actions?.(), slots.default?.(), slots.footer?.()]) })

const QuestionCard = compileClientComponent(new URL('./QuestionCard.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': icons,
  '@/components/assistant/cards/CardFrame.vue': moduleDefault(FrameStub),
  '@/composables/useAssistantChat': { useAssistantChat: () => ({ pendingQuestion, answerQuestion }) },
})

const VIEW: QuestionView = { kind: 'question', title: 'When at night should it start?', answers: ['Every day at 02:00', 'Every day at 23:00'], free: true }
const answers = (root: Parameters<typeof nodes>[0]) => nodes(root).filter((node) => node.props['data-answer'] !== undefined)

describe('QuestionCard', () => {
  it('offers the answers of the open question as buttons and hands a click back', async () => {
    pendingQuestion.value = 'call-1'
    const { root } = await mountApp(QuestionCard, { props: { view: VIEW, callId: 'call-1' } })

    expect(answers(root).map((node) => content(node))).toEqual(['Every day at 02:00', 'Every day at 23:00'])
    expect(content(root)).toContain('Or type your answer below')
    await click(answers(root)[1]!)
    expect(answerQuestion).toHaveBeenCalledWith('Every day at 23:00')
  })

  it('shows the answer given, and takes no click on an older question', async () => {
    pendingQuestion.value = 'call-2'
    const { root } = await mountApp(QuestionCard, { props: { view: { ...VIEW, answer: 'Every day at 02:00' }, callId: 'call-1' } })
    await flush()

    expect(answers(root)).toHaveLength(0)
    expect(content(root)).toContain('Answer: Every day at 02:00')
  })

  it('says when a question ended without an answer', async () => {
    pendingQuestion.value = null
    const { root } = await mountApp(QuestionCard, { props: { view: VIEW, callId: 'call-1' } })

    expect(answers(root)).toHaveLength(0)
    expect(content(root)).toContain('Not answered')
  })
})
