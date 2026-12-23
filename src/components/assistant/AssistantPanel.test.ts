import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'

const chat = { hidePanel: vi.fn(), closePanel: vi.fn(), seeds: ref(0) }
const push = vi.fn()
const focus = vi.fn()
const restored = { docked: false }
const frame = {
  phone: ref(false),
  dockable: ref(true),
  docked: ref(false),
  place: ref({ right: 20, bottom: 20, width: 420, height: 640 }),
  dockWidth: ref(400),
  moved: ref(false),
  held: ref(null),
  keyed: ref<string | null>(null),
  setDocked: vi.fn((on: boolean) => {
    frame.docked.value = on
  }),
  resetPlace: vi.fn(),
  pull: vi.fn(),
  startKeys: vi.fn(),
  endKeys: vi.fn(),
  pressKey: vi.fn(() => false),
  stepDock: vi.fn(),
}

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const IconButtonStub = defineComponent({
  inheritAttrs: false,
  props: { label: { type: String, required: true } },
  setup: (props, { attrs, slots }) => () => h('button', { ...attrs, 'aria-label': props.label }, slots.default?.()),
})
const Empty = defineComponent(() => () => null)
const Slot = defineComponent({ inheritAttrs: false, setup: (_, { slots }) => () => slots.default?.() })
const HeadStub = defineComponent({ setup: (_, { attrs, slots }) => () => h('header', attrs, slots.end?.()) })
const ChatStub = defineComponent({
  setup: (_, { expose }) => {
    expose({ focus })
    return () => h('div', { 'data-chat': '' })
  },
})
const MenuItemStub = defineComponent({ emits: ['select'], setup: (_, { emit, slots }) => () => h('button', { 'data-item': '', onClick: () => emit('select') }, slots.default?.()) })

const AssistantPanel = compileClientComponent(new URL('./AssistantPanel.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRouter: () => ({ push }) },
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/IconButton.vue': moduleDefault(IconButtonStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Slot),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Slot),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(MenuItemStub),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Slot),
  '@/components/assistant/AssistantChat.vue': moduleDefault(ChatStub),
  '@/components/assistant/AssistantChatTabs.vue': moduleDefault(HeadStub),
  '@/composables/assistantState': { dockedOpen: () => restored.docked },
  '@/composables/useAssistantChat': { useAssistantChat: () => chat },
  '@/composables/useAssistantWindow': { useAssistantWindow: () => frame },
  '@/lib/shortcut': await import('@/lib/shortcut'),
})

let keys: Array<(event: unknown) => void>
/** What lies open over the page, as Radix marks it, and where the focus is. */
let layers: Array<{ querySelector: () => unknown }>
let active: unknown

function labelled(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.tag === 'button' && node.props['aria-label'] === label)
}
const items = (root: HostNode) => nodes(root).filter((node) => 'data-item' in node.props).length

function press(key: string, more: Record<string, unknown> = {}) {
  const event = { key, defaultPrevented: false, isComposing: false, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(), ...more }
  for (const listener of keys) listener(event)
  return event
}

beforeEach(() => {
  vi.clearAllMocks()
  keys = []
  layers = []
  restored.docked = false
  frame.phone.value = false
  frame.dockable.value = true
  frame.docked.value = false
  frame.moved.value = false
  const body = {}
  active = body
  vi.stubGlobal('window', { addEventListener: (_: string, listener: (event: unknown) => void) => keys.push(listener), removeEventListener: () => {} })
  vi.stubGlobal('document', { body, get activeElement() { return active }, querySelectorAll: () => layers })
})
afterEach(() => vi.unstubAllGlobals())

describe('the assistant window', () => {
  it('opens at its place with the focus in the message box, and closes', async () => {
    const { root, app } = await mountApp(AssistantPanel)
    await flush()
    const box = element(root, (node) => node.props.role === 'dialog')
    expect(box.props.style).toMatchObject({ right: '20px', bottom: '20px', width: '420px', height: '640px' })
    expect(focus).toHaveBeenCalledOnce()
    await click(labelled(root, 'Close the assistant'))
    expect(chat.closePanel).toHaveBeenCalledOnce()
    app.unmount()
  })

  it('takes the focus to a text the page puts into its box', async () => {
    const { app } = await mountApp(AssistantPanel)
    await flush()
    chat.seeds.value += 1
    await flush()
    expect(focus).toHaveBeenCalledTimes(2)
    app.unmount()
  })

  it('leaves the focus to the page when it comes back docked after a reload', async () => {
    restored.docked = true
    frame.docked.value = true
    const { app } = await mountApp(AssistantPanel)
    await flush()
    expect(focus).not.toHaveBeenCalled()
    app.unmount()
  })

  it('moves to the full page', async () => {
    const { root, app } = await mountApp(AssistantPanel)
    await click(labelled(root, 'Open the full page'))
    expect(chat.hidePanel).toHaveBeenCalledOnce()
    expect(push).toHaveBeenCalledWith({ name: 'assistant' })
    app.unmount()
  })

  it('docks and floats again, and offers it only where there is room', async () => {
    const { root, app } = await mountApp(AssistantPanel)
    await click(labelled(root, 'Dock to the right side'))
    expect(frame.setDocked).toHaveBeenCalledWith(true)
    expect(element(root, (node) => node.props.role === 'dialog').props.style).toEqual({ width: '400px' })
    expect(element(root, (node) => node.props.role === 'separator').props['aria-valuenow']).toBe(400)
    await click(labelled(root, 'Float over the page'))
    expect(frame.setDocked).toHaveBeenLastCalledWith(false)
    frame.dockable.value = false
    await flush()
    expect(() => labelled(root, 'Dock to the right side')).toThrow()
    app.unmount()
  })

  it('fills a phone, with neither edges nor places in the menu', async () => {
    frame.phone.value = true
    const { root, app } = await mountApp(AssistantPanel)
    expect(element(root, (node) => node.props.role === 'dialog').props.style).toEqual({})
    expect(nodes(root).some((node) => 'data-edge' in node.props)).toBe(false)
    // Rename and the full page, which the head has no room for.
    expect(items(root)).toBe(2)
    app.unmount()
  })

  it('offers the way back to the corner only once it was moved', async () => {
    const { root, app } = await mountApp(AssistantPanel)
    expect(items(root)).toBe(3)
    frame.moved.value = true
    await flush()
    await click(button(root, 'Back to the corner'))
    expect(frame.resetPlace).toHaveBeenCalledOnce()
    app.unmount()
  })
})

describe('Escape', () => {
  it('closes the window when nothing else is open', async () => {
    const { app } = await mountApp(AssistantPanel)
    press('Escape')
    expect(chat.closePanel).toHaveBeenCalledOnce()
    app.unmount()
  })

  it('goes first to an open menu, list or dialog, but not to a tooltip', async () => {
    const { app } = await mountApp(AssistantPanel)
    layers = [{ querySelector: () => null }]
    press('Escape')
    expect(chat.closePanel).not.toHaveBeenCalled()
    layers = [{ querySelector: () => ({}) }]
    press('Escape')
    expect(chat.closePanel).toHaveBeenCalledOnce()
    app.unmount()
  })

  it('stays with a field of the page and with one that used it', async () => {
    const { app } = await mountApp(AssistantPanel)
    active = { id: 'search', closest: () => null }
    press('Escape')
    active = null
    press('Escape', { defaultPrevented: true })
    press('Escape', { isComposing: true })
    expect(chat.closePanel).not.toHaveBeenCalled()
    app.unmount()
  })

  it('ends moving with the keys before it closes anything', async () => {
    const { app } = await mountApp(AssistantPanel)
    frame.pressKey.mockReturnValueOnce(true)
    const event = press('Escape')
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopImmediatePropagation).toHaveBeenCalledOnce()
    app.unmount()
  })
})
