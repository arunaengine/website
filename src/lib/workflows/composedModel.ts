// The model that the workflow studio edits: inputs, tool steps, wires and outputs of a composed
// `.uwe.yaml` workflow (version 1), both ways. Every key the studio does not edit is kept as it
// was read, in its place, so a round trip changes only what the user changed.
import {
  checkConnection,
  checkGraph,
  closesCycle,
  inputSupply,
  parseCondition,
  type CheckNode,
  type Condition,
  type ConnectionCheck,
  type EdamHierarchy,
  type GraphCheck,
  type InputPortDef,
  type OutputPortDef,
  emptyHierarchy,
} from './portCompat'
import { isJsonObject, readYaml, setKey, writeYaml, YamlError, type Json, type JsonObject } from './yamlText'

export const UWE_VERSION = '1'
export const INPUT_PREFIX = 'input:'
export const OUTPUT_PREFIX = 'output:'
/** The step key that holds what Aruna adds to a step: environment, resources and execution. */
export const SETTINGS_KEY = 'aruna'

export type ScatterMode = 'none' | 'dot' | 'flat_cross' | 'nested_cross'
export const SCATTER_MODES: ScatterMode[] = ['none', 'dot', 'flat_cross', 'nested_cross']

/** What the canvas draws of a tool: its ports and facts, from the tool catalog. */
export interface ToolCard {
  id: string
  version: string
  title: string
  /** The language the tool came from: nextflow, snakemake, cwl, wdl, galaxy, argo or uwe. */
  language?: string
  image?: string | null
  /** A step whose tool is a whole workflow draws as a subworkflow. */
  workflow?: boolean
  inputs: InputPortDef[]
  outputs: OutputPortDef[]
  /** The JSON Schema of the tool's parameters. */
  parameters?: unknown
  /** The tool builds its own container command, so a step may add extra arguments. */
  runsCommand?: boolean
}

export interface End {
  node: string
  port: string
}

export interface ModelInput {
  id: string
  name: string
  type: string
  list: boolean
  pair: boolean
  formats: string[]
  required: boolean
  default?: Json
  description?: string
  raw: JsonObject
}

/** Aruna's settings of a step; units are part of the names, sizes are binary. */
export interface StepSettings {
  container?: string
  conda?: string
  cpus?: number
  memoryGib?: number
  diskGib?: number
  gpus?: number
  walltimeMinutes?: number
  retries?: number
  node?: string
  site?: string
  scatter?: ScatterMode
  parallelism?: number
  /** False runs the step without network, which makes its results reusable from the cache. */
  network?: boolean
}

export interface ModelStep {
  id: string
  tool: string
  version: string
  parameters?: JsonObject
  /** The words added after the tool's command; unset while `extra_args` is absent or not a list of texts. */
  extraArgs?: string[]
  settings: StepSettings
  raw: JsonObject
  card?: ToolCard
}

export interface ModelEdge {
  id: string
  from: End
  to: End
  asserts: Condition[]
  /** The object form of the source as read, when it was one, for the keys the studio keeps. */
  raw: JsonObject | null
}

export interface ModelOutput {
  id: string
  name: string
  from: End | null
  description?: string
  raw: JsonObject | string | null
}

export interface ComposedModel {
  name: string
  description?: string
  /** Tool references and embedded tool definitions, kept as they were. */
  tools: Json[]
  inputs: ModelInput[]
  steps: ModelStep[]
  edges: ModelEdge[]
  outputs: ModelOutput[]
  raw: JsonObject
}

export interface ReadResult {
  model: ComposedModel
  /** What does not read as a composed workflow; the model holds what could be read. */
  problems: string[]
}

export function blankModel(name = 'workflow'): ComposedModel {
  return { name, tools: [], inputs: [], steps: [], edges: [], outputs: [], raw: { uwe_version: UWE_VERSION, name, steps: {} } }
}

export function edgeId(from: End, to: End): string {
  return `${from.node}/${from.port}->${to.node}/${to.port}`
}

export const inputId = (name: string) => `${INPUT_PREFIX}${name}`
export const outputId = (name: string) => `${OUTPUT_PREFIX}${name}`
export const isInputNode = (id: string) => id.startsWith(INPUT_PREFIX)
export const isOutputNode = (id: string) => id.startsWith(OUTPUT_PREFIX)

// ── Reading ──────────────────────────────────────────────────────────────────

const has = (object: JsonObject, key: string) => Object.prototype.hasOwnProperty.call(object, key)
const text = (value: Json | undefined) => (typeof value === 'string' ? value : undefined)
const finite = (value: Json | undefined) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)

/** Reads the JSON form of a `.uwe.yaml` file; it never throws and lists what it could not read. */
export function fromDocument(document: Json): ReadResult {
  const problems: string[] = []
  if (!isJsonObject(document)) return { model: blankModel(), problems: ['a composed workflow is a mapping'] }
  const version = document.uwe_version
  if (version === undefined) problems.push('the workflow has no uwe_version')
  else if (String(version) !== UWE_VERSION) problems.push(`uwe_version ${String(version)} is not known; this reader knows ${UWE_VERSION}`)
  const model: ComposedModel = {
    name: text(document.name) ?? '',
    description: text(document.description),
    tools: Array.isArray(document.tools) ? [...document.tools] : [],
    inputs: [],
    steps: [],
    edges: [],
    outputs: [],
    raw: document,
  }
  for (const [name, spec] of Object.entries(isJsonObject(document.inputs) ? document.inputs : {})) {
    if (!isJsonObject(spec)) {
      problems.push(`input ${name} is not a mapping`)
      continue
    }
    model.inputs.push(readInput(name, spec))
  }
  const steps = document.steps
  if (!isJsonObject(steps)) problems.push('the workflow has no steps')
  for (const [id, step] of Object.entries(isJsonObject(steps) ? steps : {})) {
    if (!isJsonObject(step)) {
      problems.push(`step ${id} is not a mapping`)
      continue
    }
    const tool = text(step.tool)
    if (!tool) problems.push(`step ${id} names no tool`)
    const version = typeof step.version === 'number' ? String(step.version) : text(step.version) ?? ''
    model.steps.push({
      id,
      tool: tool ?? '',
      version,
      parameters: isJsonObject(step.parameters) ? step.parameters : undefined,
      extraArgs: Array.isArray(step.extra_args) && step.extra_args.every((word) => typeof word === 'string') ? (step.extra_args as string[]) : undefined,
      settings: readSettings(step[SETTINGS_KEY]),
      raw: step,
    })
    for (const [port, source] of Object.entries(isJsonObject(step.in) ? step.in : {})) {
      const edge = readSource(id, port, source, model, problems)
      if (edge) model.edges.push(edge)
    }
  }
  for (const [name, spec] of Object.entries(isJsonObject(document.outputs) ? document.outputs : {})) {
    const from = typeof spec === 'string' ? spec : isJsonObject(spec) ? text(spec.from) : undefined
    const end = from ? splitEnd(from) : null
    // An output without a source is not wired yet; the studio names it as such.
    if (from && !end) problems.push(`output ${name}: ${from} is not <step>/<output>`)
    model.outputs.push({
      id: outputId(name),
      name,
      from: end,
      description: isJsonObject(spec) ? text(spec.description) : undefined,
      raw: typeof spec === 'string' || isJsonObject(spec) ? spec : null,
    })
  }
  return { model, problems }
}

const allowsNull = (type: Json | undefined) => type === 'null' || (Array.isArray(type) && type.includes('null'))

/** The kind a written type stands for: the first of a list that is not `null`, as uwe reads it. */
function kindOf(type: Json | undefined): string {
  const named = (Array.isArray(type) ? type : [type]).find((item) => typeof item === 'string' && item !== 'null')
  return text(named) ?? (allowsNull(type) ? 'string' : 'file')
}

function readInput(name: string, spec: JsonObject): ModelInput {
  const formats = Array.isArray(spec.formats) ? spec.formats.filter((item): item is string => typeof item === 'string')
    : typeof spec.format === 'string' ? [spec.format] : []
  return {
    id: inputId(name),
    name,
    type: kindOf(spec.type),
    list: spec.list === true,
    pair: spec.pair === true,
    formats,
    required: has(spec, 'required') ? spec.required !== false : !allowsNull(spec.type),
    default: has(spec, 'default') ? spec.default : undefined,
    description: text(spec.description),
    raw: spec,
  }
}

function splitEnd(from: string): End | null {
  const at = from.indexOf('/')
  if (at <= 0 || at === from.length - 1) return null
  return { node: from.slice(0, at), port: from.slice(at + 1) }
}

function readSource(step: string, port: string, source: Json, model: ComposedModel, problems: string[]): ModelEdge | null {
  const raw = isJsonObject(source) ? source : null
  const from = typeof source === 'string' ? source : raw ? text(raw.from) : undefined
  if (!from) {
    problems.push(`step ${step}: input ${port} names no source`)
    return null
  }
  const asserts = (raw && Array.isArray(raw.asserts) ? raw.asserts : []).map(parseCondition)
  if (asserts.includes(null)) problems.push(`step ${step}: input ${port}: an assert is not a known condition`)
  const to = { node: step, port }
  const end = splitEnd(from)
  if (!end) {
    if (!model.inputs.some((input) => input.name === from)) problems.push(`step ${step}: there is no workflow input ${from}`)
    if (asserts.length) problems.push(`step ${step}: input ${port} asserts conditions of a workflow input`)
    const fromEnd = { node: inputId(from), port: from }
    return { id: edgeId(fromEnd, to), from: fromEnd, to, asserts: [], raw }
  }
  return { id: edgeId(end, to), from: end, to, asserts: asserts.filter((item): item is Condition => item !== null), raw }
}

function readSettings(value: Json | undefined): StepSettings {
  if (!isJsonObject(value)) return {}
  const section = (key: string) => (isJsonObject(value[key]) ? (value[key] as JsonObject) : {})
  const environment = section('environment')
  const resources = section('resources')
  const placement = section('placement')
  const execution = section('execution')
  const scatter = text(execution.scatter)
  const settings: StepSettings = {
    container: text(environment.container),
    conda: text(environment.conda),
    cpus: finite(resources.cpus),
    memoryGib: finite(resources.memory_gib),
    diskGib: finite(resources.disk_gib),
    gpus: finite(resources.gpus),
    walltimeMinutes: finite(resources.walltime_minutes),
    retries: finite(resources.retries),
    node: text(placement.node),
    site: text(placement.site),
    scatter: SCATTER_MODES.includes(scatter as ScatterMode) ? (scatter as ScatterMode) : undefined,
    parallelism: finite(execution.parallelism),
    network: typeof execution.network === 'boolean' ? execution.network : undefined,
  }
  return compact(settings)
}

function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== '')) as T
}

// ── Writing ──────────────────────────────────────────────────────────────────

// The keys of `raw` in their order with the known ones replaced (undefined drops one), then the
// known keys that are new.
function merged(raw: JsonObject | null | undefined, known: Array<[string, Json | undefined]>): JsonObject {
  const values = new Map(known)
  const out: JsonObject = {}
  const base = raw ?? {}
  for (const key of Object.keys(base)) {
    if (!values.has(key)) setKey(out, key, base[key])
    else if (values.get(key) !== undefined) setKey(out, key, values.get(key)!)
  }
  for (const [key, value] of known) if (!has(base, key) && value !== undefined) setKey(out, key, value)
  return out
}

// A map in the order of `previous`, then the entries that are new.
function ordered(previous: Json | undefined, entries: Array<[string, Json]>): JsonObject {
  const order = isJsonObject(previous) ? Object.keys(previous) : []
  const rank = (key: string) => {
    const at = order.indexOf(key)
    return at < 0 ? order.length : at
  }
  const out: JsonObject = {}
  for (const [key, value] of [...entries].sort((left, right) => rank(left[0]) - rank(right[0]))) setKey(out, key, value)
  return out
}

const unlessDefault = (raw: JsonObject, key: string, value: Json, fallback: Json) =>
  has(raw, key) || value !== fallback ? value : undefined

function inputJson(input: ModelInput): JsonObject {
  const raw = input.raw
  const plural = has(raw, 'formats') || input.formats.length > 1
  const type = has(raw, 'type') && input.type === kindOf(raw.type) ? raw.type : unlessDefault(raw, 'type', input.type, 'file')
  return merged(raw, [
    ['type', type],
    ['list', unlessDefault(raw, 'list', input.list, false)],
    ['pair', unlessDefault(raw, 'pair', input.pair, false)],
    ['format', !plural && input.formats.length ? input.formats[0] : undefined],
    ['formats', plural ? input.formats : undefined],
    ['required', unlessDefault(raw, 'required', input.required, !allowsNull(type))],
    ['default', input.default],
    ['description', input.description || undefined],
  ])
}

function settingsJson(settings: StepSettings, raw: Json | undefined): JsonObject | undefined {
  const base = isJsonObject(raw) ? raw : {}
  const part = (key: string, known: Array<[string, Json | undefined]>) => {
    const out = merged(isJsonObject(base[key]) ? (base[key] as JsonObject) : null, known)
    return Object.keys(out).length ? out : undefined
  }
  const out = merged(base, [
    ['environment', part('environment', [['container', settings.container], ['conda', settings.conda]])],
    ['resources', part('resources', [
      ['cpus', settings.cpus],
      ['memory_gib', settings.memoryGib],
      ['disk_gib', settings.diskGib],
      ['gpus', settings.gpus],
      ['walltime_minutes', settings.walltimeMinutes],
      ['retries', settings.retries],
    ])],
    ['placement', part('placement', [['node', settings.node], ['site', settings.site]])],
    ['execution', part('execution', [['scatter', settings.scatter], ['parallelism', settings.parallelism], ['network', settings.network]])],
  ])
  return Object.keys(out).length ? out : undefined
}

function sourceJson(edge: ModelEdge, model: ComposedModel): Json {
  const input = isInputNode(edge.from.node) ? model.inputs.find((entry) => entry.id === edge.from.node) : undefined
  const from = input ? input.name : `${edge.from.node}/${edge.from.port}`
  const asserts = input ? [] : (edge.asserts as Json[])
  if (!edge.raw && !asserts.length) return from
  return merged(edge.raw, [['from', from], ['asserts', asserts.length ? asserts : undefined]])
}

function stepJson(step: ModelStep, model: ComposedModel): JsonObject {
  const raw = step.raw
  const wired: Array<[string, Json]> = model.edges
    .filter((edge) => edge.to.node === step.id)
    .map((edge) => [edge.to.port, sourceJson(edge, model)])
  const parameters = step.parameters && Object.keys(step.parameters).length ? step.parameters : has(raw, 'parameters') ? step.parameters : undefined
  const extraKept = step.extraArgs === undefined || (Array.isArray(raw.extra_args) && JSON.stringify(raw.extra_args) === JSON.stringify(step.extraArgs))
  return merged(raw, [
    ['tool', step.tool],
    ['version', has(raw, 'version') && String(raw.version) === step.version ? raw.version : step.version || undefined],
    ['in', wired.length ? ordered(raw.in, wired) : undefined],
    ['parameters', parameters],
    // An unchanged or unreadable value stays as written, so an imported [] stays and the check can name it.
    ['extra_args', extraKept ? raw.extra_args : step.extraArgs!.length ? step.extraArgs : undefined],
    [SETTINGS_KEY, settingsJson(step.settings, raw[SETTINGS_KEY])],
  ])
}

function outputJson(output: ModelOutput): Json | undefined {
  // An output not wired yet stays in the text, so the text and the canvas name the same outputs.
  if (!output.from) return typeof output.raw === 'string' ? output.raw : merged(isJsonObject(output.raw) ? output.raw : null, [['description', output.description || undefined]])
  const from = `${output.from.node}/${output.from.port}`
  if (typeof output.raw === 'string' && !output.description) return from
  return merged(isJsonObject(output.raw) ? output.raw : null, [['from', from], ['description', output.description || undefined]])
}

/** The JSON form of the `.uwe.yaml` file of the model. */
export function toDocument(model: ComposedModel): JsonObject {
  const raw = model.raw
  const inputs = model.inputs.map((input): [string, Json] => [input.name, inputJson(input)])
  const steps = model.steps.map((step): [string, Json] => [step.id, stepJson(step, model)])
  const outputs = model.outputs
    .map((output): [string, Json | undefined] => [output.name, outputJson(output)])
    .filter((entry): entry is [string, Json] => entry[1] !== undefined)
  return merged(raw, [
    ['uwe_version', has(raw, 'uwe_version') ? raw.uwe_version : UWE_VERSION],
    ['name', model.name || 'workflow'],
    ['description', model.description || undefined],
    ['tools', model.tools.length ? model.tools : undefined],
    ['inputs', inputs.length ? ordered(raw.inputs, inputs) : undefined],
    ['steps', ordered(raw.steps, steps)],
    ['outputs', outputs.length ? ordered(raw.outputs, outputs) : undefined],
  ])
}

export interface TextResult extends ReadResult {
  /** The text is no YAML; the model is then blank and must not replace the one shown. */
  syntax?: { line: number; message: string }
}

/** Reads the text of a `.uwe.yaml` file. */
export function readWorkflowText(source: string): TextResult {
  try {
    return fromDocument(readYaml(source))
  } catch (error) {
    if (error instanceof YamlError) return { model: blankModel(), problems: [error.message], syntax: { line: error.line, message: error.message } }
    throw error
  }
}

export function workflowText(model: ComposedModel): string {
  return writeYaml(toDocument(model))
}

// ── Editing ──────────────────────────────────────────────────────────────────

/** A step id from a tool id: lower case letters, digits and underscores, unique in the model. */
export function uniqueStepId(model: ComposedModel, base: string): string {
  const stem = base.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'step'
  const taken = new Set(model.steps.map((step) => step.id))
  if (!taken.has(stem)) return stem
  let count = 2
  while (taken.has(`${stem}_${count}`)) count++
  return `${stem}_${count}`
}

export function addStep(model: ComposedModel, card: ToolCard): { model: ComposedModel; id: string } {
  const id = uniqueStepId(model, card.id.split('/').pop() ?? card.id)
  const step: ModelStep = { id, tool: card.id, version: card.version, settings: {}, raw: {}, card }
  return { model: { ...model, steps: [...model.steps, step] }, id }
}

export function addInput(model: ComposedModel, name: string, spec: Partial<Omit<ModelInput, 'id' | 'name' | 'raw'>> = {}): ComposedModel {
  if (model.inputs.some((input) => input.name === name)) return model
  const input: ModelInput = { id: inputId(name), name, type: 'file', list: false, pair: false, formats: [], required: true, raw: {}, ...spec }
  return { ...model, inputs: [...model.inputs, input] }
}

export function addOutput(model: ComposedModel, name: string, from: End | null = null): ComposedModel {
  if (model.outputs.some((output) => output.name === name)) return model
  return { ...model, outputs: [...model.outputs, { id: outputId(name), name, from, raw: null }] }
}

/** Removes a step, input or output with its wires. */
export function removeNode(model: ComposedModel, id: string): ComposedModel {
  const touches = (end: End | null) => end?.node === id
  return {
    ...model,
    inputs: model.inputs.filter((input) => input.id !== id),
    steps: model.steps.filter((step) => step.id !== id),
    outputs: model.outputs.filter((output) => output.id !== id).map((output) => (touches(output.from) ? { ...output, from: null } : output)),
    edges: model.edges.filter((edge) => !touches(edge.from) && !touches(edge.to)),
  }
}

export function updateStep(model: ComposedModel, id: string, patch: Partial<Omit<ModelStep, 'id' | 'raw'>>): ComposedModel {
  return { ...model, steps: model.steps.map((step) => (step.id === id ? { ...step, ...patch } : step)) }
}

/** Renames a step and every wire and output that names it; a taken or empty id is refused. */
export function renameStep(model: ComposedModel, from: string, to: string): ComposedModel | null {
  const next = to.trim()
  if (!next || next.includes('/') || isInputNode(next) || isOutputNode(next) || model.steps.some((step) => step.id === next)) return null
  const rename = (end: End): End => (end.node === from ? { ...end, node: next } : end)
  return {
    ...model,
    steps: model.steps.map((step) => (step.id === from ? { ...step, id: next } : step)),
    edges: model.edges.map((edge) => {
      const moved = { ...edge, from: rename(edge.from), to: rename(edge.to) }
      return { ...moved, id: edgeId(moved.from, moved.to) }
    }),
    outputs: model.outputs.map((output) => (output.from ? { ...output, from: rename(output.from) } : output)),
  }
}

/** Renames a workflow input and keeps every wire from it; an empty, taken or slashed name is refused. */
export function renameInput(model: ComposedModel, id: string, to: string): ComposedModel | null {
  const name = to.trim()
  const input = model.inputs.find((entry) => entry.id === id)
  if (!input || !name || name.includes('/') || model.inputs.some((entry) => entry.id !== id && entry.name === name)) return null
  if (name === input.name) return model
  const next = inputId(name)
  return {
    ...model,
    inputs: model.inputs.map((entry) => (entry.id === id ? { ...entry, id: next, name } : entry)),
    edges: model.edges.map((edge) => {
      if (edge.from.node !== id) return edge
      const from = { node: next, port: name }
      return { ...edge, from, id: edgeId(from, edge.to) }
    }),
  }
}

/** The input ports of the steps that no wire feeds, in step and port order. */
export function unwiredPorts(model: ComposedModel): Array<{ step: string; port: InputPortDef }> {
  const fed = (step: string, port: string) => model.edges.some((edge) => edge.to.node === step && edge.to.port === port)
  return model.steps.flatMap((step) => (step.card?.inputs ?? []).filter((port) => !fed(step.id, port.name)).map((port) => ({ step: step.id, port })))
}

/** The workflow input type that matches a port kind, as the Type choice of an input names it. */
export function portType(port: Pick<InputPortDef, 'kind'>): string {
  return typeof port.kind === 'string' ? port.kind : port.kind.value
}

/**
 * Adds a workflow input like a step's input port, with its type, formats and description, and wires
 * it into that port. The input takes the port's name, or `<step>_<port>` when that name is taken.
 */
export function exposePort(model: ComposedModel, step: string, portName: string): { model: ComposedModel; id: string } | null {
  const port = model.steps.find((entry) => entry.id === step)?.card?.inputs.find((entry) => entry.name === portName)
  if (!port) return null
  const taken = new Set(model.inputs.map((input) => input.name))
  let name = taken.has(port.name) ? `${step}_${port.name}` : port.name
  for (let count = 2; taken.has(name); count++) name = `${step}_${port.name}_${count}`
  const added = addInput(model, name, {
    type: portType(port),
    list: port.cardinality === 'list',
    pair: port.cardinality === 'pair',
    formats: [...(port.formats ?? [])],
    required: port.required !== false,
    ...(port.default !== undefined ? { default: port.default as Json } : {}),
    ...(port.description ? { description: port.description } : {}),
  })
  const wired = connect(added, { node: inputId(name), port: name }, { node: step, port: port.name })
  return 'refused' in wired ? null : { model: wired.model, id: inputId(name) }
}

export type ConnectRefusal = 'cycle' | 'same node' | 'unknown node' | 'from an output' | 'into an input' | 'input to output'

/**
 * Wires an output to an input; an input port takes one source, so a wire already there is
 * replaced. A wire into an output node sets the source of that workflow output.
 */
export function connect(model: ComposedModel, from: End, to: End): { model: ComposedModel } | { refused: ConnectRefusal } {
  if (from.node === to.node) return { refused: 'same node' }
  if (isOutputNode(from.node)) return { refused: 'from an output' }
  if (isInputNode(to.node)) return { refused: 'into an input' }
  const known = (id: string) =>
    model.steps.some((step) => step.id === id) || model.inputs.some((input) => input.id === id) || model.outputs.some((output) => output.id === id)
  if (!known(from.node) || !known(to.node)) return { refused: 'unknown node' }
  if (isOutputNode(to.node)) {
    if (isInputNode(from.node)) return { refused: 'input to output' }
    return { model: { ...model, outputs: model.outputs.map((output) => (output.id === to.node ? { ...output, from } : output)) } }
  }
  if (closesCycle(model.edges, from.node, to.node)) return { refused: 'cycle' }
  const kept = model.edges.filter((edge) => !(edge.to.node === to.node && edge.to.port === to.port))
  const replaced = model.edges.find((edge) => edge.to.node === to.node && edge.to.port === to.port)
  const edge: ModelEdge = { id: edgeId(from, to), from, to, asserts: [], raw: replaced?.raw ? merged(replaced.raw, [['asserts', undefined]]) : null }
  return { model: { ...model, edges: [...kept, edge] } }
}

export function disconnect(model: ComposedModel, id: string): ComposedModel {
  return { ...model, edges: model.edges.filter((edge) => edge.id !== id) }
}

export function setAsserts(model: ComposedModel, id: string, asserts: Condition[]): ComposedModel {
  return { ...model, edges: model.edges.map((edge) => (edge.id === id ? { ...edge, asserts } : edge)) }
}

/** Puts the tool cards from the catalog on the steps that use those tool versions. */
export function attachCards(model: ComposedModel, cards: readonly ToolCard[]): ComposedModel {
  const find = (step: ModelStep) =>
    cards.find((card) => card.id === step.tool && (!step.version || card.version === step.version))
  return { ...model, steps: model.steps.map((step) => ({ ...step, card: find(step) ?? step.card })) }
}

/** The languages of the steps whose tools are known, in the order they first appear. */
export function stepLanguages(model: ComposedModel): string[] {
  return [...new Set(model.steps.map((step) => step.card?.language).filter((item): item is string => Boolean(item)))]
}

// ── Checking ─────────────────────────────────────────────────────────────────

export interface ModelCheck {
  graph: GraphCheck
  /** The check of every wire by its id, wires from workflow inputs included. */
  edges: Map<string, ConnectionCheck>
}

/** Checks the model with the tool cards on its steps; steps without a card are unknown tools. */
export function checkModel(model: ComposedModel, edam: EdamHierarchy = emptyHierarchy): ModelCheck {
  const inputEdges = model.edges.filter((edge) => isInputNode(edge.from.node))
  const stepEdges = model.edges.filter((edge) => !isInputNode(edge.from.node))
  const nodes: CheckNode[] = model.steps.map((step) => ({
    id: step.id,
    inputs: step.card?.inputs ?? [],
    outputs: step.card?.outputs ?? [],
    unknownTool: !step.card,
    given: new Map(
      inputEdges
        .filter((edge) => edge.to.node === step.id)
        .flatMap((edge) => {
          const input = model.inputs.find((entry) => entry.id === edge.from.node)
          return input ? [[edge.to.port, inputSupply(input)] as const] : []
        }),
    ),
  }))
  const graph = checkGraph(
    nodes,
    stepEdges.map((edge) => ({ ...edge, facts: edge.asserts.map((condition) => ({ condition, holds: true, evidence: 'asserted' as const })) })),
    edam,
  )
  const edges = new Map<string, ConnectionCheck>()
  stepEdges.forEach((edge, index) => edges.set(edge.id, graph.edges[index]))
  for (const edge of inputEdges) {
    const input = model.inputs.find((entry) => entry.id === edge.from.node)
    const port = model.steps.find((step) => step.id === edge.to.node)?.card?.inputs.find((entry) => entry.name === edge.to.port)
    if (!input) {
      edges.set(edge.id, { fit: 'does_not_fit', flow: 'plain', format: 'unknown', findings: [{ aspect: 'connection', fit: 'does_not_fit', reason: `there is no workflow input ${edge.from.port}` }] })
    } else if (port) edges.set(edge.id, checkConnection(inputSupply(input), port, edam))
  }
  return { graph, edges }
}
