import { describe, expect, it } from 'vitest'
import {
  addInput,
  addOutput,
  addStep,
  attachCards,
  checkModel,
  connect,
  disconnect,
  exposePort,
  fromDocument,
  readWorkflowText,
  removeNode,
  renameInput,
  renameStep,
  setAsserts,
  stepLanguages,
  toDocument,
  unwiredPorts,
  updateStep,
  workflowText,
  blankModel,
  type ToolCard,
} from './composedModel'
import { readYaml } from './yamlText'

const POLYGLOT = `# Runs one step of each language that uwe reads.
uwe_version: "1"
name: polyglot
description: >-
  Turns a text into capital letters and sorts it.
x-owner: lab-7
tools:
  - ../tools
  - id: inline
    version: "1"
    title: Inline
inputs:
  text:
    type: file
    format: format_2330
    description: The text to work on.
    x-sample-sheet: false
  pattern:
    type: string
    default: mon
steps:
  upper:
    tool: upper
    version: 2
    in:
      text: text
    retry_hint: soon
  sort:
    tool: sort
    in:
      text:
        from: upper/upper
        asserts:
          - indexed
        note: kept
    parameters:
      reverse: true
    aruna:
      resources:
        cpus: 4
        memory_gib: 16
        future_field: 1
      execution:
        scatter: dot
        network: false
      later: true
outputs:
  report:
    from: sort/sorted
    description: The sorted text.
    format: format_2330
  plain: upper/upper
`

const card = (id: string, language: string, extra: Partial<ToolCard> = {}): ToolCard => ({
  id,
  version: '1',
  title: id,
  language,
  inputs: [{ name: 'text', kind: 'file', formats: ['format_2330'] }],
  outputs: [{ name: 'out', kind: 'file', format: { terms: ['format_2330'] } }],
  ...extra,
})

describe('composed model round trip', () => {
  it('writes back exactly what it read, unknown keys and their order included', () => {
    const document = readYaml(POLYGLOT)
    const { model, problems } = fromDocument(document)
    expect(problems).toEqual([])
    expect(toDocument(model)).toEqual(document)
    expect(JSON.stringify(toDocument(model))).toBe(JSON.stringify(document))
    // The text round trip keeps the values; only comments and layout differ.
    expect(readYaml(workflowText(model))).toEqual(document)
  })

  it('reads steps, wires, asserts and Aruna settings', () => {
    const { model } = readWorkflowText(POLYGLOT)
    expect(model.steps.map((step) => [step.id, step.tool, step.version])).toEqual([['upper', 'upper', '2'], ['sort', 'sort', '']])
    expect(model.edges.map((edge) => edge.id)).toEqual(['input:text/text->upper/text', 'upper/upper->sort/text'])
    expect(model.edges[1].asserts).toEqual(['indexed'])
    expect(model.steps[1].settings).toEqual({ cpus: 4, memoryGib: 16, scatter: 'dot', network: false })
    expect(model.inputs[0]).toMatchObject({ name: 'text', type: 'file', formats: ['format_2330'], required: true })
  })

  it('keeps unknown keys when the user edits around them', () => {
    const { model } = readWorkflowText(POLYGLOT)
    const edited = updateStep(model, 'sort', { settings: { ...model.steps[1].settings, cpus: 8, gpus: 1 } })
    const asserted = setAsserts(edited, 'upper/upper->sort/text', [{ sorted: 'name' }])
    const document = toDocument(asserted)
    const sort = (document.steps as Record<string, Record<string, unknown>>).sort
    expect(sort.aruna).toEqual({
      resources: { cpus: 8, memory_gib: 16, future_field: 1, gpus: 1 },
      execution: { scatter: 'dot', network: false },
      later: true,
    })
    expect((sort.in as Record<string, unknown>).text).toEqual({ from: 'upper/upper', asserts: [{ sorted: 'name' }], note: 'kept' })
    expect(document['x-owner']).toBe('lab-7')
  })

  it('reads, edits and drops the extra arguments of a step, and keeps a value it cannot read', () => {
    const source = 'uwe_version: "1"\nname: s\nsteps:\n  run:\n    tool: sorter\n    extra_args:\n      - "-u"\n    aruna:\n      later: true\n'
    const { model } = readWorkflowText(source)
    expect(model.steps[0].extraArgs).toEqual(['-u'])
    const steps = (next: typeof model) => toDocument(next).steps as Record<string, Record<string, unknown>>
    const edited = steps(updateStep(model, 'run', { extraArgs: ['-u', '--stable'] }))
    expect(Object.keys(edited.run)).toEqual(['tool', 'extra_args', 'aruna'])
    expect(edited.run.extra_args).toEqual(['-u', '--stable'])
    expect(steps(updateStep(model, 'run', { extraArgs: [] })).run).not.toHaveProperty('extra_args')

    const exact = updateStep(model, 'run', { extraArgs: [' -u ', '', 'two\nlines'] })
    expect(readWorkflowText(workflowText(exact)).model.steps[0].extraArgs).toEqual([' -u ', '', 'two\nlines'])
    const empty = readWorkflowText('steps:\n  run:\n    tool: sorter\n    extra_args: []\n').model
    expect(steps(updateStep(empty, 'run', { settings: { cpus: 2 } })).run.extra_args).toEqual([])

    const malformed = readWorkflowText('steps:\n  run:\n    tool: sorter\n    extra_args: "-u"\n').model
    expect(malformed.steps[0].extraArgs).toBeUndefined()
    expect(steps(malformed).run.extra_args).toBe('-u')
  })

  it('reads a type list as the engine does and leaves it as written around other changes', () => {
    const inputs = { adapters: { type: ['file', 'null'] }, label: { type: ['string', 'null'] }, note: { type: 'null' }, reads: { type: ['file', 'null'], required: true } }
    const { model } = readWorkflowText(workflowText(fromDocument({ uwe_version: '1', inputs, steps: { upper: { tool: 'upper' } } }).model))
    expect(model.inputs.map((input) => [input.type, input.required])).toEqual([['file', false], ['string', false], ['string', false], ['file', true]])
    expect(toDocument(addOutput(model, 'report')).inputs).toEqual(inputs)

    const patched = (name: string, change: Partial<(typeof model)['inputs'][number]>) =>
      (toDocument({ ...model, inputs: model.inputs.map((input) => (input.name === name ? { ...input, ...change } : input)) }).inputs as Record<string, unknown>)[name]
    // A new type has no null, so what the list said is written out.
    expect(patched('adapters', { type: 'directory' })).toEqual({ type: 'directory', required: false })
    expect(patched('adapters', { required: true })).toEqual({ type: ['file', 'null'], required: true })
  })

  it('lists what does not read as a composed workflow', () => {
    expect(readWorkflowText('uwe_version: "2"\nsteps:\n  a: {}\n').problems).toEqual([
      'uwe_version 2 is not known; this reader knows 1',
      'step a names no tool',
    ])
    expect(readWorkflowText('steps:\n  a:\n    tool: t\n    in:\n      x: missing\n').problems).toContain('step a: there is no workflow input missing')
    const broken = readWorkflowText('steps: [')
    expect(broken.syntax?.line).toBe(1)
  })
})

describe('composed model editing', () => {
  it('adds steps of several languages with unique ids', () => {
    let model = blankModel('mixed')
    model = addStep(model, card('nf-core/fastqc', 'nextflow')).model
    model = addStep(model, card('fastqc', 'cwl')).model
    model = addStep(model, card('sort', 'snakemake')).model
    expect(model.steps.map((step) => step.id)).toEqual(['fastqc', 'fastqc_2', 'sort'])
    expect(stepLanguages(model)).toEqual(['nextflow', 'cwl', 'snakemake'])
    const document = toDocument(model)
    expect(document.steps).toEqual({ fastqc: { tool: 'nf-core/fastqc', version: '1' }, fastqc_2: { tool: 'fastqc', version: '1' }, sort: { tool: 'sort', version: '1' } })
  })

  it('wires inputs, steps and outputs and refuses a cycle', () => {
    let model = addInput(blankModel(), 'reads', { list: true, formats: ['format_2330'] })
    model = addStep(model, card('a', 'cwl')).model
    model = addStep(model, card('b', 'wdl')).model
    model = addOutput(model, 'result')
    const wire = (from: [string, string], to: [string, string]) => {
      const answer = connect(model, { node: from[0], port: from[1] }, { node: to[0], port: to[1] })
      if ('model' in answer) model = answer.model
      return answer
    }
    wire(['input:reads', 'reads'], ['a', 'text'])
    wire(['a', 'out'], ['b', 'text'])
    expect(wire(['b', 'out'], ['a', 'text'])).toEqual({ refused: 'cycle' })
    expect(wire(['input:reads', 'reads'], ['output:result', 'result'])).toEqual({ refused: 'input to output' })
    wire(['b', 'out'], ['output:result', 'result'])
    const document = toDocument(model)
    expect(document.inputs).toEqual({ reads: { list: true, format: 'format_2330' } })
    expect(document.steps).toEqual({ a: { tool: 'a', version: '1', in: { text: 'reads' } }, b: { tool: 'b', version: '1', in: { text: 'a/out' } } })
    expect(document.outputs).toEqual({ result: { from: 'b/out' } })

    const check = checkModel(model)
    expect(check.edges.get('input:reads/reads->a/text')?.flow).toBe('scatter')
    expect(check.graph.nodes.get('a')?.scatter).toBe(true)
    // Per-sample outputs keep mapping downstream, once per sample.
    expect(check.edges.get('a/out->b/text')?.flow).toBe('scatter')
    expect(check.graph.nodes.get('b')?.scatter).toBe(true)
  })

  it('keeps an output that is not wired yet in the text, with its description', () => {
    const model = addOutput(blankModel(), 'report')
    const described = { ...model, outputs: model.outputs.map((output) => ({ ...output, description: 'The summary' })) }
    expect(toDocument(model).outputs).toEqual({ report: {} })
    expect(toDocument(described).outputs).toEqual({ report: { description: 'The summary' } })

    const read = readWorkflowText(workflowText(described))
    expect(read.problems).toEqual([])
    expect(read.model.outputs).toMatchObject([{ id: 'output:report', name: 'report', from: null, description: 'The summary' }])
    expect(readWorkflowText('uwe_version: "1"\nname: w\nsteps: {}\noutputs:\n  report: nowhere\n').problems).toEqual(['output report: nowhere is not <step>/<output>'])
  })

  it('replaces the wire into a port that already has one', () => {
    let model = addStep(addStep(addStep(blankModel(), card('a', 'cwl')).model, card('b', 'cwl')).model, card('c', 'cwl')).model
    for (const from of ['a', 'b']) {
      const answer = connect(model, { node: from, port: 'out' }, { node: 'c', port: 'text' })
      if ('model' in answer) model = answer.model
    }
    expect(model.edges.map((edge) => edge.id)).toEqual(['b/out->c/text'])
    expect(disconnect(model, 'b/out->c/text').edges).toEqual([])
  })

  it('renames a step everywhere and removes a node with its wires', () => {
    const { model } = readWorkflowText(POLYGLOT)
    const renamed = renameStep(model, 'upper', 'capitals')!
    expect(renamed.edges.map((edge) => edge.id)).toEqual(['input:text/text->capitals/text', 'capitals/upper->sort/text'])
    expect(renamed.outputs[1].from).toEqual({ node: 'capitals', port: 'upper' })
    expect(renameStep(model, 'upper', 'sort')).toBeNull()
    const removed = removeNode(renamed, 'capitals')
    expect(removed.edges).toEqual([])
    expect(removed.outputs[1].from).toBeNull()
  })

  it('renames an input with its wires kept and refuses a taken name', () => {
    const { model } = readWorkflowText(POLYGLOT)
    const renamed = renameInput(addInput(model, 'notes'), 'input:text', 'letters')!
    expect(renamed.inputs.map((input) => input.id)).toEqual(['input:letters', 'input:pattern', 'input:notes'])
    expect(renamed.edges.map((edge) => edge.id)).toEqual(['input:letters/letters->upper/text', 'upper/upper->sort/text'])
    expect(readWorkflowText(workflowText(renamed)).model.edges.map((edge) => edge.id)).toEqual(renamed.edges.map((edge) => edge.id))
    expect(renameInput(renamed, 'input:letters', 'notes')).toBeNull()
    expect(renameInput(renamed, 'input:letters', 'a/b')).toBeNull()
    expect(renameInput(renamed, 'input:letters', ' ')).toBeNull()
  })

  it('marks steps without a known tool and checks known ones', () => {
    const { model } = readWorkflowText(POLYGLOT)
    const known = attachCards(model, [card('upper', 'nextflow', { version: '2', outputs: [{ name: 'upper', kind: 'directory' }] }), card('sort', 'cwl')])
    const check = checkModel(known)
    expect(check.edges.get('upper/upper->sort/text')?.fit).toBe('does_not_fit')
    expect(checkModel(model).graph.nodes.get('upper')?.findings[0].reason).toBe('the tool of node upper is not known')
  })
})

describe('exposing a step input', () => {
  const tool: ToolCard = {
    id: 'lab/align',
    version: '1',
    title: 'Align',
    inputs: [
      { name: 'reads', kind: 'file', cardinality: 'pair', formats: ['format_1930'], description: 'The reads.' },
      { name: 'threads', kind: { value: 'integer' }, required: false, default: 4 },
    ],
    outputs: [{ name: 'bam', kind: 'file' }],
  }

  it('adds a matching workflow input, wires it in and names a taken name after the step', () => {
    const start = addInput(addStep(blankModel(), tool).model, 'reads', { type: 'string' })
    expect(unwiredPorts(start).map((entry) => `${entry.step}/${entry.port.name}`)).toEqual(['align/reads', 'align/threads'])
    const first = exposePort(start, 'align', 'reads')!
    expect(first.model.inputs.at(-1)).toMatchObject({ name: 'align_reads', type: 'file', pair: true, list: false, formats: ['format_1930'], required: true, description: 'The reads.' })
    expect(first.model.edges.map((edge) => edge.id)).toEqual([expect.stringContaining('align_reads')])
    const second = exposePort(first.model, 'align', 'threads')!
    expect(second.model.inputs.at(-1)).toMatchObject({ name: 'threads', type: 'integer', required: false, default: 4 })
    expect(unwiredPorts(second.model)).toEqual([])
    expect(exposePort(second.model, 'align', 'missing')).toBeNull()
  })
})
