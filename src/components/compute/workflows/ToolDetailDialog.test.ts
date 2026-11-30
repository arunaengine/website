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
const deleteTool = vi.fn()
const Confirm = defineComponent({
  props: { open: Boolean, title: String, error: String, busy: Boolean },
  emits: ['confirm', 'update:open'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': '1' }, [props.title, props.error ?? '', h('button', { onClick: () => emit('confirm') }, 'Confirm delete')]) : null),
})
const FASTQ = 'http://edamontology.org/format_1930'
const tool = (id: string, patch: Partial<ToolSummary> = {}): ToolSummary => ({
  tool_id: id, version: '1', title: id.toUpperCase(), inputs: [], outputs: [{ name: 'trimmed', kind: 'file', format: { terms: [FASTQ] } }], ...patch,
})

const Detail = compileClientComponent(new URL('./ToolDetailDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Plain('b')),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(Confirm),
  '@/components/ui/DetailDialog.vue': moduleDefault(Dialog),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/aruna/state': { nodeClientReady: async () => ({ baseUrl: 'https://serving.test/api/v1' }) },
  '@/composables/useAruna': { useAruna: () => ({ sessionEpoch: ref(1) }) },
  '@/lib/api': { apiErrorMessage: (cause: unknown) => String((cause as Error).message) },
  '@/lib/api/workflows': { suggestTools, deleteTool, languageLabel: (language: string) => language },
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

  it('shows the command line as uwe builds it, and no command row without one', async () => {
    suggestTools.mockReset().mockResolvedValue([])
    const shown = async (patch: Partial<ToolSummary>) => {
      const mounted = await mountApp(Detail, { props: { open: true, tool: tool('sorter', patch), groupId: 'g1', editable: false } })
      await settle()
      const text = content(nodes(mounted.root).find((node) => node.props['data-tool-command'] !== undefined)!)
      mounted.app.unmount()
      return text
    }
    // Without a template, input and parameter bindings order by position, ties in declared order.
    expect(await shown({
      inputs: [{ name: 'lines', kind: 'file', binding: { position: 3 } } as ToolSummary['inputs'][number]],
      command: { base: ['sort', 'a b'], bindings: { threads: { prefix: '--parallel', position: 1 }, sep: { prefix: '--sep=', separate: false, position: 2 } } },
    })).toBe('sort "a b" --parallel <threads> --sep=<sep> <lines>')
    // A template takes precedence; its own prefix and separate win over the binding.
    expect(await shown({
      inputs: [{ name: 'reads', kind: 'file', binding: { prefix: '-i' } } as ToolSummary['inputs'][number]],
      command: { base: ['samtools'], arguments: ['sort', { input: 'threads', separate: false }, { input: 'reads', prefix: '-o' }], bindings: { threads: { prefix: '-@', position: 9 } } },
    })).toBe('samtools sort -@<threads> -o <reads>')

    const plain = await mountApp(Detail, { props: { open: true, tool: tool('plain'), groupId: 'g1', editable: false } })
    await settle()
    expect(content(plain.root)).not.toContain('Command')
    plain.app.unmount()
  })

  it('deletes a version after a confirm, says why it failed, and offers no delete to a reader', async () => {
    suggestTools.mockReset().mockResolvedValue([])
    deleteTool.mockReset().mockRejectedValueOnce(new Error('No WRITE on any catalog')).mockResolvedValueOnce(undefined)
    const deleted: ToolSummary[] = []
    const closed: boolean[] = []
    const mounted = await mountApp(Detail, { props: { open: true, tool: tool('fastp'), groupId: 'g1', editable: true, onDeleted: (entry: ToolSummary) => deleted.push(entry), 'onUpdate:open': (value: boolean) => closed.push(value) } })
    await settle()
    const press = async (label: string) => {
      ;(nodes(mounted.root).find((node) => node.tag === 'button' && content(node).includes(label))!.props.onClick as () => void)()
      await settle()
    }

    await press('Delete version')
    expect(content(mounted.root)).toContain('Delete FASTP version 1')
    await press('Confirm delete')
    expect(content(mounted.root)).toContain('No WRITE on any catalog')
    expect(deleted).toEqual([])
    await press('Confirm delete')
    expect(deleteTool).toHaveBeenLastCalledWith('fastp', '1', { baseUrl: 'https://serving.test/api/v1' })
    expect(deleted.map((entry) => entry.tool_id)).toEqual(['fastp'])
    expect(closed).toEqual([false])
    mounted.app.unmount()

    const reader = await mountApp(Detail, { props: { open: true, tool: tool('fastp'), groupId: 'g1', editable: false } })
    await settle()
    expect(content(reader.root)).not.toContain('Delete version')
    reader.app.unmount()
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
