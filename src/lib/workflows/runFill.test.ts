import { describe, expect, it } from 'vitest'
import { launchVersion } from './runFill'

const known = (versions: string[]) => (version: string) => versions.includes(version)

describe('the version Run again opens', () => {
  it('opens the version the run used while it exists', () => {
    expect(launchVersion('', '1', '2', known(['1', '2']))).toEqual({ version: '1', runGone: false })
  })

  it('opens the newest version and says so when the run used one that is gone', () => {
    expect(launchVersion('', '1', '3', known(['2', '3']))).toEqual({ version: '3', runGone: true })
  })

  it('keeps a version named in the address over the run', () => {
    expect(launchVersion('2', '1', '2', known(['1', '2']))).toEqual({ version: '2', runGone: false })
  })

  it('opens the newest version without a run', () => {
    expect(launchVersion('', null, '2', known(['1', '2']))).toEqual({ version: '2', runGone: false })
  })
})
