import * as VueRuntime from 'vue'
import { defineComponent, h, nextTick, reactive } from 'vue'
import * as VueRouter from 'vue-router'
import { describe, expect, it } from 'vitest'
import { click, compileClientComponent, content, moduleDefault, mountApp, nodes, teleportBody, type HostNode } from '@/test/clientRender'

const DialogStub = defineComponent({
  props: { open: Boolean, contentClass: { type: String, default: '' } },
  setup: (props, { slots }) => () => h('dialog', { 'data-class': props.contentClass }, [slots.header?.(), slots.actions?.(), slots.default?.()]),
})
const Plain = (tag: string) => moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) }))
const CardFrame = compileClientComponent(new URL('./CardFrame.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': VueRouter,
  '@/components/ui/Button.vue': Plain('button'),
  '@/components/ui/DetailDialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogDescription.vue': Plain('p'),
  '@/components/ui/DialogTitle.vue': Plain('h2'),
})

const route = reactive({ fullPath: '/app/groups' })
async function mount(slots: Record<string, () => unknown>) {
  const Host = defineComponent({ setup: () => { VueRuntime.provide(VueRouter.routeLocationKey, route as never); return () => h(CardFrame, { icon: { render: () => null }, title: 'Storage' }, slots) } })
  return (await mountApp(Host)).root
}
const large = (root: HostNode) => nodes(root).find((node) => node.props['aria-label'] === 'Open large')
const dialog = (root: HostNode) => nodes(root).find((node) => node.tag === 'dialog')
/** Where the card stands: inside the assistant's panel, or on a page. */
const place = (root: HostNode, inPanel: boolean) => Object.assign(nodes(root).find((node) => node.tag === 'section')!, { closest: () => (inPanel ? {} : null) })

describe('CardFrame', () => {
  it('opens large only when it has more to show', async () => {
    expect(large(await mount({ default: () => 'small' }))).toBeUndefined()
    const root = await mount({ default: () => 'small', large: () => 'whole', 'large-actions': () => 'Save' })
    expect(dialog(root)).toBeUndefined()
    place(root, false)
    await click(large(root)!)
    expect(content(dialog(root)!)).toContain('whole')
    expect(content(dialog(root)!)).toContain('Save')
    expect(dialog(root)!.props['data-class']).toBe('')
  })

  it('stands above the assistant when the card is in its panel, and dims the panel', async () => {
    const root = await mount({ large: () => 'whole' })
    place(root, true)
    await click(large(root)!)
    expect(dialog(root)!.props['data-class']).toContain('z-assistant-modal')
    expect(nodes(teleportBody).some((node) => String(node.props.class).includes('z-assistant-modal'))).toBe(true)
  })

  it('closes when a link inside leads to another page', async () => {
    const root = await mount({ large: () => 'whole' })
    place(root, false)
    await click(large(root)!)
    route.fullPath = '/app/buckets/reads'
    await nextTick()
    await nextTick()
    expect(dialog(root)).toBeUndefined()
  })
})
