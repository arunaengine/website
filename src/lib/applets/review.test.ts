import { describe, expect, it } from 'vitest'
import { accessChange, fileCount, packageWords, reviewGroups, reviewWarnings, whoDecides } from './review'
import { NO_GRANTS } from './testing'

const reads = (path: string) => ({ ...NO_GRANTS, read: [`/r/g/g1/data/n1/${path}`] })

describe('review of a waiting applet version', () => {
  it('marks what is new, gone and the same, and leaves out groups empty on both sides', () => {
    const groups = reviewGroups({
      grants_before: { ...reads('old/**'), references: ['/r/g/g1/data/n1/ref/**'] },
      grants_after: { ...reads('new/**'), references: ['/r/g/g1/data/n1/ref/**'] },
    })
    expect(groups).toEqual([
      {
        title: 'What it may read',
        lines: [
          { mark: 'New', text: 'Reads: new/**' },
          { mark: 'Gone', text: 'Reads: old/**' },
          { mark: 'Same', text: 'Refers to: ref/**' },
        ],
      },
    ])
  })

  it('says who may open it before and after', () => {
    expect(accessChange({ access_before: 'private', access_after: 'public' })).toBe('From only its creator and approvers to anyone with the address')
    expect(accessChange({ access_before: 'public', access_after: 'public' })).toBe('Stays: anyone with the address')
  })

  it('puts the sandbox, shared site and nothing-waits warnings first', () => {
    expect(reviewWarnings({ unsandboxed: true, shared_domains: ['apps.example.org'], pending: false }).map((warning) => warning.kind)).toEqual(['unsandboxed', 'shared_domains', 'not_pending'])
    expect(reviewWarnings({ unsandboxed: false, shared_domains: [], pending: true })).toEqual([])
  })

  it('names a package outside the catalog and an unchecked license', () => {
    expect(packageWords({ name: 'left-pad', version: '1.0.0', catalogue_version: null, license: null })).toEqual({ catalog: 'Not in the catalog', license: 'Not checked', checked: false })
    expect(packageWords({ name: 'vue', version: '3.5.0', catalogue_version: '3.5.0', license: 'MIT' })).toEqual({ catalog: '3.5.0', license: 'MIT', checked: true })
  })

  it('counts every added, changed and removed file', () => {
    expect(fileCount({ files: { added: ['a'], changed: ['b', 'c'], removed: ['d'] } })).toBe(4)
  })

  it('asks a group admin only when the version asks for grants', () => {
    expect(whoDecides(reads('raw/**'), true, 'Lab')).toContain('a group admin of Lab approves it')
    expect(whoDecides(NO_GRANTS, true, 'Lab')).toBe('A member who writes the data of Lab approves or rejects it.')
    expect(whoDecides(NO_GRANTS, false, 'Lab')).toContain('once applets are on again')
    expect(whoDecides(NO_GRANTS, null, 'Lab')).toContain('once applets are on again')
  })
})
