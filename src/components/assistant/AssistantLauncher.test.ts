import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, element, flush, mountApp } from '@/test/clientRender'

const openPanel = vi.fn()
const closePanel = vi.fn()
const assistantAvailable = ref(false)
const assistantOpen = ref(false)
const assistantPageOpen = ref(false)
const assistantUnread = ref(0)
const assistantWarning = ref('')
const uploadQueueItems = ref<unknown[]>([])
const assistantShown = ref(true)

const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })

const AssistantLauncher = compileClientComponent(new URL('./AssistantLauncher.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': icons,
  '@/composables/assistantState': { assistantAvailable, assistantOpen, assistantPageOpen, assistantUnread, assistantWarning },
  '@/composables/useAssistantChat': { useAssistantChat: () => ({ openPanel, closePanel }) },
  '@/composables/uploadQueueState': { uploadQueueItems },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: (key: string) => key !== 'assistant' || assistantShown.value }) },
})

beforeEach(() => {
  openPanel.mockClear()
  closePanel.mockClear()
  assistantAvailable.value = false
  assistantOpen.value = false
  assistantPageOpen.value = false
  assistantUnread.value = 0
  assistantWarning.value = ''
  uploadQueueItems.value = []
  assistantShown.value = true
})

function launcher(root: Parameters<typeof element>[0]) {
  return element(root, (node) => node.tag === 'button' && node.props.title === 'Assistant')
}

describe('AssistantLauncher', () => {
  it('stays hidden without a ready provider', async () => {
    const mounted = await mountApp(AssistantLauncher)
    await flush()
    expect(() => launcher(mounted.root)).toThrow()
    mounted.app.unmount()
  })

  it('shows with a mark and the reason while no provider can answer', async () => {
    assistantWarning.value = 'No provider is ready.'
    const mounted = await mountApp(AssistantLauncher)
    await flush()
    const shown = element(mounted.root, (node) => node.props['aria-label'] === 'Assistant. No provider is ready.')
    expect(shown.props.title).toBe('No provider is ready.')
    expect(element(shown, (node) => 'data-unread' in node.props)).toBeTruthy()
    mounted.app.unmount()
  })

  it('follows the assistant feature of the person\'s group', async () => {
    assistantAvailable.value = true
    assistantShown.value = false
    const mounted = await mountApp(AssistantLauncher)
    await flush()
    expect(() => launcher(mounted.root)).toThrow()
    assistantShown.value = true
    await flush()
    expect(() => launcher(mounted.root)).not.toThrow()
    mounted.app.unmount()
  })

  it('steps aside while the panel or the assistant page shows the chat', async () => {
    assistantAvailable.value = true
    assistantPageOpen.value = true
    const mounted = await mountApp(AssistantLauncher)
    await flush()
    expect(() => launcher(mounted.root)).toThrow()
    assistantPageOpen.value = false
    assistantOpen.value = true
    await flush()
    expect(() => launcher(mounted.root)).toThrow()
    mounted.app.unmount()
  })

  it('floats bottom right and opens the panel', async () => {
    assistantAvailable.value = true
    const mounted = await mountApp(AssistantLauncher)
    await flush()
    const control = launcher(mounted.root)
    expect(String(control.props.class)).toContain('fixed')
    expect(String(control.props.class)).toContain('rounded-full')
    expect(String(control.props.class)).toContain('md:right-6')
    expect(String(control.props.class)).not.toContain('left-')
    expect('data-assistant-layer' in control.props).toBe(true)
    await click(control)
    expect(openPanel).toHaveBeenCalledOnce()
    mounted.app.unmount()
  })

  it('steps left of the transfers panel while uploads run', async () => {
    assistantAvailable.value = true
    uploadQueueItems.value = [{ id: 1 }]
    const mounted = await mountApp(AssistantLauncher)
    await flush()
    const control = launcher(mounted.root)
    expect(String(control.props.class)).toContain('right-[22.5rem]')
    expect(String(control.props.class)).toContain('max-md:hidden')
    mounted.app.unmount()
  })

  it('marks waiting background updates', async () => {
    assistantAvailable.value = true
    assistantUnread.value = 2
    const mounted = await mountApp(AssistantLauncher)
    await flush()
    expect(launcher(mounted.root).props['aria-label']).toBe('Assistant, 2 background updates')
    expect(() => element(mounted.root, (node) => 'data-unread' in node.props)).not.toThrow()
    mounted.app.unmount()
  })
})
