import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Diagram from '@/lib/assistant/diagram'

const engine = vi.hoisted(() => ({ initialize: vi.fn(), render: undefined as unknown }))
vi.mock('mermaid', () => ({ default: engine }))
// The host tree has no page to read a color from.
vi.mock('@/lib/charts/picture', () => ({ drawnColor: () => 'rgb(51, 93, 198)' }))

const Code = defineComponent({ props: { view: { type: Object, required: true } }, setup: (props) => () => h('pre', props.view.code as string) })

async function mount(render: ReturnType<typeof vi.fn>, start = 'flowchart LR\nA-->B\n') {
  engine.initialize.mockClear()
  engine.render = render
  const source = ref(start)
  const component = compileClientComponent(new URL('./PlainDiagram.vue', import.meta.url), {
    vue: VueRuntime,
    '@/lib/assistant/diagram': Diagram,
    '@/components/assistant/cards/CodeCard.vue': moduleDefault(Code),
    '@/composables/useTheme': { useTheme: () => ({ isDark: ref(true) }) },
  })
  const { root, app } = await mountApp(defineComponent({ setup: () => () => h(component, { source: source.value }) }))
  await flush()
  return { source, app, root, picture: () => nodes(root).find((node) => node.tag === 'img')?.props.src as string | undefined }
}

describe('the diagram of a notebook', () => {
  it('is drawn as an image with strict settings in the dark theme', async () => {
    const view = await mount(vi.fn().mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>Diagram</text></svg>' }))
    await vi.waitFor(() => expect(view.picture()).toContain('data:image/svg+xml'))
    expect(engine.initialize).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: 'strict', theme: 'base', startOnLoad: false, themeVariables: expect.objectContaining({ darkMode: true, primaryColor: '#335dc6' }) }))
    expect(element(view.root, (node) => node.tag === 'img').props.alt).toBe('Mermaid diagram')
    expect(nodes(view.root).some((node) => node.tag === 'svg')).toBe(false)
    view.app.unmount()
  })

  it('keeps its text in view with a readable error when it cannot be drawn', async () => {
    const view = await mount(vi.fn().mockRejectedValue(new Error('invalid graph')))
    await vi.waitFor(() => expect(content(view.root)).toContain('Could not render this Mermaid diagram'))
    expect(content(view.root)).toContain('A-->B')
    view.app.unmount()
  })

  it('ignores a drawing that is late for a changed text', async () => {
    let finish = (_result: { svg: string }) => {}
    const view = await mount(vi.fn().mockReturnValueOnce(new Promise((resolve) => { finish = resolve })).mockReturnValue(new Promise(() => {})))
    view.source.value = 'pie\n"a": 1'
    await flush()
    finish({ svg: '<svg>old diagram</svg>' })
    await flush()
    expect(view.picture()).toBeUndefined()
    expect(content(view.root)).toContain('"a": 1')
    view.app.unmount()
  })
})
