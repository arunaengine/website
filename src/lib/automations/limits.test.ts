import { describe, expect, it } from 'vitest'
import { LIMIT_GROUPS, READY_SETS, durationText, limitHelp, limitProblem, limitSentences, limitValue, readySet, readySetName } from './limits'

const field = (key: string) => LIMIT_GROUPS.flatMap((group) => group.fields).find((entry) => entry.key === key)!
const effective = { max_active_firings: 4, max_concurrent_workflows: 4, per_hour: 30, per_day: 200, bytes_per_day: 10 * 1024 ** 3, max_chain_depth: 3 }

describe('limits', () => {
  it('names one of a counted limit in the singular', () => {
    expect(limitValue(field('max_active_firings'), 1)).toBe('1 run')
    expect(limitValue(field('max_active_firings'), 2)).toBe('2 runs')
    expect(limitValue(field('per_hour'), 1)).toBe('1 start')
  })

  it('finds the ready set of a set of limits', () => {
    expect(readySet({})?.key).toBe('standard')
    expect(readySetName(READY_SETS[0]!.limits)).toBe('Small')
    expect(readySetName({ per_hour: 7 })).toBe('None, each limit set on its own')
  })

  it('reads empty limits from the effective set, or says that the defaults apply', () => {
    expect(limitSentences({}, {}, effective)).toEqual({
      often: 'At most 30 starts per hour and 200 per day.',
      once: 'Up to 4 runs at once. Each run has up to 4 workflows at the same time. At most 3 workflows in a row.',
      use: 'Copies up to 10 GiB per day. No limit on CPU and memory per tool step.',
      time: 'No limit on the time of a tool step.',
    })
    const unsaved = limitSentences({ cpu_cores: 4, walltime_ms: 90 * 60_000 })
    expect(unsaved.often).toBe('The node\'s defaults apply to the starts per hour and per day.')
    expect(unsaved.once).toBe('The node\'s defaults apply to the runs at once and workflows at the same time and workflows in a row.')
    expect(unsaved.use).toBe('The node\'s default applies to the data per day. Each tool step at most 4 CPU cores. No limit on memory.')
    expect(unsaved.time).toBe('Each tool step at most 90 minutes.')
  })

  it('leaves the limits that are conditions to the conditions', () => {
    const sentences = limitSentences({ per_hour: 5, max_active_firings: 1 }, { per_hour: true, max_active_firings: true }, { ...effective, per_hour: 5, max_active_firings: 1 })
    expect(sentences.often).toBe('At most 200 starts per day. The starts per hour are a condition.')
    expect(sentences.once.startsWith('The runs at once are a condition.')).toBe(true)
  })

  it('checks a value as the node takes it and names the default', () => {
    expect(limitProblem(field('per_hour'), 1.5)).toBe('Each hour must be a whole number of at least 1.')
    expect(limitProblem(field('max_chain_depth'), 6)).toBe('In a row may be at most 5 workflows.')
    expect(limitProblem(field('bytes_per_day'), 0)).toBe('Data per day must be more than 0.')
    expect(limitProblem(field('per_day'), 20)).toBeNull()
    expect(limitHelp(field('per_hour'), effective)).toBe('Node default: 30 starts.')
    expect(limitHelp(field('cpu_cores'), effective)).toBe('Empty means no limit.')
    expect(limitHelp(field('per_hour'), null)).toBe('Empty keeps the node\'s default.')
    expect(durationText(2 * 86_400_000)).toBe('2 days')
  })
})
