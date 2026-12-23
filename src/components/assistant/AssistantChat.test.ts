import * as VueRuntime from 'vue'
import { defineComponent, h, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, moduleDefault, mountApp, nodes } from '@/test/clientRender'

interface Pending {
  request: { id: string }
  always: boolean
  decide: (approved: boolean) => void
}

const pending = ref<Pending | null>(null)
const messages = ref<Array<Record<string, unknown>>>([])
const chat = { working: ref(false), workingLabel: ref(''), messages, pending, retry: vi.fn() }
const begin = vi.fn()
const focus = vi.fn()
let list: Record<string, unknown> = {}

const Empty = defineComponent(() => () => null)
// The list shows what it got and hands its events back up.
const MessageListStub = defineComponent({
  setup: (_, { attrs }) => () => {
    list = attrs
    return h('ol', `${(attrs.messages as Array<{ text: string }>).map((message) => message.text).join('|')}`)
  },
})
const ComposerStub = defineComponent({
  props: { raised: Boolean },
  setup: (props, { expose }) => {
    expose({ begin, focus })
    return () => h('div', { 'data-composer': props.raised ? 'raised' : '' })
  },
})
const START = { text: 'What ran lately?', asks: true }
const StartsStub = defineComponent({ emits: ['begin'], setup: (_, { emit }) => () => h('button', { onClick: () => emit('begin', START) }, START.text) })

const AssistantChat = compileClientComponent(new URL('./AssistantChat.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/assistant/AssistantFileDialog.vue': moduleDefault(Empty),
  '@/components/assistant/AssistantStarts.vue': moduleDefault(StartsStub),
  '@/components/assistant/ChatComposer.vue': moduleDefault(ComposerStub),
  '@/components/assistant/MessageList.vue': moduleDefault(MessageListStub),
  '@/composables/useAssistantChat': { useAssistantChat: () => chat },
})

beforeEach(() => {
  vi.clearAllMocks()
  messages.value = []
  pending.value = null
  list = {}
})

describe('the chat of the window, the page and the Desk', () => {
  it.each(['compact', 'full'])('greets an empty chat with its name and the ways to begin, %s', async (size) => {
    const { root, app } = await mountApp(AssistantChat, { props: { size } })
    expect(content(root)).toContain('Aruna Assistant')
    expect(nodes(root).filter((node) => 'data-composer' in node.props)).toHaveLength(1)
    await click(button(root, 'What ran lately?'))
    expect(begin).toHaveBeenCalledWith(START)

    messages.value = [{ id: 'm1', role: 'user', text: 'Hello', calls: [] }]
    await nextTick()
    expect(content(root)).toBe('Hello')
    app.unmount()
  })

  it('lifts what opens from the box in the floating window', async () => {
    const { root, app } = await mountApp(AssistantChat, { props: { raised: true } })
    expect(element(root, (node) => 'data-composer' in node.props).props['data-composer']).toBe('raised')
    app.unmount()
  })

  it('marks only an approval asked with always as the delete call', async () => {
    messages.value = [{ id: 'm1', role: 'assistant', text: 'Hello', calls: [] }]
    const decide = vi.fn()
    const { app } = await mountApp(AssistantChat)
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
