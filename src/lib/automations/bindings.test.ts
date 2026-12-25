import { describe, expect, it } from 'vitest'
import { askedInputs, askInput, bindingOf, bindingValue, eventKeys, inputsSchema, keptPins, openInputs, readValues, renameInput } from './bindings'
import { buildForm } from '@/lib/workflows/schemaForm'

describe('the bindings of a step input', () => {
  it('reads each kind of value and writes it back the same', () => {
    const events = eventKeys([{ kind: 'manual' }, { kind: 'data_uploaded', bucket: 'b', prefix: '' }])
    expect(events).toContain('bucket')
    const cases: Array<[unknown, ReturnType<typeof bindingOf>]> = [
      ['{{trigger.sample}}', { source: 'ask', key: 'sample' }],
      ['{{trigger.bucket}}', { source: 'trigger', key: 'bucket' }],
      ['{{stages.align.output.bam}}', { source: 'stage', stage: 'align', output: 'bam' }],
      ...['first_output', 'run_id', 'dataset_id', 'output.run_id'].map((output): [string, ReturnType<typeof bindingOf>] => [`{{stages.align.${output}}}`, { source: 'stage', stage: 'align', output }]),
      [4, { source: 'value', value: 4 }],
      ['plain {{trigger.sample}} text', { source: 'value', value: 'plain {{trigger.sample}} text' }],
      [undefined, { source: 'unset' }],
    ]
    for (const [value, binding] of cases) {
      expect(bindingOf(value, events)).toEqual(binding)
      expect(bindingValue(binding)).toEqual(value)
    }
    expect(bindingValue({ source: 'ask', key: 'sample name' })).toBe('{{trigger.sample_name}}')
  })

  it('reads only a JSON object as the values', () => {
    expect(readValues('')).toEqual({})
    expect(readValues('{"a": 1}')).toEqual({ a: 1 })
    expect(readValues('[1]')).toBeNull()
    expect(readValues('{')).toBeNull()
  })

  it('reads the own inputs of a workflow as a form', () => {
    const raw = {}
    const form = buildForm(inputsSchema([
      { id: 'input:reads', name: 'reads', type: 'file', list: true, pair: false, formats: [], required: true, raw },
      { id: 'input:threads', name: 'threads', type: 'integer', list: false, pair: false, formats: [], required: false, default: 4, description: 'Cores.', raw },
    ]))
    expect(form.children.map((field) => [field.name, field.kind, field.required, field.default])).toEqual([['reads', 'array', true, undefined], ['threads', 'integer', false, 4]])
  })
})

describe('the fixed files of a step', () => {
  const pins = '{"reads":"a.fq","genome":"g.fa"}'
  it('drops only the file of an input that got another value', () => {
    expect(keptPins(pins, '{}', '{"reads":"{{trigger.path}}"}')).toBe('{"genome":"g.fa"}')
    expect(keptPins(pins, '{"depth":1}', '{"depth":2}')).toBe(pins)
    expect(keptPins('{"reads":"a.fq"}', '{}', '{"reads":"b.fq"}')).toBeUndefined()
    expect(keptPins(undefined, '{}', '{"reads":"b.fq"}')).toBeUndefined()
  })

  it('follows a renamed input and keeps other text as it is', () => {
    expect(renameInput(pins, 'reads', 'fastq')).toBe('{"fastq":"a.fq","genome":"g.fa"}')
    expect(renameInput('{ "depth": 1 }', 'reads', 'fastq')).toBe('{ "depth": 1 }')
  })
})

describe('the open inputs of a run step', () => {
  // The shape of nf-core/demo: an input sample sheet, an output folder, a genome and a hidden switch.
  const schema = {
    type: 'object',
    required: ['input', 'outdir'],
    properties: {
      input: { type: 'string', format: 'file-path' },
      outdir: { type: 'string', format: 'directory-path' },
      genome: { type: 'string' },
      multiqc_title: { type: 'string' },
      help: { type: 'boolean', hidden: true },
      options: { type: 'object', properties: { depth: { type: 'integer' } } },
    },
  }

  it('lists the top-level inputs not set yet, required ones first, without the output folder', () => {
    expect(openInputs(schema, '{}').map((field) => field.name)).toEqual(['input', 'genome', 'multiqc_title'])
    expect(openInputs(schema, '{"genome":"GRCh38","input":"","multiqc_title":null}').map((field) => field.name)).toEqual(['input', 'multiqc_title'])
    expect(openInputs(schema, 'not json')).toEqual([])
  })

  it('asks one input when started and keeps the other values', () => {
    expect(JSON.parse(askInput('{"genome":"GRCh38","input":""}', 'input', 'samples')!)).toEqual({ genome: 'GRCh38', input: '{{trigger.samples}}' })
    expect(JSON.parse(askInput('', 'input', 'sample sheet')!)).toEqual({ input: '{{trigger.sample_sheet}}' })
    expect(askInput('[1]', 'input', 'input')).toBeNull()
  })
})

describe('the workflow inputs a run step asks', () => {
  it('names each input whose key a run step asks when started', () => {
    const run = (name: string, values: Record<string, unknown>) => ({ name, kind: 'run' as const, workflow_id: 'w', version: 1, values_json: JSON.stringify(values) })
    const stages = [
      run('align', { reads: '{{trigger.sample_sheet}}', genome: 'GRCh38', extra: '{{trigger.unknown}}' }),
      run('call', { bam: '{{stages.align.output.bam}}' }),
      { name: 'tell', kind: 'notify' as const, audience: 'group_members' as const, message: '{{trigger.sample_sheet}}' },
    ]
    expect(askedInputs(stages, ['sample sheet', 'other'])).toEqual([{ input: 'sample sheet', stage: 'align' }])
  })
})
