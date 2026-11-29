// The List element: whole rows of a source, each with the actions the portal has for it. A List of runs
// can show the counts of its states as chips above the rows; a chip sets the condition on the state.
import type { ElementKind } from '../element'
import { sourceText, type Condition, type Model, type Row } from '../expression'
import ListFields from './ListFields.vue'
import ListOptions from './ListOptions.vue'

export const ELEMENT: ElementKind = {
  kind: 'list',
  start: "select *\nfrom runs\nwhere state in ('Running', 'Queued')",
  fits: (model) => (!model.items && model.group === null ? null : `A List shows whole rows. Write: select * from ${sourceText(model.from)}.`),
  fields: ListFields,
  heading: ['What it shows', 'The order of the rows and how many of them show.'],
  options: ListOptions,
}

/** The sources whose rows are runs, which offer the state chips and the steps. */
export const RUN_SOURCES: readonly string[] = ['runs', 'workflow_runs', 'tool_runs']

export type ChipKey = 'progress' | 'failed' | 'completed' | 'ended' | 'other'

/** The chips of a List of runs; every state counts in exactly one of them, so they add up to the rows. */
export const CHIPS: ReadonlyArray<{ key: ChipKey; label: string; states: readonly string[] }> = [
  { key: 'progress', label: 'In progress', states: ['Queued', 'Running'] },
  { key: 'failed', label: 'Failed', states: ['Failed'] },
  { key: 'completed', label: 'Completed', states: ['Completed'] },
  { key: 'ended', label: 'Stopped or canceled', states: ['Canceling', 'Canceled', 'Stopped'] },
  // "Other" holds every state the chips before it leave out, such as Paused or Waiting for approval.
  { key: 'other', label: 'Other', states: [] },
]
const NAMED_STATES = CHIPS.flatMap((chip) => chip.states)
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((entry) => b.some((other) => other.toLowerCase() === entry.toLowerCase()))

/** The chip a state counts in. */
export function chipOf(state: unknown): ChipKey {
  const text = typeof state === 'string' ? state.toLowerCase() : ''
  return CHIPS.find((chip) => chip.states.some((entry) => entry.toLowerCase() === text))?.key ?? 'other'
}

const isState = (condition: Condition) => condition.field === 'state' && !condition.abs

/** The chip that the model's one condition on the state stands for; null when there is none or it is another one. */
export function pickedChip(model: Model): ChipKey | null {
  const found = model.where.filter(isState)
  if (found.length !== 1) return null
  const condition = found[0]!
  const values = (Array.isArray(condition.value) ? condition.value : [condition.value]).map(String)
  if (condition.op === 'not in') return same(values, NAMED_STATES) ? 'other' : null
  if (condition.op !== '=' && condition.op !== 'in') return null
  return CHIPS.find((chip) => chip.states.length && same(values, chip.states))?.key ?? null
}

/** The model with its conditions on the state replaced by the chip's, or removed with null. */
export function withChip(model: Model, key: ChipKey | null): Model {
  const where = structuredClone(model.where).filter((condition) => !isState(condition))
  const chip = CHIPS.find((entry) => entry.key === key)
  if (chip) {
    const states = chip.key === 'other' ? NAMED_STATES : chip.states
    const op = chip.key === 'other' ? 'not in' : states.length === 1 ? '=' : 'in'
    where.push({ field: 'state', abs: false, op, value: op === '=' ? states[0]! : [...states], unit: null })
  }
  return { ...structuredClone(model), where }
}

/** The model without its conditions on the state, in the order of the source: the rows the chips count. */
export function withoutState(model: Model): Model {
  return { ...structuredClone(model), where: model.where.filter((condition) => !isState(condition)), order: null, limit: null }
}

/** How many rows count in each chip. */
export function chipCounts(rows: Row[]): Record<ChipKey, number> {
  const counts: Record<ChipKey, number> = { progress: 0, failed: 0, completed: 0, ended: 0, other: 0 }
  for (const row of rows) counts[chipOf(row.state)]++
  return counts
}

/** How many rows a window of `room` pixels holds after the room above and below, given each row's height. */
export function rowsThatFit(heights: number[], room: number): number {
  let used = 0
  for (let index = 0; index < heights.length; index++) {
    used += heights[index]!
    if (used > room) return Math.max(1, index)
  }
  return heights.length
}
