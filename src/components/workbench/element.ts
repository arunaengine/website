// The element kinds of the Desk (Number, Table and later Chart and List) and the one view of an element:
// its stored text read into a model, its source read, the result worked out and said in a sentence.
// A kind adds itself with a file in elements/ that exports `ELEMENT`; nothing here changes for it.
import { computed, onScopeDispose, ref, shallowRef, type Component, type ComputedRef, type Ref } from 'vue'
import { Settings2, SlidersHorizontal } from '@lucide/vue'
import { myGroups } from '@/composables/aruna/groups'
import { formatCount } from '@/lib/formatCount'
import { formatBytes, formatDateTime, formatNumber } from '@/lib/utils'
import {
  ExpressionError,
  checkModel,
  describe,
  errorText,
  evaluate,
  parseExpression,
  writtenAt,
  type FieldType,
  type Fields,
  type Model,
  type Naming,
  type Result,
  type Value,
} from './expression'
import { useDeskWindow } from './frame'
import { knownFields, namingOf, placeOf, useSourceRows, type SourceState } from './sources'
import type { WindowKind } from './types'

/** What an element stores: the expression, the node of a bucket, and a few options of its kind. */
export interface ElementSettings {
  expr: string
  node?: string | null
  [option: string]: unknown
}

/** One kind of element. */
export interface ElementKind {
  kind: WindowKind
  /** The expression a new element of this kind starts with. */
  start: string
  /** Null when a checked model fits the kind, else what to write instead. */
  fits: (model: Model) => string | null
  /** The kind's own part of the settings form, after the source and its conditions. */
  fields: Component
  /** Heading and one line of help above that part. */
  heading: [string, string]
  /** Options of the kind that are not part of the expression, shown under "More settings". */
  options?: Component
  /** The sentence where the kind says it otherwise, such as a chart's axes. */
  sentence?: (model: Model, naming: Naming, fields: Fields, settings: ElementSettings) => string
  /** The model after the form chose a new source, where whole rows do not fit the kind; null fields are not known yet. */
  reseat?: (model: Model, fields: Fields | null, settings: ElementSettings) => Model
}

// Whole modules: a helper file in elements/ has no `ELEMENT`, and a named import of it would not link.
const found = import.meta.glob<{ ELEMENT?: ElementKind }>(['./elements/*.ts', '!./elements/*.test.ts'], { eager: true })

/** The element kinds, by window kind; Chart and List join by adding their own file. */
export const ELEMENTS: Partial<Record<WindowKind, ElementKind>> = Object.fromEntries(
  Object.values(found).flatMap((module) => (module.ELEMENT ? [[module.ELEMENT.kind, module.ELEMENT]] : [])),
)

/** Where an element stands: what the window shows comes from this alone. */
export type ElementStage =
  /** The stored text cannot be read; it is kept as it is. */
  | { stage: 'unreadable'; message: string }
  /** The text reads, but does not fit the source or the kind. */
  | { stage: 'unfit'; message: string }
  | { stage: 'loading' }
  | { stage: 'unavailable'; message: string }
  | { stage: 'shown'; result: Result; partial: boolean }

export interface ElementView {
  /** The model as written, before its source was read; null while the text cannot be read. */
  model: ComputedRef<Model | null>
  /** The model checked against the columns of its source; null until they are known. */
  checked: ComputedRef<Model | null>
  fields: ComputedRef<Fields | null>
  naming: ComputedRef<Naming>
  /** "Number of ... whose state is Failed"; empty while the text cannot be read. */
  sentence: ComputedRef<string>
  stage: ComputedRef<ElementStage>
  state: ComputedRef<SourceState>
  missing: ComputedRef<string[]>
  note: ComputedRef<string | null>
  groupName: ComputedRef<string>
}

/** The text read into a model, with the error in words where it cannot be read. */
export function readText(text: string): { model: Model; error: null } | { model: null; error: string } {
  try {
    return { model: parseExpression(text), error: null }
  } catch (error) {
    if (error instanceof ExpressionError) return { model: null, error: errorText(error, text) }
    throw error
  }
}

/** Checks a model against its source and its kind; the error names the place in `text` where it can. */
export function fitModel(model: Model, kind: WindowKind, fields: Fields, label: string, text: string | null): { model: Model; error: null } | { model: null; error: string } {
  const place = placeOf(model.from)
  if (place.type === 'unknown') {
    const error = new ExpressionError(place.message, writtenAt(model))
    return { model: null, error: text === null ? error.message : errorText(error, text) }
  }
  try {
    const checked = checkModel(model, fields, label)
    const wrong = ELEMENTS[kind]?.fits(checked) ?? null
    return wrong ? { model: null, error: wrong } : { model: checked, error: null }
  } catch (error) {
    if (error instanceof ExpressionError) return { model: null, error: text === null ? error.message : errorText(error, text) }
    throw error
  }
}

/** The view of one element over its settings, for its window and for a preview of its settings. */
export function useElementView(kind: WindowKind, settings: Ref<ElementSettings>, groupId: Ref<string | null>): ElementView {
  const groupName = computed(() => myGroups.value.find((group) => group.id === groupId.value)?.name ?? 'this group')
  const parsed = computed(() => readText(String(settings.value.expr ?? '')))
  const model = computed(() => parsed.value.model)
  const from = computed(() => (model.value && placeOf(model.value.from).type !== 'unknown' ? model.value.from : null))
  const node = computed(() => (typeof settings.value.node === 'string' ? settings.value.node : null))
  const source = useSourceRows(from, groupId, node)
  const fields = computed(() => (from.value ? (source.fields.value ?? knownFields(from.value)) : null))
  const naming = computed(() => namingOf(model.value?.from ?? '', groupName.value))
  const fitted = computed(() => (model.value && fields.value ? fitModel(model.value, kind, fields.value, naming.value.label, String(settings.value.expr ?? '')) : null))
  const checked = computed(() => fitted.value?.model ?? null)
  const sentence = computed(() => {
    const shown = checked.value ?? model.value
    if (!shown) return ''
    const own = ELEMENTS[kind]?.sentence
    const known = fields.value ?? {}
    return own ? own(shown, naming.value, known, settings.value) : describe(shown, kind, naming.value, known)
  })
  const stage = computed<ElementStage>(() => {
    if (parsed.value.error !== null) return { stage: 'unreadable', message: parsed.value.error }
    if (model.value && placeOf(model.value.from).type === 'unknown') return { stage: 'unfit', message: fitted.value?.error ?? (placeOf(model.value.from) as { message: string }).message }
    if (source.state.value === 'loading') return { stage: 'loading' }
    if (source.state.value === 'unavailable') return { stage: 'unavailable', message: source.note.value ?? 'The node did not answer.' }
    if (!fitted.value || fitted.value.error !== null) return { stage: 'unfit', message: fitted.value?.error ?? 'The columns of this source are not known.' }
    return { stage: 'shown', result: evaluate(fitted.value.model, source.rows.value, fields.value!), partial: source.state.value === 'partial' }
  })
  return { model, checked, fields, naming, sentence, stage, state: source.state, missing: source.missing, note: source.note, groupName }
}

type Cell = Value | boolean | null

/** How the values of one column are written: sizes in binary units, counts in full, one format per column. */
export function columnWriter(type: FieldType | 'yes', values: Cell[]): (value: Cell) => string {
  if (type === 'yes') return (value) => (value === null ? '' : value ? 'yes' : 'no')
  if (type === 'bytes') return (value) => (typeof value === 'number' ? formatBytes(value) : '')
  if (type === 'minutes') return (value) => (typeof value === 'number' ? `${formatNumber(Math.round(value))}\u00a0min` : '')
  if (type === 'date') return (value) => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? formatDateTime(value) : value === null ? '' : String(value))
  if (type === 'text') return (value) => (value === null ? '' : String(value))
  const numbers = values.filter((value): value is number => typeof value === 'number').slice(0, 500)
  if (numbers.every(Number.isInteger)) return (value) => (typeof value === 'number' ? formatNumber(value) : '')
  if (numbers.some((value) => value !== 0 && Math.abs(value) < 1e-3)) return (value) => (typeof value === 'number' ? (value !== 0 && Math.abs(value) < 1e-4 ? value.toExponential(1) : String(Number(value.toPrecision(2)))) : '')
  const decimals = Math.min(2, Math.max(0, ...numbers.map((value) => (String(Number(value.toPrecision(4))).split('.')[1] ?? '').length)))
  return (value) => (typeof value === 'number' ? value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : '')
}

/** The one value of a Number: a count in full, a size in binary units, a date with its time. */
export function numberText(value: Cell, type: FieldType | 'yes', counted: boolean): string {
  if (counted && typeof value === 'number') return formatCount(value)
  return columnWriter(type, [value])(value)
}

// ---- An element's window: its panel at the window and its dialog ----

const copy = (settings: ElementSettings): ElementSettings => JSON.parse(JSON.stringify(settings))

/** The patch that makes stored settings equal `next`: a key `next` lacks becomes undefined, which storing drops. */
export function replacing(before: Record<string, unknown>, next: ElementSettings): Record<string, unknown> {
  return { ...Object.fromEntries(Object.keys(before).map((key) => [key, undefined])), ...next }
}

// The one open panel of the Desk; opening another one closes it first.
let openPanel: (() => void) | null = null
/** Below this width the panel would not fit beside its window, so Configure opens the dialog. */
export const PANEL_LEAST = 640

/**
 * What the window of an element needs: the settings it shows (a panel's draft while one is open), its
 * view, and its "..." menu with Configure (the panel at the window) and All settings (the dialog).
 */
export function useElementWindow(kind: WindowKind) {
  const win = useDeskWindow()
  const stored = computed(() => win.spec.value.settings as ElementSettings)
  const draft = shallowRef<ElementSettings | null>(null)
  const started = shallowRef<ElementSettings | null>(null)
  const settings = computed(() => draft.value ?? stored.value)
  const view = useElementView(kind, settings, win.groupId)
  const panel = ref(false)
  const dialog = ref(false)
  const changed = computed(() => Boolean(draft.value && started.value && JSON.stringify(draft.value) !== JSON.stringify(started.value)))

  /** Closes the panel; what it shows on the window is kept and saved, unless `keep` is false. */
  function finish(keep = true) {
    if (!panel.value) return
    const next = draft.value
    if (keep && next && changed.value) win.setSettings(replacing(stored.value, next))
    panel.value = false
    draft.value = null
    started.value = null
    if (openPanel === finish) openPanel = null
  }
  function configure() {
    if (typeof window !== 'undefined' && window.innerWidth < PANEL_LEAST) {
      dialog.value = true
      return
    }
    if (panel.value) return
    if (openPanel) openPanel()
    started.value = copy(stored.value)
    draft.value = copy(stored.value)
    panel.value = true
    openPanel = finish
  }
  function allSettings() {
    finish()
    dialog.value = true
  }
  function save(next: ElementSettings, title: string | null) {
    win.setSettings(replacing(stored.value, next))
    if (title !== win.spec.value.title) win.setTitle(title)
  }
  win.menu.value = [
    { label: 'Configure', icon: SlidersHorizontal, run: configure },
    { label: 'All settings', icon: Settings2, run: allSettings },
  ]
  onScopeDispose(() => finish())

  return {
    win,
    kind,
    settings,
    view,
    panel,
    dialog,
    changed,
    configure,
    finish,
    allSettings,
    save,
    /** Shows a choice of the panel on the window at once; it is saved when the panel closes. */
    change: (next: ElementSettings) => (draft.value = next),
    /** Takes back every change made since the panel opened. */
    revert: () => (draft.value = started.value && copy(started.value)),
  }
}

export type ElementWindow = ReturnType<typeof useElementWindow>
