import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { WorkflowGraph } from '@/lib/api/workflows'
import { button, click, compileClientComponent, content, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import { graphPlacer, previewGraph, RUN_IN, RUN_OUT, type CanvasNodeData } from './nodeData'

const Slots = defineComponent({ setup: (_, { slots }) => () => h('div', Object.values(slots).map((slot) => slot?.())) })
const Fact = defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('dd', [props.label, ' ', slots.default?.()]) })
let leave = () => {}
const Frame = defineComponent({
  emits: ['closed', 'update:open'],
  setup: (_, { emit, slots }) => {
    leave = () => emit('closed')
    return () => h('div', Object.values(slots).map((slot) => slot?.()))
  },
})
const Dialog = compileClientComponent(new URL('./GraphNodeDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => ({ render: () => null }) }),
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })),
  '@/components/ui/DetailDialog.vue': moduleDefault(Frame),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slots),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slots),
  '@/components/ui/FactTile.vue': moduleDefault(Fact),
  '@/lib/api/workflows': { languageLabel: (language: string) => language },
})

const GRAPH: WorkflowGraph = {
  complete: true,
  nodes: [
    { id: 'reads', kind: 'input', label: 'reads' },
    {
      id: 'trim', kind: 'step', label: 'trim', tool: 'fastp', version: '0.23.4', language: 'container', cache: 'none',
      inputs: [{ name: 'reads', kind: 'file', cardinality: 'pair', formats: ['format_1930'] }],
      outputs: [{ name: 'trimmed', kind: 'file' }, { name: 'stats', kind: 'file' }],
    } as WorkflowGraph['nodes'][number],
    { id: 'check', kind: 'step', label: 'check', tool: 'fastqc' },
  ],
  edges: [
    { from: { node: 'reads', port: 'reads' }, to: { node: 'trim', port: 'reads' } },
    { from: { node: 'trim', port: 'trimmed' }, to: { node: 'check', port: 'reads' } },
    { from: { node: 'trim', port: 'stats' }, to: { node: 'check', port: 'extra' }, fit: 'unknown' },
  ],
}
const shown = async (id: string) => {
  const card = previewGraph(GRAPH).nodes.find((node) => node.id === id)!.data as CanvasNodeData
  const { root } = await mountApp(Dialog, { props: { open: true, card } })
  return content(root).replace(/\s+/g, ' ')
}

describe('a card of a workflow graph to read', () => {
  it('keeps what left the card: the version, the language, what is deterministic and the ports', async () => {
    const text = await shown('trim')
    expect(text).toContain('Version 0.23.4')
    expect(text).toContain('Language Container')
    expect(text).toContain('Deterministic No')
    expect(text).toMatch(/reads\s*FASTQ\s*Pair/)
    expect(text).toContain('stats')
  })

  it('says Unknown where the node reports nothing', async () => {
    const text = await shown('check')
    expect(text).toContain('Version Unknown')
    expect(text).toContain('Deterministic Unknown')
  })

  it('offers the code of a step only when it is known where that stands, and opens it after closing', async () => {
    const card = previewGraph(GRAPH).nodes.find((node) => node.id === 'trim')!.data
    const onCode = vi.fn()
    const onClose = vi.fn()
    const known = await mountApp(Dialog, { props: { open: true, card, hasCode: true, onCode, 'onUpdate:open': onClose } })
    leave()
    expect(onCode).not.toHaveBeenCalled()
    await click(button(known.root, 'Open code'))
    expect(onClose).toHaveBeenCalledWith(false)
    expect(onCode).not.toHaveBeenCalled()
    leave()
    leave()
    expect(onCode).toHaveBeenCalledOnce()
    const unknown = await mountApp(Dialog, { props: { open: true, card, hasCode: false } })
    expect(nodes(unknown.root).some((node) => node.tag === 'button')).toBe(false)
  })

  it('joins two cards by one wire that shows the worst fit of their ports', () => {
    const { edges, direction } = graphPlacer()(previewGraph(GRAPH), 0)
    expect(direction).toBe('right')
    expect(edges.map((edge) => edge.id)).toEqual(['reads->trim', 'trim->check'])
    expect(edges[1]).toMatchObject({ sourceHandle: RUN_OUT, targetHandle: RUN_IN, data: { fit: 'unknown' } })
  })
})
