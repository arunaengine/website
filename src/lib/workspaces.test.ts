import { describe, expect, it } from 'vitest'
import { isFolderBucket, isHiddenBucket, pickDefaultBucket } from './workspaces'

describe('isFolderBucket', () => {
  it('matches the internal folder bucket name', () => {
    expect(isFolderBucket('folder-01m5rs8b3hngjtjva82x7vv8ng')).toBe(true)
  })

  it('rejects near misses', () => {
    expect(isFolderBucket('folder-test')).toBe(false)
    expect(isFolderBucket('folder-01M5RS8B3HNGJTJVA82X7VV8NG')).toBe(false)
    expect(isFolderBucket('folder-01m5rs8b3hngjtjva82x7vv8n')).toBe(false)
    expect(isFolderBucket('folder-01m5rs8b3hngjtjva82x7vv8ngg')).toBe(false)
    expect(isFolderBucket('my-folder-01m5rs8b3hngjtjva82x7vv8ng')).toBe(false)
    expect(isFolderBucket('folder-01m5rs8b3hngjtjva82x7vvlng')).toBe(false)
  })

  it('keeps names that would overflow a ULID visible', () => {
    expect(isFolderBucket('folder-7zzzzzzzzzzzzzzzzzzzzzzzzz')).toBe(true)
    expect(isFolderBucket('folder-8zzzzzzzzzzzzzzzzzzzzzzzzz')).toBe(false)
    expect(isFolderBucket('folder-zzzzzzzzzzzzzzzzzzzzzzzzzz')).toBe(false)
    expect(isHiddenBucket('folder-zzzzzzzzzzzzzzzzzzzzzzzzzz')).toBe(false)
  })
})

describe('isHiddenBucket', () => {
  it('hides the run area a node keeps for a group, not a bucket of a similar name', () => {
    expect(isHiddenBucket('runs-01majr1jhc3c2rjv955v0h4000-8464ec856e13')).toBe(true)
    expect(isHiddenBucket('runs-3')).toBe(false)
    expect(isHiddenBucket('runs-2026-results')).toBe(false)
  })

  it('hides workspace and folder buckets only', () => {
    expect(isHiddenBucket('ws-abc')).toBe(true)
    expect(isHiddenBucket('folder-01m5rs8b3hngjtjva82x7vv8ng')).toBe(true)
    expect(isHiddenBucket('test')).toBe(false)
  })
})

describe('pickDefaultBucket', () => {
  it('skips the internal applets and datasets buckets', () => {
    expect(pickDefaultBucket(['applets-g1', 'datasets-g1', 'results'])).toBe('results')
  })

  it('falls back to an internal bucket only when nothing else exists', () => {
    expect(pickDefaultBucket(['datasets-g1', 'applets-g1'])).toBe('datasets-g1')
    expect(pickDefaultBucket([])).toBe('')
  })
})
