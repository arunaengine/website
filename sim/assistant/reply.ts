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
  const page = pageOf(messages.filter((message) => message.role === 'system' || message.role === 'developer').map((message) => textOf(message.content)).join('\n'))
  return {
    asked: last < 0 ? '' : textOf(messages[last]!.content),
    previous: said.length ? said[said.length - 1]! : '',
    done,
    first: !messages.some((message) => message.role === 'assistant'),
    tools: new Set((request.tools ?? []).map((tool) => tool.function?.name ?? '').filter(Boolean)),
    now,
    page,
  }
}

/** The lines of the context data the script uses: the route and what the open page names. */
function pageOf(system: string): Record<string, string> {
  const page: Record<string, string> = {}
  for (const [, name, value] of system.matchAll(/^(route|open page|page [\w ]+): (".*")$/gm)) {
    const text = parsed(value!)
    if (typeof text === 'string') page[name!] = text
  }
  return page
}

/** The tool calls of a step, each with an id of its own. */
function callsOf(step: Step, callId: string) {
  const uses = step.calls ?? (step.call ? [step.call] : [])
  return uses.map((use, index) => ({ id: index ? `${callId}_${index + 1}` : callId, type: 'function', function: { name: use.name, arguments: JSON.stringify(use.input) } }))
}

function chunks(text: string): string[] {
  return text.match(/[\s\S]{1,48}(?:\s|$)|[\s\S]{1,48}/g) ?? []
}

function streamed(step: Step, id: string, created: number, callId: string): Response {
  const frame = (delta: unknown, finish: string | null = null) =>
    `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: SCRIPTED_MODEL, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
  const frames = [frame({ role: 'assistant', content: '' })]
  for (const piece of chunks(step.text)) frames.push(frame({ content: piece }))
  const calls = callsOf(step, callId)
  calls.forEach((entry, index) => frames.push(frame({ tool_calls: [{ index, ...entry }] })))
  frames.push(frame({}, calls.length ? 'tool_calls' : 'stop'), 'data: [DONE]\n\n')
  return new Response(frames.join(''), { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } })
}

function whole(step: Step, id: string, created: number, callId: string): Response {
  const calls = callsOf(step, callId)
  const message = { role: 'assistant', content: step.text || null, ...(calls.length ? { tool_calls: calls } : {}) }
  return Response.json({ id, object: 'chat.completion', created, model: SCRIPTED_MODEL, choices: [{ index: 0, message, finish_reason: calls.length ? 'tool_calls' : 'stop' }] })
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
