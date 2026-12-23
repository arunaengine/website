import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as CodeHighlight from '@/lib/codeHighlight'
import * as CodeLanguage from '@/lib/codeLanguage'
import * as Counts from '@/lib/formatCount'
import * as Utils from '@/lib/utils'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'

const CodeLines = compileClientComponent(new URL('./CodeLines.vue', import.meta.url), { vue: VueRuntime, '@/lib/codeLanguage': CodeLanguage, '@/lib/codeHighlight': CodeHighlight })
const Frame = defineComponent({
  props: { title: { type: String, default: '' }, meta: { type: String, default: '' }, quiet: Boolean },
  setup: (props, { slots, expose }) => {
    expose({ enlarge: () => {} })
    return () => h('section', { 'data-title': props.title, 'data-meta': props.meta, 'data-large': Boolean(slots.large) }, [slots.default?.(), slots.footer?.()])
  },
})
const CodeCard = compileClientComponent(new URL('./CodeCard.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/assistant/cards/CardFrame.vue': moduleDefault(Frame),
  '@/components/assistant/cards/CodeLines.vue': moduleDefault(CodeLines),
  '@/components/assistant/cards/SaveMenu.vue': moduleDefault(Frame),
  '@/components/ui/Button.vue': moduleDefault(defineComponent((_, { slots }) => () => h('button', slots.default?.()))),
  '@/components/ui/CopyButton.vue': moduleDefault(Frame),
  '@/lib/codeLanguage': CodeLanguage,
  '@/lib/formatCount': Counts,
  '@/lib/utils': Utils,
})
const colored = (root: HostNode) => nodes(root).filter((node) => String(node.props.innerHTML ?? '').includes('<span class=')).length
const lines = (count: number) => Array.from({ length: count }, (_, index) => `x${index} = ${index}`).join('\n')

describe('code of an answer', () => {
  it('stays plain while it is written and takes its colors once it is whole', async () => {
    const open = ref(true)
    const { root, app } = await mountApp(defineComponent({ setup: () => () => h(CodeCard, { quiet: true, open: open.value, view: { kind: 'code', title: 'JSON', language: 'json', code: '{"reads": 12}' } }) }))
    await flush()
    expect(content(root)).toContain('{"reads": 12}')
    expect(colored(root)).toBe(0)
    open.value = false
    await vi.waitFor(() => expect(colored(root)).toBe(1), { timeout: 30_000 })
    app.unmount()
  })

  it('names a language as people write it, and none for plain text', async () => {
    const named = async (language: string) => nodes((await mountApp(CodeCard, { props: { view: { kind: 'code', title: 'x', language, code: 'a' } } })).root).find((node) => node.props['data-title'] === 'x')!.props['data-meta']
    expect([await named('yaml'), await named('sparql'), await named('text'), await named('approve this')]).toEqual(['YAML', 'SPARQL', '', ''])
  })

  it('numbers a script, not a command, and keeps the lines a growing block has shown', async () => {
    const shown = async (language: string, count: number, quiet = true) => {
      const { root } = await mountApp(CodeCard, { props: { quiet, view: { kind: 'code', title: 'x', language, code: lines(count) } } })
      return { text: content(root), numbers: nodes(root).filter((node) => node.props['aria-hidden'] === 'true' && /^\d+$/.test(content(node))).length, large: nodes(root).some((node) => node.props['data-large'] === true) }
    }
    expect(await shown('shell', 3)).toMatchObject({ numbers: 0, large: false })
    expect(await shown('python', 24)).toMatchObject({ numbers: 24, large: false })
    const long = await shown('python', 30)
    expect(long).toMatchObject({ numbers: 24, large: true })
    expect(long.text).toContain('All 30 lines')
    expect((await shown('python', 30, false)).numbers).toBe(16)
  })
})
