import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import MarkdownIt from 'markdown-it'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, element, flush, mountApp, nodes } from '@/test/clientRender'
import * as Diagram from '@/lib/assistant/diagram'
import * as CodeHighlight from '@/lib/codeHighlight'
import * as CodeLanguage from '@/lib/codeLanguage'

const engine = vi.hoisted(() => ({ initialize: vi.fn(), render: undefined as unknown }))
vi.mock('mermaid', () => ({ default: engine }))
// The host tree has no page to read a color from.
vi.mock('@/lib/charts/picture', () => ({ drawnColor: () => 'rgb(51, 93, 198)' }))

const DiagramStub = defineComponent({ props: { source: { type: String, default: '' }, open: Boolean }, setup: (props) => () => h('figure', { 'data-source': props.source, 'data-open': props.open }) })

async function mount(render: ReturnType<typeof vi.fn>, start = '```mermaid\nflowchart LR\nA-->B\n```', mermaid = true) {
  const { initialize } = engine
  initialize.mockClear()
  engine.render = render
  const text = ref(start)
  const component = compileClientComponent(new URL('./AssistantMarkdown.vue', import.meta.url), {
    vue: VueRuntime,
    'markdown-it': { __esModule: true, default: MarkdownIt },
    '@/lib/assistant/diagram': Diagram,
    '@/components/assistant/cards/DiagramCard.vue': { __esModule: true, default: DiagramStub },
    '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
    '@/lib/assistant/citations': { citations: () => {} },
    '@/lib/assistant/objectLinks': { objectLinks: () => {} },
    '@/lib/codeLanguage': CodeLanguage,
    '@/lib/codeHighlight': CodeHighlight,
    '@/composables/usePageContext': { usePageContext: () => ({ currentPage: () => null }) },
    '@/composables/useAssistantObject': { useAssistantObject: () => ({ follow: vi.fn() }) },
    '@/composables/useTheme': { useTheme: () => ({ isDark: ref(true) }) },
  })
  const { root, app } = await mountApp(defineComponent({ setup: () => () => h(component, { text: text.value, mermaid }) }))
  await flush()
  return { text, app, root, initialize, html: () => String(element(root, (node) => typeof node.props.innerHTML === 'string').props.innerHTML) }
}

describe('Markdown diagrams', () => {
  it('renders Mermaid as an image using strict dark-theme settings', async () => {
    const render = vi.fn().mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>Diagram</text></svg>' })
    const view = await mount(render)
    await vi.waitFor(() => expect(view.html()).toContain('alt="Mermaid diagram"'))
    expect(view.initialize).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: 'strict', theme: 'base', startOnLoad: false, themeVariables: expect.objectContaining({ darkMode: true, primaryColor: '#335dc6' }) }))
    expect(view.html()).toContain('alt="Mermaid diagram"')
    expect(view.html()).toContain('data:image/svg+xml')
    expect(view.html()).not.toContain('<svg')
    view.app.unmount()
  })

  it('hands each diagram of the chat to a card between the prose, and waits for its last line', async () => {
    const view = await mount(vi.fn(), 'Before\n\n```mermaid\nflowchart LR\nA-->B\n```\n\nAfter\n\n```mermaid\npie\n', false)
    await vi.waitFor(() => expect(nodes(view.root).filter((node) => node.tag === 'figure')).toHaveLength(2))
    const cards = nodes(view.root).filter((node) => node.tag === 'figure')
    expect(cards.map((node) => [node.props['data-source'], node.props['data-open']])).toEqual([['flowchart LR\nA-->B\n', false], ['pie\n', true]])
    expect(nodes(view.root).filter((node) => typeof node.props.innerHTML === 'string').map((node) => node.props.innerHTML)).toEqual(['<p>Before</p>\n', '<p>After</p>\n'])
    view.app.unmount()
  })

  it('keeps invalid diagram source visible with a readable error', async () => {
    const view = await mount(vi.fn().mockRejectedValue(new Error('invalid graph')))
    await vi.waitFor(() => expect(view.html()).toContain('Could not render this Mermaid diagram'))
    expect(view.html()).toContain('A--&gt;B')
    view.app.unmount()
  })

  it('ignores a diagram result after its source changes', async () => {
    let finish = (_result: { svg: string }) => {}
    const view = await mount(vi.fn().mockReturnValue(new Promise((resolve) => { finish = resolve })))
    view.text.value = '# Changed'
    await flush()
    finish({ svg: '<svg>old diagram</svg>' })
    await flush()
    expect(view.html()).toContain('<h1>Changed</h1>')
    expect(view.html()).not.toContain('Mermaid diagram')
    view.app.unmount()
  })

  it('highlights a fenced code block once its language has loaded', async () => {
    const view = await mount(vi.fn().mockResolvedValue({ svg: '<svg/>' }))
    view.text.value = '```json\n{"reads": 12}\n```'

    // The language chunk loads on demand; the block stays plain until it has.
    await vi.waitFor(() => expect(view.html()).toContain('<pre><code class="language-json"><span class='), { timeout: 30_000 })
    expect(view.html()).toContain('data-copy')
    view.app.unmount()
  })
})
