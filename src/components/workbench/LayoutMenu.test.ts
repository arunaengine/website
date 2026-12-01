import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue, type HostNode } from '@/test/clientRender'

const layouts = ref([{ id: 'overview', name: 'Overview' }, { id: 'reef', name: 'Reef' }])
const currentId = ref<string | null>('reef')
const resettable = ref(false)
const desk = {
  layouts,
  currentId,
  current: computed(() => layouts.value.find((layout) => layout.id === currentId.value) ?? null),
  resettable,
  nameTaken: (name: string, except?: string) => layouts.value.some((layout) => layout.id !== except && layout.name.toLowerCase() === name.trim().toLowerCase()),
  select: vi.fn((id: string) => void (currentId.value = id)),
  create: vi.fn(),
  rename: vi.fn(),
  tidy: vi.fn(),
  remove: vi.fn(),
  resetOverview: vi.fn(),
}

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()),
})
const Empty = defineComponent(() => () => null)
const DialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('section', { 'data-dialog': '' }, slots.default?.()) : null),
})
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String, description: String, confirmLabel: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open
    ? h('aside', { 'data-confirm': props.title }, [props.description, h('button', { onClick: () => emit('confirm') }, props.confirmLabel)])
    : null),
})

const LayoutMenu = compileClientComponent(new URL('./LayoutMenu.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Plain('footer')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Plain('header')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Plain('button')),
  '@/components/ui/DropdownMenuSeparator.vue': moduleDefault(Empty),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Plain('div')),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  './layouts': { useDeskLayouts: () => desk },
})

const nameField = (root: HostNode) => element(root, (node) => node.tag === 'input' && node.props.id === 'desk-layout-name')
const labels = (root: HostNode) => nodes(root).filter((node) => node.tag === 'button').map((node) => content(node).trim())

beforeEach(() => {
  layouts.value = [{ id: 'overview', name: 'Overview' }, { id: 'reef', name: 'Reef' }]
  currentId.value = 'reef'
  resettable.value = false
  for (const action of [desk.select, desk.create, desk.rename, desk.tidy, desk.remove, desk.resetOverview]) action.mockClear()
})

describe('the Layout menu of the Desk', () => {
  it('names the open layout and switches to another one', async () => {
    const mounted = await mountApp(LayoutMenu)
    expect(content(element(mounted.root, (node) => node.props['data-layout-menu'] !== undefined))).toBe('Layout:Reef')
    await click(button(mounted.root, 'Overview'))
    expect(desk.select).toHaveBeenCalledWith('overview')
    expect(content(element(mounted.root, (node) => node.props['data-layout-menu'] !== undefined))).toBe('Layout:Overview')
    mounted.app.unmount()
  })

  it('creates a layout only under a name no other layout has', async () => {
    const mounted = await mountApp(LayoutMenu)
    await click(button(mounted.root, 'New layout'))
    expect(nameField(mounted.root).props.value).toBe('')
    await typeValue(nameField(mounted.root), 'reef ')
    expect(content(mounted.root)).toContain('A layout has that name already.')
    expect(button(mounted.root, 'Create').props.disabled).toBe(true)
    await click(button(mounted.root, 'Create'))
    expect(desk.create).not.toHaveBeenCalled()

    await typeValue(nameField(mounted.root), 'Soil cores')
    expect(button(mounted.root, 'Create').props.disabled).toBe(false)
    await click(button(mounted.root, 'Create'))
    expect(desk.create).toHaveBeenCalledWith('Soil cores')
    expect(nodes(mounted.root).some((node) => node.props['data-dialog'] !== undefined)).toBe(false)
    mounted.app.unmount()
  })

  it('renames the open layout and keeps its own name allowed', async () => {
    const mounted = await mountApp(LayoutMenu)
    await click(button(mounted.root, 'Rename this layout'))
    expect(nameField(mounted.root).props.value).toBe('Reef')
    expect(content(mounted.root)).not.toContain('A layout has that name already.')
    await typeValue(nameField(mounted.root), 'Reef 2026')
    await click(button(mounted.root, 'Save'))
    expect(desk.rename).toHaveBeenCalledWith('reef', 'Reef 2026')
    mounted.app.unmount()
  })

  it('offers Delete only while another layout stays, and deletes after the confirmation', async () => {
    layouts.value = [{ id: 'reef', name: 'Reef' }]
    const single = await mountApp(LayoutMenu)
    expect(labels(single.root)).not.toContain('Delete this layout')
    expect(labels(single.root)).not.toContain('Reset this layout')
    single.app.unmount()

    layouts.value = [{ id: 'overview', name: 'Overview' }, { id: 'reef', name: 'Reef' }]
    const mounted = await mountApp(LayoutMenu)
    await click(button(mounted.root, 'Delete this layout'))
    expect(content(element(mounted.root, (node) => node.props['data-confirm'] === 'Delete the layout'))).toContain('Reef and its windows go away.')
    expect(desk.remove).not.toHaveBeenCalled()
    await click(button(mounted.root, 'Delete layout'))
    expect(desk.remove).toHaveBeenCalledWith('reef')
    mounted.app.unmount()
  })

  it('resets a layout that has a start only after the confirmation, and tidies at once', async () => {
    resettable.value = true
    const mounted = await mountApp(LayoutMenu)
    await click(button(mounted.root, 'Tidy up this layout'))
    expect(desk.tidy).toHaveBeenCalledOnce()
    await click(button(mounted.root, 'Reset this layout'))
    expect(desk.resetOverview).not.toHaveBeenCalled()
    await click(button(mounted.root, 'Reset layout'))
    await flush()
    expect(desk.resetOverview).toHaveBeenCalledOnce()
    mounted.app.unmount()
  })
})
