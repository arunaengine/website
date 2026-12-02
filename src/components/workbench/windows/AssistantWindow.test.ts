import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, element, flush, moduleDefault, mountApp } from '@/test/clientRender'
import type { WindowAction } from '../frame'

const historyReady = ref(false)
const chat = {
  working: ref(false),
  workingLabel: ref(''),
  messages: ref([]),
  pending: ref(null),
  pendingQuestion: ref(null),
  historyReady,
  showPanel: vi.fn(),
  hidePanel: vi.fn(),
  newChat: vi.fn(),
  selectChat: vi.fn(),
  retry: vi.fn(),
}
const push = vi.fn()
const win = {
  spec: ref({ id: 'w1', kind: 'assistant', title: null, x: 0, y: 0, w: 8, h: 8, settings: {} as Record<string, unknown> }),
  menu: ref<WindowAction[]>([]),
}

const Empty = defineComponent(() => () => null)
const TabsStub = defineComponent(() => () => h('nav', { 'data-tabs': '' }))

const AssistantWindow = compileClientComponent(new URL('./AssistantWindow.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRouter: () => ({ push }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/IconButton.vue': moduleDefault(Empty),
  '@/components/assistant/AssistantChatTabs.vue': moduleDefault(TabsStub),
  '@/components/assistant/AssistantFileDialog.vue': moduleDefault(Empty),
  '@/components/assistant/ChatComposer.vue': moduleDefault(Empty),
  '@/components/assistant/MessageList.vue': moduleDefault(Empty),
  '@/composables/useAssistantChat': { useAssistantChat: () => chat },
  '@/composables/useAssistantDesk': { provideDeskChat: () => {}, useAssistantDesk: () => ({ attached: ref(null) }) },
  '../kinds': { KINDS: {} },
  '../frame': { useDeskWindow: () => win },
})

beforeEach(() => {
  vi.clearAllMocks()
  historyReady.value = false
  win.spec.value = { ...win.spec.value, settings: {} }
  win.menu.value = []
})

describe('the Assistant window', () => {
  it('shows the chat tabs and offers a new chat and the full view', async () => {
    const { root, app } = await mountApp(AssistantWindow)
    expect(element(root, (node) => node.props['data-tabs'] !== undefined)).toBeTruthy()
    expect(win.menu.value.map((entry) => entry.label)).toEqual(['New chat', 'Open full view'])

    win.menu.value[1].run()
    expect(push).toHaveBeenCalledWith({ name: 'assistant' })
    win.menu.value[0].run()
    expect(chat.newChat).toHaveBeenCalledOnce()
    app.unmount()
  })

  it('opens the chat the window was saved with once the history is read', async () => {
    win.spec.value = { ...win.spec.value, settings: { chatId: 'c-7' } }
    const { app } = await mountApp(AssistantWindow)
    expect(chat.selectChat).not.toHaveBeenCalled()

    historyReady.value = true
    await flush()
    expect(chat.selectChat).toHaveBeenCalledWith('c-7')
    app.unmount()
  })

  it('leaves the chat on screen alone without a saved chat', async () => {
    historyReady.value = true
    const { app } = await mountApp(AssistantWindow)
    expect(chat.selectChat).not.toHaveBeenCalled()
    app.unmount()
  })
})
