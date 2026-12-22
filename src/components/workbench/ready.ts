// The ready-made entries of Add to Desk. The Element engine writes them as `READY` in presets.ts; until
// that file exists the list is empty, so this is the one place that reads them.
import type { WindowKind } from './types'

/** What the small drawing of a ready-made window shows. */
export type Sketch = 'failed' | 'running' | 'live' | 'table' | 'bars' | 'points' | 'runs' | 'workflows' | 'applets'

/** One ready-made window: a kind with its title and settings, named and described for Add to Desk. */
export interface ReadyEntry {
  name: string
  description: string
  kind: WindowKind
  title: string
  sketch: Sketch
  settings: Record<string, unknown>
}

const found = import.meta.glob<ReadyEntry[]>('./presets.ts', { eager: true, import: 'READY' })

/** The ready-made entries, empty until presets.ts exists. */
export const READY_ENTRIES: ReadyEntry[] = Object.values(found)[0] ?? []

/** "Add a Note", "Add an Applet": the name of the Add button of one entry. */
export function addLabel(name: string): string {
  return `${/^[AEIOU]/i.test(name) ? 'Add an' : 'Add a'} ${name}`
}
