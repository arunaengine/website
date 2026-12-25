// A turn that fails or stops after its tools ran keeps them in the history, and write
// approvals go one at a time, in order, and end as denied when nobody can answer them.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelMessage, ToolSet } from 'ai'
import type { AssistantProvider, RealmInfoResponse, UserInfoResponse } from '@/lib/api'
import type { ApprovalGate } from '@/lib/assistant/types'

interface TurnCall {
  messages: ModelMessage[]
  tools: ToolSet
  model: unknown
  abortSignal?: AbortSignal
}

// One scripted turn: it gets the options runTurn got and answers like runTurn.
type Script = (options: TurnCall & Record<string, (...args: never[]) => void>) => Promise<{ messages: ModelMessage[]; error?: string; limited?: true }>

const state = vi.hoisted(() => ({
  ready: null as null | { value: AssistantProvider[] },
  scripts: [] as Script[],
  calls: [] as TurnCall[],
  applied: [] as string[],
}))

vi.mock('./useAssistantProviders', async () => {
  const { ref } = await import('vue')
  const ready = ref<AssistantProvider[]>([])
  state.ready = ready
  return {
    useAssistantProviders: () => ({
      centralUnavailable: ref(false),
      ready,
      providers: ready,
      listedModels: ref({}),
      modelErrors: ref({}),
      direct: () => null,
      learnModel: async () => {},
      load: async () => {},
      listModels: async () => [],
      ensureLoaded: () => {},
      refreshCentral: async () => {},
    }),
  }
})

vi.mock('@/lib/assistant/chat', () => ({
  runTurn: async (options: TurnCall & Record<string, (...args: never[]) => void>) => {
    state.calls.push({ messages: options.messages, tools: options.tools, model: options.model })
    const script = state.scripts.shift()
    return script ? script(options) : { messages: [{ role: 'assistant', content: 'answered' }] }
  },
}))
vi.mock('@/lib/assistant/models', () => ({ buildModel: (provider: { provider_id: string }) => ({ id: provider.provider_id }) }))
vi.mock('@/lib/assistant/browserModels', () => ({ buildBrowserModel: () => ({ id: 'browser' }) }))
vi.mock('@/lib/assistant/prompt', () => ({ systemPrompt: () => 'system' }))
// The editor lends one write tool that goes through the approval gate like every write.
vi.mock('./useAssistantEditor', async () => {
  const { shallowRef } = await import('vue')
  return { useAssistantEditor: () => ({ bridge: shallowRef({}) }) }
})
vi.mock('@/lib/assistant/editorTools', async () => {
  const { DENIAL_MESSAGE } = await import('@/lib/assistant/types')
  return {
    editorTools: (_bridge: unknown, gate: ApprovalGate) => ({
      write_object: {
        description: 'writes',
        inputSchema: { type: 'object' },
        execute: async (input: { key: string }, { toolCallId }: { toolCallId: string }) => {
          if (gate.enabled() && !(await gate.ask({ id: toolCallId, name: 'write_object', input }, false))) return { error: DENIAL_MESSAGE }
          state.applied.push(input.key)
          return { written: input.key }
        },
      },
    }),
  }
})

const jobs = vi.hoisted(() => ({ state: 'running' }))
vi.mock('@/lib/jobs', () => ({ getJob: async () => ({ state: jobs.state }) }))
vi.mock('@/lib/assistant/watchLock', () => ({
  WATCH_LOCK_NAME: 'aruna.assistant.watch',
  watchLeadership: () => ({ leading: () => true, claim: async () => true, release: () => {} }),
}))

const stored = new Map<string, string>()
const listeners = new Map<string, () => void>()
vi.stubGlobal('window', {
  location: { origin: 'https://portal.test' },
  addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      stored.set(key, value)
    },
    removeItem: (key: string) => {
      stored.delete(key)
    },
    get length() {
      return stored.size
    },
    key: (index: number) => [...stored.keys()][index] ?? null,
  },
})

const { apiBaseUrl, authToken, realmInfo, userInfo } = await import('./aruna/state')
const { createAssistantChatStore } = await import('@/lib/assistant/chatHistory')
const { CHANGE_MESSAGE, DENIAL_MESSAGE, UNATTENDED_MESSAGE } = await import('@/lib/assistant/types')
const { WATCH_FIRST_DELAY_MS } = await import('@/lib/assistant/watchers')
const { useAssistantChat } = await import('./useAssistantChat')
const { assistantAnswering, assistantApproval } = await import('./assistantState')

const scope = { apiBaseUrl: 'https://node.test', realmId: 'r-1', userId: 'u-1' }

function provider(id: string, label: string): AssistantProvider {
  return {
    provider_id: id,
    kind: 'anthropic',
    label,
    models: [{ id: 'm-1' }],
    default_model: 'm-1',
    status: 'ready',
    created_at: new Date(0).toISOString(),
  }
}

// Calls the write tool the way the SDK does, between its call and its result.
async function write(options: Parameters<Script>[0], id: string, key: string): Promise<ModelMessage[]> {
  options.onToolCall({ id, name: 'write_object', input: { key } } as never)
  const execute = options.tools.write_object.execute as (input: unknown, extra: unknown) => Promise<unknown>
  const output = await execute({ key }, { toolCallId: id })
  options.onToolResult({ id, output } as never)
  return [
    { role: 'assistant', content: [{ type: 'tool-call', toolCallId: id, toolName: 'write_object', input: { key } }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: id, toolName: 'write_object', output: { type: 'json', value: output as never } }] },
  ]
}

function toolResults(messages: ModelMessage[]): string[] {
  return messages.flatMap((message) => message.role === 'tool'
    ? message.content.flatMap((part) => (part.type === 'tool-result' ? [`${part.toolCallId}:${JSON.stringify(part.output)}`] : []))
    : [])
}

async function until(check: () => boolean) {
  await vi.waitFor(() => expect(check()).toBe(true))
}

beforeEach(() => {
  state.scripts.length = 0
  state.calls.length = 0
  state.applied.length = 0
  stored.clear()
  apiBaseUrl.value = scope.apiBaseUrl
  authToken.value = 'token'
  userInfo.value = {
    user: { user_id: scope.userId, name: 'Ada', attributes: {} },
    realm: { realm_id: scope.realmId, roles: [] },
    groups: [],
    preferences: {},
  } as unknown as UserInfoResponse
  if (state.ready) state.ready.value = [provider('p-own', 'Own')]
  useAssistantChat().setAccessMode('supervised')
})

describe('a turn that fails after a tool ran', () => {
  it('hands the tool result to the next turn instead of running the write again', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    chat.setAccessMode('auto')
    state.scripts.push(async (options) => ({ messages: await write(options, 'c1', 'a.txt'), error: '502: Bad Gateway' }))

    await chat.send('write a.txt', { route: '/' })

    expect(state.applied).toEqual(['a.txt'])
    expect(chat.messages.value.at(-1)?.error).toBe('502: Bad Gateway')
    await chat.send('go on', { route: '/' })

    const next = state.calls[1].messages
    expect(next.map((message) => message.role)).toEqual(['user', 'assistant', 'tool', 'user'])
    expect(toolResults(next)).toEqual(['c1:{"type":"json","value":{"written":"a.txt"}}'])
    expect(state.applied).toEqual(['a.txt'])
  })

  it('keeps the history as it was when nothing ran before the failure', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    state.scripts.push(async () => ({ messages: [], error: '502: Bad Gateway' }))

    await chat.send('hello', { route: '/' })
    await chat.send('again', { route: '/' })

    expect(state.calls[1].messages).toEqual([{ role: 'user', content: 'again' }])
  })

  it('keeps the tool calls of a turn the person stopped', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    chat.setAccessMode('auto')
    let stop = () => {}
    state.scripts.push(async (options) => {
      const ran = await write(options, 'c1', 'b.txt')
      await new Promise<void>((resolve) => (stop = resolve))
      return { messages: ran, error: 'The operation was aborted.' }
    })

    const turn = chat.send('write b.txt', { route: '/' })
    await until(() => state.applied.length === 1)
    chat.stopAnswer()
    stop()
    await turn
    await chat.send('go on', { route: '/' })

    expect(toolResults(state.calls[1].messages)).toEqual(['c1:{"type":"json","value":{"written":"b.txt"}}'])
    expect(state.applied).toEqual(['b.txt'])
  })
})

describe('the earlier thinking of a Claude model', () => {
  it('stays out of the next question, whose instructions and tools may differ', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    state.scripts.push(async () => ({
      messages: [{
        role: 'assistant',
        content: [
          { type: 'reasoning', text: '', providerOptions: { anthropic: { signature: 'bound to the first question' } } },
          { type: 'text', text: 'one bucket' },
        ],
      }],
    }))

    await chat.send('what is here', { route: '/buckets/b-1' })
    await chat.send('and here', { route: '/datasets/d-1' })

    expect(state.calls[1].messages).toEqual([
      { role: 'user', content: 'what is here' },
      { role: 'assistant', content: [{ type: 'text', text: 'one bucket' }] },
      { role: 'user', content: 'and here' },
    ])
  })
})

describe('a watcher turn that already changed something', () => {
  /** A chat in Auto whose watched job ended; the answer ran its `tools`, a write by default, and is under way. */
  async function heldUpdate(tools: Script = async (options) => ({ messages: await write(options, 'c1', 'b.txt') })) {
    const chat = useAssistantChat()
    chat.newChat()
    chat.setAccessMode('auto')
    jobs.state = 'running'
    state.scripts.push(async (options) => {
      const watch = options.tools.watch_progress.execute as (input: unknown, extra: unknown) => Promise<unknown>
      await watch({ kind: 'job', id: '02JOB', label: 'read counts' }, { toolCallId: 't-1', messages: [] })
      return { messages: [{ role: 'assistant', content: 'watching' }] }
    }, async (options) => {
      const ran = await tools(options)
      await new Promise((resolve) => options.abortSignal?.addEventListener('abort', resolve))
      return { ...ran, error: 'The operation was aborted.' }
    })
    await chat.send('write b.txt once the job is done', { route: '/' })
    jobs.state = 'succeeded'
    await vi.advanceTimersByTimeAsync(WATCH_FIRST_DELAY_MS * 3)
    expect(state.calls).toHaveLength(2)
    return chat
  }

  beforeEach(() => {
    vi.useFakeTimers()
    return () => vi.useRealTimers()
  })

  it('ends when the person writes, and the next turn knows what it did', async () => {
    const chat = await heldUpdate()

    await chat.send('what else is queued?', { route: '/' })
    await vi.advanceTimersByTimeAsync(WATCH_FIRST_DELAY_MS * 3)

    expect(toolResults(state.calls[2].messages)).toEqual(['c1:{"type":"json","value":{"written":"b.txt"}}'])
    // The update is not asked again, which could write the file a second time.
    expect(state.calls).toHaveLength(3)
    expect(chat.messages.value.at(-3)).toMatchObject({ stopped: true, calls: [{ id: 'c1', state: 'done' }] })
  })

  it('ends with a new chat and stays in the memory of its own', async () => {
    const chat = await heldUpdate()
    const watched = chat.activeChatId.value

    chat.newChat()
    await vi.advanceTimersByTimeAsync(WATCH_FIRST_DELAY_MS * 3)
    expect(state.calls).toHaveLength(2)
    // A reload reads the chat the browser kept.
    const kept = createAssistantChatStore(scope).load().chats.find((entry) => entry.id === watched)
    expect(toolResults(kept?.history ?? [])).toEqual(['c1:{"type":"json","value":{"written":"b.txt"}}'])

    chat.selectChat(watched)
    await chat.send('go on', { route: '/' })
    expect(toolResults(state.calls[2].messages)).toEqual(['c1:{"type":"json","value":{"written":"b.txt"}}'])
  })

  it.each([
    ['is asked again when it only asked and looked', undefined, 4],
    ['ends when a query stored its answer', { bucket: 'runs' }, 3],
  ])('%s', async (_, output, calls) => {
    const chat = await heldUpdate(async (options) => {
      for (const [id, name] of [['c1', 'ask_question'], ['c2', 'query_sql']]) {
        options.onToolCall({ id, name, input: { output } } as never)
        options.onToolResult({ id, output: {} } as never)
      }
      return { messages: [] }
    })

    await chat.send('what else is queued?', { route: '/' })
    await vi.advanceTimersByTimeAsync(WATCH_FIRST_DELAY_MS * 3)

    expect(state.calls).toHaveLength(calls)
  })
})

describe('write approvals', () => {
  it('asks one at a time and in order, and runs only the approved write', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    state.scripts.push(async (options) => {
      const [first, second] = await Promise.all([write(options, 'c1', 'one'), write(options, 'c2', 'two')])
      return { messages: [...first, ...second] }
    })

    const turn = chat.send('write both', { route: '/' })
    await until(() => chat.pending.value !== null)
    expect(chat.pending.value?.request.id).toBe('c1')
    expect(chat.pending.value).toMatchObject({ place: 1, total: 2 })
    expect(chat.messages.value.at(-1)?.calls.map((call) => call.state)).toEqual(['approval', 'approval'])

    chat.pending.value?.decide(false)
    await until(() => chat.pending.value?.request.id === 'c2')
    expect(chat.pending.value).toMatchObject({ place: 2, total: 2 })
    chat.pending.value?.decide(true)
    await turn

    expect(state.applied).toEqual(['two'])
    expect(chat.messages.value.at(-1)?.calls.map((call) => call.state)).toEqual(['denied', 'done'])
    expect(chat.messages.value.at(-1)?.calls.map((call) => call.decision)).toEqual(['declined', 'approved'])
    expect(toolResults(state.calls[0].messages)).toEqual([])
  })

  it('declines with the words sent in place of an approval, hands them to the model and keeps them', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    let output: unknown
    state.scripts.push(async (options) => {
      const ran = await write(options, 'c1', 'one')
      output = (ran.at(-1) as unknown as { content: Array<{ output: { value: unknown } }> }).content[0]!.output.value
      return { messages: ran }
    })

    const turn = chat.send('write one', { route: '/' })
    await until(() => chat.pending.value !== null)
    await chat.send('  Call it two  ', { route: '/' })
    await turn

    expect(output).toEqual({ error: DENIAL_MESSAGE, person_says: 'Call it two', next: CHANGE_MESSAGE })
    expect(state.applied).toEqual([])
    expect(state.calls).toHaveLength(1)
    expect(chat.messages.value.filter((message) => message.role === 'user').map((message) => message.text)).toEqual(['write one'])
    const kept = createAssistantChatStore(scope).load().chats.find((entry) => entry.id === chat.activeChatId.value)
    expect(kept?.messages.at(-1)?.calls[0]).toMatchObject({ state: 'denied', decision: 'declined', note: 'Call it two', at: 0, about: { thing: 'file', action: 'Write file', name: 'one' } })
  })

  it('takes a better name for what the open call changes, and only for that call', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    state.scripts.push(async (options) => ({ messages: await write(options, 'c1', 'one') }))
    const turn = chat.send('write one', { route: '/' })
    await until(() => chat.pending.value !== null)
    const open = chat.pending.value!
    open.rename({ thing: 'file', action: 'Write file', name: 'The first' })
    open.decide(true)
    open.rename({ thing: 'file', action: 'Write file', name: 'Too late' })
    open.decide(false)
    await turn
    expect(chat.messages.value.at(-1)?.calls[0]).toMatchObject({ state: 'done', decision: 'approved', about: { name: 'The first' } })
  })

  it('keeps a call whose answer is an error as failed, with its reason', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    state.scripts.push(async (options) => {
      options.onToolCall({ id: 'c1', name: 'write_object', input: {} } as never)
      options.onToolResult({ id: 'c1', output: { error: 'Not found' } } as never)
      return { messages: [] }
    })
    await chat.send('write', { route: '/' })
    expect(chat.messages.value.at(-1)?.calls[0]).toMatchObject({ state: 'error', error: 'Not found' })
  })

  it('keeps an open approval while the facts of the realm are read again', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    state.scripts.push(async (options) => ({ messages: await write(options, 'c1', 'one') }))
    const turn = chat.send('write one', { route: '/' })
    await until(() => chat.pending.value !== null)
    realmInfo.value = { realm_id: 'r-1', nodes: [], interfaces: {} } as unknown as RealmInfoResponse
    await new Promise((resolve) => setTimeout(resolve))
    expect(chat.messages.value.map((message) => message.role)).toEqual(['user', 'assistant'])
    chat.pending.value?.decide(true)
    await turn
    expect(state.applied).toEqual(['one'])
  })

  it('denies every open and queued approval when the turn stops', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    let outputs: unknown[] = []
    state.scripts.push(async (options) => {
      const execute = options.tools.write_object.execute as (input: unknown, extra: unknown) => Promise<unknown>
      options.onToolCall({ id: 'c1', name: 'write_object', input: { key: 'one' } } as never)
      options.onToolCall({ id: 'c2', name: 'write_object', input: { key: 'two' } } as never)
      outputs = await Promise.all([execute({ key: 'one' }, { toolCallId: 'c1' }), execute({ key: 'two' }, { toolCallId: 'c2' })])
      return { messages: [], error: 'The operation was aborted.' }
    })

    const turn = chat.send('write both', { route: '/' })
    await until(() => chat.pending.value !== null)
    chat.stopAnswer()
    await turn

    expect(chat.pending.value).toBeNull()
    expect(outputs).toEqual([{ error: DENIAL_MESSAGE }, { error: DENIAL_MESSAGE }])
    // Nobody chose anything, so neither call counts as declined.
    expect(chat.messages.value.at(-1)?.calls.map((call) => [call.state, call.decision])).toEqual([['denied', undefined], ['denied', undefined]])
    expect(state.applied).toEqual([])
  })

  it('keeps the question and what ran when the page is left while a call waits', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    state.scripts.push(async (options) => {
      const ran = await write(options, 'c1', 'one')
      return { messages: [...ran, ...await write(options, 'c2', 'two')] }
    })
    const turn = chat.send('write both', { route: '/' })
    await until(() => chat.pending.value !== null)
    chat.pending.value?.decide(true)
    await until(() => chat.pending.value?.request.id === 'c2')

    listeners.get('pagehide')?.()
    const kept = createAssistantChatStore(scope).load().chats.find((entry) => entry.id === chat.activeChatId.value)
    await turn

    expect(kept?.messages.map((message) => message.text)).toEqual(['write both', ''])
    expect(kept?.messages.at(-1)).toMatchObject({ stopped: true, error: 'Leaving the page stopped this answer.' })
    expect(kept?.messages.at(-1)?.calls.map((call) => [call.state, call.decision])).toEqual([['done', 'approved'], ['denied', undefined]])
    expect(state.applied).toEqual(['one'])
  })

  it('takes a used id for a new call, with its own decision and without the earlier words', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    const results: string[] = []
    state.scripts.push(async (options) => {
      results.push(...toolResults(await write(options, 'c1', 'one')), ...toolResults(await write(options, 'c1', 'two')))
      return { messages: [] }
    })
    const turn = chat.send('write both', { route: '/' })
    await until(() => chat.pending.value !== null)
    chat.pending.value?.decide(false, 'Call it two')
    await until(() => chat.pending.value !== null)
    chat.pending.value?.decide(false)
    await turn

    expect(results.map((result) => result.includes('Call it two'))).toEqual([true, false])
    expect(chat.messages.value.at(-1)?.calls.map((call) => [call.about?.name, call.note])).toEqual([['one', 'Call it two'], ['two', undefined]])
  })

  it('waits behind a closed window, neither approved nor declined', async () => {
    const chat = useAssistantChat()
    chat.showPanel()
    chat.newChat()
    state.scripts.push(async (options) => ({ messages: await write(options, 'c1', 'one') }))

    const turn = chat.send('write one', { route: '/' })
    await until(() => chat.pending.value !== null)
    chat.closePanel()
    await new Promise((resolve) => setTimeout(resolve))

    expect(state.applied).toEqual([])
    expect(assistantApproval.value).toBe('c1')
    expect(assistantAnswering.value).toBe(false)

    chat.openPanel()
    chat.pending.value?.decide(true)
    expect(assistantApproval.value).toBe('')
    expect(assistantAnswering.value).toBe(true)
    await turn
    expect(state.applied).toEqual(['one'])
    expect(assistantAnswering.value).toBe(false)
    chat.closePanel()
  })

  it('never asks during a watcher turn, so its write is denied', async () => {
    vi.useFakeTimers()
    try {
      const chat = useAssistantChat()
      chat.newChat()
      jobs.state = 'running'
      state.scripts.push(async (options) => {
        const watch = options.tools.watch_progress.execute as (input: unknown, extra: unknown) => Promise<unknown>
        await watch({ kind: 'job', id: '01JOB', label: 'read counts' }, { toolCallId: 't-1', messages: [] })
        return { messages: [{ role: 'assistant', content: 'watching' }] }
      })
      await chat.send('watch the job', { route: '/' })
      let output: unknown
      state.scripts.push(async (options) => {
        const execute = options.tools.write_object.execute as (input: unknown, extra: unknown) => Promise<unknown>
        options.onToolCall({ id: 'w1', name: 'write_object', input: { key: 'w' } } as never)
        output = await execute({ key: 'w' }, { toolCallId: 'w1' })
        return { messages: [] }
      })

      jobs.state = 'succeeded'
      await vi.advanceTimersByTimeAsync(WATCH_FIRST_DELAY_MS * 3)

      expect(state.calls).toHaveLength(2)
      expect(output).toEqual({ error: UNATTENDED_MESSAGE })
      expect(chat.pending.value).toBeNull()
      expect(state.applied).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the realm assistant at its daily limit', () => {
  it('keeps a denied write unrun after the switch to the own provider and a reload', async () => {
    if (state.ready) state.ready.value = [provider('central', 'Realm assistant'), provider('p-own', 'Own')]
    const chat = useAssistantChat()
    chat.newChat()
    chat.selectProvider('central')
    state.scripts.push(async (options) => {
      const ran = await write(options, 'c1', 'secret.txt')
      return { messages: ran, error: 'You used all 50 calls of the realm assistant for today.', limited: true }
    })

    const turn = chat.send('write secret.txt', { route: '/' })
    await until(() => chat.pending.value !== null)
    chat.pending.value?.decide(false)
    await turn

    const failed = chat.messages.value.at(-1)
    expect(failed?.limited).toBe(true)
    expect(failed?.calls.map((call) => call.state)).toEqual(['denied'])

    chat.selectProvider('p-own')
    expect(chat.switchNotice.value).toMatchObject({ providerLabel: 'Own' })
    chat.confirmSwitch()
    expect(chat.provider.value?.provider_id).toBe('p-own')

    // The reload reads the chat the browser kept.
    const kept = createAssistantChatStore(scope).load().chats.find((entry) => entry.id === chat.activeChatId.value)
    expect(kept?.messages.find((message) => message.id === failed?.id)?.calls.map((call) => call.state)).toEqual(['denied'])
    expect(toolResults(kept?.history ?? [])).toEqual([`c1:${JSON.stringify({ type: 'json', value: { error: DENIAL_MESSAGE } })}`])

    await chat.send('go on', { route: '/' })
    expect(state.calls.at(-1)?.model).toEqual({ id: 'p-own' })
    expect(toolResults(state.calls.at(-1)?.messages ?? [])).toHaveLength(1)
    expect(state.applied).toEqual([])
  })
})
