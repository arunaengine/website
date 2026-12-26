import { describe, expect, it } from 'vitest'
import type { ApiRole } from '@/lib/api'
import {
  coveringRules,
  dataRoot,
  managedRole,
  outerRules,
  publicUrl,
  rulesInBucket,
  targetPath,
  withGrants,
  withoutGrants,
} from '@/lib/publicAccess'
import { permissionRegex } from '@/lib/permissionGlob'

const root = dataRoot('realm-1', 'g-1', 'node-1')

function role(permissions: Record<string, string>, name = 'public', isPublic = true): ApiRole {
  return { role_id: `r-${name}`, name, permissions, public: isPublic }
}

describe('public access paths', () => {
  it('shapes bucket, folder and file targets like the node does', () => {
    expect(root).toBe('/realm-1/g/g-1/data/node-1')
    expect(targetPath(root, { kind: 'bucket', bucket: 'reef', key: '' })).toBe(`${root}/reef/**`)
    expect(targetPath(root, { kind: 'folder', bucket: 'reef', key: 'raw/' })).toBe(`${root}/reef/raw/**`)
    expect(targetPath(root, { kind: 'file', bucket: 'reef', key: 'raw/reads.fastq' })).toBe(
      `${root}/reef/raw/reads.fastq`,
    )
  })

  it('finds the public rules that cover a path', () => {
    const roles = [
      role({ [`${root}/reef/raw/**`]: 'READ' }),
      role({ [`${root}/reef/**`]: 'write' }, 'admin', false),
      role({ [`${root}/reef/other.txt`]: 'read' }, 'viewers'),
    ]

    expect(coveringRules(roles, `${root}/reef/raw/reads.fastq`)).toEqual([`${root}/reef/raw/**`])
    expect(coveringRules(roles, `${root}/reef/raw/**`)).toEqual([`${root}/reef/raw/**`])
    expect(coveringRules(roles, `${root}/reef/rawer/x`)).toEqual([])
    expect(coveringRules(roles, `${root}/reef/other.txt`)).toEqual([`${root}/reef/other.txt`])
    expect(coveringRules(roles, `${root}/reef/**`)).toEqual([])
  })

  it('manages only the public role named public', () => {
    const named = role({})
    expect(managedRole([role({}, 'viewers'), named])).toBe(named)
    expect(managedRole([role({}, 'public', false)])).toBeNull()
  })

  it('merges grants and keeps every rule read', () => {
    const next = withGrants({ [`${root}/reef/a`]: 'READ', [`${root}/reef/b`]: 'write' }, [
      `${root}/reef/c/**`,
      `${root}/reef/a`,
    ])
    expect(next).toEqual({ [`${root}/reef/a`]: 'read', [`${root}/reef/c/**`]: 'read' })
  })

  it('removes a folder rule with everything below it but not a broader rule', () => {
    const rules = {
      [`${root}/reef/**`]: 'read',
      [`${root}/reef/raw/**`]: 'read',
      [`${root}/reef/raw/reads.fastq`]: 'read',
      [`${root}/reef/raw.txt`]: 'read',
    }
    expect(Object.keys(withoutGrants(rules, [`${root}/reef/raw/**`]))).toEqual([
      `${root}/reef/**`,
      `${root}/reef/raw.txt`,
    ])
    expect(Object.keys(withoutGrants(rules, [`${root}/reef/raw/reads.fastq`]))).toEqual([
      `${root}/reef/**`,
      `${root}/reef/raw/**`,
      `${root}/reef/raw.txt`,
    ])
  })

  it('lists the rules inside one bucket as targets', () => {
    const entries = rulesInBucket(
      role({
        [`${root}/reef/raw/**`]: 'read',
        [`${root}/reef/**`]: 'read',
        [`${root}/reef/notes.md`]: 'read',
        [`${root}/other/**`]: 'read',
      }),
      root,
      'reef',
    )
    expect(entries.map((entry) => entry.target)).toEqual([
      { kind: 'bucket', bucket: 'reef', key: '' },
      { kind: 'file', bucket: 'reef', key: 'notes.md' },
      { kind: 'folder', bucket: 'reef', key: 'raw/' },
    ])
    expect(rulesInBucket(null, root, 'reef')).toEqual([])
  })

  it('names the rules of other public roles and those from above the bucket', () => {
    const readers = { ...role({ [`${root}/reef/raw/**`]: 'read', [`${root}/other/**`]: 'read' }), role_id: 'r2', name: 'readers' }
    const members = { ...role({ [`${root}/reef/**`]: 'read' }), role_id: 'r3', name: 'members', public: false }
    const entries = outerRules([role({ [`${root}/reef/notes.md`]: 'read', [`${root}/**`]: 'read' }), readers, members], root, 'reef')

    expect(entries.map((entry) => [entry.role, entry.rule, entry.target.kind])).toEqual([
      ['public', `${root}/**`, 'bucket'],
      ['readers', `${root}/reef/raw/**`, 'folder'],
    ])
  })

  it('names the part of a bucket that a rule with wildcards above it opens', () => {
    const above = '/realm-1/g/g-1/data'
    const rules = [`${above}/*/reef/raw/**`, `${above}/node-1/r*/a.txt`, `${above}/*/**`, '/realm-1/**/open/**', `${above}/*/other/**`, `${above}/node-2/reef/**`, '/realm-1/g/g-1/meta/**']
    const entries = outerRules([role(Object.fromEntries(rules.map((rule) => [rule, 'read'])))], root, 'reef')

    expect(entries.map((entry) => [entry.rule, entry.target.kind, entry.target.key])).toEqual([
      [rules[0], 'folder', 'raw/'],
      [rules[1], 'file', 'a.txt'],
      [rules[2], 'bucket', ''],
      [rules[3], 'folder', '**/open/'],
    ])
  })

  it('keeps a file apart from the folder of the same name', () => {
    const permissions = withGrants(undefined, [`${root}/reef/raw`, `${root}/reef/raw/**`])
    expect(Object.keys(withoutGrants(permissions, [`${root}/reef/raw/**`]))).toEqual([`${root}/reef/raw`])
    expect(coveringRules([role({ [`${root}/reef/raw/**`]: 'read' })], `${root}/reef/raw`)).toEqual([])
  })

  it('removes a listed rule alone and keeps one inside its folder', () => {
    const permissions = withGrants(undefined, [`${root}/reef/raw/**`, `${root}/reef/raw/open.txt`])
    expect(Object.keys(withoutGrants(permissions, [`${root}/reef/raw/**`], true))).toEqual([`${root}/reef/raw/open.txt`])
  })
})

describe('names that hold wildcard signs', () => {
  const file = (key: string) => ({ kind: 'file', bucket: 'reef', key }) as const
  const folder = (key: string) => ({ kind: 'folder', bucket: 'reef', key }) as const
  const reaches = (rule: string, key: string) => permissionRegex(rule)!.test(`${root}/reef/${key}`)

  it('makes a rule that reaches the named file or folder only', () => {
    for (const [key, other] of [['report[1].pdf', 'report1.pdf'], ['a*.txt', 'a-secret.txt'], ['q?.csv', 'q1.csv'], ['{x,y}', 'x'], ['a\\b', 'ab']]) {
      const rule = targetPath(root, file(key))
      expect(reaches(rule, key), key).toBe(true)
      expect(reaches(rule, other), other).toBe(false)
    }
    const rule = targetPath(root, folder('raw [private]/'))
    expect(reaches(rule, 'raw [private]/reads.fastq')).toBe(true)
    expect(reaches(rule, 'raw p/reads.fastq')).toBe(false)
  })

  it('lists and removes such a rule under the plain name', () => {
    const targets = [file('report[1].pdf'), folder('raw [private]/')]
    const permissions = withGrants(undefined, targets.map((target) => targetPath(root, target)))
    const entries = rulesInBucket(role(permissions), root, 'reef')

    expect(entries.map((entry) => entry.target)).toEqual([targets[1], targets[0]])
    expect(coveringRules([role(permissions)], targetPath(root, file('raw [private]/reads.fastq')))).toHaveLength(1)
    expect(withoutGrants(permissions, targets.map((target) => targetPath(root, target)))).toEqual({})
  })

  it('keeps the rule of another name that reads like the plain name of the removed one', () => {
    for (const [other, removed] of [[file('a*.txt'), file('a[*].txt')], [folder('raw*/'), folder('raw[*]/')]]) {
      const permissions = withGrants(undefined, [targetPath(root, other), targetPath(root, removed)])
      expect(Object.keys(withoutGrants(permissions, [targetPath(root, removed)]))).toEqual([targetPath(root, other)])
    }
  })

  it('reads a rule with wildcards of its own as the node does and still removes it', () => {
    const permissions = { [`${root}/reef/a*.txt`]: 'read', [`${root}/reef/report[1].pdf`]: 'read', [`${root}/reef/raw*/**`]: 'read' }
    const covering = (target: Parameters<typeof targetPath>[1]) => coveringRules([role(permissions)], targetPath(root, target))

    expect(covering(file('a*.txt'))).toEqual([`${root}/reef/a*.txt`])
    expect(covering(file('a-secret.txt'))).toEqual([`${root}/reef/a*.txt`])
    expect(covering(file('report[1].pdf'))).toEqual([])
    expect(covering(folder('raw 2/'))).toEqual([`${root}/reef/raw*/**`])
    expect(covering(folder('other/'))).toEqual([])
    const named = [file('a*.txt'), folder('raw*/')].map((target) => targetPath(root, target))
    expect(Object.keys(withoutGrants(permissions, named))).toEqual([`${root}/reef/report[1].pdf`])
    const listed = rulesInBucket(role(permissions), root, 'reef').map((entry) => entry.rule)
    expect(withoutGrants(permissions, listed)).toEqual({})
  })
})

describe('public address', () => {
  it('builds path-style addresses with encoded segments', () => {
    const endpoint = 'https://s3.node-1.example/'
    expect(publicUrl(endpoint, { kind: 'bucket', bucket: 'reef', key: '' })).toBe('https://s3.node-1.example/reef/')
    expect(publicUrl(endpoint, { kind: 'folder', bucket: 'reef', key: 'raw data/' })).toBe(
      'https://s3.node-1.example/reef/raw%20data/',
    )
    expect(publicUrl(endpoint, { kind: 'file', bucket: 'reef', key: 'raw/a#1.txt' })).toBe(
      'https://s3.node-1.example/reef/raw/a%231.txt',
    )
  })
})
