import { describe, expect, it } from 'vitest'
import { draftOf, draftProblem, filledShare, limitsOf, limitsText, nextStep, sameLimits } from './bucketLimits'

const GIB = 1024 ** 3
const bucket = (name: string, objects: number, open = false, bytes = 0) => ({ import_id: name, backend_id: 's', bucket: name, objects, bytes, open })

describe('limits of S3 buckets', () => {
  it('says both limits in the units people read', () => {
    expect(limitsText({ max_objects: 100_000, max_bytes: 5 * 1024 * GIB })).toBe('100,000\u00a0files or 5\u00a0TiB')
    expect(limitsText({ max_objects: 1 })).toBe('1\u00a0file')
  })

  it('keeps the exact bytes of a size nobody touched', () => {
    const stored = { max_bytes: 5_000_000_000_000 }
    const draft = draftOf(stored)
    expect(draft).toEqual({ files: '', size: '4.55', unit: String(1024 * GIB) })
    expect(limitsOf(draft, stored)).toEqual(stored)
    expect(limitsOf({ ...draft, size: '4.5' }, stored)).toEqual({ max_bytes: 4.5 * 1024 * GIB })
    expect(sameLimits(limitsOf({ ...draft, files: '7' }, stored), stored)).toBe(false)
  })

  it('takes one limit, both or none, and refuses what the node refuses', () => {
    const draft = { files: '', size: '', unit: String(GIB) }
    expect([draftProblem(draft), limitsOf(draft)]).toEqual([null, null])
    expect(limitsOf({ ...draft, files: '20' })).toEqual({ max_objects: 20 })
    for (const files of ['0', '-1', '1.5', 'many']) expect(draftProblem({ ...draft, files })).toContain('whole number')
    for (const size of ['0', '-2', 'big', '1e30']) expect(draftProblem({ ...draft, size })).toContain('size')
  })

  it('fills by the limit that is closest', () => {
    expect(filledShare({ max_objects: 100, max_bytes: 10 }, { objects: 20, bytes: 5 })).toBe(0.5)
    expect(filledShare({ max_objects: 100 }, { objects: 300, bytes: 5 })).toBe(1)
    expect(filledShare({ max_objects: 100 }, {})).toBeNull()
    expect(filledShare(null, { objects: 1, bytes: 1 })).toBeNull()
  })

  it('knows where new files go after saving, as the node decides it', () => {
    const buckets = [bucket('a', 80), bucket('b', 95), bucket('c', 60, true)]
    expect(nextStep({ max_objects: 100 }, buckets)).toEqual({ kind: 'same', bucket: 'c' })
    expect(nextStep({ max_objects: 60 }, buckets)).toEqual({ kind: 'new' })
    expect(nextStep({ max_objects: 60 }, [bucket('a', 54), buckets[2]!])).toEqual({ kind: 'older', bucket: 'a' })
    expect(nextStep({ max_objects: 60 }, [bucket('a', 55), buckets[2]!])).toEqual({ kind: 'new' })
    expect(nextStep({ max_objects: 60 }, [{ ...bucket('a', 0, true), objects: null }])).toBeNull()
  })
})
