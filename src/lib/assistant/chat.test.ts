import { describe, expect, it, vi } from 'vitest'
import { APICallError, dynamicTool, jsonSchema, type ToolSet } from 'ai'
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import { cutOffNote, limitMessage, partialTurn, providerErrorMessage, runTurn } from './chat'
import { DENIAL_MESSAGE } from './types'

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}

function textStream(text: string, finishReason: 'stop' | 'length' | 'content-filter' = 'stop') {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: 'stream-start' as const, warnings: [] },
        { type: 'text-start' as const, id: '1' },
        { type: 'text-delta' as const, id: '1', delta: text },
        { type: 'text-end' as const, id: '1' },
        { type: 'finish' as const, finishReason: { unified: finishReason, raw: undefined }, usage: USAGE },
      ],
    }),
  }
}

function toolCallStream(toolName: string, input: Record<string, unknown>) {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: 'stream-start' as const, warnings: [] },
        {
          type: 'tool-call' as const,
          toolCallId: 'call-1',
          toolName,
          input: JSON.stringify(input),
        },
        { type: 'finish' as const, finishReason: { unified: 'tool-calls' as const, raw: undefined }, usage: USAGE },
      ],
    }),
  }
}

function handlers() {
  return {
    text: [] as string[],
    calls: [] as Array<{ id: string; name: string; input: unknown }>,
    results: [] as Array<{ id: string; output: unknown }>,
    errors: [] as Array<{ id: string; message: string }>,
    sources: [] as Array<{ url: string; title?: string }>,
  }
}

function options(model: MockLanguageModelV4, tools: ToolSet, sink: ReturnType<typeof handlers>) {
  return {
    model,
    system: 'be brief',
    messages: [{ role: 'user' as const, content: 'hello' }],
    tools,
    onText: (delta: string) => sink.text.push(delta),
    onToolCall: (call: { id: string; name: string; input: unknown }) => sink.calls.push(call),
    onToolResult: (result: { id: string; output: unknown }) => sink.results.push(result),
    onToolError: (failure: { id: string; message: string }) => sink.errors.push(failure),
    onSource: (source: { url: string; title?: string }) => sink.sources.push(source),
  }
}

describe('runTurn', () => {
  it('streams text deltas and returns the response messages', async () => {
    const sink = handlers()
    const model = new MockLanguageModelV4({ doStream: textStream('hi there') })

    const result = await runTurn(options(model, {}, sink))

    expect(sink.text).toEqual(['hi there'])
    expect(result.error).toBeUndefined()
    expect(result.messages.length).toBeGreaterThan(0)
  })

  it('hands the web pages a search drew on to the caller', async () => {
    const sink = handlers()
    const model = new MockLanguageModelV4({
      doStream: {
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start' as const, warnings: [] },
            { type: 'source' as const, sourceType: 'url' as const, id: 's-1', url: 'https://example.test/a', title: 'Example page' },
            { type: 'source' as const, sourceType: 'url' as const, id: 's-2', url: 'https://example.test/b' },
            { type: 'text-start' as const, id: '1' },
            { type: 'text-delta' as const, id: '1', delta: 'See the page.' },
            { type: 'text-end' as const, id: '1' },
            { type: 'finish' as const, finishReason: { unified: 'stop' as const, raw: undefined }, usage: USAGE },
          ],
        }),
      },
    })

    await runTurn(options(model, {}, sink))

    expect(sink.sources).toEqual([
      { url: 'https://example.test/a', title: 'Example page' },
      { url: 'https://example.test/b' },
    ])
  })

  it('keeps a blank line between text the model writes in separate blocks', async () => {
    const sink = handlers()
    const model = new MockLanguageModelV4({
      doStream: {
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start' as const, warnings: [] },
            { type: 'text-start' as const, id: '1' },
            { type: 'text-delta' as const, id: '1', delta: 'Added the rule.' },
            { type: 'text-end' as const, id: '1' },
            { type: 'text-start' as const, id: '2' },
            { type: 'text-delta' as const, id: '2', delta: 'Next, the licence.' },
            { type: 'text-end' as const, id: '2' },
            { type: 'finish' as const, finishReason: { unified: 'stop' as const, raw: undefined }, usage: USAGE },
          ],
        }),
      },
    })

    await runTurn(options(model, {}, sink))

    expect(sink.text.join('')).toBe('Added the rule.\n\nNext, the licence.')
  })

  it('runs a tool call and feeds its result back for a second step', async () => {
    const sink = handlers()
    const execute = vi.fn(async () => ({ buckets: ['a'] }))
    const tools: ToolSet = {
      list_buckets: dynamicTool({
        description: 'lists',
        inputSchema: jsonSchema({ type: 'object', properties: {} }),
        execute,
      }),
    }
    const model = new MockLanguageModelV4({
      doStream: [toolCallStream('list_buckets', {}), textStream('one bucket')],
    })

    const result = await runTurn(options(model, tools, sink))

    expect(execute).toHaveBeenCalledOnce()
    expect(sink.calls).toEqual([{ id: 'call-1', name: 'list_buckets', input: {} }])
    expect(sink.results).toEqual([{ id: 'call-1', output: { buckets: ['a'] } }])
    expect(sink.text).toEqual(['one bucket'])
    expect(result.error).toBeUndefined()
  })

  it('announces each call once and before its tool runs, also when a reply arrives in one piece', async () => {
    const order: string[] = []
    const call = (id: string) => ({ type: 'tool-call' as const, toolCallId: id, toolName: 'ask', input: '{"q":"when"}' })
    let step = 0
    const model = new MockLanguageModelV4({
      doStream: async () => (step++ > 0 ? textStream('done') : {
        stream: simulateReadableStream({
          initialDelayInMs: null,
          chunkDelayInMs: null,
          chunks: [
            { type: 'stream-start' as const, warnings: [] },
            call('a'),
            call('b'),
            { type: 'finish' as const, finishReason: { unified: 'tool-calls' as const, raw: undefined }, usage: USAGE },
          ],
        }),
      }),
    })
    const ask = dynamicTool({
      description: 'asks',
      inputSchema: jsonSchema({ type: 'object' }),
      execute: async (_input, { toolCallId }) => {
        order.push(`run ${toolCallId}`)
        return 'answer'
      },
    })
    const sink = handlers()

    await runTurn({
      ...options(model, { ask }, sink),
      onToolCall: ({ id, name, input }) => order.push(`call ${id} ${name} ${JSON.stringify(input)}`),
    })

    for (const id of ['a', 'b']) {
      const announced = order.indexOf(`call ${id} ask {"q":"when"}`)
      expect(announced).toBeGreaterThanOrEqual(0)
      expect(announced).toBeLessThan(order.indexOf(`run ${id}`))
    }
    expect(order).toHaveLength(4)
  })

  it('reports a denial as a plain tool result the model can read', async () => {
    // A denied write must not look like a transport failure to the model.
    const sink = handlers()
    const tools: ToolSet = {
      write_object: dynamicTool({
        description: 'writes',
        inputSchema: jsonSchema({ type: 'object', properties: {} }),
        execute: async () => ({ error: DENIAL_MESSAGE }),
      }),
    }
    const model = new MockLanguageModelV4({
      doStream: [toolCallStream('write_object', { key: 'k' }), textStream('understood')],
    })

    await runTurn(options(model, tools, sink))

    expect(sink.results).toEqual([{ id: 'call-1', output: { error: DENIAL_MESSAGE } }])
    expect(sink.errors).toEqual([])
  })

  it('surfaces a failing tool as a tool error', async () => {
    const sink = handlers()
    const tools: ToolSet = {
      read_object: dynamicTool({
        description: 'reads',
        inputSchema: jsonSchema({ type: 'object', properties: {} }),
        execute: async () => {
          throw new Error('object is gone')
        },
      }),
    }
    const model = new MockLanguageModelV4({
      doStream: [toolCallStream('read_object', {}), textStream('sorry')],
    })

    await runTurn(options(model, tools, sink))

    expect(sink.errors).toEqual([{ id: 'call-1', message: 'object is gone' }])
  })

  it('answers a provider failure instead of throwing', async () => {
    const sink = handlers()
    const model = new MockLanguageModelV4({
      doStream: async () => {
        throw new APICallError({
          message: 'rate limited',
          statusCode: 429,
          url: 'https://node/api/v1/proxy',
          requestBodyValues: {},
          isRetryable: false,
        })
      },
    })

    const result = await runTurn({ ...options(model, {}, sink), maxSteps: 1 })

    expect(result.error).toBe('429: rate limited')
    expect(result.messages).toEqual([])
  })

  it('notes when a turn stops at its step limit', async () => {
    const sink = handlers()
    const execute = vi.fn(async () => ({ ok: true }))
    const tools: ToolSet = {
      list_buckets: dynamicTool({
        description: 'lists',
        inputSchema: jsonSchema({ type: 'object', properties: {} }),
        execute,
      }),
    }
    const model = new MockLanguageModelV4({
      doStream: async () => toolCallStream('list_buckets', {}),
    })

    const result = await runTurn({ ...options(model, tools, sink), maxSteps: 2 })

    expect(execute).toHaveBeenCalledTimes(2)
    expect(result.error).toContain('2 steps')
  })

  it('notes when the model stops at its output limit or a content filter', async () => {
    const cut = await runTurn(options(new MockLanguageModelV4({ doStream: textStream('half an answer', 'length') }), {}, handlers()))
    expect(cut.error).toContain('output limit')
    expect(cut.messages.length).toBeGreaterThan(0)

    const filtered = await runTurn(options(new MockLanguageModelV4({ doStream: textStream('partial', 'content-filter') }), {}, handlers()))
    expect(filtered.error).toContain('content filter')
  })
})

describe('providerErrorMessage', () => {
  it('prefixes the http code of an api failure', () => {
    const error = new APICallError({
      message: 'bad request',
      statusCode: 400,
      url: 'https://node',
      requestBodyValues: {},
    })
    expect(providerErrorMessage(error)).toBe('400: bad request')
  })

  it('falls back to the plain message without a code', () => {
    expect(providerErrorMessage(new Error('offline'))).toBe('offline')
  })

  it('adds the reason the provider put in the body', () => {
    const failed = (responseBody: string) => new APICallError({
      message: 'Bad Request',
      statusCode: 400,
      url: 'https://node',
      requestBodyValues: {},
      responseBody,
    })

    expect(providerErrorMessage(failed('{"error":{"message":"max_tokens is too large","type":"invalid_request_error"}}')))
      .toBe('400: Bad Request: max_tokens is too large')
    expect(providerErrorMessage(failed('{"type":"error","message":"credit balance is too low"}')))
      .toBe('400: Bad Request: credit balance is too low')
    expect(providerErrorMessage(failed(JSON.stringify({ error: { message: 'x'.repeat(400) } }))))
      .toBe(`400: Bad Request: ${'x'.repeat(200)}`)
    // The stored reason ends at the first line, so an echoed header never lands in the chat.
    expect(providerErrorMessage(failed(JSON.stringify({ error: { message: 'no key\nAuthorization: Bearer sk-1' } }))))
      .toBe('400: Bad Request: no key')
    expect(providerErrorMessage(failed('<html>Bad Gateway</html>'))).toBe('400: Bad Request')
  })
})

describe('realm assistant daily limit', () => {
  function refusal(body: unknown, headers: Record<string, string> = { 'retry-after': '3600' }) {
    return new APICallError({
      message: 'Too Many Requests',
      url: 'https://node.test/proxy/v1/chat/completions',
      requestBodyValues: {},
      statusCode: 429,
      responseHeaders: headers,
      responseBody: JSON.stringify(body),
    })
  }
  const exhausted = {
    error: 'daily assistant limit reached',
    code: 'assistant_quota_exhausted',
    quota: { scope: 'user', dimension: 'assistant_requests', observed: 50, requested: 1, limit: 50 },
  }

  it('names the limit, the reset time and the way out', () => {
    const now = new Date(2026, 10, 2, 23, 0).getTime()
    const reset = new Date(now + 3_600_000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

    expect(limitMessage(refusal(exhausted), now)).toBe(
      `You used all 50 calls of the realm assistant for today. It resets at ${reset}. You can still use your own provider.`,
    )
  })

  it('leaves other refusals to the normal message', () => {
    expect(limitMessage(refusal({ error: 'too many requests', code: 'rate_limited' }))).toBeNull()
    expect(limitMessage(new Error('429'))).toBeNull()
  })

  it('marks the turn as limited', async () => {
    const model = new MockLanguageModelV4({ doStream: async () => { throw refusal(exhausted) } })

    const result = await runTurn({
      model,
      system: 'test',
      messages: [{ role: 'user', content: 'hi' }],
      tools: {},
      maxRetries: 0,
      onText: () => {},
      onToolCall: () => {},
      onToolResult: () => {},
      onToolError: () => {},
    })

    expect(result.limited).toBe(true)
    expect(result.error).toContain('You used all 50 calls')
  })
})

describe('a turn that fails after its tools ran', () => {
  function writeTool(execute: () => Promise<unknown>): ToolSet {
    return {
      write_object: dynamicTool({ description: 'writes', inputSchema: jsonSchema({ type: 'object', properties: {} }), execute }),
    }
  }
  const refusal = () => new APICallError({ message: 'Bad Gateway', statusCode: 502, url: 'https://p.test', requestBodyValues: {}, isRetryable: false })

  it('keeps the tool call and its result when the next step fails', async () => {
    const sink = handlers()
    const execute = vi.fn(async () => ({ written: 'k' }))
    const model = new MockLanguageModelV4({
      doStream: async () => {
        if (execute.mock.calls.length) throw refusal()
        return toolCallStream('write_object', { key: 'k' })
      },
    })

    const result = await runTurn({ ...options(model, writeTool(execute), sink), maxRetries: 0 })

    expect(execute).toHaveBeenCalledOnce()
    expect(result.error).toBe('502: Bad Gateway')
    expect(result.messages.map((message) => message.role)).toEqual(['assistant', 'tool'])
    expect(JSON.stringify(result.messages)).toContain('"toolCallId":"call-1"')
    expect(JSON.stringify(result.messages[1])).toContain('written')
  })

  it('names a call whose step the failure cut off', async () => {
    const sink = handlers()
    const broken = {
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'stream-start', warnings: [] })
          controller.enqueue({ type: 'tool-call', toolCallId: 'call-9', toolName: 'write_object', input: '{}' })
          controller.enqueue({ type: 'error', error: refusal() })
          controller.close()
        },
      }),
    }
    const model = new MockLanguageModelV4({ doStream: async () => broken })

    const result = await runTurn({ ...options(model, writeTool(async () => ({ written: 'k' })), sink), maxRetries: 0 })

    expect(result.error).toBe('502: Bad Gateway')
    // The call has no result, so it leaves the history and only the note names it.
    expect(result.messages).toHaveLength(1)
    const note = result.messages.at(-1)
    expect(note?.role).toBe('assistant')
    expect(String(note?.content)).toMatch(/^The turn failed after these tool calls started\. Do not run them again without asking: write_object \(call-9\): /)
  })

  it('hands back nothing for a turn that failed before any tool ran', async () => {
    const model = new MockLanguageModelV4({ doStream: async () => { throw refusal() } })
    const result = await runTurn({ ...options(model, {}, handlers()), maxRetries: 0 })
    expect(result.messages).toEqual([])
  })
})

describe('cutOffNote', () => {
  it('lists each cut-off call with its outcome', () => {
    const note = cutOffNote(new Map([
      ['c1', { name: 'write_object', outcome: 'completed' }],
      ['c2', { name: 'delete_object', outcome: 'outcome unknown' }],
    ]))
    expect(note).toEqual({
      role: 'assistant',
      content: 'The turn failed after these tool calls started. Do not run them again without asking: write_object (c1): completed; delete_object (c2): outcome unknown.',
    })
    expect(cutOffNote(new Map())).toBeNull()
  })
})

describe('partialTurn', () => {
  it('keeps answered calls, provider results and text, and notes the rest', () => {
    const kept = partialTurn([
      { role: 'assistant', content: [
        { type: 'text', text: 'Writing both.' },
        { type: 'tool-call', toolCallId: 'a', toolName: 'write_object', input: {} },
        { type: 'tool-call', toolCallId: 'b', toolName: 'delete_object', input: {} },
      ] },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'a', toolName: 'write_object', output: { type: 'json', value: 'ok' } }] },
      { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'c', toolName: 'move_object', input: {} }] },
    ], new Map([
      ['a', { name: 'write_object', outcome: 'completed' }],
      ['b', { name: 'delete_object', outcome: 'completed' }],
      ['c', { name: 'move_object', outcome: 'outcome unknown' }],
    ]))

    expect(kept.map((message) => message.role)).toEqual(['assistant', 'tool', 'assistant'])
    expect(kept[0].content).toEqual([
      { type: 'text', text: 'Writing both.' },
      { type: 'tool-call', toolCallId: 'a', toolName: 'write_object', input: {} },
    ])
    expect(kept[2].content).toContain('delete_object (b): completed; move_object (c): outcome unknown')
  })
})
