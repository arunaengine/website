import { describe, expect, it } from 'vitest'
import { uniqueProblems } from './useWorkflowStudio'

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
