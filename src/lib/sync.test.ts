import { describe, expect, it } from 'vitest'
import { prefixesOverlap } from './sync'

describe('rows a sync touches', () => {
  it.each([
    ['reads.bam', 'reads.bam', true],
    ['reads.bam.bai', 'reads.bam', false],
    ['raw/a.txt', 'raw', true],
    ['raw-old/a.txt', 'raw', false],
    ['raw/', 'raw', true],
    ['raw/a.txt', 'raw/', true],
    ['a.txt', '', true],
    // A folder that holds the synced path counts, a file whose name only starts alike does not.
    ['raw/', 'raw/run-1/', true],
    ['', 'raw/', true],
    ['reads', 'reads.bam', false],
  ])('row %s of a sync of "%s": %s', (key, prefix, touched) => {
    expect(prefixesOverlap(key, prefix)).toBe(touched)
  })
})
