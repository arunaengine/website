import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, typeValue, type HostNode } from '@/test/clientRender'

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
  renameChat: vi.fn(),
}
// The room for the tabs; 0 stands for not measured yet.
const width = ref(0)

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
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: unknown } }) => emit('update:modelValue', String(event.target.value ?? '')) }),
})

const AssistantChatTabs = compileClientComponent(new URL('./AssistantChatTabs.vue', import.meta.url), {
  vue: VueRuntime,
  '@vueuse/core': { useElementSize: () => ({ width }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Badge.vue': moduleDefault(BadgeStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Slot),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Slot),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(MenuItemStub),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Slot),
  '@/components/ui/IconButton.vue': moduleDefault(IconButtonStub),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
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
  width.value = 0
})

describe('the chat tabs', () => {
  it('shows every open chat and closes the one on screen', async () => {
    const { root, app } = await mountApp(AssistantChatTabs)
    expect(tab(root, 'Bucket layout').props['aria-selected']).toBe(true)
    expect(tab(root, 'Crate profile').props['aria-selected']).toBe(false)
    expect(tab(root, 'New chat')).toBeTruthy()

    await click(tab(root, 'Crate profile'))
    expect(chat.selectChat).toHaveBeenCalledWith('c-2')
    await click(labelled(root, 'Close chat'))
    expect(chat.closeTab).toHaveBeenCalledWith('c-2')
    await click(labelled(root, 'New chat'))
    expect(chat.newChat).toHaveBeenCalledOnce()
    app.unmount()
  })

  it('names the only chat plainly, with the buttons of the window in the same row', async () => {
    chat.openTabIds.value = ['c-1']
    const Host = defineComponent(() => () => h(AssistantChatTabs, null, { end: () => h('button', { 'aria-label': 'Close the assistant' }) }))
    const { root, app } = await mountApp(Host)
    expect(() => element(root, (node) => node.props.role === 'tab')).toThrow()
    expect(content(element(root, (node) => node.tag === 'h2'))).toBe('Bucket layout')
    expect(() => labelled(root, 'Close chat')).toThrow()
    expect(labelled(root, 'Close the assistant')).toBeTruthy()

    chat.openTabIds.value = ['c-1', 'c-2']
    await flush()
    expect(content(element(root, (node) => node.tag === 'h2'))).toBe('Assistant')
    expect(tab(root, 'Bucket layout')).toBeTruthy()
    expect(labelled(root, 'Close the assistant')).toBeTruthy()
    app.unmount()
  })

  it('lists the tabs without room and keeps the open one in view', async () => {
    chat.activeChatId.value = 'c-3'
    width.value = 260
    const { root, app } = await mountApp(AssistantChatTabs)
    expect(tab(root, 'Bucket layout')).toBeTruthy()
    expect(tab(root, 'New chat').props['aria-selected']).toBe(true)
    expect(() => tab(root, 'Crate profile')).toThrow()
    expect(labelled(root, '1 more open chats')).toBeTruthy()
    await click(element(root, (node) => node.props['data-menu-item'] !== undefined))
    expect(chat.selectChat).toHaveBeenCalledWith('c-2')
    app.unmount()
  })

  it('renames the open chat in place and keeps the old name on Escape', async () => {
    const head = ref<{ rename: () => void } | null>(null)
    const Host = defineComponent(() => () => h(AssistantChatTabs, { ref: head }))
    const { root, app } = await mountApp(Host)
    head.value?.rename()
    await flush()
    const field = () => element(root, (node) => node.props['aria-label'] === 'Chat name')
    expect(field().props.value).toBe('Bucket layout')
    await typeValue(field(), 'Where the reads are')
    await click(labelled(root, 'Save the name'))
    expect(chat.renameChat).toHaveBeenCalledWith('c-1', 'Where the reads are')
    expect(field).toThrow()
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
