import { describe, expect, it } from 'vitest'
import { splitOptions } from './drafts'
import { draftFromEntityRule, normalizeEntity } from './serialization'
import type { ProfileEntityRule } from '@/lib/profiles/types'

function answerRule(enumOptions: string[]): ProfileEntityRule {
  return {
    id: 'dataset',
    label: 'Root dataset',
    description: '',
    type: 'http://schema.org/Dataset',
    className: 'Dataset',
    propertyRules: [{
      id: 'answer',
      label: 'Answer',
      description: '',
      kind: 'enum',
      propertyUri: 'https://example.org/answer',
      valueName: 'answer',
      obligation: 'MUST',
      enumOptions,
    }],
  }
}

describe('allowed values', () => {
  it.each([
    [['Yes, partly', 'No']],
    [['a "quoted, word"', '"quoted"', '5" pipe']],
    [[' padded ', 'LC-MS']],
  ])('keeps %j through the form', (values) => {
    const [property] = normalizeEntity(draftFromEntityRule(answerRule(values)), 0, 'demo')!.propertyRules
    expect(property.enumOptions).toEqual(values)
  })

  it('splits typed values at commas outside double quotes', () => {
    expect(splitOptions(' LC-MS,"Yes, partly" , 5" pipe, ,"open')).toEqual(['LC-MS', 'Yes, partly', '5" pipe', '"open'])
  })
})
