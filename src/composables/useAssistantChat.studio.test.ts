// A question the model asks waits for the person: what they type is its answer, not a new turn.
// While the Studio lends its bridge, the node's tools that write automations are not offered.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToolSet } from 'ai'
import type { AssistantProvider, RealmInfoResponse, UserInfoResponse } from '@/lib/api'
import type { BrowserProvider } from '@/lib/assistant/browserProviders'
import type { McpToolDescriptor } from '@/lib/assistant/tools'

type Handlers = { onToolCall: (call: { id: string; name: string; input: unknown }) => void; tools: ToolSet }

const state = vi.hoisted(() => ({
  provider: null as null | (BrowserProvider & { kind: 'openai_compatible' }),
  ready: null as null | { value: AssistantProvider[] },
  turns: [] as Array<(options: Handlers) => Promise<unknown>>,
  offered: [] as string[][],
  results: [] as unknown[],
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
      direct: (id: string) => (state.provider?.id === id ? state.provider : null),
      learnModel: async () => {},
      load: async () => {},
      listModels: async () => [],
      ensureLoaded: () => {},
    }),
  }
})
vi.mock('@/lib/assistant/chat', () => ({
  runTurn: async (options: Handlers) => {
    state.offered.push(Object.keys(options.tools))
    const turn = state.turns.shift()
    if (turn) state.results.push(await turn(options))
    return { messages: [{ role: 'assistant', content: 'answered' }] }
  },
}))
vi.mock('@/lib/assistant/browserModels', () => ({ buildBrowserModel: (provider: { model: string }) => ({ id: provider.model }) }))
vi.mock('@/lib/assistant/prompt', () => ({ systemPrompt: () => 'system' }))
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  createSession: async () => ({ token: 'child', expires_at: new Date(Date.now() + 3_600_000).toISOString() }),
}))
const NODE_TOOLS: McpToolDescriptor[] = [
  { name: 'automation_create' },
  { name: 'automation_request_approval' },
  { name: 'automation_get', annotations: { readOnlyHint: true } },
  { name: 'list_buckets', annotations: { readOnlyHint: true } },
]
vi.mock('@/lib/assistant/mcpClient', () => ({
  connectMcp: async () => ({ listTools: async () => NODE_TOOLS, callTool: async () => ({}), close: async () => {} }),
}))

const stored = new Map<string, string>()
vi.stubGlobal('window', {
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
    get length() {
      return stored.size
    },
    key: (index: number) => [...stored.keys()][index] ?? null,
  },
})

const { apiBaseUrl, authToken, realmInfo, userInfo } = await import('./aruna/state')
const { useAssistantChat } = await import('./useAssistantChat')
const { useAssistantStudio } = await import('./useAssistantStudio')

const READY: AssistantProvider = { provider_id: 'p-lite', kind: 'openai_compatible', label: 'LiteLLM', models: [{ id: 'm', reasoning_efforts: [] }], default_model: 'm', status: 'ready', created_at: new Date(0).toISOString() }
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  state.provider = { kind: 'openai_compatible', id: 'p-lite', label: 'LiteLLM', model: 'm', models: [{ id: 'm', reasoning_efforts: [] }], baseUrl: 'https://litellm.test/v1', protocol: 'chat_completions', apiKey: 'sk' }
  if (state.ready) state.ready.value = [READY]
  state.turns.length = 0
  state.offered.length = 0
  state.results.length = 0
  stored.clear()
  apiBaseUrl.value = 'https://node.test'
  authToken.value = 'token'
  userInfo.value = { user: { user_id: 'u-1' }, realm: { realm_id: 'r-1', roles: [] }, groups: [] } as unknown as UserInfoResponse
  realmInfo.value = { interfaces: { mcp: { url: 'https://node.test/mcp' } } } as unknown as RealmInfoResponse
  useAssistantStudio().bridge.value = null
})

describe('a question of the assistant', () => {
  it('takes what the person types as its answer and keeps it on the card', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    state.turns.push(async ({ onToolCall, tools }) => {
      const input = { question: 'When should it start?', answers: ['At 02:00', 'At 23:00'], free: true }
      onToolCall({ id: 'call-q', name: 'ask_question', input })
      return tools.ask_question!.execute!(input as never, { toolCallId: 'call-q', messages: [], context: undefined })
    })

    const turn = chat.send('Check new reads every night', { route: '/' })
    for (let wait = 0; wait < 500 && chat.pendingQuestion.value === null; wait++) await settle()
    expect(chat.pendingQuestion.value).toBe('call-q')
    await chat.send('At 23:00', { route: '/' })
    await turn

    expect(state.results).toEqual([{ answer: 'At 23:00' }])
    expect(state.offered).toHaveLength(1)
    expect(chat.pendingQuestion.value).toBeNull()
    const call = chat.messages.value.flatMap((message) => message.calls).find((entry) => entry.id === 'call-q')
    expect(call?.view).toMatchObject({ kind: 'question', answer: 'At 23:00' })
    expect(chat.messages.value.filter((message) => message.role === 'user')).toHaveLength(1)
  })
})

describe('the node tools while the Studio is open', () => {
  it('leaves out the automation tools that change something, and only then', async () => {
    const chat = useAssistantChat()
    chat.newChat()
    await chat.send('hello', { route: '/' })
    useAssistantStudio().bridge.value = { summary: vi.fn(), choices: vi.fn(), findTools: vi.fn(), propose: vi.fn() } as never
    await chat.send('hello again', { route: '/' })

    expect(state.offered[0]).toEqual(expect.arrayContaining(['automation_create', 'automation_request_approval', 'automation_get', 'list_buckets']))
    expect(state.offered[1]).not.toContain('automation_create')
    expect(state.offered[1]).not.toContain('automation_request_approval')
    expect(state.offered[1]).toEqual(expect.arrayContaining(['automation_get', 'list_buckets', 'read_workflow_draft', 'ask_question']))
  })
})
