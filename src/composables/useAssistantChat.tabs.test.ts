import { describe, expect, it, vi } from 'vitest'
import type { Ref } from 'vue'
import type { AssistantChatRecord } from '@/lib/assistant/chatHistory'
import type { UserInfoResponse } from '@/lib/api'

vi.mock('./useS3', () => ({ useS3: () => ({ hasActiveKey: { value: false } }), s3ErrorMessage: (err: unknown) => String(err) }))

// The switch of an earlier version, off: only deletes asked then.
const stored = new Map([['aruna.assistant.approve', 'off']])

vi.stubGlobal('window', {
  location: { origin: 'https://portal.test' },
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

const { assistantChatScopeKey, createAssistantChatStore, newAssistantChat } = await import('@/lib/assistant/chatHistory')
const state = await import('./aruna/state')
const { MAX_OPEN_TABS, useAssistantChat } = await import('./useAssistantChat')

const scope = { apiBaseUrl: 'https://node.test', realmId: 'r-1', userId: 'u-1' }
const TABS = `aruna.assistant.tabs:${assistantChatScopeKey(scope)}`

// The chat list as plain records; the stored model messages are too deep a type to infer here.
function record(id: string): AssistantChatRecord | undefined {
  return (useAssistantChat().chats as Ref<readonly AssistantChatRecord[]>).value.find((entry) => entry.id === id)
}

function said(text: string) {
  return [{ id: `m-${text}`, role: 'user' as const, text, calls: [], at: 1 }]
}

// Three chats with a conversation each, and the tabs a previous page load left open.
function signIn() {
  const first = { ...newAssistantChat('First'), id: 'c-1', updatedAt: 3_000, messages: said('one') }
  const second = { ...newAssistantChat('Second'), id: 'c-2', updatedAt: 2_000, messages: said('two') }
  const third = { ...newAssistantChat('Third'), id: 'c-3', updatedAt: 1_000, messages: said('three') }
  createAssistantChatStore(scope).save({ activeChatId: first.id, chats: [first, second, third] })
  stored.set(TABS, JSON.stringify(['c-1', 'c-2', 'gone']))
  state.apiBaseUrl.value = scope.apiBaseUrl
  state.authToken.value = 'token'
  state.userInfo.value = {
    user: { user_id: scope.userId, name: 'Tester', attributes: {} },
    realm: { realm_id: scope.realmId, roles: [] },
    groups: [],
  } as unknown as UserInfoResponse
}

describe('assistant chat tabs', () => {
  it('opens the tabs of the last visit that still have a chat', () => {
    signIn()
    const chat = useAssistantChat()
    expect(chat.activeChatId.value).toBe('c-1')
    expect(chat.openTabIds.value).toEqual(['c-1', 'c-2'])
  })

  it('adds a tab for an opened chat and for a new one, keeping the others', () => {
    const chat = useAssistantChat()
    chat.selectChat('c-3')
    expect(chat.openTabIds.value).toEqual(['c-1', 'c-2', 'c-3'])

    chat.newChat()
    const fresh = chat.activeChatId.value
    expect(fresh).not.toMatch(/^c-/)
    expect(chat.openTabIds.value).toEqual(['c-1', 'c-2', 'c-3', fresh])
    expect(record('c-3')?.messages).toEqual(said('three'))
    expect(JSON.parse(stored.get(TABS) ?? '[]')).toEqual(['c-1', 'c-2', 'c-3', fresh])
  })

  it('closes a tab into its neighbour and keeps the chat in the history', () => {
    const chat = useAssistantChat()
    chat.selectChat('c-2')
    chat.closeTab('c-2')

    expect(chat.activeChatId.value).toBe('c-3')
    expect(chat.openTabIds.value).not.toContain('c-2')
    expect(record('c-2')?.messages).toEqual(said('two'))

    chat.closeTab('c-1')
    expect(chat.activeChatId.value).toBe('c-3')
    expect(chat.openTabIds.value).not.toContain('c-1')
  })

  it('opens a new chat when the last tab closes', () => {
    const chat = useAssistantChat()
    for (const id of chat.openTabIds.value.filter((entry) => entry !== 'c-3')) chat.closeTab(id)
    chat.selectChat('c-3')
    expect(chat.openTabIds.value).toEqual(['c-3'])

    chat.closeTab('c-3')
    expect(chat.activeChatId.value).not.toBe('c-3')
    expect(chat.openTabIds.value).toEqual([chat.activeChatId.value])
    expect(record('c-3')).toBeDefined()
  })

  it('drops the tab of a deleted chat', () => {
    const chat = useAssistantChat()
    chat.selectChat('c-1')
    chat.selectChat('c-2')
    chat.deleteChat('c-1')
    expect(chat.openTabIds.value).not.toContain('c-1')
    expect(chat.openTabIds.value).toContain('c-2')
  })

  it('closes the oldest tab first once too many are open', () => {
    const chat = useAssistantChat()
    for (let index = 0; index < MAX_OPEN_TABS + 2; index += 1) {
      chat.newChat()
      // A chat with nothing in it is reused, so each one gets a line.
      chat.messages.value = said(`n${index}`)
    }
    expect(chat.openTabIds.value).toHaveLength(MAX_OPEN_TABS)
    expect(chat.openTabIds.value).toContain(chat.activeChatId.value)
  })
})

describe('assistant choice across a reload', () => {
  it('reads the earlier switch as Auto and gives Full access up with the person who chose it', () => {
    const chat = useAssistantChat()
    expect(chat.accessMode.value).toBe('auto')
    chat.setAccessMode('full')
    expect(stored.get('aruna.assistant.approve')).toBe('full')

    state.restoredEpoch.value = state.sessionEpoch.value + 1
    state.sessionEpoch.value += 1
    expect(chat.accessMode.value).toBe('full')
    state.sessionEpoch.value += 1
    expect(chat.accessMode.value).toBe('supervised')
    expect(stored.get('aruna.assistant.approve')).toBe('supervised')
  })

  it('keeps the provider and model when the stored token is restored, and drops them on a switch', () => {
    const chat = useAssistantChat()
    chat.providerId.value = 'p-1'
    stored.set('aruna.assistant.provider', 'p-1')
    stored.set('aruna.assistant.model', 'm-1')

    state.restoredEpoch.value = state.sessionEpoch.value + 1
    state.sessionEpoch.value += 1
    expect(chat.providerId.value).toBe('p-1')
    expect(stored.get('aruna.assistant.provider')).toBe('p-1')
    expect(stored.get('aruna.assistant.model')).toBe('m-1')

    state.sessionEpoch.value += 1
    expect(chat.providerId.value).toBe('')
    expect(stored.has('aruna.assistant.provider')).toBe(false)
    expect(stored.has('aruna.assistant.model')).toBe(false)
  })
})
