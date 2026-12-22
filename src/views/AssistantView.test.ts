import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  click,
  compileClientComponent,
  content,
  element,
  flush,
  moduleDefault,
  mountApp,
  nodes,
} from '@/test/clientRender'
import type { ChatMessage } from '@/lib/assistant/types'

const newChat = vi.fn()
const hidePanel = vi.fn()
const ensureProviders = vi.fn()
const loadModels = vi.fn()
const renameChat = vi.fn()
const selectLatestChat = vi.fn()
const stored = new Map<string, string>()

const chat = {
  busy: ref(false),
  draft: ref(''),
  messages: ref<ChatMessage[]>([]),
  pending: ref(null),
  available: ref(true),
  chats: ref([{ id: 'c-1', title: 'Bucket layout', createdAt: 0, updatedAt: 0, messages: [], history: [] }]),
  activeChatId: ref('c-1'),
  historyReady: ref(true),
  provider: ref({ label: 'OpenAI' }),
  model: ref('gpt-5.6-sol'),
  loadModels,
  hidePanel,
  openPanel: vi.fn(),
  showPanel: vi.fn(),
  newChat,
  renameChat,
  selectLatestChat,
  ensureProviders,
}

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs }) => () => h('input', { ...attrs, value: props.modelValue }),
})
const EmptyStateStub = defineComponent({
  props: { title: { type: String, default: '' } },
  setup: (props, { slots }) => () => h('div', { 'data-empty': '' }, [props.title, slots.default?.()]),
})
const SheetStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', { 'data-sheet': '' }, slots.default?.()) : null),
})
const PassthroughStub = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const HistoryStub = defineComponent({
  props: { readOnly: { type: Boolean, default: false } },
  setup: (props) => () => h('nav', { 'data-history': String(props.readOnly) }, 'chats'),
})
const StartsStub = defineComponent({
  props: { starts: Array },
  emits: ['pick'],
  setup: (props, { emit }) => () => (props.starts as Array<{ text: string }>).map((start, index) => h('button', { onClick: () => emit('pick', index) }, start.text)),
})
const SettingsStub = defineComponent((_, { slots }) => () => h('div', { 'data-settings': '' }, slots.default?.()))
const ComposerStub = defineComponent(() => () => h('div', { 'data-composer': '' }, 'composer'))
const MessageListStub = defineComponent(() => () => h('ol', { 'data-messages': '' }, 'messages'))
const RouterLinkStub = defineComponent({
  props: { to: { type: [String, Object], default: '' } },
  setup: (props, { slots }) => () => h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()),
})
const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })

const AssistantView = compileClientComponent(new URL('./AssistantView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: RouterLinkStub, useRouter: () => ({ back: vi.fn(), push: vi.fn() }) },
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/EmptyState.vue': moduleDefault(EmptyStateStub),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Dialog.vue': moduleDefault(SheetStub),
  '@/components/ui/DialogContent.vue': moduleDefault(PassthroughStub),
  '@/components/ui/DialogTitle.vue': moduleDefault(PassthroughStub),
  '@/components/ui/DialogDescription.vue': moduleDefault(defineComponent((_, { slots }) => () => h('p', { 'data-description': '' }, slots.default?.()))),
  '@/components/assistant/AssistantHistory.vue': moduleDefault(HistoryStub),
  '@/components/assistant/AssistantSettings.vue': moduleDefault(SettingsStub),
  '@/components/assistant/AssistantStarts.vue': moduleDefault(StartsStub),
  '@/components/ui/DocsLink.vue': moduleDefault(PassthroughStub),
  '@/components/assistant/ChatComposer.vue': moduleDefault(ComposerStub),
  '@/components/assistant/MessageList.vue': moduleDefault(MessageListStub),
  '@/composables/useAssistantChat': { useAssistantChat: () => chat },
  '@/composables/useAssistantEditor': { useAssistantEditor: () => ({ bridge: ref(null) }) },
  '@/composables/useAssistantObject': { provideLeaveHandler: vi.fn() },
  '@/composables/assistantState': { assistantPageOpen: ref(false) },
  '@/components/assistant/AssistantFileDialog.vue': moduleDefault(PassthroughStub),
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/useAruna': { useAruna: () => ({ currentUser: ref({ id: 'u-1' }) }) },
  '@/composables/aruna/state': {
    readStored: (key: string) => stored.get(key) ?? '',
    storeValue: (key: string, value: string) => {
      if (value) stored.set(key, value)
      else stored.delete(key)
    },
  },
})

function has(root: Parameters<typeof content>[0], key: string): boolean {
  return nodes(root).some((node) => key in node.props)
}

function control(root: Parameters<typeof content>[0], label: string) {
  return element(root, (node) => node.props['aria-label'] === label)
}

beforeEach(() => {
  newChat.mockClear()
  selectLatestChat.mockClear()
  renameChat.mockClear()
  loadModels.mockClear()
  stored.clear()
  chat.available.value = true
  chat.messages.value = []
  chat.draft.value = ''
})

describe('AssistantView', () => {
  it('fills the view with the chat column and shows the list by default on a wide screen', async () => {
    // The page owns the viewport height; only the message list may scroll.
    const { root } = await mountApp(AssistantView)

    expect(String(root.children[0].props.class)).toContain('100dvh')
    expect(String(element(root, (node) => node.tag === 'header').props.class)).toContain('sticky')
    expect(has(root, 'data-history')).toBe(true)
    expect(has(root, 'data-composer')).toBe(true)
    expect(has(root, 'data-empty')).toBe(false)
    expect(ensureProviders).toHaveBeenCalled()
  })

  it('greets an empty chat with prompts that fill the message box', async () => {
    const { root } = await mountApp(AssistantView)
    expect(content(root)).toContain('Aruna Assistant')
    expect(has(root, 'data-messages')).toBe(false)

    await click(nodes(root).find((node) => node.tag === 'button' && content(node).trim() === 'Describe a dataset')!)

    expect(chat.draft.value).toBe('Describe a dataset')
  })

  it('shows the conversation once a turn exists', async () => {
    chat.messages.value = [{ id: 'm-1', role: 'user', text: 'hi', calls: [], at: Date.now() }]
    const { root } = await mountApp(AssistantView)

    expect(has(root, 'data-messages')).toBe(true)
    expect(content(root)).not.toContain('Aruna Assistant')
  })

  it('keeps the chat on screen when the page mounts', async () => {
    await mountApp(AssistantView)

    expect(selectLatestChat).not.toHaveBeenCalled()
  })

  it('shows the chat list in a drawer on a phone', async () => {
    // Below md the inline column is replaced by a left drawer.
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    })
    const { root } = await mountApp(AssistantView)
    await click(control(root, 'Toggle the chat list'))

    const drawer = element(root, (node) => 'data-sheet' in node.props)
    expect(content(drawer)).toContain('New chat')
    expect(content(element(drawer, (node) => 'data-description' in node.props))).toBe('Your chats with the assistant.')
    expect(stored.size).toBe(0)
    vi.unstubAllGlobals()
  })

  it('carries the toggle into the open list', async () => {
    stored.set('aruna.assistant.sidebar', 'open')
    const { root } = await mountApp(AssistantView)
    const toggles = nodes(root).filter((node) => node.props['aria-label'] === 'Toggle the chat list')
    const list = element(root, (node) => node.props['aria-label'] === 'Chat list')

    expect(toggles).toHaveLength(1)
    expect(nodes(list)).toContain(toggles[0])
    expect(content(list.children[0])).toBe('Chats New chat')
  })

  it('keeps New chat above the chat list', async () => {
    stored.set('aruna.assistant.sidebar', 'open')
    const { root } = await mountApp(AssistantView)
    const list = element(root, (node) => node.props['aria-label'] === 'Chat list')

    expect(content(list.children[0])).toContain('New chat')
    expect(content(list.children[1])).toContain('chats')
  })

  it('keeps the toggle in the header while collapsed', async () => {
    stored.set('aruna.assistant.sidebar', 'closed')
    const { root } = await mountApp(AssistantView)

    expect(has(root, 'data-history')).toBe(false)
    expect(control(root, 'Toggle the chat list').props['aria-pressed']).toBe(false)
    expect(has(root, 'data-sheet')).toBe(false)
  })

  it('remembers the chat list toggle', async () => {
    const first = await mountApp(AssistantView)
    expect(has(first.root, 'data-history')).toBe(true)
    await click(control(first.root, 'Toggle the chat list'))
    expect(has(first.root, 'data-history')).toBe(false)
    expect(stored.get('aruna.assistant.sidebar')).toBe('closed')

    const second = await mountApp(AssistantView)
    expect(has(second.root, 'data-history')).toBe(false)

    await click(control(second.root, 'Toggle the chat list'))
    expect(has(second.root, 'data-history')).toBe(true)
    expect(stored.get('aruna.assistant.sidebar')).toBe('open')
  })

  it('renames the open chat from its title', async () => {
    const { root } = await mountApp(AssistantView)
    expect(content(root)).toContain('Bucket layout')

    await click(element(root, (node) => node.props.title === 'Rename Bucket layout'))
    const field = control(root, 'Chat name')
    expect(field.props.value).toBe('Bucket layout')
    for (const handler of [field.props.onKeydown].flat() as Array<(event: unknown) => void>) {
      handler({ key: 'Enter', preventDefault: () => {} })
    }
    await flush()

    expect(renameChat).toHaveBeenCalledWith('c-1', 'Bucket layout')
  })

  it('keeps the empty provider state and its settings link', async () => {
    chat.available.value = false
    const { root } = await mountApp(AssistantView)

    expect(has(root, 'data-empty')).toBe(true)
    expect(has(root, 'data-composer')).toBe(false)
    expect(content(root)).toContain('No provider ready')
    expect(JSON.parse(String(element(root, (node) => node.tag === 'a').props['data-to'])))
      .toEqual({ name: 'settings', query: { tab: 'assistant' } })
  })

  it('starts a new chat from the list footer', async () => {
    stored.set('aruna.assistant.sidebar', 'open')
    const { root } = await mountApp(AssistantView)
    await click(element(root, (node) => node.tag === 'button' && content(node).trim().startsWith('New chat')))

    expect(newChat).toHaveBeenCalledOnce()
  })

  it('asks for the model list from the header pill', async () => {
    const { root } = await mountApp(AssistantView)
    expect(content(control(root, 'Model and provider'))).toContain('gpt-5.6-sol')

    await click(control(root, 'Model and provider'))

    expect(loadModels).toHaveBeenCalledOnce()
  })
})
