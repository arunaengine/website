// The Desk's side of the assistant: what it reads of the open layout, what an element can be built from,
// and how a proposal is measured. `applied` is the one function that changes the Desk for a proposal; the
// person reads its difference from the Desk now, and a Desk that moved meanwhile is measured again.
import { ELEMENTS, fitModel, readText, type ElementSettings } from './element'
import { describe, printExpression, type Fields } from './expression'
import { arrange, firstFree } from './grid'
import { KINDS } from './kinds'
import { boxOf } from './layouts'
import { knownFields, namingOf, placeOf } from './sources'
import type { WindowKind, WindowSpec } from './types'

// ---- The places of a window and the difference of two Desks ----

/** The places of a window a person reads on a card, in this order. */
export type Place = 'Window' | 'Title' | 'It shows' | 'Source' | 'Expression' | 'Place'
export const PLACES: readonly Place[] = ['Window', 'Title', 'It shows', 'Source', 'Expression', 'Place']

/** One place of one window a proposal changes; `before` or `after` is absent where the window has none. */
export interface DeskLine {
  window: string
  place: Place
  before?: string
  after?: string
}

/** What the words of a window need: the group's name and the columns of a file read before. */
export interface DeskNames {
  group: string
  fields: (from: string) => Fields | null
}

/** The sentence an element's window shows, its source and what keeps it from showing, as its view works them out. */
export function elementWords(kind: WindowKind, settings: Record<string, unknown>, names: DeskNames) {
  const text = String(settings.expr ?? '')
  const read = readText(text)
  if (!read.model) return { shows: '', source: null, problem: read.error, expression: text }
  const model = read.model
  const place = placeOf(model.from)
  const naming = namingOf(model.from, names.group)
  const fields = place.type === 'unknown' ? null : (knownFields(model.from) ?? names.fields(model.from))
  const fitted = fields ? fitModel(model, kind, fields, naming.label, text) : null
  const shown = fitted?.model ?? model
  const own = ELEMENTS[kind]?.sentence
  const shows = own ? own(shown, naming, fields ?? {}, settings as ElementSettings) : describe(shown, kind, naming, fields ?? {})
  const problem = place.type === 'unknown' ? place.message : (fitted?.error ?? null)
  return { shows, source: place.type === 'unknown' ? null : naming.label, problem, expression: printExpression(model) }
}

const placeWords = (spec: WindowSpec) => `Row ${spec.y + 1}, column ${spec.x + 1}, ${spec.w} by ${spec.h}`

/** Every place a window fills, in words. A place it leaves open is absent. */
export function placesOf(spec: WindowSpec, names: DeskNames): Partial<Record<Place, string>> {
  const out: Partial<Record<Place, string>> = { Window: KINDS[spec.kind]?.name ?? 'A window of a newer portal' }
  if (spec.title) out.Title = spec.title
  if (ELEMENTS[spec.kind]) {
    const words = elementWords(spec.kind, spec.settings, names)
    out['It shows'] = words.shows || `Cannot be read. ${words.problem ?? ''}`.trim()
    if (words.source) out.Source = words.source
    out.Expression = words.expression
  }
  out.Place = placeWords(spec)
  return out
}

/** One line per place that differs, window by window in the Desk's order; none when nothing would change. */
export function deskLines(before: WindowSpec[], after: WindowSpec[], names: DeskNames): DeskLine[] {
  const ids = [...before.map((spec) => spec.id), ...after.filter((spec) => !before.some((entry) => entry.id === spec.id)).map((spec) => spec.id)]
  return ids.flatMap((id) => {
    const was = before.find((spec) => spec.id === id)
    const now = after.find((spec) => spec.id === id)
    const old = was ? placesOf(was, names) : {}
    const next = now ? placesOf(now, names) : {}
    return PLACES.flatMap((place): DeskLine[] => {
      if (old[place] === next[place]) return []
      return [{ window: id, place, ...(old[place] === undefined ? {} : { before: old[place] }), ...(next[place] === undefined ? {} : { after: next[place] }) }]
    })
  })
}

/** A line as the card says it. */
export function lineText(line: DeskLine): string {
  if (line.after === undefined) return `${line.place}: removed, was ${line.before}`
  return `${line.place}: ${line.after}${line.before === undefined ? '' : `, was ${line.before}`}`
}

// ---- The one function that changes the Desk for a proposal ----

/** A checked proposal in the Desk's own terms. */
export type DeskChange =
  | { type: 'add'; kind: WindowKind; title: string | null; settings: Record<string, unknown> }
  | { type: 'change'; window: string; title?: string | null; settings?: Record<string, unknown> }
  | { type: 'remove'; window: string }
  /** Puts a window back as it was: its title and settings in place, or the whole window where it is gone. */
  | { type: 'restore'; spec: WindowSpec }

const defined = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined))
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** The windows a proposal leaves, or why it cannot be made. A new window goes where Add to Desk puts it. */
export function applied(windows: WindowSpec[], change: DeskChange, cols: number, id: string): WindowSpec[] | string {
  if (change.type === 'add') {
    const [w, h] = KINDS[change.kind].size
    const spot = firstFree(arrange(windows.map(boxOf), cols), w, h, cols)
    return [...windows, { id, kind: change.kind, title: change.title, ...spot, settings: change.settings }]
  }
  if (change.type === 'restore') {
    const there = windows.find((spec) => spec.id === change.spec.id)
    if (there) {
      if (there.kind !== change.spec.kind) return 'That window is of another kind now.'
      return windows.map((spec) => (spec.id === there.id ? { ...spec, title: change.spec.title, settings: change.spec.settings } : spec))
    }
    const boxes = arrange(windows.map(boxOf), cols)
    const { x, y, w, h } = change.spec
    const free = x + w <= cols && !boxes.some((box) => overlaps(box, change.spec))
    return [...windows, { ...change.spec, ...(free ? { x, y, w, h } : firstFree(boxes, w, h, cols)) }]
  }
  const spec = windows.find((entry) => entry.id === change.window)
  if (!spec) return `There is no window ${change.window} on this layout. Read the Desk again.`
  if (change.type === 'remove') return windows.filter((entry) => entry.id !== spec.id)
  const settings = change.settings ? defined({ ...spec.settings, ...change.settings }) : spec.settings
  const title = change.title === undefined ? spec.title : change.title
  return windows.map((entry) => (entry.id === spec.id ? { ...entry, title, settings } : entry))
}

/** Whether the Desk's Undo takes the change back: it does for added and removed windows, not for settings. */
export function remembered(windows: WindowSpec[], change: DeskChange): boolean {
  if (change.type === 'add' || change.type === 'remove') return true
  return change.type === 'restore' && !windows.some((spec) => spec.id === change.spec.id)
}
