import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import * as Utils from '@/lib/utils'
import { compileClientComponent, content, element, mountApp, moduleDefault, nodes } from '@/test/clientRender'

const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
// Stands for the library's marks: the real ones put their id on the one element they wrap.
const Mark = (name: string, tag: string) => defineComponent({ name, props: { asChild: Boolean }, setup: (_, { slots }) => () => h(tag, slots.default?.()) })
const DetailDialog = compileClientComponent(new URL('./DetailDialog.vue', import.meta.url), {
  vue: VueRuntime,
  'radix-vue': { DialogTitle: Mark('DialogTitle', 'title-mark'), DialogDescription: Mark('DialogDescription', 'description-mark') },
  './Dialog.vue': moduleDefault(Slotted('div')),
  './DialogClose.vue': moduleDefault(Slotted('button')),
  './DialogContent.vue': moduleDefault(Slotted('section')),
  './button': { buttonVariants: () => '' },
  '@/lib/utils': Utils,
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => h('i')) }),
})
const OwnTitle = defineComponent({ name: 'DialogTitle', setup: (_, { slots }) => () => h('h2', { 'data-own': '' }, slots.default?.()) })

async function header(make: () => unknown) {
  const { root } = await mountApp(defineComponent(() => () => h(DetailDialog, { open: true }, { header: make })))
  const inside = (mark: string) => nodes(root).find((node) => node.tag === mark)
  return { root, inside }
}

describe('detail dialog', () => {
  it('names and describes itself by the heading and the line under it, which stay as they are', async () => {
    const { inside } = await header(() => [h('h2', { class: 'text-base' }, 'Install a plugin'), h('p', { class: 'text-xs' }, 'The plugin acts in its group.')])
    const title = element(inside('title-mark')!, (node) => node.tag === 'h2')
    expect([content(title), title.props.class]).toEqual(['Install a plugin', 'text-base'])
    const line = element(inside('description-mark')!, (node) => node.tag === 'p')
    expect([content(line), line.props.class]).toEqual(['The plugin acts in its group.', 'text-xs'])
  })

  it('keeps the title its caller marked and describes it by the line under it', async () => {
    const { root, inside } = await header(() => [h(OwnTitle, () => 'Run log'), h('p', 'Captured output of the run.')])
    expect(inside('title-mark')).toBeUndefined()
    expect(element(root, (node) => 'data-own' in node.props)).toBeTruthy()
    expect(content(inside('description-mark')!)).toBe('Captured output of the run.')
  })

  it('marks nothing when the header has no heading of its own', async () => {
    const { inside } = await header(() => [h('div', [h('span', 'Loading')])])
    expect([inside('title-mark'), inside('description-mark')]).toEqual([undefined, undefined])
  })
})
