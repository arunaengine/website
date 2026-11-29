import { describe, expect, it } from 'vitest'
import {
  checkConditions,
  checkConnection,
  checkGraph,
  closesCycle,
  formatLabel,
  formatMatch,
  hierarchyFrom,
  inputSupply,
  orderGraph,
  pairMatch,
  parseCondition,
  termId,
  type CheckNode,
  type InputPortDef,
  type Supply,
} from './portCompat'

// A small made-up hierarchy: BAM and SAM are alignments, alignments and text are formats.
const edam = hierarchyFrom([
  ['format_1915', 'Format', []],
  ['format_2330', 'Textual format', ['format_1915']],
  ['format_1921', 'Alignment format', ['format_1915']],
  ['format_2572', 'BAM', ['format_1921']],
  ['format_2573', 'SAM', ['format_1921', 'format_2330']],
  ['format_1929', 'FASTA', ['format_2330']],
])

const file = (formats: string[] = [], cardinality: Supply['cardinality'] = 'one', perSample = false): Supply => ({
  kind: 'file', cardinality, perSample, formats, facts: [],
})
const port = (extra: Partial<InputPortDef> = {}): InputPortDef => ({ name: 'reads', kind: 'file', ...extra })

describe('port kinds and cardinality', () => {
  it('refuses a directory into a file and lets an integer into a number', () => {
    expect(checkConnection({ ...file(), kind: 'directory' }, port()).fit).toBe('does_not_fit')
    const integer: Supply = { ...file(), kind: { value: 'integer' } }
    expect(checkConnection(integer, port({ kind: { value: 'number' } })).fit).toBe('fits')
    expect(checkConnection({ ...integer, kind: { value: 'number' } }, port({ kind: { value: 'integer' } })).findings[0].reason)
      .toBe('the port takes a value of type integer and gets a value of type number')
  })

  it('scatters a list over a single port and gathers samples into a list port', () => {
    expect(checkConnection(file([], 'list'), port()).flow).toBe('scatter')
    expect(checkConnection(file([], 'one', true), port({ cardinality: 'list' })).flow).toBe('gather')
    expect(checkConnection(file([], 'pair', true), port({ cardinality: 'pair' })).flow).toBe('scatter')
    expect(checkConnection(file([], 'pair'), port({ cardinality: 'list' })).flow).toBe('plain')
    expect(checkConnection(file([], 'pair'), port()).fit).toBe('does_not_fit')
    expect(checkConnection(file([], 'list', true), port()).fit).toBe('unknown')
  })
})

describe('EDAM formats', () => {
  it('reads every form of a term id', () => {
    expect(termId('http://edamontology.org/format_2572')).toBe('format_2572')
    expect(termId(' edam:format_2572 ')).toBe('format_2572')
  })

  it('names the formats of the example workflows', () => {
    expect(formatLabel('http://edamontology.org/format_2306')).toBe('GTF')
    expect(formatLabel('http://edamontology.org/format_3987')).toBe('ZIP')
  })

  it('names a format from the node\'s list and keeps a code no list knows', () => {
    const listed = hierarchyFrom([['format_3016', 'VCF', []]])
    expect(formatLabel('edam:format_3016', listed)).toBe('VCF')
    expect(formatLabel('format_9999', listed)).toBe('format_9999')
  })

  it('matches exact, more general, unknown and mismatching formats', () => {
    expect(pairMatch('format_2572', 'format_2572', edam)).toBe('exact')
    expect(pairMatch('format_2572', 'format_1921', edam)).toBe('general')
    expect(pairMatch('format_1921', 'format_2572', edam)).toBe('unknown')
    expect(pairMatch('format_2572', 'format_1929', edam)).toBe('mismatch')
    expect(pairMatch('format_9999', 'format_1929', edam)).toBe('unknown')
    expect(formatMatch(['format_2572'], ['format_1929'], edam).match).toBe('mismatch')
    expect(formatMatch([], ['format_1929'], edam).reason).toContain('no declared format')
    expect(formatMatch(['format_2572'], [], edam).match).toBe('general')
  })

  it('lets FASTQ variants into generic FASTQ only', () => {
    expect(pairMatch('format_1931', 'format_1930')).toBe('general')
    expect(pairMatch('format_1930', 'format_1932')).toBe('unknown')
    expect(pairMatch('format_1931', 'format_1932')).toBe('mismatch')
  })

  it('turns a mismatch into a refusal and an unknown term into a warning', () => {
    expect(checkConnection(file(['format_2572']), port({ formats: ['format_1929'] }), edam).fit).toBe('does_not_fit')
    expect(checkConnection(file(['format_2572']), port({ formats: ['format_1929'] })).fit).toBe('unknown')
  })
})

describe('data conditions', () => {
  it('parses conditions and ignores other shapes', () => {
    expect(parseCondition('indexed')).toBe('indexed')
    expect(parseCondition({ sorted: 'coordinate' })).toEqual({ sorted: 'coordinate' })
    expect(parseCondition({ sorted: 'size' })).toBeNull()
    expect(parseCondition(3)).toBeNull()
  })

  it('decides by the strongest fact and lets "does not hold" win a tie', () => {
    const need = [{ sorted: 'coordinate' as const }]
    expect(checkConditions(need, [])[0].fit).toBe('unknown')
    expect(checkConditions(need, [{ condition: { sorted: 'coordinate' }, holds: true, evidence: 'asserted' }])[0].fit).toBe('fits')
    const guaranteedOther = checkConditions(need, [
      { condition: { sorted: 'coordinate' }, holds: true, evidence: 'asserted' },
      { condition: { sorted: 'name' }, holds: true, evidence: 'guaranteed' },
    ])[0]
    expect(guaranteedOther.fit).toBe('does_not_fit')
    expect(guaranteedOther.reason).toContain('sorted by name')
  })
})

describe('graph order and cycles', () => {
  const edge = (from: string, to: string) => ({ from: { node: from, port: 'out' }, to: { node: to, port: 'in' } })

  it('orders producers first and marks the nodes of a cycle', () => {
    const { order, cyclic } = orderGraph(['c', 'b', 'a', 'x', 'y'], [edge('a', 'b'), edge('b', 'c'), edge('x', 'y'), edge('y', 'x')])
    expect(order.slice(0, 3)).toEqual(['a', 'b', 'c'])
    expect([...cyclic].sort()).toEqual(['x', 'y'])
  })

  it('rejects an edge that closes a cycle, a self loop included', () => {
    const edges = [edge('a', 'b'), edge('b', 'c')]
    expect(closesCycle(edges, 'c', 'a')).toBe(true)
    expect(closesCycle(edges, 'a', 'a')).toBe(true)
    expect(closesCycle(edges, 'a', 'c')).toBe(false)
  })

  it('carries scatter downstream and resolves formats that follow an input', () => {
    const nodes: CheckNode[] = [
      {
        id: 'trim',
        inputs: [{ name: 'reads', kind: 'file', formats: ['format_1929'] }],
        outputs: [{ name: 'trimmed', kind: 'file', format: { follows: 'reads' } }],
        given: new Map([['reads', inputSupply({ type: 'file', list: true, formats: ['format_1929'] })]]),
      },
      {
        id: 'merge',
        inputs: [{ name: 'all', kind: 'file', cardinality: 'list', formats: ['format_2330'] }],
        outputs: [{ name: 'merged', kind: 'file' }],
      },
      { id: 'ghost', inputs: [], outputs: [], unknownTool: true },
    ]
    const report = checkGraph(nodes, [
      { from: { node: 'trim', port: 'trimmed' }, to: { node: 'merge', port: 'all' } },
      { from: { node: 'merge', port: 'merged' }, to: { node: 'ghost', port: 'x' } },
      { from: { node: 'merge', port: 'nope' }, to: { node: 'merge', port: 'all' } },
    ], edam)
    expect(report.nodes.get('trim')?.scatter).toBe(true)
    expect(report.edges[0].flow).toBe('gather')
    expect(report.edges[0].format).toBe('general')
    expect(report.edges[1].fit).toBe('does_not_fit')
    expect(report.edges[2].findings[0].reason).toBe('there is no output nope of node merge')
    expect(report.fit).toBe('does_not_fit')
  })
})
