import { describe, expect, it, vi } from 'vitest'
import { ASK_TOOL, askTools, type QuestionRequest } from '@/lib/assistant/askTools'
import { stepsSinceAnswer } from '@/lib/assistant/chat'

async function call(ask: (request: QuestionRequest) => Promise<string | null>, input: unknown) {
  const entry = askTools(ask)[ASK_TOOL]
  if (!entry?.execute) throw new Error('no ask tool')
  return entry.execute(input as never, { toolCallId: 'call-1', messages: [], context: undefined })
}

describe('ask_question', () => {
  it('shows the question with its answers and returns the answer as the result', async () => {
    const ask = vi.fn(async () => 'Every day at 02:00')

    const result = await call(ask, { question: ' When should it start?\n', answers: ['Every day at 02:00', 'Every day at 02:00', 'At 23:00'], free: true })

    expect(ask).toHaveBeenCalledWith({ id: 'call-1', question: 'When should it start?', answers: ['Every day at 02:00', 'At 23:00'], free: true })
    expect(result).toEqual({ answer: 'Every day at 02:00' })
  })

  it('takes a typed answer when no answers are proposed, and says when none came', async () => {
    const ask = vi.fn(async (_request: QuestionRequest): Promise<string | null> => null)

    expect(await call(ask, { question: 'What should it be called?', answers: [] })).toEqual({ error: 'The person gave no answer.' })
    expect(ask.mock.calls[0]![0].free).toBe(true)
  })

  it('refuses an empty question and too many answers without asking', async () => {
    const ask = vi.fn(async () => 'x')

    expect(await call(ask, { question: ' ', answers: ['a'] })).toEqual({ error: 'Give the question.' })
    expect(await call(ask, { question: 'Which?', answers: ['1', '2', '3', '4', '5', '6', '7'] })).toEqual({ error: 'Offer at most 6 answers.' })
    expect(ask).not.toHaveBeenCalled()
  })
})

describe('the step bound of a turn', () => {
  it('counts from the last question the person answered', () => {
    const plain = { toolCalls: [{ toolName: 'read_workflow_draft' }] }
    const asked = { toolCalls: [{ toolName: ASK_TOOL }] }

    expect(stepsSinceAnswer([plain, plain, plain])).toBe(3)
    expect(stepsSinceAnswer([plain, plain, asked, plain])).toBe(1)
    expect(stepsSinceAnswer([plain, asked])).toBe(0)
  })
})
