import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** The facts of a gray second line, set apart by a gap instead of commas. */
export const spaced = (parts: ReadonlyArray<string | null | undefined | false>): string => parts.filter(Boolean).join('\u2003')

// Figures and units join with a no-break space so "39 TB" never wraps between them.
export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0\u00a0B'
  const k = 1024
  const sizes = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1)
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(decimals))}\u00a0${sizes[i]}`
}

// "3.5 GiB": binary units, the number kept on one line with its unit; empty for no size.
export function formatBinary(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  const units = ['KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(1)} ${units[unit]}`
}

// A resource the node takes in decimal GB, read in binary units ("2 GiB").
export function formatResourceGb(gb: number): string {
  return formatBytes(gb * 1e9)
}

// People type sizes in GiB; the TES resources take decimal GB.
export const gibToGb = (gib: number) => (gib * 1024 ** 3) / 1e9
export const gbToGib = (gb: number) => Number(((gb * 1e9) / 1024 ** 3).toFixed(9))

export function formatNumber(n: number): string {
  return new Intl.NumberFormat('en-US').format(n)
}

// A span in the words people say, "5 min" or "3 months"; the number never splits from its unit.
function spanWords(sec: number): string {
  const amount = (value: number, unit: string) => `${value}\u00a0${unit}${value === 1 ? '' : 's'}`
  const min = Math.round(sec / 60)
  if (sec < 60) return amount(sec, 'second')
  if (min < 60) return `${min}\u00a0min`
  const hours = Math.round(min / 60)
  if (hours < 24) return amount(hours, 'hour')
  const days = Math.round(hours / 24)
  if (days < 30) return amount(days, 'day')
  const months = Math.round(days / 30)
  return months < 12 ? amount(months, 'month') : amount(Math.round(months / 12), 'year')
}

// Past timestamps read "5 min ago", future ones "in 5 min" (e.g. expiry columns).
export function relativeTime(iso: string): string {
  const sec = Math.round((Date.now() - new Date(iso).getTime()) / 1000)
  if (sec < 0) return `in ${spanWords(-sec)}`
  return sec < 45 ? 'just now' : `${spanWords(sec)} ago`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function dateParts(at: string | number | Date, utc: boolean) {
  const date = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(date.getTime())) return null
  return utc
    ? { day: date.getUTCDate(), month: date.getUTCMonth(), year: date.getUTCFullYear(), hour: date.getUTCHours(), minute: date.getUTCMinutes() }
    : { day: date.getDate(), month: date.getMonth(), year: date.getFullYear(), hour: date.getHours(), minute: date.getMinutes() }
}

// The portal's one date format, "29 Oct 2026"; empty for an unreadable value.
export function formatDate(at: string | number | Date, utc = false): string {
  const date = dateParts(at, utc)
  return date ? `${date.day} ${MONTHS[date.month]} ${date.year}` : ''
}

// "13:38": 24 hours, no seconds.
export function formatClock(at: string | number | Date, utc = false): string {
  const date = dateParts(at, utc)
  if (!date) return ''
  return `${String(date.hour).padStart(2, '0')}:${String(date.minute).padStart(2, '0')}`
}

// "29 Oct 2026, 13:38"; empty for an unreadable value.
export function formatDateTime(at: string | number | Date, utc = false): string {
  const date = formatDate(at, utc)
  return date && `${date}, ${formatClock(at, utc)}`
}

// Compact elapsed-time label ("42s", "3m 10s", "2h 05m", "28\u00a0d 0\u00a0h") for run durations.
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ''
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, '0')}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

/** A URL cut after each slash, question mark and ampersand, the places a long line may break. */
export function urlSegments(url: string): string[] {
  return url.split(/(?<=[/?&])/)
}

export function truncateMiddle(s: string, head = 8, tail = 6) {
  if (!s || s.length <= head + tail + 1) return s
  return `${s.slice(0, head)}…${s.slice(-tail)}`
}

// Short display form of a `{ulid}@{realm}` user id. The realm suffix is the
// realm's public key (identical for every user shown together) and the ULID
// head is timestamp bits, so the random tail is what disambiguates: keep a
// 4-char head as a visual anchor and grow the tail until unique in `taken`.
export function shortUserId(userId: string, taken?: Iterable<string>): string {
  const ulid = userId.split('@')[0] ?? userId
  const others = new Set<string>()
  for (const other of taken ?? []) {
    if (other !== userId) others.add(other.split('@')[0] ?? other)
  }
  let tail = 4
  const short = () => (ulid.length <= 4 + tail + 1 ? ulid : `${ulid.slice(0, 4)}…${ulid.slice(-tail)}`)
  const clashes = () => [...others].some((other) => other !== ulid && short() === (other.length <= 4 + tail + 1 ? other : `${other.slice(0, 4)}…${other.slice(-tail)}`))
  while (tail < ulid.length && clashes()) tail += 2
  return short()
}

// True only for absolute http(s) URLs. Everything else (bare identifiers,
// ORCIDs without a scheme, and unsafe schemes like javascript:/data:/mailto:)
// is rejected, so callers can safely turn the value into an anchor.
export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed) return false
  try {
    const { protocol } = new URL(trimmed)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

// The one way the portal turns a thrown value into a sentence. Fetch and the
// SDKs reject with plain objects as often as with Errors.
export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  if (err && typeof err === 'object') {
    const record = err as Record<string, unknown>
    if (typeof record.error === 'string') return record.error
    if (typeof record.message === 'string') return record.message
  }
  return String(err)
}

/** Key-order independent, so a rewrite that reorders rows is not a change. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export function copyToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    return navigator.clipboard.writeText(text)
  }
  return Promise.resolve()
}
