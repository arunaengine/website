import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, type HostNode } from '@/test/clientRender'

const chat = {
  chats: ref([
    { id: 'c-1', title: 'Bucket layout', messages: [{}] },
    { id: 'c-2', title: 'Crate profile' },
    { id: 'c-3', title: '' },
  ]),
  openTabIds: ref(['c-1', 'c-2', 'c-3']),
  activeChatId: ref('c-1'),
  streamingChatId: ref(''),
  unreadChats: ref<Record<string, number>>({}),
  selectChat: vi.fn((id: string) => {
    chat.activeChatId.value = id
  }),
  closeTab: vi.fn(),
  newChat: vi.fn(),
}

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
// An icon button names itself by its label, as the real one does.
const IconButtonStub = defineComponent({
  inheritAttrs: false,
  props: { label: { type: String, required: true } },
  setup: (props, { attrs, slots }) => () => h('button', { ...attrs, 'aria-label': props.label }, slots.default?.()),
})
// The popover shows its content only while open, so the test sees when it closes.
const PopoverStub = defineComponent({
  props: { open: Boolean, raised: Boolean },
  emits: ['update:open'],
  setup: (props, { emit, slots }) => () => h('div', { 'data-popover': props.raised ? 'raised' : '' }, [
    h('span', { 'data-trigger': '', onClick: () => emit('update:open', !props.open) }, slots.default?.()),
    props.open ? h('div', { 'data-history': '' }, slots.content?.()) : null,
  ]),
})
const HistoryStub = defineComponent({ props: { readOnly: Boolean }, setup: (props) => () => h('section', props.readOnly ? 'history read only' : 'history') })
const SpinnerStub = defineComponent({ props: { label: String }, setup: (props) => () => h('span', { 'data-spinner': '' }, props.label) })
const BadgeStub = defineComponent((_, { slots }) => () => h('b', slots.default?.()))
const Empty = defineComponent(() => () => null)
const Slot = defineComponent((_, { slots }) => () => slots.default?.())
const MenuItemStub = defineComponent({ emits: ['select'], setup: (_, { emit, slots }) => () => h('button', { 'data-menu-item': '', onClick: () => emit('select') }, slots.default?.()) })

const AssistantChatTabs = compileClientComponent(new URL('./AssistantChatTabs.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Badge.vue': moduleDefault(BadgeStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Slot),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Slot),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(MenuItemStub),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Slot),
  '@/components/ui/IconButton.vue': moduleDefault(IconButtonStub),
  '@/components/ui/Popover.vue': moduleDefault(PopoverStub),
  '@/components/ui/Spinner.vue': moduleDefault(SpinnerStub),
  '@/components/assistant/AssistantHistory.vue': moduleDefault(HistoryStub),
  '@/composables/useAssistantChat': { useAssistantChat: () => chat },
})

function labelled(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.tag === 'button' && node.props['aria-label'] === label)
}

function tab(root: HostNode, title: string): HostNode {
  return element(root, (node) => node.props.role === 'tab' && node.props.title === title)
}

beforeEach(() => {
  vi.clearAllMocks()
  chat.openTabIds.value = ['c-1', 'c-2', 'c-3']
  chat.activeChatId.value = 'c-1'
  chat.streamingChatId.value = ''
  chat.unreadChats.value = {}
})

describe('the chat tabs', () => {
  it('shows every open chat and keeps closing one in the menu', async () => {
    const { root, app } = await mountApp(AssistantChatTabs)
    expect(tab(root, 'Bucket layout').props['aria-selected']).toBe(true)
    expect(tab(root, 'Crate profile').props['aria-selected']).toBe(false)
    expect(tab(root, 'New chat')).toBeTruthy()
    expect(content(element(root, (node) => node.props['data-menu-item'] !== undefined))).toContain('Close chat')
    app.unmount()
  })

  it('switches, closes and opens tabs', async () => {
    const { root, app } = await mountApp(AssistantChatTabs)
    await click(tab(root, 'Crate profile'))
    expect(chat.selectChat).toHaveBeenCalledWith('c-2')
    await click(element(root, (node) => node.props['data-menu-item'] !== undefined))
    expect(chat.closeTab).toHaveBeenCalledWith('c-2')
    await click(labelled(root, 'New chat'))
    expect(chat.newChat).toHaveBeenCalledOnce()
    app.unmount()
  })

  it('offers no close for the only tab while its chat is empty', async () => {
    chat.openTabIds.value = ['c-3']
    chat.activeChatId.value = 'c-3'
    const { root, app } = await mountApp(AssistantChatTabs)
    expect(content(root)).not.toContain('Close chat')
    chat.openTabIds.value = ['c-1']
    chat.activeChatId.value = 'c-1'
    await flush()
    expect(content(root)).toContain('Close chat')
    app.unmount()
  })

  it('marks a chat that is answering and one with news', async () => {
    chat.streamingChatId.value = 'c-2'
    chat.unreadChats.value = { 'c-3': 4 }
    const { root, app } = await mountApp(AssistantChatTabs)
    expect(content(tab(root, 'Crate profile'))).toContain('Answering')
    expect(content(tab(root, 'New chat'))).toContain('4')
    expect(content(tab(root, 'Bucket layout'))).not.toContain('Answering')
    app.unmount()
  })

  it('opens the history and closes it once a chat was picked there', async () => {
    const { root, app } = await mountApp(AssistantChatTabs, { props: { raised: true, readOnly: true } })
    expect(element(root, (node) => node.props['data-popover'] !== undefined).props['data-popover']).toBe('raised')
    expect(labelled(root, 'Chat history')).toBeTruthy()
    await click(element(root, (node) => node.props['data-trigger'] !== undefined))
    expect(content(root)).toContain('history read only')

    chat.activeChatId.value = 'c-2'
    await flush()
    expect(content(root)).not.toContain('history read only')
    app.unmount()
  })
})
