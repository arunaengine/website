// Small helpers the Studio's forms share: the time zones offered, the person's own zone, and the
// conversions of sizes and hours between what a person types and what the node stores.
const OFFERED = ['Europe/Berlin', 'UTC', 'Europe/London', 'America/New_York', 'Asia/Tokyo']

export function ownZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

/** The zones a form offers, with the person's own and the stored one first. */
export function zoneOptions(stored?: string): Array<{ value: string; label: string }> {
  return [...new Set([ownZone(), ...(stored ? [stored] : []), ...OFFERED])].map((zone) => ({ value: zone, label: zone }))
}

export const MIB = 1024 ** 2
export const GIB = 1024 ** 3
export const HOUR_MS = 3_600_000

/** A number a person typed; empty and unreadable text is null. */
export function numberOf(text: string | number): number | null {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null
  const clean = text.trim()
  if (!clean) return null
  const value = Number(clean)
  return Number.isFinite(value) ? value : null
}

/** A plain copy of JSON data; also of reactive objects, which structuredClone refuses. */
export function plainCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}
