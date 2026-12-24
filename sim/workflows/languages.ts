// Reads the steps of workflow code by simple patterns, as far as a check without a real parser can.
// Each reader answers the steps, the wires it can see, the parameters and honest diagnostics.
import type { SourceFile, WorkflowDiagnostic, WorkflowLanguage } from '../../src/lib/api/workflows'

export interface CodeStep {
  id: string
  line: number
  file: string
}

export interface CodeReading {
  steps: CodeStep[]
  wires: Array<{ from: string; to: string }>
  /** Parameters with their defaults, the inputs of the form. */
  params: Record<string, unknown>
  diagnostics: WorkflowDiagnostic[]
  /** A JSON Schema the files bring along, such as nextflow_schema.json. */
  schema?: Record<string, unknown>
}

type Reader = (entry: SourceFile, files: SourceFile[]) => CodeReading

const READERS: Partial<Record<WorkflowLanguage, Reader>> = {
  nextflow: readNextflow,
  snakemake: readSnakemake,
  cwl: readCwl,
  wdl: readWdl,
  galaxy: readGalaxy,
  argo: readArgo,
}

/** The reading of the entry file; a language without a reader says so in a warning. */
export function readCode(language: WorkflowLanguage, entry: SourceFile, files: SourceFile[]): CodeReading {
  const reader = READERS[language]
  if (reader) return reader(entry, files)
  return {
    steps: [],
    wires: [],
    params: {},
    diagnostics: [warning(`The simulated node cannot read ${language.toUpperCase()} documents. It keeps the files as they are and checks nothing.`, entry.path)],
  }
}

/** The language a set of files is most likely written in, as the coordinator would detect it. */
export function detectLanguage(entrypoint: string, content: string): WorkflowLanguage | null {
  const name = entrypoint.toLowerCase()
  if (name.endsWith('.uwe.yaml') || name.endsWith('.uwe.yml')) return 'uwe'
  if (name.endsWith('.nf')) return 'nextflow'
  if (name.endsWith('snakefile') || name.endsWith('.smk')) return 'snakemake'
  if (name.endsWith('.cwl')) return 'cwl'
  if (name.endsWith('.wdl')) return 'wdl'
  if (name.endsWith('.ga')) return 'galaxy'
  if (/^\s*kind:\s*(Workflow|WorkflowTemplate)\b/m.test(content)) return 'argo'
  if (/"wir_version"/.test(content)) return 'wir'
  return null
}

function error(message: string, file: string, line?: number, node?: string): WorkflowDiagnostic {
  return { severity: 'error', message, file, ...(line ? { line } : {}), ...(node ? { node } : {}) }
}

function warning(message: string, file: string, line?: number, node?: string): WorkflowDiagnostic {
  return { severity: 'warning', message, file, ...(line ? { line } : {}), ...(node ? { node } : {}) }
}

/** The line of what stands at `index`; a match may start at the empty lines before it. */
function lineOf(text: string, index: number): number {
  return text.slice(0, index + text.slice(index).search(/\S|$/)).split('\n').length
}

function literal(raw: string): unknown {
  const value = raw.trim().replace(/[;,]$/, '')
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value)
  if (value === 'true' || value === 'false') return value === 'true'
  if (value === 'null' || value === '') return null
  return value.replace(/^['"]|['"]$/g, '')
}

/** The line of a closing brace without an opening one, or of the first brace that never closes. */
function braceProblem(text: string): number | null {
  const open: number[] = []
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '{') open.push(index)
    if (text[index] === '}' && open.pop() === undefined) return lineOf(text, index)
  }
  return open.length ? lineOf(text, open[0]!) : null
}

function readNextflow(entry: SourceFile, files: SourceFile[]): CodeReading {
  const text = entry.content
  const diagnostics: WorkflowDiagnostic[] = []
  const steps: CodeStep[] = []
  for (const found of text.matchAll(/^\s*process\s+([A-Za-z_][\w]*)\s*\{/gm)) {
    steps.push({ id: found[1]!, line: lineOf(text, found.index), file: entry.path })
    const body = text.slice(found.index, text.indexOf('\n}', found.index) + 2)
    if (!/^\s*(script|shell|exec):/m.test(body) && !/"""/.test(body)) diagnostics.push(warning(`Process ${found[1]} has no script, shell or exec block.`, entry.path, lineOf(text, found.index), found[1]))
  }
  const broken = braceProblem(text)
  if (broken) diagnostics.push(error('The braces do not match from this line on.', entry.path, broken))
  if (!steps.length) diagnostics.push(error(`${entry.path} defines no process.`, entry.path))
  const wires: CodeReading['wires'] = []
  const flow = /^\s*workflow\s*\{([\s\S]*?)^\}/m.exec(text)?.[1] ?? ''
  // A channel made from a parameter carries it into the process that takes the channel.
  const channels = new Map([...flow.matchAll(/^\s*(\w+)\s*=.*\bparams\.(\w+)/gm)].map((found) => [found[1]!, found[2]!]))
  for (const call of flow.matchAll(/\b([A-Za-z_]\w*)\s*\(([^)]*)\)/g)) {
    if (!steps.some((step) => step.id === call[1])) continue
    for (const used of call[2]!.matchAll(/\b([A-Za-z_]\w*)\.out\b/g)) {
      if (steps.some((step) => step.id === used[1])) wires.push({ from: used[1]!, to: call[1]! })
    }
    for (const used of call[2]!.matchAll(/\bparams\.(\w+)/g)) wires.push({ from: `input:${used[1]}`, to: call[1]! })
    for (const used of call[2]!.matchAll(/\b(\w+)\b/g)) if (channels.has(used[1]!)) wires.push({ from: `input:${channels.get(used[1]!)}`, to: call[1]! })
  }
  const params: Record<string, unknown> = {}
  for (const found of text.matchAll(/^\s*params\.(\w+)\s*=\s*(.+)$/gm)) params[found[1]!] = literal(found[2]!)
  const schemaFile = files.find((file) => file.path.endsWith('nextflow_schema.json'))
  let schema: Record<string, unknown> | undefined
  if (schemaFile) {
    try {
      schema = JSON.parse(schemaFile.content) as Record<string, unknown>
    } catch {
      diagnostics.push(error('nextflow_schema.json is no JSON.', schemaFile.path))
    }
  }
  return { steps, wires, params, diagnostics, schema }
}

function readSnakemake(entry: SourceFile): CodeReading {
  const text = entry.content
  const diagnostics: WorkflowDiagnostic[] = []
  const steps: CodeStep[] = []
  const rules = [...text.matchAll(/^rule\s+([A-Za-z_]\w*)\s*:/gm)]
  rules.forEach((found, index) => {
    const body = text.slice(found.index, rules[index + 1]?.index ?? text.length)
    steps.push({ id: found[1]!, line: lineOf(text, found.index), file: entry.path })
    if (found[1] !== 'all' && !/^\s+(shell|run|script|wrapper|notebook):/m.test(body)) diagnostics.push(warning(`Rule ${found[1]} has no shell, run, script or wrapper.`, entry.path, lineOf(text, found.index), found[1]))
  })
  if (!steps.length) diagnostics.push(error(`${entry.path} defines no rule.`, entry.path))
  if (/^\t/m.test(text) && /^ {4}/m.test(text)) diagnostics.push(error('The file mixes tabs and spaces for indentation.', entry.path, lineOf(text, text.search(/^\t/m))))
  const wires: CodeReading['wires'] = []
  rules.forEach((found, index) => {
    const body = text.slice(found.index, rules[index + 1]?.index ?? text.length)
    for (const used of body.matchAll(/rules\.(\w+)\.output/g)) wires.push({ from: used[1]!, to: found[1]! })
  })
  const params: Record<string, unknown> = {}
  for (const found of text.matchAll(/config\[["'](\w+)["']\]/g)) params[found[1]!] = null
  return { steps: steps.filter((step) => step.id !== 'all'), wires, params, diagnostics }
}

function readCwl(entry: SourceFile): CodeReading {
  const text = entry.content
  const diagnostics: WorkflowDiagnostic[] = []
  if (!/^cwlVersion:/m.test(text)) diagnostics.push(error('The document names no cwlVersion.', entry.path, 1))
  const kind = /^class:\s*(\w+)/m.exec(text)?.[1]
  if (kind !== 'Workflow' && kind !== 'CommandLineTool' && kind !== 'ExpressionTool') diagnostics.push(error(`The class ${kind ?? '(none)'} is not a CWL process.`, entry.path))
  const steps: CodeStep[] = []
  const wires: CodeReading['wires'] = []
  if (kind === 'CommandLineTool') steps.push({ id: entry.path.replace(/\.cwl$/, '').split('/').pop()!, line: 1, file: entry.path })
  const block = /^steps:\n((?:[ \t]+.*\n?|\n)*)/m.exec(text)
  if (block) {
    const start = lineOf(text, block.index)
    block[1]!.split('\n').forEach((line, index) => {
      const step = /^ {2}([A-Za-z_][\w-]*):\s*$/.exec(line)
      if (step) steps.push({ id: step[1]!, line: start + index + 1, file: entry.path })
      const source = /^\s+\w+:\s*([A-Za-z_][\w-]*)\/\w+\s*$/.exec(line) ?? /source:\s*([A-Za-z_][\w-]*)\/\w+/.exec(line)
      const last = steps[steps.length - 1]
      if (source && last && source[1] !== last.id) wires.push({ from: source[1]!, to: last.id })
    })
  }
  if (kind === 'Workflow' && !steps.length) diagnostics.push(error('The workflow has no steps.', entry.path))
  return { steps, wires, params: blockParams(text, 'inputs'), diagnostics }
}

function blockParams(text: string, key: string): Record<string, unknown> {
  const params: Record<string, unknown> = {}
  const block = new RegExp(`^${key}:\\n((?:[ \\t]+.*\\n?)*)`, 'm').exec(text)
  let current: string | null = null
  for (const line of block?.[1]?.split('\n') ?? []) {
    const found = /^ {2}([A-Za-z_]\w*):/.exec(line)
    if (found) params[(current = found[1]!)] = null
    const fallback = /^ {4}default:\s*(.+)$/.exec(line)
    if (fallback && current) params[current] = literal(fallback[1]!)
  }
  return params
}

function readWdl(entry: SourceFile): CodeReading {
  const text = entry.content
  const diagnostics: WorkflowDiagnostic[] = []
  if (!/^version\s+\S+/m.test(text)) diagnostics.push(warning('The document names no version; it reads as WDL draft-2.', entry.path, 1))
  const tasks = [...text.matchAll(/^\s*task\s+(\w+)\s*\{/gm)]
  const steps: CodeStep[] = []
  const wires: CodeReading['wires'] = []
  for (const call of text.matchAll(/^\s*call\s+(\w+)(?:\s+as\s+(\w+))?([^\n]*\{[\s\S]*?\})?/gm)) {
    const id = call[2] ?? call[1]!
    steps.push({ id, line: lineOf(text, call.index), file: entry.path })
    for (const used of (call[3] ?? '').matchAll(/\b(\w+)\.\w+/g)) wires.push({ from: used[1]!, to: id })
  }
  if (!steps.length) tasks.forEach((task) => steps.push({ id: task[1]!, line: lineOf(text, task.index), file: entry.path }))
  if (!tasks.length && !steps.length) diagnostics.push(error(`${entry.path} defines no task.`, entry.path))
  const broken = braceProblem(text)
  if (broken) diagnostics.push(error('The braces do not match from this line on.', entry.path, broken))
  const params: Record<string, unknown> = {}
  const input = /workflow\s+\w+\s*\{[\s\S]*?input\s*\{([\s\S]*?)\}/.exec(text)?.[1] ?? ''
  for (const found of input.matchAll(/^\s*\w+\??\s+(\w+)(?:\s*=\s*(.+))?$/gm)) params[found[1]!] = found[2] ? literal(found[2]) : null
  return { steps, wires: wires.filter((wire) => steps.some((step) => step.id === wire.from)), params, diagnostics }
}

function readGalaxy(entry: SourceFile): CodeReading {
  let document: { steps?: Record<string, { label?: string; name?: string; type?: string; input_connections?: Record<string, { id: number } | Array<{ id: number }>> }> }
  try {
    document = JSON.parse(entry.content)
  } catch (problem) {
    return { steps: [], wires: [], params: {}, diagnostics: [error(`The workflow is no JSON: ${problem instanceof Error ? problem.message : 'unknown reason'}.`, entry.path)] }
  }
  const entries = Object.entries(document.steps ?? {})
  const label = (key: string) => {
    const step = document.steps![key]!
    return (step.label || step.name || `step_${key}`).replace(/\s+/g, '_').toLowerCase()
  }
  const params: Record<string, unknown> = {}
  const steps = entries.filter(([key, step]) => {
    if (step.type === 'data_input' || step.type === 'parameter_input') params[label(key)] = null
    return step.type !== 'data_input' && step.type !== 'parameter_input'
  }).map(([key]) => ({ id: label(key), line: 0, file: entry.path }))
  const wires = entries.flatMap(([key, step]) => Object.values(step.input_connections ?? {}).flat()
    .filter((from) => document.steps?.[String(from.id)] && steps.some((entry) => entry.id === label(String(from.id))))
    .map((from) => ({ from: label(String(from.id)), to: label(key) })))
  const diagnostics = steps.length ? [] : [error('The workflow has no tool steps.', entry.path)]
  return { steps: steps.map((step) => ({ ...step, line: 0 })), wires, params, diagnostics }
}

function readArgo(entry: SourceFile): CodeReading {
  const text = entry.content
  const diagnostics: WorkflowDiagnostic[] = []
  if (!/^kind:\s*(Workflow|WorkflowTemplate)\s*$/m.test(text)) diagnostics.push(error('The document is no Argo Workflow or WorkflowTemplate.', entry.path, 1))
  const steps: CodeStep[] = []
  const wires: CodeReading['wires'] = []
  const tasks = /^\s+tasks:\n((?:\s+.*\n?)*)/m.exec(text)
  let current: string | null = null
  for (const line of tasks?.[1]?.split('\n') ?? []) {
    const name = /^\s+- name:\s*([\w-]+)/.exec(line)
    if (name) {
      current = name[1]!
      steps.push({ id: current, line: lineOf(text, text.indexOf(line)), file: entry.path })
    }
    const needs = /dependencies:\s*\[([^\]]*)\]/.exec(line)
    if (needs && current) for (const from of needs[1]!.split(',').map((item) => item.trim()).filter(Boolean)) wires.push({ from, to: current })
  }
  if (!steps.length) for (const found of text.matchAll(/^\s+- name:\s*([\w-]+)\n\s+container:/gm)) steps.push({ id: found[1]!, line: lineOf(text, found.index), file: entry.path })
  if (!steps.length) diagnostics.push(error('The workflow has no tasks or container templates.', entry.path))
  const params: Record<string, unknown> = {}
  for (const found of text.matchAll(/^\s+- name:\s*(\w+)\n\s+value:\s*(.+)$/gm)) params[found[1]!] = literal(found[2]!)
  return { steps, wires, params, diagnostics }
}
