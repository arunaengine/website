// How a column is named in the choices of the settings form: in words, with the unit it is typed in.
import type { Fields, Naming } from '../expression'

const UNIT_HINTS: Record<string, string> = { bytes: ' (KiB, MiB, GiB)', minutes: ' (minutes)' }

export function columnLabel(name: string, fields: Fields, naming: Naming): string {
  const word = naming.word(name)
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}${UNIT_HINTS[fields[name] ?? ''] ?? ''}`
}
