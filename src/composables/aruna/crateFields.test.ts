import { describe, expect, it } from 'vitest'
import { textValue } from './crateFields'

describe('crateFields textValue', () => {
  it('reads @value from language-tagged JSON-LD literals', () => {
    expect(textValue({ '@value': 'Messdaten', '@language': 'de' })).toBe('Messdaten')
  })
})
