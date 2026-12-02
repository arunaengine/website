import { describe, expect, it } from 'vitest'
import { encodedBytes, fieldsProblem, headerProblem, nameProblem, ruleText, settingsProblem } from './secretRules'

describe('secret rules', () => {
  it('takes the names the node takes', () => {
    expect(nameProblem('orcid-token')).toBeNull()
    expect(nameProblem('0.key_a-b')).toBeNull()
    expect(nameProblem('a'.repeat(64))).toBeNull()
    expect(nameProblem('a'.repeat(65))).not.toBeNull()
    expect(nameProblem('-lead')).not.toBeNull()
    expect(nameProblem('Upper')).not.toBeNull()
    expect(nameProblem('')).toBe('Enter a name.')
  })

  it('checks field names, counts and the fixed fields of a kind', () => {
    expect(fieldsProblem('fields', { value: 'x' })).toBeNull()
    expect(fieldsProblem('fields', {})).toBe('Add at least one field.')
    expect(fieldsProblem('fields', { 'Bad-Name': 'x' })).toContain('Field Bad-Name')
    expect(fieldsProblem('fields', { value: '' })).toBe('Every field needs a value.')
    const many = Object.fromEntries(Array.from({ length: 33 }, (_, index) => [`f${index}`, 'x']))
    expect(fieldsProblem('fields', many)).toBe('A secret holds at most 32 fields.')
    expect(fieldsProblem('basic', { username: 'u', password: 'p' })).toBeNull()
    expect(fieldsProblem('basic', { username: 'u' })).toBe('This kind needs username and password.')
    expect(fieldsProblem('bearer', { token: 't', extra: 'x' })).toBe('This kind needs token.')
  })

  it('sizes the value as the node encodes it and refuses more than 16 KiB', () => {
    expect(encodedBytes({ value: 'abc' })).toBe(1 + 1 + 5 + 1 + 3)
    expect(encodedBytes({ value: 'x'.repeat(200) })).toBe(1 + 1 + 5 + 2 + 200)
    expect(fieldsProblem('fields', { value: 'x'.repeat(16 * 1024 - 9) })).toBeNull()
    expect(fieldsProblem('fields', { value: 'x'.repeat(16 * 1024) })).toBe('The value is larger than 16 KiB.')
  })

  it('needs the header setting of header and hmac secrets and refuses framing headers', () => {
    expect(settingsProblem('header', {})).toBe('Enter the header setting.')
    expect(settingsProblem('header', { header: 'X-Api-Key' })).toBeNull()
    expect(settingsProblem('hmac', { header: 'X-Signature', prefix: 'sha256=' })).toBeNull()
    expect(settingsProblem('bearer', { header: 'X-Api-Key' })).toBe('This kind takes no header setting.')
    expect(headerProblem('Host')).toBe('This header cannot carry a secret.')
    expect(headerProblem('bad header')).toBe('Not a valid header name.')
  })

  it('names a use rule by who uses it and how', () => {
    expect(ruleText({ consumer: { plugin: { plugin_id: 'fastq-check' } }, delivery: 'inject', origins: ['https://api.example.org'] }))
      .toBe('Plugin fastq-check, added to its requests to https://api.example.org')
    expect(ruleText({ consumer: { workflow: { workflow_id: 'W1' } }, delivery: 'value', groups: ['g1', 'g2'] }))
      .toBe('Workflow W1, reads the value for 2 groups')
  })
})
