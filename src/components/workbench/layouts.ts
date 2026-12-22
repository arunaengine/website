// The person's Desk layouts: what each holds, Undo, and saving them in the account's attributes
// (`ui.desk.layouts` and `ui.desk.<id>`), one save after another and bound to the session.
import { computed, effectScope, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { request } from '@/composables/aruna/state'
import type { UserInfoResponse } from '@/lib/api'
import { errorMessage, formatBytes } from '@/lib/utils'
import { arrange, BASE_COLUMNS, firstFree, fitColumns, tidy as tidyBoxes, type Box } from './grid'
import { KINDS } from './kinds'
import { IN_PROGRESS_WHERE } from './progress'
import type { LayoutSpec, WindowKind, WindowSpec } from './types'

/** The key of the list of layouts, and the prefix of each layout's own key. */
export const LIST_KEY = 'ui.desk.layouts'
const LAYOUT_PREFIX = 'ui.desk.'
/** The most bytes the node keeps in one attribute value. */
export const VALUE_LIMIT = 4096
/** The most attributes the node keeps for one account. */
const ATTRIBUTE_LIMIT = 128
/** The layout a person starts with until they change something. */
export const DEFAULT_ID = 'overview'

/** Where the last save stands. Only `saving` and `saved` mean the account holds what shows. */
export type SaveState =
  | { state: 'idle' | 'saving' | 'saved' }
  | { state: 'failed' | 'too-large'; message: string }
  | { state: 'conflict'; message: string; theirs: Record<string, string> }

const TOOL_ROWS = 14
const LIST_ROWS = 17
function overview(height = TOOL_ROWS, lists = LIST_ROWS): WindowSpec[] {
  return [
    { id: 'files', kind: 'files', title: null, x: 0, y: 0, w: 28, h: height, settings: {} },
    { id: 'start', kind: 'start', title: null, x: 28, y: 0, w: 20, h: height, settings: {} },
    { id: 'runs', kind: 'list', title: 'Runs', x: 0, y: height, w: 28, h: lists, settings: { counts: true, steps: false, expr: `select *\nfrom runs\n${IN_PROGRESS_WHERE}` } },
    { id: 'latest', kind: 'list', title: 'Latest results', x: 28, y: height, w: 20, h: lists, settings: { counts: false, expr: "select *\nfrom runs\nwhere state = 'Completed'\norder by ended desc\nlimit 5" } },
  ]
}

const layouts = shallowRef<LayoutSpec[] | null>(null)
const currentId = ref<string | null>(null)
const columns = ref(0)
const status = shallowRef<SaveState>({ state: 'idle' })
// Values this tab last read from or wrote to the account; a save checks the account still holds them.
const known = new Map<string, string>()
// Values a save sent without an answer; finding one in the account later means that save arrived.
const sent = new Map<string, string>()
const history = new Map<string, WindowSpec[][]>()
const dirty = new Map<string, number>()
const removed = new Set<string>()
const fitted = new Set<string>()
// The default layout as drawn for BASE_COLUMNS while it shows scaled, and the places it shows then.
let drawn: Box[] | null = null
let scaledAs = ''
let stored = false
let edits = 0
let saveQueue: Promise<unknown> = Promise.resolve()
let installed = false

function reset() {
  layouts.value = null
  currentId.value = null
  status.value = { state: 'idle' }
  for (const map of [known, sent, history, dirty]) map.clear()
  removed.clear()
  fitted.clear()
  drawn = null
  scaledAs = ''
  stored = false
}

function install() {
  if (installed) return
  installed = true
  effectScope(true).run(() => {
    const { sessionEpoch, userInfo } = useAruna()
    let session = ''
    // The account is read once per session and person; later changes of another tab arrive through `refresh`.
    watch(
      [sessionEpoch, () => userInfo.value?.user.user_id, () => userInfo.value?.user.attributes],
      ([epoch, userId, attributes]) => {
        if (`${epoch} ${userId ?? ''}` !== session) {
          session = `${epoch} ${userId ?? ''}`
          reset()
        }
        if (userId && attributes && !layouts.value) adopt(attributes)
      },
      { immediate: true },
    )
  })
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const whole = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0

function parseJson(text: string | undefined): unknown {
  if (text === undefined) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

// Windows of a kind this portal does not know are kept as they are, so a newer portal's windows survive.
function readWindows(text: string | undefined): WindowSpec[] {
  const value = parseJson(text)
  const list = isObject(value) && Array.isArray(value.windows) ? value.windows : []
  return list.flatMap((entry): WindowSpec[] => {
    if (!isObject(entry) || typeof entry.id !== 'string' || typeof entry.kind !== 'string') return []
    if (![entry.x, entry.y, entry.w, entry.h].every(whole) || (entry.w as number) < 1 || (entry.h as number) < 1) return []
    const title = typeof entry.title === 'string' ? entry.title : null
    const settings = isObject(entry.settings) ? entry.settings : {}
    return [{ id: entry.id, kind: entry.kind as WindowKind, title, x: entry.x as number, y: entry.y as number, w: entry.w as number, h: entry.h as number, settings }]
  })
}

function adopt(attributes: Record<string, string>) {
  known.clear()
  for (const [key, value] of Object.entries(attributes)) if (key.startsWith(LAYOUT_PREFIX)) known.set(key, value)
  const list = parseJson(attributes[LIST_KEY])
  stored = Array.isArray(list)
  const entries = stored ? (list as unknown[]).filter((entry): entry is { id: string; name: string } => isObject(entry) && typeof entry.id === 'string' && typeof entry.name === 'string') : []
  const next = entries.map((entry) => ({ id: entry.id, name: entry.name, windows: readWindows(attributes[LAYOUT_PREFIX + entry.id]) }))
  const saved = next.find((entry) => entry.id === DEFAULT_ID && entry.name === 'Overview')
  if (saved) {
    const width = overviewWidth(saved.windows.map(boxOf))
    const height = saved.windows[0]?.h ?? 0
    if (width && [15, 18].includes(height)) {
      const legacy = overview(height, 13)
      const boxes = fitColumns(legacy.map(boxOf), width)
      const expected = legacy.map((window, index) => {
        const { x, y, w, h } = boxes[index]!
        return { ...window, x, y, w, h }
      })
      if (JSON.stringify(saved.windows) === JSON.stringify(expected)) saved.windows = overview()
    }
  }
  layouts.value = next.length ? next : [{ id: DEFAULT_ID, name: 'Overview', windows: overview() }]
  if (!next.length) stored = false
  if (!layouts.value.some((layout) => layout.id === currentId.value)) currentId.value = layouts.value[0].id
}

// Only places and sizes: a changed setting keeps the default layout scaling with the Desk.
const geometry = (windows: WindowSpec[]) => JSON.stringify(windows.map(({ id, x, y, w, h }) => [id, x, y, w, h]))

// The four windows of the default layout in their two flush rows, at any width; null otherwise.
function overviewWidth(boxes: Box[]): number | null {
  const at = new Map(boxes.map((box) => [box.id, box]))
  const [files, start, runs, latest] = ['files', 'start', 'runs', 'latest'].map((id) => at.get(id))
  if (boxes.length !== 4 || !files || !start || !runs || !latest) return null
  const right = files.w + start.w
  const top = files.x === 0 && files.y === 0 && start.x === files.w && start.y === 0 && files.h === start.h
  const bottom = runs.x === 0 && runs.w === files.w && latest.x === runs.w && runs.y === files.h && latest.y === files.h && runs.w + latest.w === right
  return top && bottom ? right : null
}

const bytes = (text: string) => new TextEncoder().encode(text).length
const listValue = (list: LayoutSpec[]) => JSON.stringify(list.map(({ id, name }) => ({ id, name })))
const layoutValue = (layout: LayoutSpec) => JSON.stringify({ windows: layout.windows })

/** The rules' view of a window: its place, size and least size. */
export function boxOf(spec: WindowSpec): Box {
  const size = KINDS[spec.kind]?.size
  return { id: spec.id, x: spec.x, y: spec.y, w: spec.w, h: spec.h, minW: size?.[2] ?? 8, minH: size?.[3] ?? 4 }
}

const OVERVIEW_ROWS: Record<string, number> = { files: TOOL_ROWS, start: TOOL_ROWS, runs: LIST_ROWS, latest: LIST_ROWS }
/** True while a window has the height it started with, so its content may decide it. */
export const unsized = (spec: WindowSpec): boolean => spec.h === (OVERVIEW_ROWS[spec.id] ?? KINDS[spec.kind]?.size[1])

function newId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** The person's layouts and every change to them. One instance of state serves the whole app. */
export function useDeskLayouts() {
  install()
  const { sessionEpoch, userInfo } = useAruna()

  const current = computed(() => layouts.value?.find((layout) => layout.id === currentId.value) ?? null)
  const canUndo = computed(() => {
    void layouts.value
    return Boolean(currentId.value && history.get(currentId.value)?.length)
  })

  function commit(next: LayoutSpec[], changed: string[], listChanged = false) {
    layouts.value = next
    edits += 1
    for (const id of changed) dirty.set(LAYOUT_PREFIX + id, edits)
    // The first change stores the default layout too, and from then on the list.
    if (listChanged || !stored) dirty.set(LIST_KEY, edits)
    if (!stored) for (const layout of next) dirty.set(LAYOUT_PREFIX + layout.id, edits)
    stored = true
    void save()
  }

  function change(id: string, windows: WindowSpec[], remember = true) {
    const list = layouts.value
    const layout = list?.find((entry) => entry.id === id)
    if (!list || !layout) return
    if (remember) history.set(id, [...(history.get(id) ?? []), structuredClone(layout.windows)])
    commit(list.map((entry) => (entry.id === id ? { ...entry, windows } : entry)), [id])
  }

  function withPlaces(windows: WindowSpec[], boxes: Box[]): WindowSpec[] {
    return windows.map((spec) => {
      const box = boxes.find((entry) => entry.id === spec.id)
      return box ? { ...spec, x: box.x, y: box.y, w: box.w, h: box.h } : spec
    })
  }

  /** Stores the places and sizes the rules gave after a drop, a pull or a keyboard move; Undo takes it back. */
  function place(boxes: Box[]) {
    const layout = current.value
    if (layout) change(layout.id, withPlaces(layout.windows, boxes))
  }

  /** Adds a window at the first free place from the top; gives its id. */
  function add(kind: WindowKind, from: { title?: string | null; settings?: Record<string, unknown> } = {}): string | null {
    const layout = current.value
    if (!layout) return null
    const [w, h] = KINDS[kind].size
    const cols = columns.value || 48
    const spot = firstFree(arrange(layout.windows.map(boxOf), cols), w, h, cols)
    const id = newId('w')
    change(layout.id, [...layout.windows, { id, kind, title: from.title ?? null, ...spot, settings: from.settings ?? KINDS[kind].defaults() }])
    return id
  }

  function removeWindow(windowId: string) {
    const layout = current.value
    if (layout) change(layout.id, layout.windows.filter((spec) => spec.id !== windowId))
  }

  function edit(windowId: string, patch: Partial<Pick<WindowSpec, 'title' | 'settings'>>) {
    const layout = current.value
    if (!layout) return
    change(layout.id, layout.windows.map((spec) => (spec.id === windowId ? { ...spec, ...patch } : spec)), false)
  }

  function setSettings(windowId: string, patch: Record<string, unknown>) {
    const spec = current.value?.windows.find((entry) => entry.id === windowId)
    if (spec) edit(windowId, { settings: { ...spec.settings, ...patch } })
  }

  /** Sets the open layout's windows at once, as an approved change of the assistant; `remember` makes it an Undo step. */
  function replace(windows: WindowSpec[], remember: boolean) {
    const layout = current.value
    if (layout) change(layout.id, windows, remember)
  }

  /** Tidy up the open layout once: windows slide up and then left. */
  function tidy() {
    const layout = current.value
    if (layout) change(layout.id, withPlaces(layout.windows, tidyBoxes(layout.windows.map(boxOf), columns.value || 48)))
  }

  function undo() {
    const id = currentId.value
    const stack = id ? history.get(id) : undefined
    const previous = stack?.pop()
    if (id && previous) change(id, previous, false)
  }

  /**
   * The default layout, drawn for BASE_COLUMNS, is scaled to every width of the Desk while it stays as
   * drawn: its right edge at BASE_COLUMNS, or its four windows in their grid at another stored width.
   * Once the person moves or sizes a window, it stays.
   */
  function setColumns(cols: number) {
    columns.value = cols
    const list = layouts.value
    const layout = list?.find((entry) => entry.id === DEFAULT_ID)
    if (!list || !layout) return
    if (drawn && geometry(layout.windows) !== scaledAs) drawn = null
    if (!drawn) {
      const boxes = layout.windows.map(boxOf)
      if (fitted.has(DEFAULT_ID) || !boxes.length) return
      const right = Math.max(...boxes.map((box) => box.x + box.w))
      const width = right === BASE_COLUMNS ? right : overviewWidth(boxes)
      if (width === null) return
      const base = fitColumns(boxes, BASE_COLUMNS, width)
      if (Math.max(...base.map((box) => box.x + box.w)) !== BASE_COLUMNS) return
      drawn = base
    }
    fitted.add(DEFAULT_ID)
    const windows = withPlaces(layout.windows, fitColumns(drawn, cols))
    scaledAs = geometry(windows)
    layouts.value = list.map((entry) => (entry.id === DEFAULT_ID ? { ...entry, windows } : entry))
  }

  const nameTaken = (name: string, except?: string) =>
    Boolean(layouts.value?.some((layout) => layout.id !== except && layout.name.toLowerCase() === name.trim().toLowerCase()))

  function create(name: string): string | null {
    const list = layouts.value
    if (!list || !name.trim() || nameTaken(name)) return null
    const id = newId('l')
    commit([...list, { id, name: name.trim(), windows: [] }], [id], true)
    currentId.value = id
    return id
  }

  function rename(id: string, name: string) {
    const list = layouts.value
    if (!list || !name.trim() || nameTaken(name, id)) return
    commit(list.map((layout) => (layout.id === id ? { ...layout, name: name.trim() } : layout)), [], true)
  }

  /** Deletes a layout and its windows; the last layout stays. Undo cannot bring it back. */
  function remove(id: string) {
    const list = layouts.value
    if (!list || list.length < 2) return
    const next = list.filter((layout) => layout.id !== id)
    dirty.delete(LAYOUT_PREFIX + id)
    if (known.has(LAYOUT_PREFIX + id)) removed.add(LAYOUT_PREFIX + id)
    history.delete(id)
    if (currentId.value === id) currentId.value = next[0].id
    commit(next, [], true)
  }

  /** True when the Overview differs from how it starts. */
  const resettable = computed(() => {
    const layout = current.value
    if (layout?.id !== DEFAULT_ID) return false
    return JSON.stringify(layout.windows) !== JSON.stringify(withPlaces(overview(), fitColumns(overview().map(boxOf), columns.value || 48)))
  })

  /** The Overview goes back to its four windows; Undo brings the person's arrangement back. */
  function resetOverview() {
    if (current.value?.id === DEFAULT_ID) change(DEFAULT_ID, withPlaces(overview(), fitColumns(overview().map(boxOf), columns.value || 48)))
  }

  function select(id: string) {
    if (layouts.value?.some((layout) => layout.id === id)) currentId.value = id
  }

  // The default layout while it shows scaled is stored as drawn, so it scales again on any width.
  function asDrawn(layout: LayoutSpec): LayoutSpec {
    if (layout.id !== DEFAULT_ID || !drawn || geometry(layout.windows) !== scaledAs) return layout
    return { ...layout, windows: withPlaces(layout.windows, drawn) }
  }

  function plan() {
    const list = layouts.value ?? []
    const set: Record<string, string> = {}
    for (const key of dirty.keys()) {
      if (key === LIST_KEY) set[key] = listValue(list)
      else {
        const layout = list.find((entry) => LAYOUT_PREFIX + entry.id === key)
        if (layout) set[key] = layoutValue(asDrawn(layout))
      }
    }
    return { set, remove: [...removed], revisions: new Map(dirty) }
  }

  function nameOf(key: string): string {
    if (key === LIST_KEY) return 'The list of layouts'
    return `The layout ${layouts.value?.find((entry) => LAYOUT_PREFIX + entry.id === key)?.name ?? ''}`.trim()
  }

  async function saveNow(epoch: number) {
    if (epoch !== sessionEpoch.value) return
    const { set, remove: drop, revisions } = plan()
    // A value over the node's limit is not cut and not sent; the other changes still save.
    const large = Object.entries(set).find(([, value]) => bytes(value) > VALUE_LIMIT)
    const tooLarge: SaveState | null = large
      ? { state: 'too-large', message: `${nameOf(large[0])} is too large to save: ${formatBytes(bytes(large[1]))} of ${formatBytes(VALUE_LIMIT)}. Remove a window or shorten its text.` }
      : null
    for (const [key, value] of Object.entries(set)) if (bytes(value) > VALUE_LIMIT) delete set[key]
    const keys = [...Object.keys(set), ...drop]
    if (!keys.length) {
      if (tooLarge) status.value = tooLarge
      return
    }
    status.value = { state: 'saving' }
    try {
      const me = await request<UserInfoResponse>('/access/users/me')
      if (epoch !== sessionEpoch.value) return
      const account = me.user.attributes
      for (const key of keys) {
        // A value an earlier unanswered save sent and the account now holds came from this tab.
        if (account[key] !== undefined && account[key] === sent.get(key)) known.set(key, account[key])
      }
      if (keys.some((key) => account[key] !== known.get(key))) {
        status.value = { state: 'conflict', message: 'This layout was changed in another tab or window.', theirs: account }
        return
      }
      const added = Object.keys(set).filter((key) => account[key] === undefined).length
      if (Object.keys(account).length + added - drop.length > ATTRIBUTE_LIMIT) {
        status.value = { state: 'failed', message: 'Your account holds as many settings as it can. Delete a layout to save this one.' }
        return
      }
      for (const [key, value] of Object.entries(set)) sent.set(key, value)
      const body = { ...(Object.keys(set).length ? { set_attributes: set } : {}), ...(drop.length ? { remove_attributes: drop } : {}) }
      const updated = await request<UserInfoResponse>('/access/users/me', { method: 'PATCH', body: JSON.stringify(body) })
      if (epoch !== sessionEpoch.value) return
      userInfo.value = updated
      for (const [key, value] of Object.entries(set)) known.set(key, value)
      for (const key of drop) {
        known.delete(key)
        removed.delete(key)
      }
      for (const [key, revision] of revisions) if (key in set && dirty.get(key) === revision) dirty.delete(key)
      sent.clear()
      status.value = tooLarge ?? { state: 'saved' }
      if (!tooLarge && (dirty.size || removed.size)) void save()
    } catch (err) {
      if (epoch !== sessionEpoch.value) return
      status.value = { state: 'failed', message: `The layout could not be saved: ${errorMessage(err).replace(/\.?$/, '.')} It stays here as it is.` }
    }
  }

  /** Saves what changed, after any save that runs; a save of an ended session never reaches the next. */
  function save(): Promise<void> {
    const epoch = sessionEpoch.value
    const run = saveQueue.then(() => saveNow(epoch))
    saveQueue = run.catch(() => undefined)
    return run
  }

  /** After a conflict: shows the other tab's version. Undo brings this tab's arrangement back. */
  function takeTheirs() {
    const now = status.value
    if (now.state !== 'conflict') return
    const before = layouts.value ?? []
    const mine = new Map(before.map((layout) => [layout.id, layout.windows]))
    dirty.clear()
    removed.clear()
    adopt(now.theirs)
    for (const layout of layouts.value ?? []) {
      const windows = mine.get(layout.id)
      if (windows) history.set(layout.id, [...(history.get(layout.id) ?? []), structuredClone(windows)])
    }
    status.value = { state: 'saved' }
  }

  /** After a conflict: saves this tab's version over the other one. */
  function keepMine() {
    const now = status.value
    if (now.state !== 'conflict') return
    for (const key of [...dirty.keys(), ...removed]) {
      if (now.theirs[key] === undefined) known.delete(key)
      else known.set(key, now.theirs[key])
    }
    void save()
  }

  /** Reads the account again, as when the page comes back to the front, and shows another tab's change. */
  async function refresh() {
    const epoch = sessionEpoch.value
    const before = edits
    if (!layouts.value || dirty.size || removed.size || status.value.state === 'saving') return
    try {
      const me = await request<UserInfoResponse>('/access/users/me')
      if (epoch !== sessionEpoch.value || edits !== before || dirty.size || removed.size) return
      const account = me.user.attributes
      const keys = new Set([...known.keys(), ...Object.keys(account).filter((key) => key.startsWith(LAYOUT_PREFIX))])
      if ([...keys].some((key) => account[key] !== known.get(key))) adopt(account)
    } catch {
      // The next save reads the account again and says what went wrong.
    }
  }

  return {
    layouts: computed(() => layouts.value ?? []) as ComputedRef<LayoutSpec[]>,
    ready: computed(() => layouts.value !== null),
    current,
    currentId: computed(() => currentId.value),
    columns: columns as Readonly<Ref<number>>,
    status: computed(() => status.value),
    canUndo,
    resettable,
    select,
    create,
    rename,
    remove,
    nameTaken,
    place,
    add,
    removeWindow,
    setSettings,
    setTitle: (windowId: string, title: string | null) => edit(windowId, { title }),
    replace,
    tidy,
    undo,
    resetOverview,
    setColumns,
    save,
    takeTheirs,
    keepMine,
    refresh,
  }
}
