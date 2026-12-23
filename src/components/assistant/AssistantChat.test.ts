import * as VueRuntime from 'vue'
import { defineComponent, h, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'

interface Pending {
  request: { id: string }
  always: boolean
  decide: (approved: boolean) => void
  rename: () => void
}

const pending = ref<Pending | null>(null)
const messages = ref<Array<Record<string, unknown>>>([])
const running = ref(true)
const draft = ref('')
const chat = { working: ref(false), running, workingLabel: ref(''), messages, pending, draft, retry: vi.fn() }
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
const card = { holds: vi.fn(() => true), focus: vi.fn() }
const CardStub = defineComponent({
  props: { pending: { type: Object, required: true } },
  setup: (props, { expose }) => {
    expose(card)
    return () => h('section', { 'data-approval': (props.pending as Pending).request.id })
  },
})
const START = { text: 'What ran lately?', asks: true }
const StartsStub = defineComponent({ emits: ['begin'], setup: (_, { emit }) => () => h('button', { onClick: () => emit('begin', START) }, START.text) })

const AssistantChat = compileClientComponent(new URL('./AssistantChat.vue', import.meta.url), {
  vue: VueRuntime,
  '@vueuse/core': { useElementSize: () => ({ height: ref(500) }) },
  '@/components/assistant/ApprovalCard.vue': moduleDefault(CardStub),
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

  const asks = (id: string): Pending => ({ request: { id }, always: false, decide: vi.fn(), rename: vi.fn() })
  const approvals = (root: Parameters<typeof nodes>[0]) => nodes(root).flatMap((node) => ('data-approval' in node.props ? [node.props['data-approval']] : []))

  it('puts what waits for approval between the conversation and the message box', async () => {
    messages.value = [{ id: 'm1', role: 'assistant', text: 'Hello', calls: [] }]
    const { root, app } = await mountApp(AssistantChat)
    expect(approvals(root)).toEqual([])
    pending.value = asks('c1')
    await nextTick()
    const order = nodes(root).flatMap((node) => (node.tag === 'ol' ? ['list'] : 'data-approval' in node.props ? ['approval'] : 'data-composer' in node.props ? ['box'] : []))
    expect(order).toEqual(['list', 'approval', 'box'])
    expect(list.waiting).toBe(true)
    // The turn that asked is over, or another chat shows: nothing here decides on it.
    running.value = false
    await nextTick()
    expect(approvals(root)).toEqual([])
    running.value = true
    app.unmount()
  })

  it('hands the focus of a decided approval to the next one, then to the message box', async () => {
    vi.stubGlobal('document', { activeElement: {} })
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
    try {
      messages.value = [{ id: 'm1', role: 'assistant', text: 'Hello', calls: [] }]
      pending.value = asks('c1')
      const { app } = await mountApp(AssistantChat)
      pending.value = asks('c2')
      await flush()
      expect(card.focus).toHaveBeenCalledOnce()
      expect(focus).not.toHaveBeenCalled()
      pending.value = null
      await flush()
      expect(focus).toHaveBeenCalledOnce()
      app.unmount()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('puts an earlier message back below what is already typed', async () => {
    messages.value = [{ id: 'm1', role: 'user', text: 'Hello', calls: [] }]
    draft.value = ''
    const { app } = await mountApp(AssistantChat)
    ;(list.onReuse as (text: string) => void)('Hello')
    expect(draft.value).toBe('Hello')
    ;(list.onReuse as (text: string) => void)('Again')
    expect(draft.value).toBe('Hello\nAgain')
    ;(list.onRetry as (id: string) => void)('m1')
    expect(chat.retry).toHaveBeenCalledWith('m1')
    app.unmount()
  })
})
