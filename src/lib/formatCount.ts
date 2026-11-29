import { formatNumber } from '@/lib/utils'

// Counts of objects, files, buckets, datasets, runs and jobs: the full number with thousands
// separators ("3,612,345"), never a compact suffix, so one count reads the same everywhere.
// A count read exactly as text or as a bigint, such as a 64-bit row count, keeps every digit.
export function formatCount(n: number | bigint | string): string {
  if (typeof n === 'string') {
    if (!/^-?\d+$/.test(n)) return '0'
    n = BigInt(n)
  }
  if (typeof n === 'bigint') return n <= 0n ? '0' : new Intl.NumberFormat('en-US').format(n)
  if (!Number.isFinite(n) || n <= 0) return '0'
  return formatNumber(n)
}
