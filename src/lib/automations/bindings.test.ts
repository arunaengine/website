import { describe, expect, it } from 'vitest'
import { bindingOf, bindingValue, eventKeys, inputsSchema, readValues } from './bindings'
import { buildForm } from '@/lib/workflows/schemaForm'

describe('the bindings of a step input', () => {
  it('reads each kind of value and writes it back the same', () => {
    const events = eventKeys([{ kind: 'manual' }, { kind: 'data_uploaded', bucket: 'b', prefix: '' }])
    expect(events).toContain('bucket')
    const cases: Array<[unknown, ReturnType<typeof bindingOf>]> = [
      ['{{trigger.sample}}', { source: 'ask', key: 'sample' }],
      ['{{trigger.bucket}}', { source: 'trigger', key: 'bucket' }],
      ['{{stages.align.bam}}', { source: 'stage', stage: 'align', output: 'bam' }],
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
