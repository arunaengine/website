// One assistant turn: the model streams, its tool calls run in the browser and
// the loop continues until the model answers without calling anything.
import {
  APICallError,
  streamText,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from 'ai'
import type { MessageSource } from '@/lib/assistant/citations'
import { ASK_TOOL } from '@/lib/assistant/askTools'
import { errorMessage } from '@/lib/utils'

export type StreamProviderOptions = Parameters<typeof streamText>[0]['providerOptions']

/** Bound on one turn, so a looping model cannot run away with the session. */
export const MAX_STEPS = 16

/** Steps since the person last answered a question; the bound counts from there. */
export function stepsSinceAnswer(steps: ReadonlyArray<{ toolCalls: ReadonlyArray<{ toolName: string }> }>): number {
  let count = 0
  for (let at = steps.length - 1; at >= 0 && !steps[at]!.toolCalls.some((call) => call.toolName === ASK_TOOL); at--) count++
  return count
}

export interface TurnHandlers {
  onText: (delta: string) => void
  onToolCall: (call: { id: string; name: string; input: unknown }) => void
  onToolResult: (result: { id: string; output: unknown }) => void
  onToolError: (failure: { id: string; message: string }) => void
  /** A web page the provider's search drew on. */
  onSource?: (source: MessageSource) => void
}

export interface TurnOptions extends TurnHandlers {
  model: LanguageModel
  system: string
  messages: ModelMessage[]
  tools: ToolSet
  maxSteps?: number
  abortSignal?: AbortSignal
  providerOptions?: StreamProviderOptions
  maxOutputTokens?: number
  /** Retries the SDK makes on a failed call; unset keeps its default. */
  maxRetries?: number
}

export interface TurnResult {
  /**
   * Everything the model produced, to append to the conversation. A failed turn still carries
   * its finished steps and a note on cut-off tool calls, so no applied change runs twice.
   */
  messages: ModelMessage[]
  error?: string
  /** Set when the realm assistant's daily limit refused the turn. */
  limited?: true
}

/** How much of a provider's reason is kept; the message is stored with the turn on the node. */
const MAX_REASON_CHARS = 200

// The reason inside a provider's error body, in the OpenAI or the Anthropic
// shape. Only its first line, so an echoed request header is never stored.
function providerReason(body: string | undefined): string {
  if (!body) return ''
  try {
    const parsed: unknown = JSON.parse(body)
    const outer = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
    const inner = outer.error && typeof outer.error === 'object' ? (outer.error as Record<string, unknown>) : outer
    return typeof inner.message === 'string' ? (inner.message.split(/\r?\n/)[0] ?? '').slice(0, MAX_REASON_CHARS) : ''
  } catch {
    return ''
  }
}

/** The realm assistant's refusal at its daily limit, with when it resets; null for any other error. */
export function limitMessage(error: unknown, now = Date.now()): string | null {
  if (!APICallError.isInstance(error) || error.statusCode !== 429 || !error.responseBody) return null
  let body: { code?: unknown; quota?: { limit?: unknown } }
  try {
    body = JSON.parse(error.responseBody)
  } catch {
    return null
  }
  if (body.code !== 'assistant_quota_exhausted') return null
  const limit = typeof body.quota?.limit === 'number' ? body.quota.limit : null
  const wait = Number(error.responseHeaders?.['retry-after'])
  const reset = Number.isFinite(wait)
    ? ` It resets at ${new Date(now + wait * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
    : ''
  const used = limit === null ? 'all calls' : `all ${limit} calls`
  return `You used ${used} of the realm assistant for today.${reset} You can still use your own provider.`
}

/** A provider failure the way the panel shows it: the HTTP code, then why. */
export function providerErrorMessage(error: unknown): string {
  if (APICallError.isInstance(error)) {
    const status = error.statusCode ? `${error.statusCode}: ` : ''
    const reason = providerReason(error.responseBody)
    return reason && reason !== error.message ? `${status}${error.message}: ${reason}` : `${status}${error.message}`
  }
  return errorMessage(error)
}

/** The note on tool calls that ran in a step the failure cut off; null when there were none. */
export function cutOffNote(calls: ReadonlyMap<string, { name: string; outcome: string }>): ModelMessage | null {
  if (!calls.size) return null
  const list = [...calls].map(([id, call]) => `${call.name} (${id}): ${call.outcome}`).join('; ')
  return {
    role: 'assistant',
    content: `The turn failed after these tool calls started. Do not run them again without asking: ${list}.`,
  }
}

/**
 * The finished steps of a failed turn as history: a tool call without its result would break
 * the next request, so it leaves the messages and the note names it with what is known of it.
 */
export function partialTurn(finished: ModelMessage[], calls: ReadonlyMap<string, { name: string; outcome: string }>): ModelMessage[] {
  const answered = new Set(finished.flatMap((message) => typeof message.content === 'string'
    ? []
    : message.content.flatMap((part) => (part.type === 'tool-result' ? [part.toolCallId] : []))))
  const kept = finished.flatMap((message) => {
    if (message.role !== 'assistant' || typeof message.content === 'string') return [message]
    const content = message.content.filter((part) => part.type !== 'tool-call' || answered.has(part.toolCallId))
    return content.length ? [{ ...message, content }] : []
  })
  const note = cutOffNote(new Map([...calls].filter(([id]) => !answered.has(id))))
  return note ? [...kept, note] : kept
}

const UNKNOWN = 'outcome unknown'

/** The tools with each run told first: the SDK may start a tool before the stream names its call. */
function announcedTools(tools: ToolSet, announce: (call: { id: string; name: string; input: unknown }) => void): ToolSet {
  return Object.fromEntries(Object.entries(tools).map(([name, tool]) => {
    const execute = tool.execute
    if (!execute) return [name, tool]
    const run: typeof execute = (input, context) => {
      announce({ id: context.toolCallId, name, input })
      return execute(input, context)
    }
    return [name, { ...tool, execute: run }]
  })) as ToolSet
}

function stopNote(reason: string, maxSteps: number): string | undefined {
  if (reason === 'tool-calls') return `Stopped after ${maxSteps} steps. Ask me to continue if you want me to go on.`
  if (reason === 'length') return 'The answer hit the output limit and may be cut short. Ask me to continue if you need the rest.'
  if (reason === 'content-filter') return 'The provider stopped the answer with a content filter.'
  return undefined
}

export async function runTurn(options: TurnOptions): Promise<TurnResult> {
  // What already ran stays with a failed turn: the steps that finished, and the tool calls of
  // the step the failure cut off.
  const finished: ModelMessage[] = []
  const cut = new Map<string, { name: string; outcome: string }>()
  const partial = () => partialTurn(finished, cut)
  const maxSteps = options.maxSteps ?? MAX_STEPS
  const announce = (call: { id: string; name: string; input: unknown }) => {
    // Some providers use an id again in a later step, so only a call still running is known.
    if (cut.get(call.id)?.outcome === UNKNOWN) return
    cut.set(call.id, { name: call.name, outcome: UNKNOWN })
    options.onToolCall(call)
  }
  const result = streamText({
    model: options.model,
    system: options.system,
    messages: options.messages,
    tools: announcedTools(options.tools, announce),
    stopWhen: ({ steps }) => stepsSinceAnswer(steps) >= maxSteps,
    abortSignal: options.abortSignal,
    providerOptions: options.providerOptions,
    maxOutputTokens: options.maxOutputTokens,
    ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }),
    onStepEnd: (step) => {
      finished.push(...step.response.messages)
    },
  })

  let failure: string | undefined
  let limited: true | undefined
  const fail = (error: unknown) => {
    const limit = limitMessage(error)
    if (limit) limited = true
    return limit ?? providerErrorMessage(error)
  }
  // Text the model writes after a tool step is its own block; a blank line keeps
  // it from running into the sentence before the call.
  let written = false
  try {
    for await (const part of result.stream) {
      if (part.type === 'text-start') {
        if (written) options.onText('\n\n')
        written = false
      } else if (part.type === 'text-delta') {
        if (part.text) written = true
        options.onText(part.text)
      } else if (part.type === 'tool-call') {
        announce({ id: part.toolCallId, name: part.toolName, input: part.input })
      } else if (part.type === 'tool-result') {
        const call = cut.get(part.toolCallId)
        if (call) call.outcome = 'completed'
        options.onToolResult({ id: part.toolCallId, output: part.output })
      } else if (part.type === 'tool-error') {
        const call = cut.get(part.toolCallId)
        if (call) call.outcome = 'failed, its change may be partly applied'
        options.onToolError({ id: part.toolCallId, message: providerErrorMessage(part.error) })
      } else if (part.type === 'source') {
        if (part.sourceType === 'url') options.onSource?.({ url: part.url, ...(part.title ? { title: part.title } : {}) })
      } else if (part.type === 'error') {
        failure ??= fail(part.error)
      }
    }
    if (failure) return { messages: partial(), error: failure, ...(limited ? { limited } : {}) }
    const [messages, reason] = await Promise.all([result.responseMessages, result.finishReason])
    return { messages, error: stopNote(reason, maxSteps), ...(limited ? { limited } : {}) }
  } catch (cause) {
    const error = fail(cause)
    return { messages: partial(), error, ...(limited ? { limited } : {}) }
  }
}
