// Words and checks for the limits of a bucket's S3 buckets: what a person types, what the node
// stores and which S3 bucket is full. The limits are soft, so every text says "about".
import type { BucketLimits, OverflowBucket } from '@/lib/api'
import { formatBinary, formatBytes, formatNumber } from '@/lib/utils'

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
  const share = (bytes ?? 0) / unit
  return {
    files: limits?.max_objects ? String(limits.max_objects) : '',
    size: bytes === null ? '' : String(Number(share.toFixed(2)) || Number(share.toPrecision(2))),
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

/** One S3 bucket in the picture of what happens at a limit. */
export interface FlowStep {
  name: string
  /** How full it is, from 0 to 1; null when unknown or without a limit. */
  share: number | null
  text: string
  /** New files go here. */
  open: boolean
  /** Does not exist yet. */
  later: boolean
}

/** Aruna cuts a long name before the number, so that the whole stays within 63 characters. */
function numberedName(base: string, number: number): string {
  const suffix = `-${number}`
  return `${base.slice(0, 63 - suffix.length).replace(/[.-]+$/, '')}${suffix}`
}

/** The name Aruna gives the next S3 bucket: the first one's name with the next free number. */
export function nextName(names: readonly string[]): string {
  let number = 2
  while (names.includes(numberedName(names[0], number))) number++
  return numberedName(names[0], number)
}

/** The picture for a bucket still to be created, with the S3 bucket name it would get. */
export function exampleFlow(name: string, limits: BucketLimits | null): FlowStep[] {
  if (!limits) return [{ name, share: null, text: 'Takes all files', open: true, later: false }]
  return [
    { name, share: 1, text: `Full at about ${limitsText(limits)}`, open: false, later: false },
    { name: numberedName(name, 2), share: 0.4, text: 'Opened by Aruna', open: true, later: false },
    { name: numberedName(name, 3), share: 0, text: 'Opens when that one is full', open: false, later: true },
  ]
}

/** The picture for a bucket as it is, with the limits a person typed: the open S3 bucket and the next. */
export function flowOf(limits: BucketLimits | null, buckets: readonly OverflowBucket[]): FlowStep[] {
  const open = buckets.find((entry) => entry.open)
  if (!open) return []
  const held = open.objects == null || open.bytes == null ? null : `${filesText(open.objects)}, ${formatBinary(open.bytes)}`
  const step = { name: open.bucket, share: filledShare(limits, open), later: false }
  if (!limits) return [{ ...step, text: held ?? '', open: true }]
  const next = nextStep(limits, buckets)
  const name = nextName(buckets.map((entry) => entry.bucket))
  if (next?.kind === 'new') return [{ ...step, text: `Full with ${held}`, open: false }, { name, share: 0, text: 'Opens when you save', open: true, later: true }]
  if (next?.kind === 'older') {
    const older = buckets.find((entry) => entry.bucket === next.bucket)!
    return [{ ...step, text: `Full with ${held}`, open: false }, { name: older.bucket, share: filledShare(limits, older), text: 'Has room again', open: true, later: false }]
  }
  return [{ ...step, text: held ?? '', open: true }, { name, share: 0, text: `Opens at about ${limitsText(limits)}`, open: false, later: true }]
}
