import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import type { ToolSummary } from '@/lib/api/workflows'

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())),
})
const Empty = defineComponent(() => () => null)
const Dialog = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('section', [slots.header?.(), slots.default?.(), slots.footer?.()]) : null),
})
const suggestTools = vi.fn()
const FASTQ = 'http://edamontology.org/format_1930'
const tool = (id: string, patch: Partial<ToolSummary> = {}): ToolSummary => ({
  tool_id: id, version: '1', title: id.toUpperCase(), inputs: [], outputs: [{ name: 'trimmed', kind: 'file', format: { terms: [FASTQ] } }], ...patch,
})

const Detail = compileClientComponent(new URL('./ToolDetailDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Plain('b')),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/DetailDialog.vue': moduleDefault(Dialog),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/aruna/state': { nodeClientReady: async () => ({ baseUrl: 'https://serving.test/api/v1' }) },
  '@/composables/useAruna': { useAruna: () => ({ sessionEpoch: ref(1) }) },
  '@/lib/api': { apiErrorMessage: (cause: unknown) => String((cause as Error).message) },
  '@/lib/api/workflows': { suggestTools, languageLabel: (language: string) => language },
  '@/lib/workflows/portCompat': { formatLabel: (term: string) => (term === FASTQ ? 'FASTQ' : term) },
  '@/lib/utils': await import('@/lib/utils'),
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const settle = async () => {
  for (let index = 0; index < 10; index++) await flush()
}

describe('the details of a catalog tool', () => {
  it('lists the tools that read one of its outputs, leaves out what does not fit, and opens one on click', async () => {
    suggestTools.mockReset().mockResolvedValue([
      { tool: tool('fastqc'), port: 'reads', fit: 'fits' },
      { tool: tool('bam-only'), port: 'bam', fit: 'does_not_fit' },
      { tool: tool('fastp'), port: 'reads', fit: 'fits' },
    ])
    const shown: ToolSummary[] = []
    const mounted = await mountApp(Detail, { props: { open: true, tool: tool('fastp'), groupId: 'g1', editable: false, onShow: (next: ToolSummary) => shown.push(next) } })
    await settle()

    expect(suggestTools.mock.calls[0][0]).toMatchObject({ group_id: 'g1', direction: 'next', kind: 'file', formats: [FASTQ] })
    const section = nodes(mounted.root).find((node) => node.props['data-next-tools'] !== undefined)!
    expect(content(section)).toContain('FASTQC')
    expect(content(section)).not.toContain('BAM-ONLY')
    expect(content(section)).not.toContain('FASTP')
    const link = nodes(section).find((node) => node.tag === 'button' && content(node) === 'FASTQC')!
    ;(link.props.onClick as () => void)()
    expect(shown.map((entry) => entry.tool_id)).toEqual(['fastqc'])
    mounted.app.unmount()
  })

  it('shows the command and its flags of a container tool, and no command row without one', async () => {
    suggestTools.mockReset().mockResolvedValue([])
    const sorter = tool('sorter', { command: { base: ['sort', 'a b'], bindings: { unique: { prefix: '-u', position: 2 }, threads: { prefix: '--parallel', position: 1 }, lines: {} } } })
    const mounted = await mountApp(Detail, { props: { open: true, tool: sorter, groupId: 'g1', editable: false } })
    await settle()
    const find = (key: string) => nodes(mounted.root).find((node) => node.props[key] !== undefined)
    expect(content(find('data-tool-command')!)).toBe('sort "a b"')
    expect(content(find('data-tool-flags')!)).toBe('--parallel threads, -u unique')
    mounted.app.unmount()

    const plain = await mountApp(Detail, { props: { open: true, tool: tool('plain'), groupId: 'g1', editable: false } })
    await settle()
    expect(content(plain.root)).not.toContain('Command')
    expect(content(plain.root)).not.toContain('Flags')
    plain.app.unmount()
  })

  it('says the fitting tools could not be read instead of claiming there are none', async () => {
    suggestTools.mockReset().mockRejectedValue(new Error('node down'))
    const mounted = await mountApp(Detail, { props: { open: true, tool: tool('fastp'), groupId: 'g1', editable: true } })
    await settle()

    expect(content(mounted.root)).toContain('The fitting tools could not be read (node down).')
    expect(content(mounted.root)).not.toContain('No tool of the catalog reads')
    expect(content(mounted.root)).toContain('Add as a step')
    mounted.app.unmount()
  })
})
