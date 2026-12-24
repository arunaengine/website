import { describe, expect, it } from 'vitest'
import {
  buildForm,
  conditionHolds,
  diagnosticTarget,
  diagnosticsByField,
  fieldKind,
  formFields,
  isOutputPathField,
  joinPointer,
  leafFields,
  pointerTokens,
  readFieldText,
  resolveSchema,
  setValue,
  valueAt,
  type Schema,
} from './schemaForm'

// The shape of an nf-core pipeline's nextflow_schema.json under nf-schema 2.
const NF_SCHEMA: Schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  $defs: {
    input_output_options: {
      title: 'Input/output options',
      type: 'object',
      required: ['input', 'outdir'],
      properties: {
        input: { type: 'string', format: 'file-path', schema: 'assets/schema_input.json', mimetype: 'text/csv' },
        outdir: { type: 'string', format: 'directory-path' },
        genome_dir: { type: 'string', format: 'path' },
        reads: { type: 'string', format: 'file-path-pattern' },
      },
    },
    generic_options: {
      type: 'object',
      properties: { publish_dir_mode: { type: 'string', enum: ['symlink', 'copy'], default: 'copy', hidden: true } },
    },
  },
  allOf: [{ $ref: '#/$defs/input_output_options' }, { $ref: '#/$defs/generic_options' }],
}

describe('schema resolving', () => {
  it('follows local references with escaped pointers and keeps sibling keywords', () => {
    const root: Schema = { $defs: { 'a/b': { type: 'integer', minimum: 1 }, 'c~d': { $ref: '#/$defs/a~1b' } } }
    expect(resolveSchema({ $ref: '#/$defs/c~0d', description: 'count' }, root)).toEqual({ type: 'integer', minimum: 1, description: 'count' })
    expect(resolveSchema({ $ref: '#/definitions/thing' }, { definitions: { thing: { type: 'string' } } })).toEqual({ type: 'string' })
  })

  it('narrows nullable unions and type lists', () => {
    expect(resolveSchema({ anyOf: [{ type: 'null' }, { type: 'number' }], title: 'ratio' }, {})).toEqual({ type: 'number', title: 'ratio', nullable: true })
    expect(resolveSchema({ type: ['string', 'null'] }, {})).toEqual({ type: 'string', nullable: true })
  })

  it('stops on a reference cycle instead of looping', () => {
    const root: Schema = { $defs: { a: { $ref: '#/$defs/b' }, b: { $ref: '#/$defs/a' } } }
    expect(() => resolveSchema({ $ref: '#/$defs/a' }, root)).not.toThrow()
  })
})

describe('field kinds', () => {
  it('detects nf-schema paths, patterns and sample sheets', () => {
    const fields = new Map(leafFields(buildForm(NF_SCHEMA)).map((entry) => [entry.name, entry]))
    expect(fields.get('input')?.kind).toBe('sample-sheet')
    expect(fields.get('input')?.sheetSchema).toBe('assets/schema_input.json')
    expect(fields.get('outdir')?.kind).toBe('directory')
    expect(fields.get('genome_dir')?.kind).toBe('path')
    expect(fields.get('reads')?.kind).toBe('pattern')
    expect(fields.get('input')?.required).toBe(true)
    expect(fields.get('publish_dir_mode')).toMatchObject({ kind: 'choice', hidden: true, default: 'copy' })
  })

  it('names the allOf section, its description and the help text of each field', () => {
    const schema: Schema = {
      ...NF_SCHEMA,
      $defs: {
        ...(NF_SCHEMA.$defs as Schema),
        input_output_options: {
          ...((NF_SCHEMA.$defs as Schema).input_output_options as Schema),
          description: 'Where the data comes from.',
          properties: {
            ...(((NF_SCHEMA.$defs as Schema).input_output_options as Schema).properties as Schema),
            input: { type: 'string', format: 'file-path', schema: 'assets/schema_input.json', help_text: 'One row per sample.' },
          },
        },
      },
    }
    const fields = new Map(leafFields(buildForm(schema)).map((entry) => [entry.name, entry]))
    expect(fields.get('input')).toMatchObject({ section: 'Input/output options', sectionDescription: 'Where the data comes from.', helpText: 'One row per sample.' })
    expect(fields.get('outdir')?.section).toBe('Input/output options')
    // A group without a title names no section.
    expect(fields.get('publish_dir_mode')?.section).toBeUndefined()
  })

  it('tells a top-level output folder from data to pick', () => {
    const fields = new Map(leafFields(buildForm(NF_SCHEMA)).map((entry) => [entry.name, entry]))
    expect(isOutputPathField(fields.get('outdir')!)).toBe(true)
    expect(isOutputPathField(fields.get('genome_dir')!)).toBe(false)
    const nested = buildForm({ type: 'object', properties: { group: { type: 'object', properties: { outdir: { type: 'string' } } }, out_dir: { type: 'integer' } } })
    expect(leafFields(nested).filter(isOutputPathField)).toEqual([])
  })

  it('reads uwe file formats and secondary files', () => {
    const form = buildForm({
      type: 'object',
      properties: {
        bam: { type: 'string', fileFormat: 'http://edamontology.org/format_2572', secondaryFiles: [{ pattern: '.bai' }] },
        reads: { type: 'array', items: { type: 'string', format: 'file-path', fileFormat: ['format_1930'] } },
      },
    })
    const [bam, reads] = form.children
    expect(bam).toMatchObject({ kind: 'file', fileFormats: ['http://edamontology.org/format_2572'], secondaryFiles: ['.bai'] })
    expect(reads).toMatchObject({ kind: 'array', fileFormats: ['format_1930'] })
    expect(fieldKind({ enum: [1, 2] })).toBe('choice')
    expect(fieldKind({ properties: {} })).toBe('object')
  })
})

describe('conditionals', () => {
  const schema: Schema = {
    type: 'object',
    properties: { mode: { type: 'string', enum: ['single', 'paired'] } },
    if: { properties: { mode: { const: 'paired' } }, required: ['mode'] },
    then: { properties: { mate: { type: 'string', format: 'file-path' } }, required: ['mate'] },
    else: { properties: { length: { type: 'integer' } } },
    allOf: [{ if: { properties: { trim: { const: true } }, required: ['trim'] }, then: { properties: { quality: { type: 'integer' } } } }],
  }

  it('shows the fields of the branch that the values choose', () => {
    const names = (values: unknown) => buildForm(schema, values).children.map((entry) => entry.name)
    expect(names({})).toEqual(['mode', 'length'])
    expect(names({ mode: 'paired' })).toEqual(['mode', 'mate'])
    expect(names({ mode: 'single', trim: true })).toEqual(['mode', 'quality', 'length'])
    expect(buildForm(schema, { mode: 'paired' }).children[1].required).toBe(true)
  })

  it('checks const, enum, type and required', () => {
    expect(conditionHolds({ properties: { a: { enum: [1, 2] } } }, { a: 3 })).toBe(false)
    expect(conditionHolds({ properties: { a: { type: 'boolean' } } }, { a: 'yes' })).toBe(false)
    expect(conditionHolds({ required: ['a'] }, {})).toBe(false)
    expect(conditionHolds({ not: { required: ['a'] } }, {})).toBe(true)
  })
})

describe('values and pointers', () => {
  it('escapes and reads RFC 6901 pointers', () => {
    expect(joinPointer('/a', 'b/c~d')).toBe('/a/b~1c~0d')
    expect(pointerTokens('/a/b~1c~0d')).toEqual(['a', 'b/c~d'])
    expect(pointerTokens('#/%24defs/x')).toEqual(['$defs', 'x'])
    expect(valueAt({ 'a/b': [1, { c: 2 }] }, '/a~1b/1/c')).toBe(2)
    expect(valueAt({ a: 1 }, '/missing')).toBeUndefined()
  })

  it('sets and removes values without touching the input', () => {
    const values = { sample: { reads: ['a.fq', 'b.fq'] } }
    expect(setValue(values, '/sample/reads/1', 'c.fq')).toEqual({ sample: { reads: ['a.fq', 'c.fq'] } })
    expect(setValue(values, '/sample/reads/0', undefined)).toEqual({ sample: { reads: ['b.fq'] } })
    expect(setValue({}, '/__proto__/x', 1)).toEqual(JSON.parse('{"__proto__":{"x":1}}'))
    expect(({} as Record<string, unknown>).x).toBeUndefined()
    expect(values.sample.reads).toEqual(['a.fq', 'b.fq'])
  })

  it('takes an optional group away with its last value, but never a required one or a record of a list', () => {
    const group = { type: 'object', properties: { memory: { type: 'integer' } } }
    const properties = { advanced: group, limits: group, samples: { type: 'array', items: group } }
    const values = { advanced: { memory: 8 }, limits: { memory: 8 }, samples: [{ memory: 8 }] }
    const form = buildForm({ type: 'object', required: ['limits'], properties }, values)
    expect(setValue(values, '/advanced/memory', undefined, form)).toEqual({ limits: { memory: 8 }, samples: [{ memory: 8 }] })
    expect(setValue(values, '/limits/memory', undefined, form)).toEqual({ ...values, limits: {} })
    expect(setValue(values, '/samples/0/memory', undefined, form)).toEqual({ ...values, samples: [{}] })
  })

  it('keeps a text that is no whole number for the check to refuse', () => {
    expect(readFieldText('integer', ' 12 ')).toBe(12)
    expect(readFieldText('integer', '3.5')).toBe('3.5')
    expect(readFieldText('number', '1e3')).toBe(1000)
    expect(readFieldText('any', '{"a":1}')).toEqual({ a: 1 })
    expect(readFieldText('string', '')).toBeUndefined()
  })
})

describe('diagnostics', () => {
  const form = buildForm({
    type: 'object',
    required: ['sample'],
    properties: {
      sample: { type: 'object', properties: { 'id/name': { type: 'string' }, reads: { type: 'array', items: { type: 'string' } } } },
    },
  }, { sample: { reads: ['a', 'b'] } })
  const pointers = new Set(formFields(form).map((entry) => entry.pointer))

  it('maps a diagnostic to its field, its parent or the whole form', () => {
    expect(diagnosticTarget({ message: 'x', instance_path: '/sample/reads/1' }, pointers)).toBe('/sample/reads/1')
    expect(diagnosticTarget({ message: 'x', instance_path: '/sample/reads/7' }, pointers)).toBe('/sample/reads')
    expect(diagnosticTarget({ message: 'x', instance_path: '/elsewhere' }, pointers)).toBe('')
  })

  it('maps a missing value to the field that is missing', () => {
    expect(diagnosticTarget({ message: 'x', keyword: 'required', instancePath: '/sample', params: { missingProperty: 'id/name' } }, pointers))
      .toBe('/sample/id~1name')
    expect(diagnosticTarget({ message: 'x', keyword: 'required', instance_path: '', input: 'sample.reads[1]' }, pointers)).toBe('/sample/reads/1')
    const grouped = diagnosticsByField([{ message: 'a', instance_path: '/sample/reads/0' }, { message: 'b' }], form)
    expect([...grouped.keys()]).toEqual(['/sample/reads/0', ''])
  })
})
