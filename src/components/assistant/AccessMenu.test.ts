import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import type { AccessMode } from '@/lib/assistant/types'

const accessMode = ref<AccessMode>('supervised')
const setAccessMode = vi.fn((mode: AccessMode) => {
  accessMode.value = mode
})
const Slot = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const AccessMenu = compileClientComponent(new URL('./AccessMenu.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Slot),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Slot),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Slot),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Slot),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Slot),
  '@/composables/useAssistantChat': { useAssistantChat: () => ({ accessMode, setAccessMode }) },
})

it('names the chosen access mode, says what each does and marks Full access as a warning', async () => {
  const { root } = await mountApp(AccessMenu)
  const button = () => element(root, (node) => 'data-access' in node.props)
  const entries = () => nodes(root).filter((node) => node.props.role === 'menuitemradio')

  expect(button().props['aria-label']).toBe('Access mode, Supervised')
  expect(entries().map((entry) => [content(entry), entry.props['aria-checked']])).toEqual([
    ['SupervisedAsks before every change', true],
    ['AutoAsks only before something is lost or made public', false],
    ['Full accessNever asks, not even before a delete', false],
  ])
  expect(String(button().props.class)).not.toContain('text-status-warn')

  ;(entries()[2]!.props.onSelect as () => void)()
  await flush()
  expect(setAccessMode).toHaveBeenCalledWith('full')
  expect(button().props['aria-label']).toBe('Access mode, Full access')
  expect(String(button().props.class)).toContain('text-status-warn')
})
