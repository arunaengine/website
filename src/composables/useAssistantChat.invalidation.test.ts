// A finished write of the assistant tells the portal lists to read again, and a chat another tab
// added turns to follows on screen here.
import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantProvider, UserInfoResponse } from '@/lib/api'
import type { ChatMessage } from '@/lib/assistant/types'

const provider = {
  provider_id: 'p-1',
  kind: 'anthropic',
  label: 'Anthropic',
  models: [{ id: 'm-1' }],
  default_model: 'm-1',
  status: 'ready',
  created_at: new Date(0).toISOString(),
} as AssistantProvider

vi.mock('./useAssistantProviders', () => ({
  useAssistantProviders: () => ({
    centralUnavailable: ref(false),
    ready: ref([provider]),
    providers: ref([provider]),
    listedModels: ref({}),
    modelErrors: ref({}),
    direct: () => undefined,
    load: async () => {},
    listModels: async () => [],
    ensureLoaded: () => {},
  }),
}))

type Call = { id: string; name: string; output: unknown }
const turn = vi.hoisted(() => ({ calls: [] as Call[], gate: null as null | Promise<void> }))

vi.mock('@/lib/assistant/chat', () => ({
  runTurn: async (options: {
    onText: (delta: string) => void
    onToolCall: (call: { id: string; name: string; input: unknown }) => void
    onToolResult: (result: { id: string; output: unknown }) => void
  }) => {
    for (const call of turn.calls) {
      options.onToolCall({ id: call.id, name: call.name, input: {} })
      options.onToolResult({ id: call.id, output: call.output })
    }
    options.onText('answered')
    if (turn.gate) await turn.gate
    return { messages: [{ role: 'assistant', content: 'answered' }], error: null }
  },
}))
vi.mock('@/lib/assistant/models', () => ({ buildModel: () => ({ id: 'm-1' }) }))
vi.mock('@/lib/assistant/browserModels', () => ({ buildBrowserModel: () => ({ id: 'm-1' }) }))
vi.mock('@/lib/assistant/prompt', () => ({ systemPrompt: () => 'system' }))
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  listChats: async () => {
    throw new Error('no chat routes')
  },
}))

const stored = new Map<string, string>()
const storageListeners: Array<(event: { key: string | null }) => void> = []
vi.stubGlobal('window', {
  history: { length: 2 },
  addEventListener: (type: string, listener: (event: { key: string | null }) => void) => {
    if (type === 'storage') storageListeners.push(listener)
  },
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

const { createAssistantChatStore, newAssistantChat } = await import('@/lib/assistant/chatHistory')
const aruna = await import('./aruna/state')
const { onPortalEvent } = await import('./usePortalEvents')
const { useNotifications } = await import('./useNotifications')
const assistant = await import('./useAssistantChat')
const chat = assistant.useAssistantChat()

let users = 0
const said = (text: string, role: 'user' | 'assistant' = 'user'): ChatMessage => ({ id: `m-${text}`, role, text, calls: [], at: 1 })

function login() {
  users += 1
  const scope = { apiBaseUrl: 'https://node.test', realmId: 'r-1', userId: `u-${users}` }
  createAssistantChatStore(scope).save({
    activeChatId: 'c-one',
    chats: [{ ...newAssistantChat('Buckets'), id: 'c-one', updatedAt: 1_000, messages: [said('first question')] }],
  })
  aruna.apiBaseUrl.value = scope.apiBaseUrl
  aruna.authToken.value = 'token'
  aruna.userInfo.value = {
    user: { user_id: scope.userId, name: 'Ada', attributes: {} },
    realm: { realm_id: scope.realmId, roles: [] },
    groups: [],
    preferences: {},
  } as unknown as UserInfoResponse
  return scope
}

/** Another tab appends a question and its answer to the chat and stores it. */
function otherTabAppends(scope: ReturnType<typeof login>) {
  const tab = createAssistantChatStore(scope)
  const held = tab.load()
  const chats = held.chats.map((entry) => (entry.id === 'c-one'
    ? { ...entry, updatedAt: 5_000, messages: [...entry.messages, said('from the other tab'), said('its answer', 'assistant')] }
    : entry))
  tab.save({ ...held, chats }, ['c-one'])
  for (const listener of storageListeners) listener({ key: `${tab.key}:chat:c-one` })
}

beforeEach(() => {
  chat.available.value = true
  turn.calls = []
  turn.gate = null
})

describe('a finished assistant write', () => {
  it('tells the lists of its topics to read again and bumps the dashboard', async () => {
    login()
    const heard: unknown[][] = []
    const stop = onPortalEvent(['datasets', 'usage', 'runs'], (...args) => heard.push(args))
    const dashboard = useNotifications().dashboardRevision
    const before = dashboard.value
    turn.calls = [
      { id: 'call-1', name: 'create_dataset', output: { document_id: '01H' } },
      { id: 'call-2', name: 'list_objects', output: { objects: [] } },
    ]

    await chat.send('make a dataset', { route: '/' })

    expect(heard).toEqual([[['datasets', 'usage'], { tool: 'create_dataset' }, false]])
    expect(dashboard.value).toBe(before + 1)
    stop()
  })

  it('tells nothing for a write that failed or was denied', async () => {
    login()
    const heard: unknown[] = []
    const stop = onPortalEvent(['runs', 'buckets', 'usage'], (topics) => heard.push(topics))
    turn.calls = [
      { id: 'call-1', name: 'run_script', output: { error: 'The tool reported an error: "quota"' } },
      { id: 'call-2', name: 'create_bucket', output: { error: 'The user has denied this operation' } },
    ]

    await chat.send('run it', { route: '/' })

    expect(heard).toEqual([])
    stop()
  })
})

describe('another tab adding turns to the chat on screen', () => {
  it('shows them here at once', () => {
    const scope = login()
    expect(chat.messages.value.map((message) => message.text)).toEqual(['first question'])

    otherTabAppends(scope)

    expect(chat.activeChatId.value).toBe('c-one')
    expect(chat.messages.value.map((message) => message.text)).toEqual(['first question', 'from the other tab', 'its answer'])
  })

  it('leaves a chat that streams here as it is', async () => {
    const scope = login()
    let open = () => {}
    turn.gate = new Promise<void>((resolve) => {
      open = resolve
    })
    const running = chat.send('a question here', { route: '/' })
    await vi.waitFor(() => expect(chat.messages.value.at(-1)?.text).toBe('answered'))

    otherTabAppends(scope)

    expect(chat.messages.value.map((message) => message.text)).toEqual(['first question', 'a question here', 'answered'])
    open()
    await running
  })
})
