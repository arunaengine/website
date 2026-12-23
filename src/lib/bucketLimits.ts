// Words and checks for the limits of a bucket's S3 buckets: what a person types, what the node
// stores and which S3 bucket is full. The limits are soft, so every text says "about".
import type { BucketLimits, OverflowBucket } from '@/lib/api'
import { formatBytes, formatNumber } from '@/lib/utils'

const GIB = 1024 ** 3
const TIB = 1024 * GIB
export const SIZE_UNITS = [{ value: String(GIB), label: 'GiB' }, { value: String(TIB), label: 'TiB' }]

/** The two fields of a form; empty sets no such limit. */
export interface LimitDraft {
  files: string
  size: string
  /** Bytes of one unit. */
  unit: string
}

export function draftOf(limits: BucketLimits | null | undefined): LimitDraft {
  const bytes = limits?.max_bytes ?? null
  const unit = bytes !== null && bytes < TIB ? GIB : TIB
  return {
    files: limits?.max_objects ? String(limits.max_objects) : '',
    size: bytes === null ? '' : String(Number((bytes / unit).toFixed(2))),
    unit: String(unit),
  }
}

const typed = (value: string | number) => String(value).trim()

/** Why the fields cannot be saved, or null; both empty is no limit at all. */
export function draftProblem(draft: LimitDraft): string | null {
  const files = typed(draft.files)
  const size = typed(draft.size)
  if (files && !(Number.isSafeInteger(Number(files)) && Number(files) > 0)) return 'Enter a whole number of files above 0.'
  if (size && !(Number(size) > 0 && Number.isSafeInteger(Math.round(Number(size) * Number(draft.unit))) && Math.round(Number(size) * Number(draft.unit)) > 0)) return 'Enter a size above 0.'
  return null
}

/** The limits of valid fields; an untouched size keeps the stored bytes, which the field rounds. */
export function limitsOf(draft: LimitDraft, stored?: BucketLimits | null): BucketLimits | null {
  const files = typed(draft.files)
  const size = typed(draft.size)
  const before = draftOf(stored)
  const kept = stored?.max_bytes && size === before.size && draft.unit === before.unit
  const limits: BucketLimits = {
    ...(files ? { max_objects: Number(files) } : {}),
    ...(size ? { max_bytes: kept ? stored.max_bytes! : Math.round(Number(size) * Number(draft.unit)) } : {}),
  }
  return Object.keys(limits).length ? limits : null
}

export function sameLimits(left: BucketLimits | null | undefined, right: BucketLimits | null | undefined): boolean {
  return (left?.max_objects ?? null) === (right?.max_objects ?? null) && (left?.max_bytes ?? null) === (right?.max_bytes ?? null)
}

export const filesText = (count: number) => `${formatNumber(count)}\u00a0${count === 1 ? 'file' : 'files'}`

/** "100,000 files or 5 TiB". */
export function limitsText(limits: BucketLimits): string {
  return [limits.max_objects ? filesText(limits.max_objects) : null, limits.max_bytes ? formatBytes(limits.max_bytes, 2) : null].filter(Boolean).join(' or ')
}

type Held = Pick<OverflowBucket, 'objects' | 'bytes'>

function pairs(limits: BucketLimits, held: Held): Array<[number, number]> {
  return ([[limits.max_objects, held.objects], [limits.max_bytes, held.bytes]] as const).flatMap(([limit, count]) => (limit && count != null ? [[limit, count] as [number, number]] : []))
}

/** How full an S3 bucket is, from 0 to 1, by the limit it is closest to; null when not counted. */
export function filledShare(limits: BucketLimits | null | undefined, held: Held): number | null {
  const shares = limits ? pairs(limits, held).map(([limit, count]) => count / limit) : []
  return shares.length ? Math.min(1, Math.max(...shares)) : null
}

/** Where new files go once these limits are saved: the same S3 bucket, an older one or a new one. */
export function nextStep(limits: BucketLimits, buckets: readonly OverflowBucket[]): { kind: 'same' | 'older' | 'new'; bucket?: string } | null {
  const open = buckets.find((entry) => entry.open)
  if (!open || open.objects == null || open.bytes == null) return null
  if (!pairs(limits, open).some(([limit, count]) => count >= limit)) return { kind: 'same', bucket: open.bucket }
  // An S3 bucket takes new files again with a tenth of every limit free.
  const older = buckets.find((entry) => !entry.open && entry.objects != null && entry.bytes != null && pairs(limits, entry).every(([limit, count]) => limit - count >= Math.ceil(limit / 10)))
  return older ? { kind: 'older', bucket: older.bucket } : { kind: 'new' }
}
