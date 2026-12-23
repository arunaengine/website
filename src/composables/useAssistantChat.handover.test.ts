// The floating panel and the full page are two views of one chat: switching
// between them keeps the chat on screen, its running answer and the unsent text.
import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantProvider, UserInfoResponse } from '@/lib/api'
import type { ChatMessage } from '@/lib/assistant/types'
import { button, click, compileClientComponent, content, element, moduleDefault, mountApp } from '@/test/clientRender'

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

// An answer that streams its first half, then waits until the test opens the gate.
const stream = vi.hoisted(() => ({ gate: null as null | Promise<void>, open: () => {}, tail: null as null | Promise<void> }))

vi.mock('@/lib/assistant/chat', () => ({
  runTurn: async (options: { onText: (delta: string) => void }) => {
    options.onText('first half ')
    if (stream.gate) await stream.gate
    options.onText('second half')
    if (stream.tail) await stream.tail
    return { messages: [{ role: 'assistant', content: 'first half second half' }], error: null }
  },
}))
vi.mock('@/lib/assistant/models', () => ({ buildModel: () => ({ id: 'm-1' }) }))
vi.mock('@/lib/assistant/browserModels', () => ({ buildBrowserModel: () => ({ id: 'm-1' }) }))
vi.mock('@/lib/assistant/prompt', () => ({ systemPrompt: () => 'system' }))
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  // A node without the chat routes keeps every chat in this browser.
  listChats: async () => {
    throw new Error('no chat routes')
  },
}))

const stored = new Map<string, string>()
// Keys the browser refuses to store, as on a full storage quota.
const refused = new Set<string>()
const storageListeners: Array<(event: { key: string | null }) => void> = []
vi.stubGlobal('window', {
  history: { length: 2 },
  addEventListener: (type: string, listener: (event: { key: string | null }) => void) => {
    if (type === 'storage') storageListeners.push(listener)
  },
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (refused.has(key)) throw new Error('QuotaExceededError')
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
const assistant = await import('./useAssistantChat')
const chat = assistant.useAssistantChat()

const router = { push: vi.fn(async () => {}), back: vi.fn() }
const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const PassthroughStub = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const MessageListStub = defineComponent({
  props: { messages: { type: Array as () => ChatMessage[], default: () => [] } },
  setup: (props) => () => h('ol', props.messages.map((message) => h('li', `${message.role}: ${message.text}|`))),
})
// The real tab bar, so the panel's New chat runs the shared chat state.
const IconButtonStub = defineComponent({
  inheritAttrs: false,
  props: { label: { type: String, required: true } },
  setup: (props, { attrs, slots }) => () => h('button', { ...attrs, 'aria-label': props.label }, slots.default?.()),
})
const MenuItemStub = defineComponent({ emits: ['select'], setup: (_, { emit, slots }) => () => h('button', { onClick: () => emit('select') }, slots.default?.()) })
const AssistantChatTabs = compileClientComponent(new URL('../components/assistant/AssistantChatTabs.vue', import.meta.url), {
  vue: VueRuntime,
  '@vueuse/core': { useElementSize: () => ({ width: ref(0) }) },
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  '@/components/ui/Badge.vue': moduleDefault(PassthroughStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(PassthroughStub),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(PassthroughStub),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(MenuItemStub),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(PassthroughStub),
  '@/components/ui/IconButton.vue': moduleDefault(IconButtonStub),
  '@/components/ui/Input.vue': moduleDefault(PassthroughStub),
  '@/components/ui/Popover.vue': moduleDefault(PassthroughStub),
  '@/components/ui/Spinner.vue': moduleDefault(PassthroughStub),
  '@/components/assistant/AssistantHistory.vue': moduleDefault(PassthroughStub),
  '@/composables/useAssistantChat': assistant,
})
const ComposerStub = defineComponent({
  setup: (_, { expose }) => {
    expose({ focus: () => {}, begin: () => {} })
    return () => h('div')
  },
})
// The one chat body of the window and the page, with a list that shows the plain messages.
const AssistantChat = compileClientComponent(new URL('../components/assistant/AssistantChat.vue', import.meta.url), {
  vue: VueRuntime,
  '@vueuse/core': { useElementSize: () => ({ height: ref(0) }) },
  '@/components/assistant/ApprovalCard.vue': moduleDefault(PassthroughStub),
  '@/components/assistant/AssistantFileDialog.vue': moduleDefault(PassthroughStub),
  '@/components/assistant/AssistantStarts.vue': moduleDefault(PassthroughStub),
  '@/components/assistant/ChatComposer.vue': moduleDefault(ComposerStub),
  '@/components/assistant/MessageList.vue': moduleDefault(MessageListStub),
  '@/composables/useAssistantChat': assistant,
})
const frame = {
  phone: ref(false), dockable: ref(false), docked: ref(false), place: ref({ right: 0, bottom: 0, width: 0, height: 0 }), dockWidth: ref(0),
  moved: ref(false), held: ref(null), keyed: ref(null), pressKey: () => false,
}
const shared = {
  vue: VueRuntime,
  'vue-router': { RouterLink: PassthroughStub, useRouter: () => router },
  '@lucide/vue': icons,
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/IconButton.vue': moduleDefault(IconButtonStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(PassthroughStub),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(PassthroughStub),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(MenuItemStub),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(PassthroughStub),
  '@/components/assistant/AssistantChat.vue': moduleDefault(AssistantChat),
  '@/components/assistant/AssistantChatTabs.vue': moduleDefault(AssistantChatTabs),
  '@/composables/assistantState': { assistantPageOpen: ref(false), dockedOpen: () => false },
  '@/composables/useAssistantWindow': { useAssistantWindow: () => frame },
  '@/lib/shortcut': { shortcutName: () => 'Ctrl J' },
  '@/composables/useAssistantChat': { ...assistant, ensureKnownBuckets: () => {} },
}
// The page has no part in the unread count here, so it gets a state of its own.
const AssistantPanel = compileClientComponent(new URL('../components/assistant/AssistantPanel.vue', import.meta.url), shared)
const AssistantView = compileClientComponent(new URL('../views/AssistantView.vue', import.meta.url), {
  ...shared,
  '@/components/ui/EmptyState.vue': moduleDefault(PassthroughStub),
  '@/components/ui/Input.vue': moduleDefault(PassthroughStub),
  '@/components/ui/Dialog.vue': moduleDefault(PassthroughStub),
  '@/components/ui/DialogContent.vue': moduleDefault(PassthroughStub),
  '@/components/ui/DialogTitle.vue': moduleDefault(PassthroughStub),
  '@/components/ui/DialogDescription.vue': moduleDefault(PassthroughStub),
  '@/components/ui/DocsLink.vue': moduleDefault(PassthroughStub),
  '@/components/assistant/AssistantHistory.vue': moduleDefault(PassthroughStub),
  '@/composables/useAruna': { useAruna: () => ({ currentUser: ref({ id: 'u-1' }) }) },
  '@/composables/useAssistantObject': { provideLeaveHandler: () => {} },
  '@/composables/aruna/state': aruna,
})

let users = 0

/** A fresh user with an older chat on screen and a newer one beside it. */
function login(active = 'c-old') {
  users += 1
  const scope = { apiBaseUrl: 'https://node.test', realmId: 'r-1', userId: `u-${users}` }
  const said = (text: string): ChatMessage => ({ id: `m-${text}`, role: 'user', text, calls: [], at: 1 })
  createAssistantChatStore(scope).save({
    activeChatId: active,
    chats: [
      { ...newAssistantChat('Buckets'), id: 'c-old', updatedAt: 1_000, messages: [said('old question')] },
      { ...newAssistantChat('Profiles'), id: 'c-new', updatedAt: 9_000, messages: [said('new question')] },
    ],
  })
  aruna.apiBaseUrl.value = scope.apiBaseUrl
  aruna.authToken.value = 'token'
  aruna.userInfo.value = {
    user: { user_id: scope.userId, name: 'Ada', attributes: {} },
    realm: { realm_id: scope.realmId, roles: [] },
    groups: [],
    preferences: {},
  } as unknown as UserInfoResponse
}

function hold() {
  stream.gate = new Promise<void>((resolve) => {
    stream.open = () => {
      stream.gate = null
      resolve()
    }
  })
}

function control(root: Parameters<typeof element>[0], label: string) {
  return element(root, (node) => node.props['aria-label'] === label)
}

/** The panel showing the old chat, as the user left it. */
async function panelOnOldChat() {
  login()
  chat.showPanel()
  const panel = await mountApp(AssistantPanel)
  expect(chat.activeChatId.value).toBe('c-old')
  return panel
}

// The first answer loads the chat's modules, which takes longer on a busy computer.
const SLOW = { timeout: 20_000 }
vi.setConfig({ testTimeout: 30_000 })

beforeEach(() => {
  chat.available.value = true
  stream.gate = null
  chat.draft.value = ''
})

describe('panel and full page', () => {
  it('keep the chat on screen when the full page opens', async () => {
    const panel = await panelOnOldChat()

    await click(control(panel.root, 'Open the full page'))
    expect(chat.activeChatId.value).toBe('c-old')
    const page = await mountApp(AssistantView)

    expect(chat.activeChatId.value).toBe('c-old')
    expect(content(page.root)).toContain('old question')
    page.app.unmount()
    panel.app.unmount()
  })

  it('keep a new chat when the old one was written to later', async () => {
    const panel = await panelOnOldChat()
    await click(control(panel.root, 'New chat'))
    const fresh = chat.activeChatId.value
    chat.draft.value = 'unsent text'
    // A watcher's answer or the node's clock can date an older chat later.
    for (const entry of chat.chats.value) if (entry.id !== fresh) entry.updatedAt = Date.now() + 60_000

    await click(control(panel.root, 'Open the full page'))
    const page = await mountApp(AssistantView)

    expect(chat.activeChatId.value).toBe(fresh)
    expect(chat.messages.value).toEqual([])
    expect(chat.draft.value).toBe('unsent text')
    page.app.unmount()
    panel.app.unmount()
  })

  it('keep a streaming answer in its chat both ways', async () => {
    const panel = await panelOnOldChat()
    hold()
    const running = chat.send('a question', { route: '/' })
    await vi.waitFor(() => expect(content(panel.root)).toContain('assistant: first half'), SLOW)

    await click(control(panel.root, 'Open the full page'))
    const page = await mountApp(AssistantView)
    expect(chat.activeChatId.value).toBe('c-old')
    expect(content(page.root)).toContain('assistant: first half')

    await click(control(page.root, 'Continue in the window'))
    page.app.unmount()
    stream.open()
    await running

    expect(chat.open.value).toBe(true)
    expect(chat.activeChatId.value).toBe('c-old')
    expect(content(panel.root)).toContain('assistant: first half second half|')
    const saved = createAssistantChatStore({ apiBaseUrl: 'https://node.test', realmId: 'r-1', userId: `u-${users}` })
      .load().chats.find((entry) => entry.id === 'c-old')
    expect(saved?.messages.map((message) => message.text)).toEqual(['old question', 'a question', 'first half second half'])
    panel.app.unmount()
  })

  it('show a new chat started on the page in the panel', async () => {
    const panel = await panelOnOldChat()
    await click(control(panel.root, 'Open the full page'))
    const page = await mountApp(AssistantView)

    await click(button(page.root, 'New chat'))
    const fresh = chat.activeChatId.value
    await click(control(page.root, 'Continue in the window'))
    page.app.unmount()

    expect(fresh).not.toBe('c-old')
    expect(chat.activeChatId.value).toBe(fresh)
    expect(content(panel.root)).not.toContain('old question')
    panel.app.unmount()
  })
})

describe('a stopped answer', () => {
  it('keeps its question when New chat stops it', async () => {
    const panel = await panelOnOldChat()
    hold()
    const running = chat.send('a question', { route: '/' })
    await vi.waitFor(() => expect(content(panel.root)).toContain('assistant: first half'), SLOW)

    await click(control(panel.root, 'New chat'))
    stream.open()
    await running
    chat.selectChat('c-old')

    expect(chat.messages.value.map((message) => message.text)).toEqual(['old question', 'a question', 'first half '])
    expect(chat.messages.value.at(-1)?.error).toBeTruthy()
    panel.app.unmount()
  })

  it('keeps its question when another chat is opened', async () => {
    const panel = await panelOnOldChat()
    hold()
    const running = chat.send('a question', { route: '/' })
    await vi.waitFor(() => expect(content(panel.root)).toContain('assistant: first half'), SLOW)

    chat.selectChat('c-new')
    stream.open()
    await running
    chat.selectChat('c-old')

    expect(chat.messages.value.map((message) => message.text)).toEqual(['old question', 'a question', 'first half '])
    expect(chat.messages.value.at(-1)?.error).toBeTruthy()
    panel.app.unmount()
  })
})

describe('deleting another chat', () => {
  it('keeps the text streamed since the last save', async () => {
    const panel = await panelOnOldChat()
    hold()
    let finish = () => {}
    stream.tail = new Promise<void>((resolve) => {
      finish = resolve
    })
    const running = chat.send('a question', { route: '/' })
    await vi.waitFor(() => expect(content(panel.root)).toContain('assistant: first half'), SLOW)
    chat.renameChat('c-new', 'Renamed')
    stream.open()
    await vi.waitFor(() => expect(chat.messages.value.at(-1)?.text).toBe('first half second half'), SLOW)

    chat.deleteChat('c-new')
    stream.tail = null
    finish()
    await running

    expect(chat.messages.value.at(-1)?.text).toBe('first half second half')
    panel.app.unmount()
  })
})

describe('another tab', () => {
  it('adds and deletes chats in the list of this tab', async () => {
    login()
    const scope = { apiBaseUrl: 'https://node.test', realmId: 'r-1', userId: `u-${users}` }
    const tab = createAssistantChatStore(scope)
    const held = tab.load()
    const added = { ...newAssistantChat('From the other tab'), id: 'c-tab', updatedAt: 20_000 }
    tab.save({ ...held, chats: [added, ...held.chats.filter((entry) => entry.id !== 'c-new')] }, ['c-tab', 'c-new'])

    for (const listener of storageListeners) listener({ key: `${tab.key}:chat:c-tab` })

    // The reactive chat type is too deep for the checker in a matcher; only ids and titles matter.
    const ids = (chat.chats.value as unknown as Array<{ id: string }>).map((entry) => entry.id).sort()
    expect(ids).toEqual(['c-old', 'c-tab'])
    expect(chat.activeChatId.value).toBe('c-old')
  })
})

describe('a storage event', () => {
  it('keeps a rename this tab could not store yet', () => {
    login()
    const scope = { apiBaseUrl: 'https://node.test', realmId: 'r-1', userId: `u-${users}` }
    const tab = createAssistantChatStore(scope)
    refused.add(`${tab.key}:chat:c-new`)
    try {
      chat.renameChat('c-new', 'Renamed here')
      const held = tab.load()
      tab.save({ ...held, chats: [{ ...newAssistantChat('From the other tab'), id: 'c-tab', updatedAt: 20_000 }, ...held.chats] }, ['c-tab'])

      for (const listener of storageListeners) listener({ key: `${tab.key}:chat:c-tab` })

      const chats = chat.chats.value as unknown as Array<{ id: string; title: string }>
      expect(chats.map((entry) => entry.id)).toContain('c-tab')
      expect(chats.find((entry) => entry.id === 'c-new')?.title).toBe('Renamed here')
    } finally {
      refused.clear()
    }
  })
})

describe('choosing a chat', () => {
  it('opens that chat again after a reload', () => {
    login()
    const scope = { apiBaseUrl: 'https://node.test', realmId: 'r-1', userId: `u-${users}` }

    chat.selectChat('c-new')

    expect(createAssistantChatStore(scope).load().activeChatId).toBe('c-new')
  })
})

describe('reopening the panel', () => {
  it('keeps the new chat it was closed on', async () => {
    const panel = await panelOnOldChat()
    await click(control(panel.root, 'New chat'))
    const fresh = chat.activeChatId.value
    await click(control(panel.root, 'Close the assistant'))
    for (const entry of chat.chats.value) if (entry.id !== fresh) entry.updatedAt = Date.now() + 60_000

    chat.openPanel()

    expect(chat.activeChatId.value).toBe(fresh)
    expect(chat.messages.value).toEqual([])
    panel.app.unmount()
  })

  it('opens the newest chat when the one it was closed on is gone', async () => {
    login('gone')

    chat.openPanel()

    expect(chat.activeChatId.value).toBe('c-new')
  })
})
