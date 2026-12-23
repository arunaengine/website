import * as VueRuntime from 'vue'
import { defineComponent, h, ref, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp } from '@/test/clientRender'

const openPanel = vi.fn(() => {
  state.assistantOpen.value = true
})
const closePanel = vi.fn(() => {
  state.assistantOpen.value = false
})
const state = {
  assistantAnswering: ref(false),
  assistantApproval: ref(''),
  assistantAvailable: ref(false),
  assistantOpen: ref(false),
  assistantPageOpen: ref(false),
  assistantQuestion: ref(''),
  assistantUnread: ref(0),
  assistantWarning: ref(''),
}
const docked = { open: false }
const noteDocked = vi.fn()
const chatWindow = shallowRef<unknown>(null)
const assistantShown = ref(true)

const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})

const AssistantLauncher = compileClientComponent(new URL('./AssistantLauncher.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': icons,
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/composables/assistantState': { ...state, dockedOpen: () => docked.open, noteDocked },
  '@/composables/useAssistantChat': { useAssistantChat: () => ({ openPanel, closePanel }) },
  '@/composables/useAssistantDesk': { useAssistantDesk: () => ({ chatWindow }) },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: (key: string) => key !== 'assistant' || assistantShown.value }) },
  '@/lib/shortcut': await import('@/lib/shortcut'),
})

let listeners: Map<string, (event: unknown) => void>
let mounted: Awaited<ReturnType<typeof mountApp>> | null = null

async function mount() {
  mounted = await mountApp(AssistantLauncher)
  await flush()
  return mounted.root
}

function launcher(root: Parameters<typeof element>[0]) {
  return element(root, (node) => node.tag === 'button' && node.props['data-tour'] === 'top-assistant')
}

/** Presses Ctrl and J anywhere in the window, as the browser reports it. */
async function press(keys: Record<string, unknown> = {}) {
  const event = { key: 'j', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, repeat: false, preventDefault: vi.fn(), ...keys }
  listeners.get('keydown')?.(event)
  await flush()
  return event
}

beforeEach(() => {
  vi.clearAllMocks()
  listeners = new Map()
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
  })
  for (const entry of [state.assistantAnswering, state.assistantAvailable, state.assistantOpen, state.assistantPageOpen]) entry.value = false
  for (const entry of [state.assistantApproval, state.assistantQuestion, state.assistantWarning]) entry.value = ''
  state.assistantUnread.value = 0
  chatWindow.value = null
  docked.open = false
  assistantShown.value = true
})

afterEach(() => {
  mounted?.app.unmount()
  mounted = null
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('AssistantLauncher', () => {
  it('stays hidden without a ready provider', async () => {
    const root = await mount()
    expect(() => launcher(root)).toThrow()
  })

  it('shows with a mark and the reason while no provider can answer', async () => {
    state.assistantWarning.value = 'No provider is ready.'
    const shown = launcher(await mount())
    expect(shown.props['aria-label']).toBe('Assistant. No provider is ready.')
    expect(shown.props.title).toBe('No provider is ready.')
    expect(element(shown, (node) => 'data-warning' in node.props)).toBeTruthy()
  })

  it('follows the assistant feature of the person\'s group', async () => {
    state.assistantAvailable.value = true
    assistantShown.value = false
    const root = await mount()
    expect(() => launcher(root)).toThrow()
    assistantShown.value = true
    await flush()
    expect(() => launcher(root)).not.toThrow()
  })

  it('steps aside while the window or the assistant page shows the chat', async () => {
    state.assistantAvailable.value = true
    state.assistantPageOpen.value = true
    const root = await mount()
    expect(() => launcher(root)).toThrow()
    state.assistantPageOpen.value = false
    state.assistantOpen.value = true
    await flush()
    expect(() => launcher(root)).toThrow()
  })

  it('stands in the corner, names its shortcut and opens the window', async () => {
    state.assistantAvailable.value = true
    const control = launcher(await mount())
    expect(String(control.props.class)).toContain('bottom-[var(--corner-floor)] right-[var(--corner)]')
    expect(control.props.title).toBe('Assistant (Ctrl J)')
    expect('data-assistant-layer' in control.props).toBe(true)
    await click(control)
    expect(openPanel).toHaveBeenCalledOnce()
  })

  it('shows an answer under way, then how many wait', async () => {
    state.assistantAvailable.value = true
    state.assistantAnswering.value = true
    const root = await mount()
    expect(launcher(root).props['aria-label']).toBe('Assistant, answering')
    expect(element(root, (node) => 'data-answering' in node.props)).toBeTruthy()

    state.assistantAnswering.value = false
    state.assistantUnread.value = 1
    await flush()
    expect(launcher(root).props['aria-label']).toBe('Assistant, 1 answer waits')
    expect(() => element(root, (node) => 'data-answering' in node.props)).toThrow()

    state.assistantQuestion.value = 'call-1'
    await flush()
    expect(launcher(root).props['aria-label']).toBe('Assistant, 2 answers wait')
    expect(content(element(root, (node) => 'data-unread' in node.props))).toBe('2')
  })

  it('says once in words that an approval is needed and stays amber', async () => {
    vi.useFakeTimers()
    state.assistantAvailable.value = true
    state.assistantApproval.value = 'call-1'
    const root = await mount()
    const words = () => element(root, (node) => 'data-words' in node.props)
    expect(launcher(root).props['aria-label']).toBe('Assistant, your approval is needed')
    expect(content(words())).toBe('Your approval is needed')

    await vi.advanceTimersByTimeAsync(10_000)
    expect(words).toThrow()
    expect(String(launcher(root).props.class)).toContain('bg-mark-warn')

    // Looking into the window and closing it again says nothing new; another call does.
    state.assistantOpen.value = true
    await flush()
    state.assistantOpen.value = false
    await flush()
    expect(words).toThrow()
    state.assistantApproval.value = 'call-2'
    await flush()
    expect(content(words())).toBe('Your approval is needed')
  })
})

describe('the shortcut', () => {
  it('opens and closes the window', async () => {
    state.assistantAvailable.value = true
    await mount()
    const event = await press()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(openPanel).toHaveBeenCalledOnce()
    await press()
    expect(closePanel).toHaveBeenCalledOnce()
  })

  it('leaves the key to the browser while there is no assistant', async () => {
    await mount()
    const event = await press()
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(openPanel).not.toHaveBeenCalled()
  })

  it('does not flicker while the key is held', async () => {
    state.assistantAvailable.value = true
    await mount()
    await press({ repeat: true })
    expect(openPanel).not.toHaveBeenCalled()
  })

  it('brings the window on the Desk into view in place of closing it', async () => {
    state.assistantAvailable.value = true
    state.assistantOpen.value = true
    chatWindow.value = { reveal: () => {} }
    await mount()
    await press()
    expect(openPanel).toHaveBeenCalledOnce()
    expect(closePanel).not.toHaveBeenCalled()
  })
})

describe('after a reload', () => {
  it('opens a docked window again once the assistant is ready', async () => {
    docked.open = true
    await mount()
    expect(openPanel).not.toHaveBeenCalled()
    state.assistantAvailable.value = true
    await flush()
    expect(openPanel).toHaveBeenCalledOnce()

    // Closed by hand, it stays closed.
    state.assistantOpen.value = false
    state.assistantAvailable.value = false
    await flush()
    state.assistantAvailable.value = true
    await flush()
    expect(openPanel).toHaveBeenCalledOnce()
  })
})
