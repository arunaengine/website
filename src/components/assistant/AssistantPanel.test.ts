import * as VueRuntime from 'vue'
import { defineComponent, h, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, moduleDefault, mountApp, type HostNode } from '@/test/clientRender'

interface Pending {
  request: { id: string }
  always: boolean
  decide: (approved: boolean) => void
}

const open = ref(true)
const pending = ref<Pending | null>(null)
const chat = {
  open,
  working: ref(false),
  workingLabel: ref(''),
  messages: ref([{ id: 'm1', role: 'assistant', text: 'Hello', calls: [] }]),
  pending,
  hidePanel: vi.fn(),
  closePanel: vi.fn(),
  newChat: vi.fn(),
  retry: vi.fn(),
}
const push = vi.fn()
let list: Record<string, unknown> = {}

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
// The list shows what it got and hands its events back up.
const MessageListStub = defineComponent({
  setup: (_, { attrs }) => () => {
    list = attrs
    return h('ol', `${(attrs.messages as Array<{ text: string }>).map((message) => message.text).join('|')}`)
  },
})
const Empty = defineComponent(() => () => null)
const TabsStub = defineComponent({ props: { raised: Boolean }, setup: (props, { slots }) => () => h('nav', { 'data-tabs': props.raised ? 'raised' : '' }, [slots.menu?.(), slots.end?.()]) })
const MenuItemStub = defineComponent({ emits: ['select'], setup: (_, { emit, slots }) => () => h('button', { 'aria-label': 'menu item', onClick: () => emit('select') }, slots.default?.()) })

const AssistantPanel = compileClientComponent(new URL('./AssistantPanel.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRouter: () => ({ push }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(MenuItemStub),
  '@/components/ui/IconTile.vue': moduleDefault(Empty),
  '@/components/assistant/AssistantChatTabs.vue': moduleDefault(TabsStub),
  '@/components/assistant/AssistantFileDialog.vue': moduleDefault(Empty),
  '@/components/assistant/AssistantStarts.vue': moduleDefault(Empty),
  '@/components/assistant/ChatComposer.vue': moduleDefault(Empty),
  '@/components/assistant/MessageList.vue': moduleDefault(MessageListStub),
  '@/composables/useAssistantChat': { useAssistantChat: () => chat },
})

function labelled(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.tag === 'button' && node.props['aria-label'] === label)
}

beforeEach(() => {
  vi.clearAllMocks()
  open.value = true
  pending.value = null
  list = {}
})

describe('the floating assistant panel', () => {
  it('renders nothing while closed', async () => {
    open.value = false
    const { root, app } = await mountApp(AssistantPanel)
    expect(content(root)).toBe('')
    app.unmount()
  })

  it('shows the chat tabs above the chat, closes, and moves to the full view', async () => {
    const { root, app } = await mountApp(AssistantPanel)
    expect(content(root)).toContain('Hello')
    expect(element(root, (node) => node.props['data-tabs'] !== undefined).props['data-tabs']).toBe('raised')
    await click(button(root, 'Open the full view'))
    expect(chat.hidePanel).toHaveBeenCalledOnce()
    expect(push).toHaveBeenCalledWith({ name: 'assistant' })
    await click(labelled(root, 'Close the assistant'))
    expect(chat.closePanel).toHaveBeenCalledOnce()
    app.unmount()
  })

  it('marks only an approval asked with always as the delete call', async () => {
    const decide = vi.fn()
    const { app } = await mountApp(AssistantPanel)
    expect(list['delete-call-id']).toBeUndefined()
    pending.value = { request: { id: 'c1' }, always: false, decide }
    await nextTick()
    expect(list['delete-call-id']).toBeUndefined()
    pending.value = { request: { id: 'c2' }, always: true, decide }
    await nextTick()
    expect(list['delete-call-id']).toBe('c2')
    ;(list.onDecide as (approved: boolean) => void)(false)
    expect(decide).toHaveBeenCalledWith(false)
    ;(list.onRetry as (id: string) => void)('m1')
    expect(chat.retry).toHaveBeenCalledWith('m1')
    app.unmount()
  })
})
