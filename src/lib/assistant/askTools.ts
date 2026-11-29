// A question to the person with proposed answers to pick, for any guided builder. The chat shows it
// as a card with the answers as buttons; a picked or typed answer is the tool's result. A question
// changes nothing, so it asks for no approval.
import { jsonSchema, tool, type JSONSchema7, type ToolSet } from 'ai'

export const ASK_TOOL = 'ask_question'
export const MAX_ANSWERS = 6
const MAX_QUESTION = 300
const MAX_ANSWER = 120

export interface QuestionRequest {
  id: string
  question: string
  answers: string[]
  free: boolean
}

/** Shows the question and waits for the person; null when it ends without an answer. */
export type AskPerson = (request: QuestionRequest) => Promise<string | null>

const line = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')

export function askTools(ask: AskPerson): ToolSet {
  return {
    [ASK_TOOL]: tool({
      description:
        `Asks the person one short question with up to ${MAX_ANSWERS} proposed answers shown as buttons, and `
        + 'waits for the answer, which comes back as the result. Set free when a typed answer is welcome too. '
        + 'Ask one question at a time; a question changes nothing.',
      inputSchema: jsonSchema<{ question: string; answers: string[]; free?: boolean }>({
        type: 'object',
        properties: {
          question: { type: 'string' },
          answers: { type: 'array', items: { type: 'string' }, maxItems: MAX_ANSWERS },
          free: { type: 'boolean' },
        },
        required: ['question', 'answers'],
      } as JSONSchema7),
      execute: async (input, { toolCallId }) => {
        const question = line(input.question, MAX_QUESTION)
        const answers = [...new Set((Array.isArray(input.answers) ? input.answers : []).map((entry) => line(entry, MAX_ANSWER)).filter(Boolean))]
        if (!question) return { error: 'Give the question.' }
        if (answers.length > MAX_ANSWERS) return { error: `Offer at most ${MAX_ANSWERS} answers.` }
        const free = input.free === true || !answers.length
        const answer = await ask({ id: toolCallId, question, answers, free })
        return answer === null ? { error: 'The person gave no answer.' } : { answer }
      },
    }),
  }
}
