import { describe, expect, it } from 'vitest'
import { appletBuild, buildTitle } from './builds'

describe('the build of an applet among the runs', () => {
  it('reads the applet from a run the node named and tagged as a build', () => {
    const run = { name: 'Isolate assembly table build', tags: { 'aruna-engine.org/staging': 'files' } }
    expect(appletBuild(run)).toBe('Isolate assembly table')
    expect(buildTitle(appletBuild(run)!)).toBe('Build of Isolate assembly table')
  })

  it('leaves a tool run alone, also one whose name ends in build', () => {
    expect(appletBuild({ name: 'Docker build', tags: {} })).toBeNull()
    expect(appletBuild({ name: 'Align reads', tags: { 'aruna-engine.org/staging': 'files' } })).toBeNull()
  })
})
