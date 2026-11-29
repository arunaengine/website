// The check before saving: what the coordinator would answer for a composed text or workflow files.
// A composed text is read with the Studio's own reader; code is read by patterns (languages.ts).
import type { SourceFile, ToolSummary, WorkflowCheck, WorkflowDiagnostic, WorkflowGraph, WorkflowGraphNode, WorkflowLanguage } from '../../src/lib/api/workflows'
import { attachCards, checkModel, readWorkflowText, type ComposedModel, type ToolCard } from '../../src/lib/workflows/composedModel'
import { toolSummary, type ToolRecord } from './catalog'
import { EDAM } from './edam'
import { readCode } from './languages'

/** What a version stores with itself: its check, graph, input schema, tools and formats. */
export interface Inspection {
  check: WorkflowCheck
  graph: WorkflowGraph
  schema: Record<string, unknown>
  tools: ToolSummary[]
  formats: string[]
}

export function inspectComposed(text: string, catalog: readonly ToolRecord[]): Inspection {
  const read = readWorkflowText(text)
  const diagnostics: WorkflowDiagnostic[] = []
  if (read.syntax) {
    diagnostics.push({ severity: 'error', message: read.syntax.message, line: read.syntax.line, file: 'workflow.uwe.yaml' })
    return { check: { ok: false, diagnostics }, graph: { nodes: [], edges: [], complete: false }, schema: { type: 'object', properties: {} }, tools: [], formats: [] }
  }
  for (const problem of read.problems) diagnostics.push({ severity: 'error', message: problem })
  const cards: ToolCard[] = []
  const used: ToolRecord[] = []
  for (const step of read.model.steps) {
    const tool = catalog.find((entry) => entry.definition.id === step.tool && entry.definition.version === step.version)
      ?? (step.version ? undefined : catalog.find((entry) => entry.definition.id === step.tool))
    if (!tool) {
      diagnostics.push({ severity: 'error', message: `step ${step.id}: no tool ${step.tool}${step.version ? ` ${step.version}` : ''} in the group's catalog`, node: step.id })
      continue
    }
    if (!step.version) diagnostics.push({ severity: 'warning', message: `step ${step.id}: no version named; the catalog's ${tool.definition.version} is used`, node: step.id })
    if (tool.definition.curation === 'unchecked') diagnostics.push({ severity: 'info', message: `step ${step.id}: ${tool.definition.title} is not checked by anyone yet`, node: step.id })
    if (!used.includes(tool)) used.push(tool)
    cards.push({ ...toolSummary(tool), id: tool.definition.id, language: tool.definition.source.kind })
  }
  if (!read.model.steps.length && !read.problems.length) diagnostics.push({ severity: 'error', message: 'the workflow has no steps' })
  const model = attachCards(read.model, cards)
  const fits = edgeFits(model, diagnostics)
  return {
    check: { ok: !diagnostics.some((entry) => entry.severity === 'error'), diagnostics },
    graph: composedGraph(model, fits),
    schema: composedSchema(model),
    tools: used.map(toolSummary),
    formats: [...new Set(model.inputs.flatMap((input) => input.formats))],
  }
}

function edgeFits(model: ComposedModel, diagnostics: WorkflowDiagnostic[]): Map<string, string> {
  const fits = new Map<string, string>()
  const checked = checkModel(model, EDAM)
  for (const [id, connection] of checked.edges) {
    if (!connection) continue
    fits.set(id, connection.fit)
    const node = id.split('->')[1]?.split('/')[0]
    for (const finding of connection.findings.filter((entry) => entry.fit !== 'fits')) {
      diagnostics.push({ severity: finding.fit === 'does_not_fit' ? 'error' : 'warning', message: `${id}: ${finding.reason}`, edge: id, node })
    }
  }
  for (const node of checked.graph.nodes.values()) {
    for (const finding of node.findings.filter((entry) => entry.aspect === 'connection' && entry.fit === 'does_not_fit' && !entry.reason.endsWith('is not known'))) diagnostics.push({ severity: 'error', message: finding.reason, node: node.id })
  }
  return fits
}

function composedGraph(model: ComposedModel, fits: Map<string, string>): WorkflowGraph {
  const nodes: WorkflowGraphNode[] = [
    ...model.inputs.map((input): WorkflowGraphNode => ({ id: input.id, kind: 'input', label: input.name })),
    ...model.steps.map((step): WorkflowGraphNode => ({
      id: step.id,
      kind: step.card?.workflow ? 'subworkflow' : 'step',
      label: step.id,
      tool: step.tool,
      version: step.version || null,
      language: step.card?.language ?? null,
      inputs: step.card?.inputs,
      outputs: step.card?.outputs,
      cache: step.settings.network === false ? 'deterministic' : 'none',
    })),
    ...model.outputs.map((output): WorkflowGraphNode => ({ id: output.id, kind: 'output', label: output.name })),
  ]
  const edges: WorkflowGraph['edges'] = model.edges.map((edge) => ({ from: edge.from, to: edge.to, fit: (fits.get(edge.id) as 'fits') ?? null }))
  for (const output of model.outputs) if (output.from) edges.push({ from: output.from, to: { node: output.id, port: output.name } })
  return { nodes, edges, complete: true }
}

function composedSchema(model: ComposedModel): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  for (const input of model.inputs) {
    const item = input.type === 'file' || input.type === 'directory'
      ? { type: 'string', format: input.type === 'file' ? 'file-path' : 'directory-path', ...(input.formats.length ? { fileFormat: input.formats } : {}) }
      : { type: input.type === 'int' ? 'integer' : input.type === 'float' ? 'number' : input.type === 'bool' ? 'boolean' : 'string' }
    properties[input.name] = {
      ...(input.list || input.pair ? { type: 'array', items: item, ...(input.pair ? { minItems: 2, maxItems: 2 } : {}) } : item),
      title: input.name,
      ...(input.description ? { description: input.description } : {}),
      ...(input.default !== undefined ? { default: input.default } : {}),
    }
  }
  return { type: 'object', properties, required: model.inputs.filter((input) => input.required && input.default === undefined).map((input) => input.name) }
}

export function inspectFiles(language: WorkflowLanguage, files: SourceFile[], entrypoint: string, version: string): Inspection {
  const entry = files.find((file) => file.path === entrypoint)!
  const reading = readCode(language, entry, files)
  const ids = new Set(reading.steps.map((step) => step.id))
  const graph: WorkflowGraph = {
    nodes: [
      ...Object.keys(reading.params).map((name): WorkflowGraphNode => ({ id: `input:${name}`, kind: 'input', label: name })),
      ...reading.steps.map((step): WorkflowGraphNode => ({ id: step.id, kind: 'step', label: step.id, tool: step.id.toLowerCase(), version, language, file: step.file, line: step.line || null })),
    ],
    edges: [
      ...reading.wires.filter((wire) => (wire.from.startsWith('input:') ? wire.from.slice(6) in reading.params : ids.has(wire.from)) && ids.has(wire.to)).map((wire) => ({
        from: { node: wire.from, port: wire.from.startsWith('input:') ? wire.from.slice(6) : 'out' },
        to: { node: wire.to, port: 'in' },
      })),
      // A one step tool reads every input; with more steps the code does not say which step reads which.
      ...(reading.steps.length === 1 ? Object.keys(reading.params).map((name) => ({ from: { node: `input:${name}`, port: name }, to: { node: reading.steps[0]!.id, port: name } })) : []),
    ],
    // Code shows the steps a run with default values reaches; branches on values stay unknown.
    complete: false,
  }
  const tools = reading.steps.map((step): ToolSummary => ({
    tool_id: step.id.toLowerCase(), version, title: step.id, description: null, language, group_id: null, curation: 'unchecked',
    image: null, workflow: false, inputs: [], outputs: [], parameters: null, operations: [],
  }))
  const schema = reading.schema ?? {
    type: 'object',
    properties: Object.fromEntries(Object.entries(reading.params).map(([name, value]) => [name, value === null ? { type: 'string', title: name } : { type: typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string', default: value, title: name }])),
    required: Object.entries(reading.params).filter(([, value]) => value === null).map(([name]) => name),
  }
  return { check: { ok: !reading.diagnostics.some((entry) => entry.severity === 'error'), diagnostics: reading.diagnostics }, graph, schema, tools, formats: [] }
}

/** Values against the form of a version, with a diagnostic per value as uwe writes them. */
export function checkValues(schema: Record<string, unknown>, values: unknown): { ok: boolean; diagnostics: Array<Record<string, unknown>> } {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return { ok: false, diagnostics: [{ message: 'values must be an object', instance_path: '', keyword: 'type' }] }
  const given = values as Record<string, unknown>
  const properties = (schemaProperties(schema) ?? {}) as Record<string, { type?: string }>
  const diagnostics: Array<Record<string, unknown>> = []
  for (const name of schemaRequired(schema)) {
    if (given[name] === undefined || given[name] === '' || given[name] === null) diagnostics.push({ message: `${name} is required`, instance_path: '', keyword: 'required', input: name })
  }
  for (const [name, value] of Object.entries(given)) {
    const wanted = properties[name]?.type
    if (value === null || value === undefined || !wanted) continue
    const actual = Array.isArray(value) ? 'array' : typeof value === 'number' ? (Number.isInteger(value) ? 'integer' : 'number') : typeof value
    const fits = wanted === actual || (wanted === 'number' && actual === 'integer')
    if (!fits) diagnostics.push({ message: `${name} must be ${wanted === 'integer' ? 'an integer' : `a ${wanted}`}`, instance_path: `/${name}`, keyword: 'type' })
  }
  return { ok: !diagnostics.length, diagnostics }
}

// nf-schema keeps its fields in `$defs` groups joined by `allOf`; a plain schema has `properties`.
function schemaProperties(schema: Record<string, unknown>): Record<string, unknown> | null {
  const groups = Object.values((schema.$defs ?? schema.definitions ?? {}) as Record<string, { properties?: Record<string, unknown> }>)
  const merged = Object.assign({}, ...groups.map((group) => group.properties ?? {}), schema.properties ?? {})
  return Object.keys(merged).length ? merged : null
}

function schemaRequired(schema: Record<string, unknown>): string[] {
  const groups = Object.values((schema.$defs ?? schema.definitions ?? {}) as Record<string, { required?: string[] }>)
  return [...new Set([...groups.flatMap((group) => group.required ?? []), ...((schema.required as string[] | undefined) ?? [])])]
}
