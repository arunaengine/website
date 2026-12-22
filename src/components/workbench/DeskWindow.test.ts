import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp } from '@/test/clientRender'
import * as Utils from '@/lib/utils'
import * as Frame from './frame'
import * as Grid from './grid'

const Plain = defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) })
const Press = defineComponent({ setup: (_, { slots }) => () => h('button', slots.default?.()) })
const Menu = defineComponent({
  emits: ['closeAutoFocus'],
  setup: (_, { emit, slots }) => () => h('div', { 'data-menu': '', onClosed: (event: Event) => emit('closeAutoFocus', event) }, slots.default?.()),
})

const DeskWindow = compileClientComponent(new URL('./DeskWindow.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Press),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Plain),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Menu),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Press),
  '@/components/ui/DropdownMenuSeparator.vue': moduleDefault(Plain),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Plain),
  '@/components/ui/IconButton.vue': moduleDefault(Press),
  '@/composables/useGroupSelection': { activeGroupId: ref('') },
  '@/lib/utils': Utils,
  './frame': Frame,
  './grid': Grid,
  './kinds': { KINDS: {} },
  './layouts': { useDeskLayouts: () => ({}) },
})

const spec = { id: 'a', kind: 'note', title: 'Note', x: 0, y: 0, w: 8, h: 6, settings: {} }

describe('the menu of a Desk window', () => {
  it('starts Move and Resize only once the menu has closed, and keeps the focus off its button', async () => {
    const keys = vi.fn()
    const { root } = await mountApp(DeskWindow, { props: { spec, place: spec, focused: false, onKeys: keys } })
    const menu = element(root, (node) => node.props['data-menu'] !== undefined)
    const close = () => {
      const event = { preventDefault: vi.fn() }
      ;(menu.props.onClosed as (event: unknown) => void)(event)
      return event
    }
    for (const [label, mode] of [['Move', 'move'], ['Resize', 'size']]) {
      ;(element(root, (node) => node.tag === 'button' && content(node).trim() === label).props.onClick as () => void)()
      await flush()
      expect(keys).not.toHaveBeenCalled()
      expect(close().preventDefault).toHaveBeenCalled()
      expect(keys).toHaveBeenCalledExactlyOnceWith(mode)
      keys.mockClear()
    }
    // Any other close gives the focus back to the menu button, as before.
    expect(close().preventDefault).not.toHaveBeenCalled()
    expect(keys).not.toHaveBeenCalled()
  })
})
