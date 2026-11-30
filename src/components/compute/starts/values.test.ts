import { describe, expect, it } from 'vitest'
import type { AutomationRun } from '@/lib/api/automations'
import { givenValues, valueField, valueInput, type Schemas } from './values'

const spec = {
  triggers: [{ kind: 'manual' as const }],
  stages: [
    { name: 'count', kind: 'run' as const, workflow_id: 'W1', version: 1, values_json: '{"genome_index":"{{trigger.index}}","sample":"{{trigger.sample}}","message":"{{trigger.note}}"}' },
  ],
}
const schemas: Schemas = new Map([['W1@1', { properties: { sample: { title: 'Sample name', description: 'One per run.', type: 'string' }, message: { title: 'message' } } }]])
const run = (values: Record<string, unknown>, kind = 'manual') => ({ trigger_event: kind === 'manual' ? { kind, actor: 'u', values } : { kind: 'schedule', at: '' } }) as unknown as AutomationRun

describe('the values of a start by hand', () => {
  it('titles a value by its input, and reads the input name plainly without a title of its own', () => {
    const field = (key: string, input: string) => ({ key, input, stage: 'count', workflowId: 'W1', version: 1 })
    expect(valueInput(field('sample', 'sample'), schemas)).toEqual({ title: 'Sample name', hint: 'One per run.', type: 'string' })
    expect(valueInput(field('index', 'genome_index'), schemas).title).toBe('Genome index')
    expect(valueInput(field('note', 'message'), schemas).title).toBe('Message')
    expect(valueInput(field('note', 'message'), new Map()).title).toBe('Message')
  })

  it('finds an input of an nf-core schema through its $defs sections and a nullable union', () => {
    const nfcore: Schemas = new Map([['W1@1', {
      type: 'object',
      $defs: { io: { title: 'Input/output options', type: 'object', properties: { genome_index: { title: 'Index', description: 'The index folder.', type: 'string', format: 'directory-path' }, threads: { anyOf: [{ type: 'integer' }, { type: 'null' }], default: 2 } } } },
      allOf: [{ $ref: '#/$defs/io' }],
    }]])
    const field = (key: string, input: string) => ({ key, input, stage: 'count', workflowId: 'W1', version: 1 })
    expect(valueInput(field('index', 'genome_index'), nfcore)).toEqual({ title: 'Index', hint: 'The index folder.', type: 'string' })
    expect(valueField(field('index', 'genome_index'), nfcore)?.kind).toBe('directory')
    expect(valueField(field('threads', 'threads'), nfcore)).toMatchObject({ kind: 'integer', default: 2 })
    expect(valueField(field('other', 'missing'), nfcore)).toBeNull()
  })

  it('lists what a start was given in the order of its steps, without empty values', () => {
    const given = givenValues(run({ extra_key: 7, note: '', sample: 'S1', index: 'refs/GRCh38' }), spec, schemas)
    expect(given).toEqual([
      { key: 'index', label: 'Genome index', value: 'refs/GRCh38' },
      { key: 'sample', label: 'Sample name', value: 'S1' },
      { key: 'extra_key', label: 'Extra key', value: '7' },
    ])
  })

  it('lists nothing for a start that no person made', () => {
    expect(givenValues(run({}, 'schedule'), spec, schemas)).toEqual([])
    expect(givenValues(run({ sample: 'S1' }), null, schemas)).toEqual([{ key: 'sample', label: 'Sample', value: 'S1' }])
  })
})
