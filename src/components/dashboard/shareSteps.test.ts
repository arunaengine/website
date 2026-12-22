import { describe, expect, it } from 'vitest'
import { foldedShares, steppedShares } from './shareSteps'

const parts = (...values: number[]) => steppedShares(values.map((value, index) => ({ label: `bucket-${index}`, value })))
const text = (value: number) => `${value} files`

describe('the parts of a bar', () => {
  it('stay as they are while each one has a name', () => {
    expect(foldedShares(parts(5, 3, 1), 9, 'buckets', text)).toEqual(parts(5, 3, 1))
  })

  it('become two and the sum of the others when there are more', () => {
    const folded = foldedShares(parts(5, 4, 3, 2, 1), 15, 'buckets', text)
    expect(folded.map((part) => [part.label, part.value])).toEqual([['bucket-0', 5], ['bucket-1', 4], ['3 other buckets', 6]])
    expect(folded.at(-1)).toMatchObject({ tone: 'muted', text: '6 files' })
  })

  it('gives no count for what was not reported by part', () => {
    expect(foldedShares(parts(5, 4, 3), 20, 'buckets', text).at(-1)).toMatchObject({ label: 'Other buckets', value: 11 })
    expect(foldedShares(parts(5), 8, 'buckets', text).map((part) => part.label)).toEqual(['bucket-0', 'Other buckets'])
  })
})
