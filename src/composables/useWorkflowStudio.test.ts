import { describe, expect, it } from 'vitest'
import type { ComposedModel } from '@/lib/workflows/composedModel'
import { autoLayout, cardHeights, FOLD_GAP, foldLayout, NODE_WIDTH, uniqueProblems } from './useWorkflowStudio'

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

describe('a graph wider than the canvas', () => {
  const chain = { a: { x: 20, y: 60 }, b: { x: 370, y: 20 }, c: { x: 720, y: 60 }, d: { x: 1070, y: 60 }, e: { x: 1420, y: 60 } }

  it('keeps its one row while that fits or the canvas is not measured yet', () => {
    expect(foldLayout(chain, {}, 0)).toBe(chain)
    expect(foldLayout(chain, {}, 1660)).toBe(chain)
  })

  it('folds into rows with about as many columns, each row below the tallest card above', () => {
    const folded = foldLayout(chain, { b: 200 }, 1400)
    expect(folded).toEqual({ a: { x: 0, y: 40 }, b: { x: 350, y: 0 }, c: { x: 700, y: 40 }, d: { x: 0, y: 200 + FOLD_GAP }, e: { x: 350, y: 200 + FOLD_GAP } })
  })

  it('stacks the cards where only one column fits', () => {
    const folded = foldLayout(chain, {}, 300)
    expect(Object.values(folded).every((at) => at.x === 0)).toBe(true)
    expect(Object.values(folded).map((at) => at.y)).toEqual([0, 1, 2, 3, 4].map((row) => row * (120 + FOLD_GAP)))
  })
})

describe('the problems of the Studio', () => {
  it('shows a wrong format once although the step, the wire and the node name it', () => {
    const edge = 'input:input/input->fastp/reads'
    const reason = 'FASTA is given where FASTQ is taken.'
    const shown = uniqueProblems([
      { key: 'node:fastp:0', severity: 'warning', message: `fastp: ${reason}`, node: 'fastp', source: 'check' },
      { key: `edge:${edge}:0`, severity: 'warning', message: reason, edge, source: 'check' },
      { key: 'server:0', severity: 'error', message: `${edge}: ${reason}`, edge, node: 'fastp', source: 'node' },
    ])
    expect(shown).toEqual([{ key: 'node:fastp:0', severity: 'error', message: reason, node: 'fastp', edge, source: 'check' }])
  })

  it('keeps the same sentence about two steps apart', () => {
    const shown = uniqueProblems([
      { key: 'a', severity: 'warning', message: 'fastp: no version named', node: 'fastp', source: 'node' },
      { key: 'b', severity: 'warning', message: 'fastqc: no version named', node: 'fastqc', source: 'node' },
    ])
    expect(shown.map((entry) => entry.node)).toEqual(['fastp', 'fastqc'])
  })
})
