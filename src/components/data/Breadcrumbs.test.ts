import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { click, compileClientComponent, content, element, moduleDefault, mountApp, nodes } from '@/test/clientRender'

const Empty = defineComponent(() => () => null)
const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Breadcrumbs = compileClientComponent(new URL('./Breadcrumbs.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/PathSign.vue': moduleDefault({ render: () => h('i', '/') }),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Slotted('menu')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Slotted('li')),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Slotted('span')),
})

async function mount(path: string, named = false) {
  const opened = ref<string[]>([])
  const mounted = await mountApp(defineComponent(() => () => h(Breadcrumbs, { bucket: 'laptop', path, named, onNavigate: (to: string) => opened.value.push(to) })))
  if (mounted.errors.length) throw mounted.errors[0]
  return { root: mounted.root, opened }
}

describe('breadcrumbs', () => {
  it('shows the parent and the open folder of a deep path, the rest in the … menu', async () => {
    const { root, opened } = await mount('results/runs/bakta/final')
    const nav = element(root, (node) => node.tag === 'nav')
    const shown = nodes(nav).filter((node) => node.tag === 'button' || node.props['aria-current'] === 'page').map((node) => content(node).trim())
    expect(shown).toEqual(['laptop', '…', 'bakta', 'final'])
    const menu = element(root, (node) => node.tag === 'menu')
    expect(nodes(menu).filter((node) => node.tag === 'li').map((node) => content(node).trim())).toEqual(['results', 'runs'])

    await click(element(menu, (node) => node.tag === 'li' && content(node).includes('runs')))
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'bakta'))
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'laptop'))
    expect(opened.value).toEqual(['results/runs', 'results/runs/bakta', ''])
  })

  it('names a short path in full, with the open folder as plain text', async () => {
    const { root } = await mount('bakta/final')
    expect(nodes(root).some((node) => node.tag === 'menu')).toBe(false)
    expect(content(root).replace(/\s+/g, '')).toBe('laptop/bakta/final')
    expect(element(root, (node) => node.props['aria-current'] === 'page').tag).toBe('span')
  })

  it('leads back to all files where the page names the bucket', async () => {
    const { root, opened } = await mount('bakta', true)
    const back = element(root, (node) => node.props['aria-label'] === 'Files of laptop')
    expect(content(back).trim()).toBe('All files')
    expect(content(root)).not.toContain('laptop')
    await click(back)
    expect(opened.value).toEqual([''])
  })

  it('names the bucket without an icon in front', async () => {
    const { root } = await mount('bakta')
    const crumb = element(root, (node) => node.tag === 'button')
    expect(content(crumb).trim()).toBe('laptop')
    expect(crumb.children.some((child) => child.kind === 'element')).toBe(false)
  })

  it('names the open bucket root as plain text, not a link', async () => {
    const { root } = await mount('')
    expect(nodes(root).some((node) => node.tag === 'button')).toBe(false)
    expect(content(element(root, (node) => node.props['aria-current'] === 'page')).trim()).toBe('laptop')
  })
})
