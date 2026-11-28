// The check of one connection from a tool output to an input: kind, cardinality, format and
// data conditions, and the order and cycles of a whole graph. Ported from uwe's tool-definition
// crate; the node's `validate` answer stays the final word, this is the live preview.

export type ValueType = 'string' | 'integer' | 'number' | 'boolean' | 'object' | 'array'
export type PortKind = 'file' | 'directory' | { value: ValueType }
export type Cardinality = 'one' | 'list' | 'pair'
export type SortKey = 'coordinate' | 'name'
export type Condition =
  | 'indexed'
  | { sorted: SortKey }
  | { same_reference: string }
  | { paired_with: string }
  | { other: string }
export type Evidence = { checked: { version: string } } | 'guaranteed' | 'asserted' | 'unknown'
/** From best to worst; unknown warns and never refuses. */
export type Fit = 'fits' | 'unknown' | 'does_not_fit'
export type Aspect = 'kind' | 'cardinality' | 'format' | 'condition' | 'parameter' | 'connection'
export type FormatMatch = 'exact' | 'general' | 'unknown' | 'mismatch'
/** How data flows over an edge: as it is, once per item of a list, or collected into a list. */
export type Flow = 'plain' | 'scatter' | 'gather'

export interface Fact {
  condition: Condition
  holds: boolean
  evidence: Evidence
}

export interface Finding {
  aspect: Aspect
  fit: Fit
  reason: string
  evidence?: Evidence
}

export interface InputPortDef {
  name: string
  title?: string
  description?: string
  kind: PortKind
  cardinality?: Cardinality
  formats?: string[]
  required?: boolean
  default?: unknown
  conditions?: Condition[]
}

export type OutputFormat = { terms: string[] } | { follows: string }

export interface OutputPortDef {
  name: string
  title?: string
  description?: string
  kind: PortKind
  cardinality?: Cardinality
  format?: OutputFormat
  guarantees?: Condition[]
  optional?: boolean
}

/** What a connection delivers to an input: a tool output, or a workflow input. */
export interface Supply {
  kind: PortKind
  cardinality: Cardinality
  /** A list with one such item per sample, as the outputs of a tool that maps over a list. */
  perSample: boolean
  formats: string[]
  facts: Fact[]
}

export interface ConnectionCheck {
  fit: Fit
  flow: Flow
  format: FormatMatch
  findings: Finding[]
}

/** The EDAM classes the check knows. The node sends its release; the default knows none. */
export interface EdamHierarchy {
  contains(term: string): boolean
  /** Whether `term` is `ancestor` or a subclass of it. */
  isKind(term: string, ancestor: string): boolean
  label(term: string): string | undefined
}

/** Labels of common EDAM formats for filters and pills, as uwe's composer names them. */
export const COMMON_FORMATS: ReadonlyArray<readonly [string, string]> = [
  ['format_1930', 'FASTQ'], ['format_1929', 'FASTA'], ['format_2572', 'BAM'], ['format_2573', 'SAM'],
  ['format_3016', 'VCF'], ['format_3003', 'BED'], ['format_1975', 'GFF3'], ['format_3475', 'TSV'],
  ['format_3752', 'CSV'], ['format_2330', 'Text'], ['format_3464', 'JSON'], ['format_2331', 'HTML'],
  ['format_2306', 'GTF'], ['format_3987', 'ZIP'],
]

/** The short id of a term, like `format_2572`, from an IRI, `edam:format_2572` or the id. */
export function termId(text: string): string {
  const trimmed = text.trim()
  const bare = trimmed.replace(/^https?:\/\/edamontology\.org\//, '')
  return bare.startsWith('edam:') ? bare.slice(5) : bare
}

/** The full EDAM IRI of a term id. */
export function termIri(text: string): string {
  return `http://edamontology.org/${termId(text)}`
}

/** The short label of a term: its common name, the hierarchy's label, else its id. */
export function formatLabel(term: string, edam: EdamHierarchy = emptyHierarchy): string {
  const id = termId(term)
  return COMMON_FORMATS.find(([known]) => known === id)?.[1] ?? edam.label(id) ?? id
}

export const emptyHierarchy: EdamHierarchy = {
  contains: () => false,
  isKind: (term, ancestor) => termId(term) === termId(ancestor),
  label: () => undefined,
}

/** A hierarchy from `[id, label, parents]` rows, as the node serves them. */
export function hierarchyFrom(rows: ReadonlyArray<readonly [string, string, readonly string[]]>): EdamHierarchy {
  const terms = new Map(rows.map(([id, label, parents]) => [termId(id), { label, parents: parents.map(termId) }]))
  return {
    contains: (term) => terms.has(termId(term)),
    label: (term) => terms.get(termId(term))?.label,
    isKind(term, ancestor) {
      const goal = termId(ancestor)
      const todo = [termId(term)]
      const seen = new Set<string>()
      while (todo.length) {
        const at = todo.pop()!
        if (at === goal) return true
        if (seen.has(at)) continue
        seen.add(at)
        todo.push(...(terms.get(at)?.parents ?? []))
      }
      return false
    },
  }
}

const FIT_ORDER: Record<Fit, number> = { fits: 0, unknown: 1, does_not_fit: 2 }
const MATCH_ORDER: Record<FormatMatch, number> = { exact: 0, general: 1, unknown: 2, mismatch: 3 }

/** The worst answer of the findings; fits when there are none. */
export function worstFit(findings: ReadonlyArray<{ fit: Fit }>): Fit {
  return findings.reduce<Fit>((worst, finding) => (FIT_ORDER[finding.fit] > FIT_ORDER[worst] ? finding.fit : worst), 'fits')
}

export function sameKind(left: PortKind, right: PortKind): boolean {
  if (typeof left === 'string' || typeof right === 'string') return left === right
  return left.value === right.value
}

export function kindName(kind: PortKind): string {
  if (kind === 'file') return 'a file'
  if (kind === 'directory') return 'a directory'
  return `a value of type ${kind.value}`
}

/** A kind from its JSON form; unknown forms read as a file, the uwe default. */
export function parseKind(value: unknown): PortKind {
  if (value === 'file' || value === 'directory') return value
  if (value && typeof value === 'object' && 'value' in value) {
    const type = (value as { value: unknown }).value
    if (['string', 'integer', 'number', 'boolean', 'object', 'array'].includes(String(type))) return { value: type as ValueType }
  }
  if (['string', 'integer', 'number', 'boolean', 'object', 'array'].includes(String(value))) return { value: value as ValueType }
  return 'file'
}

function kindMisfit(given: PortKind, taken: PortKind): string | null {
  if (sameKind(given, taken)) return null
  if (typeof given === 'object' && typeof taken === 'object' && given.value === 'integer' && taken.value === 'number') return null
  return `the port takes ${kindName(taken)} and gets ${kindName(given)}`
}

const PAIR = 'a pair is two files of one sample'

function cardinality(given: Supply, taken: Cardinality): { fit: Fit; flow: Flow; reason?: string } {
  const item = given.cardinality
  if (!given.perSample && item === taken) return { fit: 'fits', flow: 'plain' }
  if (!given.perSample && (item === 'one' || item === 'pair') && taken === 'list') return { fit: 'fits', flow: 'plain' }
  if (!given.perSample && item === 'list' && taken === 'one') {
    return {
      fit: 'fits',
      flow: 'scatter',
      reason: 'the tool maps over the list, once per item; its outputs become lists that keep the sample id of each item',
    }
  }
  if (given.perSample && (item === taken || (item === 'pair' && taken === 'list'))) {
    return {
      fit: 'fits',
      flow: 'scatter',
      reason: 'the tool maps over the samples, once per sample; its outputs become lists that keep the sample id of each item',
    }
  }
  if (given.perSample && item === 'one' && taken === 'list') {
    return { fit: 'fits', flow: 'gather', reason: 'the port takes the items of all samples as one list; each item keeps its sample id' }
  }
  if (given.perSample && item === 'list' && taken === 'one') {
    return { fit: 'unknown', flow: 'plain', reason: 'a list per sample would map twice; nested lists are not checked' }
  }
  if (taken === 'pair') return { fit: 'does_not_fit', flow: 'plain', reason: `the port takes a pair and gets something else; ${PAIR}` }
  return { fit: 'does_not_fit', flow: 'plain', reason: `the port takes one file and gets a pair; ${PAIR}` }
}

const FASTQ = 'format_1930'
const FASTQ_VARIANTS = ['format_1931', 'format_1932', 'format_1933']

/** Equal or more general taken terms fit; terms outside the hierarchy give unknown. */
export function pairMatch(given: string, taken: string, edam: EdamHierarchy = emptyHierarchy): FormatMatch {
  const [from, to] = [termId(given), termId(taken)]
  if (from === to) return 'exact'
  // Each FASTQ variant fits generic FASTQ; generic FASTQ into a variant is unknown.
  if (to === FASTQ && FASTQ_VARIANTS.includes(from)) return 'general'
  if (from === FASTQ && FASTQ_VARIANTS.includes(to)) return 'unknown'
  if (FASTQ_VARIANTS.includes(from) && FASTQ_VARIANTS.includes(to)) return 'mismatch'
  if (!edam.contains(from) || !edam.contains(to)) return 'unknown'
  if (edam.isKind(from, to)) return 'general'
  if (edam.isKind(to, from)) return 'unknown'
  return 'mismatch'
}

function describe(terms: string[], edam: EdamHierarchy): string {
  return terms.map((term) => {
    const id = termId(term)
    const label = edam.label(id) ?? COMMON_FORMATS.find(([known]) => known === id)?.[1]
    return label ? `${label} (${id})` : id
  }).join(' or ')
}

export function formatMatch(given: string[], taken: string[], edam: EdamHierarchy = emptyHierarchy): { match: FormatMatch; reason?: string } {
  if (!taken.length) return { match: 'general' }
  const wanted = describe(taken, edam)
  if (!given.length) return { match: 'unknown', reason: `the data has no declared format; the port takes ${wanted}` }
  const best = given.map((term) =>
    taken.map((port) => pairMatch(term, port, edam)).reduce((left, right) => (MATCH_ORDER[right] < MATCH_ORDER[left] ? right : left)),
  )
  const all = (bound: FormatMatch) => best.every((found) => MATCH_ORDER[found] <= MATCH_ORDER[bound])
  const found = describe(given, edam)
  const unknown = [...given, ...taken].find((term) => !edam.contains(termId(term)) && !FASTQ_VARIANTS.concat(FASTQ).includes(termId(term)))
  if (all('exact')) return { match: 'exact' }
  if (all('general')) return { match: 'general' }
  if (best.every((match) => match === 'mismatch')) {
    return { match: 'mismatch', reason: `the data is ${found} and the port takes ${wanted}; neither is a kind of the other` }
  }
  if (unknown) return { match: 'unknown', reason: `${termId(unknown)} is not a term this check knows; the format is not checked` }
  if (best.includes('unknown')) return { match: 'unknown', reason: `the data is ${found}, more general than ${wanted}; the data may still fit` }
  return { match: 'unknown', reason: `the data is ${found}; only some of these fit ${wanted}` }
}

export function sameCondition(left: Condition, right: Condition): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function conditionText(condition: Condition): string {
  if (condition === 'indexed') return 'has an index'
  if ('sorted' in condition) return `is sorted by ${condition.sorted}`
  if ('same_reference' in condition) return `uses the same reference as input ${condition.same_reference}`
  if ('paired_with' in condition) return `belongs to the samples of input ${condition.paired_with}`
  return `meets "${condition.other}"`
}

/** A condition from its JSON form, or null when it is none. */
export function parseCondition(value: unknown): Condition | null {
  if (value === 'indexed') return 'indexed'
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const [key, inner] = Object.entries(value)[0] ?? []
  if (key === 'sorted' && (inner === 'coordinate' || inner === 'name')) return { sorted: inner }
  if ((key === 'same_reference' || key === 'paired_with' || key === 'other') && typeof inner === 'string') {
    return { [key]: inner } as Condition
  }
  return null
}

function strength(evidence: Evidence): number {
  if (typeof evidence === 'object') return 3
  return evidence === 'guaranteed' ? 2 : evidence === 'asserted' ? 1 : 0
}

function source(evidence: Evidence): string {
  if (typeof evidence === 'object') return `a check of version ${evidence.checked.version} shows`
  if (evidence === 'guaranteed') return 'the producing tool guarantees'
  if (evidence === 'asserted') return 'the user asserts'
  return 'an unknown source says'
}

// Whether `fact` says that `need` holds; null when it says nothing about it. Data that is
// sorted by one key is not sorted by another.
function answer(need: Condition, fact: Fact): boolean | null {
  if (sameCondition(need, fact.condition)) return fact.holds
  if (typeof need === 'object' && 'sorted' in need && typeof fact.condition === 'object' && 'sorted' in fact.condition && fact.holds) return false
  return null
}

/** One finding per needed condition, decided by the strongest fact; ties go to "does not hold". */
export function checkConditions(needs: Condition[], facts: Fact[]): Finding[] {
  return needs.map((need) => {
    let deciding: { holds: boolean; fact: Fact } | null = null
    for (const fact of facts) {
      if (fact.evidence === 'unknown') continue
      const holds = answer(need, fact)
      if (holds === null) continue
      const better = !deciding
        || strength(fact.evidence) > strength(deciding.fact.evidence)
        || (strength(fact.evidence) === strength(deciding.fact.evidence) && !holds && deciding.holds)
      if (better) deciding = { holds, fact }
    }
    const spoken = facts.some((fact) => answer(need, fact) !== null)
    if (!deciding) {
      const reason = spoken
        ? `only a source of unknown evidence speaks to whether the data ${conditionText(need)}; check the data or assert it`
        : `nothing shows that the data ${conditionText(need)}; check the data or assert it`
      return { aspect: 'condition', fit: 'unknown', reason, evidence: 'unknown' }
    }
    const { holds, fact } = deciding
    if (holds) return { aspect: 'condition', fit: 'fits', reason: `${source(fact.evidence)} that the data ${conditionText(need)}`, evidence: fact.evidence }
    const reason = sameCondition(fact.condition, need)
      ? `${source(fact.evidence)} that this does not hold: the data ${conditionText(need)}`
      : `${source(fact.evidence)} that the data ${conditionText(fact.condition)}, and the port needs data that ${conditionText(need)}`
    return { aspect: 'condition', fit: 'does_not_fit', reason, evidence: fact.evidence }
  })
}

/** Checks what `supply` delivers against what `port` takes. */
export function checkConnection(supply: Supply, port: InputPortDef, edam: EdamHierarchy = emptyHierarchy): ConnectionCheck {
  const findings: Finding[] = []
  const kind = kindMisfit(supply.kind, port.kind)
  if (kind) findings.push({ aspect: 'kind', fit: 'does_not_fit', reason: kind })
  const flow = cardinality(supply, port.cardinality ?? 'one')
  if (flow.reason) findings.push({ aspect: 'cardinality', fit: flow.fit, reason: flow.reason })
  const format = formatMatch(supply.formats, port.formats ?? [], edam)
  if (format.reason) findings.push({ aspect: 'format', fit: format.match === 'mismatch' ? 'does_not_fit' : 'unknown', reason: format.reason })
  findings.push(...checkConditions(port.conditions ?? [], supply.facts))
  return { fit: worstFit(findings), flow: flow.flow, format: format.match, findings }
}

/**
 * The supply of an output; null when there is none. A format that follows an input takes the
 * formats given to that input, else the formats that input takes.
 */
export function outputSupply(
  outputs: OutputPortDef[],
  inputs: InputPortDef[],
  name: string,
  given: ReadonlyMap<string, Supply> = new Map(),
  perSample = false,
): Supply | null {
  const output = outputs.find((port) => port.name === name)
  if (!output) return null
  const format = output.format ?? { terms: [] }
  let formats: string[]
  if ('terms' in format) formats = [...format.terms]
  else {
    const supplied = given.get(format.follows)
    formats = supplied?.formats.length ? [...supplied.formats] : [...(inputs.find((port) => port.name === format.follows)?.formats ?? [])]
  }
  return {
    kind: output.kind,
    cardinality: output.cardinality ?? 'one',
    perSample,
    formats,
    facts: (output.guarantees ?? []).map((condition) => ({ condition, holds: true, evidence: 'guaranteed' as const })),
  }
}

export interface GraphEnd {
  node: string
  port: string
}

export interface GraphEdge {
  from: GraphEnd
  to: GraphEnd
}

/** The node ids with producers before consumers, then the nodes in or behind a cycle. */
export function orderGraph(ids: readonly string[], edges: readonly GraphEdge[]): { order: string[]; cyclic: Set<string> } {
  const known = new Set(ids)
  const waiting = new Map(ids.map((id) => [id, 0]))
  const next = new Map<string, string[]>(ids.map((id) => [id, []]))
  for (const edge of edges) {
    if (!known.has(edge.from.node) || !known.has(edge.to.node)) continue
    waiting.set(edge.to.node, (waiting.get(edge.to.node) ?? 0) + 1)
    next.get(edge.from.node)!.push(edge.to.node)
  }
  const order = ids.filter((id) => waiting.get(id) === 0)
  for (let done = 0; done < order.length; done++) {
    for (const to of next.get(order[done]) ?? []) {
      const left = (waiting.get(to) ?? 0) - 1
      waiting.set(to, left)
      if (left === 0) order.push(to)
    }
  }
  const cyclic = new Set(ids.filter((id) => (waiting.get(id) ?? 0) > 0))
  return { order: [...order, ...ids.filter((id) => cyclic.has(id))], cyclic }
}

/** Whether an edge from `from` to `to` would close a cycle: `to` already reaches `from`. */
export function closesCycle(edges: readonly GraphEdge[], from: string, to: string): boolean {
  if (from === to) return true
  const todo = [to]
  const seen = new Set<string>()
  while (todo.length) {
    const at = todo.pop()!
    if (at === from) return true
    if (seen.has(at)) continue
    seen.add(at)
    for (const edge of edges) if (edge.from.node === at) todo.push(edge.to.node)
  }
  return false
}

/** One node of a graph check: its ports and the supplies given from outside the graph. */
export interface CheckNode {
  id: string
  inputs: InputPortDef[]
  outputs: OutputPortDef[]
  /** The tool of the node is not known, so its ports are not either. */
  unknownTool?: boolean
  given?: ReadonlyMap<string, Supply>
}

export interface CheckEdge extends GraphEdge {
  /** What else is known about the data on this edge, like a user assertion. */
  facts?: Fact[]
}

export interface NodeCheck {
  id: string
  fit: Fit
  /** The node maps over a list; its outputs are lists with a sample id per item. */
  scatter: boolean
  over: string[]
  findings: Finding[]
}

export interface GraphCheck {
  fit: Fit
  nodes: Map<string, NodeCheck>
  /** One check per edge, in the order of the edges. */
  edges: ConnectionCheck[]
}

function broken(reason: string): ConnectionCheck {
  return { fit: 'does_not_fit', flow: 'plain', format: 'unknown', findings: [{ aspect: 'connection', fit: 'does_not_fit', reason }] }
}

/** Checks every node and edge in producer order, so formats that follow an input resolve upstream first. */
export function checkGraph(nodes: readonly CheckNode[], edges: readonly CheckEdge[], edam: EdamHierarchy = emptyHierarchy): GraphCheck {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const { order, cyclic } = orderGraph(nodes.map((node) => node.id), edges)
  const resolved = new Map<string, Map<string, Supply>>()
  const nodeChecks = new Map<string, NodeCheck>()
  const edgeChecks: (ConnectionCheck | null)[] = edges.map(() => null)
  for (const id of order) {
    const node = byId.get(id)!
    const findings: Finding[] = []
    if (cyclic.has(id)) findings.push({ aspect: 'connection', fit: 'does_not_fit', reason: `node ${id} is in a cycle or after one` })
    if (node.unknownTool) {
      findings.push({ aspect: 'connection', fit: 'does_not_fit', reason: `the tool of node ${id} is not known` })
      edges.forEach((edge, index) => {
        if (edge.to.node === id) edgeChecks[index] = broken(`the tool of node ${id} is not known`)
      })
      nodeChecks.set(id, { id, fit: worstFit(findings), scatter: false, over: [], findings })
      continue
    }
    const supplied = new Map<string, Supply>()
    const over: string[] = []
    for (const [name, supply] of node.given ?? []) {
      const port = node.inputs.find((entry) => entry.name === name)
      if (!port) {
        findings.push({ aspect: 'connection', fit: 'does_not_fit', reason: `the tool has no input ${name}` })
        continue
      }
      const given = checkConnection(supply, port, edam)
      if (given.flow === 'scatter') over.push(name)
      findings.push(...given.findings)
      supplied.set(name, supply)
    }
    edges.forEach((edge, index) => {
      if (edge.to.node !== id) return
      const port = node.inputs.find((entry) => entry.name === edge.to.port)
      if (!port) {
        edgeChecks[index] = broken(`the tool has no input ${edge.to.port}`)
        return
      }
      const producer = byId.get(edge.from.node)
      const supply = producer
        ? resolved.get(producer.id)?.get(edge.from.port) ?? outputSupply(producer.outputs, producer.inputs, edge.from.port)
        : null
      if (!supply) {
        edgeChecks[index] = broken(`there is no output ${edge.from.port} of node ${edge.from.node}`)
        return
      }
      const withFacts = { ...supply, facts: [...supply.facts, ...(edge.facts ?? [])] }
      const checked = checkConnection(withFacts, port, edam)
      if (checked.flow === 'scatter') over.push(edge.to.port)
      edgeChecks[index] = checked
      supplied.set(edge.to.port, withFacts)
    })
    for (const port of node.inputs) {
      if (port.required !== false && port.default === undefined && !supplied.has(port.name)) {
        findings.push({ aspect: 'connection', fit: 'unknown', reason: `input ${port.name} is not connected` })
      }
    }
    const outputs = new Map<string, Supply>()
    for (const output of node.outputs) {
      const supply = outputSupply(node.outputs, node.inputs, output.name, supplied, over.length > 0)
      if (supply) outputs.set(output.name, supply)
    }
    resolved.set(id, outputs)
    nodeChecks.set(id, { id, fit: worstFit(findings), scatter: over.length > 0, over, findings })
  }
  const checks = edges.map((edge, index) => edgeChecks[index] ?? broken(`there is no node ${edge.to.node}`))
  const fit = worstFit([...nodeChecks.values(), ...checks])
  return { fit, nodes: nodeChecks, edges: checks }
}

/** The supply of a workflow input: its type, list or pair shape and its formats. */
export function inputSupply(input: { type: string; list?: boolean; pair?: boolean; formats?: string[] }): Supply {
  return {
    kind: parseKind(input.type),
    cardinality: input.pair ? 'pair' : input.list ? 'list' : 'one',
    perSample: false,
    formats: input.formats ?? [],
    facts: [],
  }
}
