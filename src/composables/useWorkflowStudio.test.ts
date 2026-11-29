import { describe, expect, it } from 'vitest'
import type { ComposedModel } from '@/lib/workflows/composedModel'
import { autoLayout, cardHeights, NODE_WIDTH } from './useWorkflowStudio'

const port = (name: string) => ({ name, kind: 'file' as const })
const step = (id: string, inputs: string[], outputs: string[]) => ({
  id, tool: id, version: '1', settings: {}, in: {},
  card: { id, version: '1', title: id, inputs: inputs.map(port), outputs: outputs.map(port) },
})

describe('the layout of the Studio', () => {
  it('leaves room for every port of a tool card, so no two cards overlap', () => {
    const model = {
      name: 'workflow', inputs: [{ id: 'input' }], outputs: [{ id: 'output', from: null }],
      steps: [step('fastp', ['reads'], ['trimmed', 'html', 'json']), step('fastqc', ['reads'], ['report', 'zip'])],
      edges: [{ from: { node: 'input', port: 'input' }, to: { node: 'fastp', port: 'reads' } }],
    } as unknown as ComposedModel
    const heights = cardHeights(model)
    expect(heights.fastp).toBeGreaterThan(200)
    const ids = ['input', 'fastp', 'fastqc', 'output']
    const placed = autoLayout(ids, [{ from: 'input', to: 'fastp' }], heights)
    const box = (id: string) => ({ ...placed[id]!, height: heights[id] ?? 120 })
    for (const left of ids) for (const right of ids) {
      if (left >= right) continue
      const a = box(left)
      const b = box(right)
      const apart = a.x + NODE_WIDTH <= b.x || b.x + NODE_WIDTH <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
      expect(apart, `${left} and ${right}`).toBe(true)
    }
  })
})
