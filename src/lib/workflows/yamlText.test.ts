import { describe, expect, it } from 'vitest'
import { readYaml, writeYaml, YamlError, type Json } from './yamlText'

describe('yaml text', () => {
  it('reads a composed workflow with comments, folded and literal blocks', () => {
    const text = [
      '# Runs one step of each language.',
      'uwe_version: "1"',
      'name: polyglot',
      'description: >-',
      '  Turns a text into capital letters,',
      '  then sorts it.',
      'tools:',
      '  - ../tools',
      'inputs:',
      '  text:',
      '    type: file   # one greeting per line',
      '    format: format_2330',
      '  pattern: {type: string, default: mon}',
      'steps:',
      '  upper:',
      '    tool: upper',
      '    in:',
      '      text: text',
      '  script:',
      '    parameters:',
      '      code: |',
      '        echo "a # b"',
      '        exit 0',
      'outputs:',
      '- first',
      "- 'it''s'",
      '-',
      '  - 1',
      '  - 2.5',
      '- [true, null, ~, "x: y"]',
    ].join('\n')

    expect(readYaml(text)).toEqual({
      uwe_version: '1',
      name: 'polyglot',
      description: 'Turns a text into capital letters, then sorts it.',
      tools: ['../tools'],
      inputs: {
        text: { type: 'file', format: 'format_2330' },
        pattern: { type: 'string', default: 'mon' },
      },
      steps: {
        upper: { tool: 'upper', in: { text: 'text' } },
        script: { parameters: { code: 'echo "a # b"\nexit 0\n' } },
      },
      outputs: ['first', "it's", [1, 2.5], [true, null, null, 'x: y']],
    })
  })

  it('reads lists of mappings that start on the dash line', () => {
    const text = 'steps:\n  - id: a\n    with:\n      reads: in.fq\n  - id: b\n'
    expect(readYaml(text)).toEqual({ steps: [{ id: 'a', with: { reads: 'in.fq' } }, { id: 'b' }] })
  })

  it('writes values that read back the same', () => {
    const value: Json = {
      uwe_version: '1',
      name: 'align: reads',
      count: 3,
      ratio: 0.5,
      empty: {},
      none: [],
      flags: [true, null, 'yes', '12', '-x', 'True', '0x1f', ''],
      steps: [{ id: 'a', tool: 'fastqc', with: { reads: 'in.fq' } }, { id: 'b' }],
      nested: [[1, 2], []],
      doc: 'first line\nsecond line\n',
      kept: 'first\n\nthird',
      spaced: ' lead',
      quote: 'say "hi"\ttab',
    }
    const text = writeYaml(value)
    expect(readYaml(text)).toEqual(value)
    expect(text).toContain('- id: a\n    tool: fastqc\n')
    expect(text).toContain('doc: |\n  first line\n  second line\n')
    expect(text).toContain('name: "align: reads"\n')
  })

  it('writes and reads roots that are not mappings', () => {
    for (const value of ['first\nsecond\n', 'first\n\nthird', 'one', 42, null] as Json[]) {
      expect(readYaml(writeYaml(value))).toEqual(value)
    }
    expect(readYaml('')).toBeNull()
  })

  it('names the line of a broken document', () => {
    expect(() => readYaml('a: [1, 2')).toThrow(YamlError)
    expect(() => readYaml('a: 1\na: 2')).toThrow(/line 2: the key a is there twice/)
    expect(() => readYaml('a: &x 1\nb: *x')).toThrow(/anchors/)
    expect(() => readYaml('a:\n\t- 1')).toThrow(/tabs/)
  })

  it('keeps a __proto__ key as data', () => {
    const value = readYaml('__proto__:\n  polluted: true\n') as Record<string, unknown>
    expect(Object.keys(value)).toEqual(['__proto__'])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})
