import { describe, expect, it } from 'vitest'
import { profileBlockers } from './blockers'

const READY = {
  errors: [] as string[],
  basics: [] as string[],
  duplicateName: '',
  isPublic: false,
  hasEndpoint: true,
  publishing: false,
}

describe('profile creation blockers', () => {
  it('lists nothing for a ready group profile', () => {
    expect(profileBlockers(READY)).toEqual([])
    expect(profileBlockers({ ...READY, isPublic: true })).toEqual([])
  })

  it('offers the next step for every blocker that has one', () => {
    const blockers = profileBlockers({
      ...READY,
      errors: ['Name required', 'A rule has no name'],
      basics: ['Name required'],
      duplicateName: 'Profile name already used',
      isPublic: true,
      hasEndpoint: false,
    })

    expect(blockers.map((blocker) => blocker.action?.label))
      .toEqual(['Go to Basics', 'Go to Rules', 'Change the name', 'Save it as a group profile instead'])
    expect(blockers.map((blocker) => blocker.action?.step)).toEqual([1, 2, 1, 1])
  })

  it('names the in-flight create as its own reason', () => {
    expect(profileBlockers({ ...READY, publishing: true }).map((blocker) => blocker.message))
      .toEqual(['The profile is being created.'])
  })
})
