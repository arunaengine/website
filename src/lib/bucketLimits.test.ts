import { describe, expect, it } from 'vitest'
import { draftOf, draftProblem, exampleFlow, filledShare, flowOf, limitsOf, limitsText, nextName, nextStep, sameLimits } from './bucketLimits'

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

  it('shows a small stored size so that it can be saved again', () => {
    const stored = { max_objects: 5, max_bytes: Math.round(0.001 * GIB) }
    const draft = draftOf(stored)
    expect(draft.size).toBe('0.001')
    expect(draftProblem({ ...draft, files: '6' })).toBeNull()
    expect(limitsOf({ ...draft, files: '6' }, stored)).toEqual({ ...stored, max_objects: 6 })
    expect(draftProblem(draftOf({ max_bytes: 1 }))).toBeNull()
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

  it('counts the next name up from the first S3 bucket', () => {
    expect(nextName(['lab-raw'])).toBe('lab-raw-2')
    expect(nextName(['lab-raw', 'lab-raw-2', 'lab-raw-4'])).toBe('lab-raw-3')
  })

  it('cuts a long name before the number, as Aruna does', () => {
    const long = 'a'.repeat(63)
    const cut = `${'a'.repeat(61)}-2`
    expect(nextName([long])).toBe(cut)
    expect(nextName([long, cut])).toBe(`${'a'.repeat(61)}-3`)
    for (const mark of ['.', '-']) expect(nextName([`${'a'.repeat(60)}${mark}bc`])).toBe(`${'a'.repeat(60)}-2`)
    expect(exampleFlow(long, { max_objects: 1 }).map((step) => step.name)).toEqual([long, cut, `${'a'.repeat(61)}-3`])
  })

  it('draws the open S3 bucket and the one after it', () => {
    const line = (steps: ReturnType<typeof flowOf>) => steps.map((step) => `${step.name}${step.open ? ' takes new files' : ''}: ${step.text}`)
    const two = [bucket('raw', 100), bucket('raw-2', 60, true)]
    expect(line(flowOf({ max_objects: 100 }, two))).toEqual(['raw-2 takes new files: 60\u00a0files, 0\u00a0B', 'raw-3: Opens at about 100\u00a0files'])
    expect(line(flowOf({ max_objects: 50 }, two))).toEqual(['raw-2: Full with 60\u00a0files, 0\u00a0B', 'raw-3 takes new files: Opens when you save'])
    expect(line(flowOf({ max_objects: 60 }, [bucket('raw', 10), two[1]!]))).toEqual(['raw-2: Full with 60\u00a0files, 0\u00a0B', 'raw takes new files: Has room again'])
    expect(line(flowOf(null, two))).toEqual(['raw-2 takes new files: 60\u00a0files, 0\u00a0B'])
    // An S3 bucket nobody counted promises nothing about how full it is.
    expect(flowOf({ max_objects: 50 }, [{ ...bucket('raw', 0, true), objects: null }])[0]).toMatchObject({ share: null, text: '', open: true })
    expect(flowOf(null, [])).toEqual([])
    expect(line(exampleFlow('lab-samples', { max_objects: 100 }))).toEqual(['lab-samples: Full at about 100\u00a0files', 'lab-samples-2 takes new files: Opened by Aruna', 'lab-samples-3: Opens when that one is full'])
  })
})
