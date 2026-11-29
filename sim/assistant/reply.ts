// Answers an OpenAI chat completions request from the script, streamed as server-sent events
// when the request asks for a stream, else as one completion. No model and no outside request.
import { nextStep, type Done, type Step } from './script'

export const SCRIPTED_MODEL = 'scripted-example'

interface ChatMessage {
  role: string
  content?: unknown
  tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>
  tool_call_id?: string
}

export interface CompletionRequest {
  model?: string
  messages?: ChatMessage[]
  tools?: Array<{ function?: { name?: string } }>
  stream?: boolean
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((part) => (part && typeof part === 'object' && typeof part.text === 'string' ? part.text : '')).join('\n')
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** What the script needs from the conversation: the last request and the calls since then. */
export function turnOf(request: CompletionRequest, now: number) {
  const messages = Array.isArray(request.messages) ? request.messages : []
  const last = messages.map((message) => message.role).lastIndexOf('user')
  const done: Done[] = []
  for (const message of messages.slice(last + 1)) {
    for (const entry of message.tool_calls ?? []) {
      const output = messages.find((reply) => reply.role === 'tool' && reply.tool_call_id === entry.id)
      if (!output) continue
      const input = parsed(entry.function.arguments)
      done.push({ name: entry.function.name, input: input && typeof input === 'object' ? (input as Record<string, unknown>) : {}, output: parsed(textOf(output.content)) })
    }
  }
  // What the assistant said last, a question it asked through ask_question included.
  const said = messages.slice(0, Math.max(last, 0)).filter((message) => message.role === 'assistant').map((message) => [
    textOf(message.content),
    ...(message.tool_calls ?? []).filter((entry) => entry.function.name === 'ask_question').map((entry) => String((parsed(entry.function.arguments) as { question?: unknown })?.question ?? '')),
  ].join('\n').trim()).filter(Boolean)
  return {
    asked: last < 0 ? '' : textOf(messages[last]!.content),
    previous: said.length ? said[said.length - 1]! : '',
    done,
    first: !messages.some((message) => message.role === 'assistant'),
    tools: new Set((request.tools ?? []).map((tool) => tool.function?.name ?? '').filter(Boolean)),
    now,
  }
}

function chunks(text: string): string[] {
  return text.match(/[\s\S]{1,48}(?:\s|$)|[\s\S]{1,48}/g) ?? []
}

function streamed(step: Step, id: string, created: number, callId: string): Response {
  const frame = (delta: unknown, finish: string | null = null) =>
    `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: SCRIPTED_MODEL, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
  const frames = [frame({ role: 'assistant', content: '' })]
  for (const piece of chunks(step.text)) frames.push(frame({ content: piece }))
  if (step.call) frames.push(frame({ tool_calls: [{ index: 0, id: callId, type: 'function', function: { name: step.call.name, arguments: JSON.stringify(step.call.input) } }] }))
  frames.push(frame({}, step.call ? 'tool_calls' : 'stop'), 'data: [DONE]\n\n')
  return new Response(frames.join(''), { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } })
}

function whole(step: Step, id: string, created: number, callId: string): Response {
  const calls = step.call ? [{ id: callId, type: 'function', function: { name: step.call.name, arguments: JSON.stringify(step.call.input) } }] : undefined
  const message = { role: 'assistant', content: step.text || null, ...(calls ? { tool_calls: calls } : {}) }
  return Response.json({ id, object: 'chat.completion', created, model: SCRIPTED_MODEL, choices: [{ index: 0, message, finish_reason: calls ? 'tool_calls' : 'stop' }] })
}

/** One scripted completion; `nextId` gives the completion and tool call ids. */
export function completion(request: CompletionRequest, now: number, nextId: (kind: string) => string): Response {
  if (request.model !== SCRIPTED_MODEL) return Response.json({ error: { message: `The scripted example serves only the model ${SCRIPTED_MODEL}.`, type: 'invalid_request_error' } }, { status: 404 })
  const step = nextStep(turnOf(request, now))
  const id = `chatcmpl-${nextId('completion')}`
  const created = Math.floor(now / 1000)
  const callId = `call_${nextId('call')}`
  return request.stream ? streamed(step, id, created, callId) : whole(step, id, created, callId)
}
