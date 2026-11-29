import { describe, expect, it } from 'vitest'
import { allowedSteps } from './tableSteps'

const all = { writeTable: true, writeRelease: true, groupWrite: true, runs: true, executor: true }

describe('table steps', () => {
  it('offers every step the node can take for this person', () => {
    expect(allowedSteps(all)).toEqual(['ingest', 'compact', 'release', 'collect'])
  })

  it('leaves the jobs out without runs or an executor on the table node', () => {
    expect(allowedSteps({ ...all, runs: false })).toEqual(['release', 'collect'])
    expect(allowedSteps({ ...all, executor: false })).toEqual(['release', 'collect'])
    expect(allowedSteps({ ...all, groupWrite: false })).toEqual(['release', 'collect'])
  })

  it('leaves out what the session may not write', () => {
    expect(allowedSteps({ ...all, writeTable: false })).toEqual(['release'])
    expect(allowedSteps({ ...all, writeTable: false, writeRelease: false })).toEqual([])
  })
})
