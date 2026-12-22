// The Desk's placement rules, pure: where a held window lands and how the windows in its way give way.
// Every window keeps the place and size it was given; nothing is packed or flowed by itself.

/** The size of one grid step in px, across and down. */
export const STEP = 24
/** How far a window stands inside its cells, in px. */
export const INSET = 6
/** The fewest columns a Desk has; a phone gets as many as fit, so nothing scrolls sideways. */
export const MIN_COLUMNS = 8
/** The width the default layout is drawn for, in steps. */
export const BASE_COLUMNS = 48
/** How long the pointer holds still before the held window takes the free room, in ms. */
export const DWELL = 500
/** How far the held window may slip aside into a gap next to the pointer, in steps. */
const NEAR = 2
// Shrinking in place costs half a step of moving; shrinking a window that also moves costs a little
// more than moving it, so a window keeps its size where room is free.
const STAY = 0.5
const SQUEEZE = 1.25

/** A place and size in grid steps. */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** A window as the rules see it: its place, its size and its least size. */
export interface Box extends Rect {
  id: string
  minW: number
  minH: number
}

export type Direction = 'right' | 'left' | 'down' | 'up'

/** The side or corner of a window that is pulled: `e`, `sw` and so on. */
export type Edges = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

/** Where a held window lands and where every window then stands. */
export interface Placement {
  list: Box[]
  placed: Box
}

const ALL_WAYS: Direction[] = ['down', 'up', 'right', 'left']
const EDGE_WAY: Record<string, Direction> = { e: 'right', w: 'left', s: 'down', n: 'up' }

/** True when two places share at least one cell. */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/** The number of columns of a Desk that is this many px wide. */
export function columnsFor(width: number): number {
  return Math.max(MIN_COLUMNS, Math.floor(width / STEP))
}

const copy = (box: Box): Box => ({ ...box })

/** True when no two windows overlap and every window lies inside the columns. */
export function isValid(list: Box[], cols: number): boolean {
  for (let i = 0; i < list.length; i += 1) {
    const box = list[i]
    if (box.x < 0 || box.y < 0 || box.x + box.w > cols) return false
    for (let k = i + 1; k < list.length; k += 1) if (overlaps(box, list[k])) return false
  }
  return true
}

/**
 * On a Desk narrower than the arrangement, windows that no longer fit move below, in their order from the
 * top, at most as wide as the Desk. The stored places stay as they are; this is only how they show.
 */
export function arrange(list: Box[], cols: number): Box[] {
  const placed: Box[] = []
  const later: Box[] = []
  for (const box of list) (box.x + box.w <= cols ? placed : later).push(copy(box))
  later.sort((a, b) => a.y - b.y || a.x - b.x)
  for (const box of later) {
    box.w = Math.min(box.w, cols)
    const spot = freeFrom(placed, box.w, box.h, cols, box.y)
    box.x = spot.x
    box.y = spot.y
    placed.push(box)
  }
  return placed
}

function freeFrom(list: Rect[], w: number, h: number, cols: number, top: number): Rect {
  const width = Math.min(w, cols)
  for (let y = top; ; y += 1) {
    for (let x = 0; x <= cols - width; x += 1) {
      const spot = { x, y, w: width, h }
      if (list.every((other) => !overlaps(other, spot))) return spot
    }
  }
}

/** The narrowest Desk that places windows side by side; below it, as on a phone, each takes the whole width. */
export const SIDE_BY_SIDE = 20

/** One window per row in their order from the top, each as wide as the Desk. */
export function stack(list: Box[], cols: number): Box[] {
  let y = 0
  return [...list].sort((a, b) => a.y - b.y || a.x - b.x).map((box) => {
    const placed = { ...copy(box), x: 0, y, w: cols }
    y += box.h
    return placed
  })
}

/**
 * Gives the windows of `heights` that height and lets the windows below them follow, with the free rows
 * between two windows kept. The stored places stay as they are; this is only how they show.
 */
export function fitHeights(list: Box[], heights: ReadonlyMap<string, number>): Box[] {
  const placed: Box[] = []
  const stored: Box[] = []
  for (const box of [...list].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const above = stored.flatMap((other, index) => (other.y + other.h <= box.y && other.x < box.x + box.w && box.x < other.x + other.w ? [placed[index]!.y + placed[index]!.h + box.y - other.y - other.h] : []))
    const h = heights.get(box.id) ?? box.h
    stored.push(box)
    placed.push({ ...copy(box), y: above.length ? Math.max(...above) : box.y, h, minH: Math.min(box.minH, h) })
  }
  return list.map((box) => placed.find((entry) => entry.id === box.id)!)
}

/** The first free place from the top that is large enough, for a window that is added. */
export function firstFree(list: Rect[], w: number, h: number, cols: number): Rect {
  return freeFrom(list, w, h, cols, 0)
}

interface Pushed {
  list: Box[]
  cost: number
  far: number
}

// B gives way to P in one direction. Above its least size it stays and gives up room on the side that
// faces P; when that is not enough it moves, as it is or shrunk to its least size. Whatever B then lies
// on gives way the same way. Null when a window would leave the Desk.
function shove(list: Box[], held: Rect, at: number, way: Direction, cols: number, depth: number): Pushed | null {
  if (depth > 12) return null
  const start = list[at]
  const across = way === 'left' || way === 'right'
  const least = across ? start.minW : start.minH
  const spare = Math.max(0, (across ? start.w : start.h) - least)
  const need =
    way === 'right' ? held.x + held.w - start.x
    : way === 'left' ? start.x + start.w - held.x
    : way === 'down' ? held.y + held.h - start.y
    : start.y + start.h - held.y
  const ways = need <= spare ? [need] : spare ? [0, spare] : [0]
  let best: Pushed | null = null
  for (const give of ways) {
    let next = list.map(copy)
    const box = next[at]
    const move = need - give
    if (way === 'right') { box.x += need; box.w -= give }
    else if (way === 'left') { box.w -= give; box.x -= move }
    else if (way === 'down') { box.y += need; box.h -= give }
    else { box.h -= give; box.y -= move }
    if (box.x < 0 || box.x + box.w > cols || box.y < 0) continue
    let cost = (give * (move ? SQUEEZE : STAY) + move) * STEP
    let far = need * STEP
    let blocked = false
    for (let k = 0; k < next.length && !blocked; k += 1) {
      if (k === at || !overlaps(next[k], next[at])) continue
      const more = shove(next, next[at], k, way, cols, depth + 1)
      if (!more) blocked = true
      else {
        next = more.list
        cost += more.cost
        far += more.far
      }
    }
    if (!blocked && (!best || cost < best.cost)) best = { list: next, cost, far }
  }
  return best
}

// Every window under the held one gives way in the direction that costs the least in total.
function clear(base: Box[], held: Box, ways: Direction[], cols: number): Pushed | null {
  let list = base.filter((box) => box.id !== held.id).map(copy)
  let cost = 0
  let far = 0
  for (let guard = 0; guard < 60; guard += 1) {
    const at = list.findIndex((box) => overlaps(box, held))
    if (at < 0) return { list, cost, far }
    let best: Pushed | null = null
    for (const way of ways) {
      const got = shove(list, held, at, way, cols, 0)
      if (got && (!best || got.cost < best.cost)) best = got
    }
    if (!best) return null
    list = best.list
    cost += best.cost
    far += best.far
  }
  return null
}

// The nearest place within `reach` steps where the held window fits without touching anything.
function nearest(base: Box[], held: Box, reach: number, cols: number): (Rect & { far: number }) | null {
  const others = base.filter((box) => box.id !== held.id)
  let best: (Rect & { far: number }) | null = null
  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) {
      const spot = { x: held.x + dx, y: held.y + dy, w: held.w, h: held.h }
      if (spot.x < 0 || spot.x + spot.w > cols || spot.y < 0 || others.some((box) => overlaps(box, spot))) continue
      const far = Math.hypot(dx * STEP, dy * STEP)
      if (!best || far < best.far) best = { ...spot, far }
    }
  }
  return best
}

/**
 * Where the held window lands and what the others do. With `pull` (the ways a pulled edge presses) only
 * those ways are tried. Null when the windows in the way cannot give way without leaving the Desk.
 */
export function settle(base: Box[], held: Box, cols: number, pull: Direction[] | null = null): Placement | null {
  const rest = base.filter((box) => box.id !== held.id).map(copy)
  if (rest.every((box) => !overlaps(box, held))) return checked({ list: [...rest, held], placed: held }, cols)
  if (pull) {
    const pushed = clear(base, held, pull, cols)
    return pushed ? checked({ list: [...pushed.list, held], placed: held }, cols) : null
  }
  const pushed = clear(base, held, ALL_WAYS, cols)
  const gap = nearest(base, held, NEAR, cols)
  // Slipping into a gap next to the pointer wins when it moves less far than the others would give way.
  if (gap && (!pushed || gap.far <= pushed.far)) {
    const placed = { ...held, x: gap.x, y: gap.y }
    return checked({ list: [...rest, placed], placed }, cols)
  }
  return pushed ? checked({ list: [...pushed.list, held], placed: held }, cols) : null
}

// A placement that would overlap or leave the Desk is refused, whatever chain of pushes led to it.
function checked(result: Placement, cols: number): Placement | null {
  return isValid(result.list, cols) ? result : null
}

/**
 * The free room around one cell: as wide as its row is free and then as tall as that stays free, or the
 * other way round, whichever is larger. Below the last window the room is as tall as `own`. Null when
 * the cell is taken.
 */
export function room(base: Box[], id: string, cx: number, cy: number, own: Rect, cols: number): Rect | null {
  const others = base.filter((box) => box.id !== id)
  const free = (x0: number, y0: number, x1: number, y1: number) =>
    x0 >= 0 && x1 <= cols && y0 >= 0 && others.every((box) => !(box.x < x1 && x0 < box.x + box.w && box.y < y1 && y0 < box.y + box.h))
  if (!free(cx, cy, cx + 1, cy + 1)) return null
  const floor = others.reduce((low, box) => Math.max(low, box.y + box.h), 0)
  const grow = (wide: boolean): Rect => {
    const r = { x0: cx, x1: cx + 1, y0: cy, y1: cy + 1 }
    const across = () => {
      while (free(r.x0 - 1, r.y0, r.x0, r.y1)) r.x0 -= 1
      while (free(r.x1, r.y0, r.x1 + 1, r.y1)) r.x1 += 1
    }
    const along = () => {
      while (free(r.x0, r.y0 - 1, r.x1, r.y0)) r.y0 -= 1
      while (r.y1 < floor && free(r.x0, r.y1, r.x1, r.y1 + 1)) r.y1 += 1
    }
    if (wide) { across(); along() } else { along(); across() }
    if (r.y1 >= floor) r.y1 = Math.max(r.y1, r.y0 + own.h)
    return { x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 }
  }
  const wide = grow(true)
  const tall = grow(false)
  return tall.w * tall.h > wide.w * wide.h ? tall : wide
}

/** One moment of a drag: the window as it started, where the pointer puts it, and the cell under the pointer. */
export interface Drag {
  base: Box[]
  start: Box
  /** The place under the pointer at the window's own size. */
  plain: Rect
  cx: number
  cy: number
  /** True once the pointer held still for `DWELL` ms; the window then takes the whole free room. */
  full: boolean
}

/** Where a drag aims, before the others give way, and the free room a rest would take. */
export interface Aim {
  target: Box
  room: Rect | null
  /** Stays false while the window presses on a neighbor from the place it came from. */
  full: boolean
  /** True while the pointer is over the held window's old place and the window presses on a neighbor. */
  press: boolean
}

/**
 * Where the held window goes. Over another window: the plain place, and that one gives way. Over free room
 * the plain place fits into: the plain place, so white space stays possible. Over free room it sticks out
 * of: kept inside the room and shrunk to it. After holding still: the whole room.
 */
export function aim(drag: Drag, cols: number): Aim {
  const { base, start, plain, cx, cy } = drag
  const free = room(base, start.id, cx, cy, start, cols)
  const old = base.find((box) => box.id === start.id)
  const hits = base.some((box) => box.id !== start.id && overlaps(box, plain))
  const press = hits && !!old && cx >= old.x && cx < old.x + old.w && cy >= old.y && cy < old.y + old.h
  let full = drag.full
  let goal: Rect = plain
  if (!free || press) full = false
  else if (full) goal = { x: free.x, y: free.y, w: Math.max(start.minW, free.w), h: Math.max(start.minH, free.h) }
  else if (hits) {
    const w = Math.max(start.minW, Math.min(plain.w, free.w))
    const h = Math.max(start.minH, Math.min(plain.h, free.h))
    goal = { x: Math.max(free.x, Math.min(plain.x, free.x + free.w - w)), y: Math.max(free.y, Math.min(plain.y, free.y + free.h - h)), w, h }
  }
  const w = Math.min(goal.w, cols)
  const target = { ...start, x: Math.max(0, Math.min(goal.x, cols - w)), y: Math.max(0, goal.y), w, h: goal.h }
  return { target, room: free, full, press }
}

/** The plain place of a held window whose top left corner is at `left`, `top` px on the Desk. */
export function plainAt(start: Rect, left: number, top: number, cols: number): Rect {
  const w = Math.min(start.w, cols)
  return { x: Math.max(0, Math.min(cols - w, Math.round((left - INSET) / STEP))), y: Math.max(0, Math.round((top - INSET) / STEP)), w, h: start.h }
}

/**
 * Pulls one edge or corner by `dx`, `dy` steps. The edge goes as far as asked unless a neighbor cannot give
 * way; then it stops one step earlier, and so on. Gives the placement, at worst the window as it was.
 */
export function pullEdges(base: Box[], start: Box, edges: Edges, dx0: number, dy0: number, cols: number): Placement | null {
  const back = (value: number, k: number) => (value > 0 ? Math.max(0, value - k) : Math.min(0, value + k))
  const pull = edges.split('').map((edge) => EDGE_WAY[edge])
  for (let k = 0; k <= Math.max(Math.abs(dx0), Math.abs(dy0)); k += 1) {
    const dx = back(dx0, k)
    const dy = back(dy0, k)
    let { x, y, w, h } = start
    if (edges.includes('e')) w = Math.max(start.minW, Math.min(cols - x, w + dx))
    if (edges.includes('s')) h = Math.max(start.minH, h + dy)
    if (edges.includes('w')) {
      const left = Math.max(0, Math.min(x + w - start.minW, x + dx))
      w += x - left
      x = left
    }
    if (edges.includes('n')) {
      const top = Math.max(0, Math.min(y + h - start.minH, y + dy))
      h += y - top
      y = top
    }
    const out = settle(base, { ...start, x, y, w, h }, cols, pull)
    if (out) return out
  }
  return null
}

/**
 * One arrow key while a window is moved or sized with the keyboard: one step, or four with Shift. A step
 * that a neighbor cannot make room for is tried smaller. Null when no step is possible.
 */
export function keyStep(base: Box[], current: Box, mode: 'move' | 'size', dx: number, dy: number, shift: boolean, cols: number): Placement | null {
  for (let size = shift ? 4 : 1; size >= 1; size -= 1) {
    const sx = dx * size
    const sy = dy * size
    const goal =
      mode === 'move'
        ? { ...current, x: Math.max(0, Math.min(cols - current.w, current.x + sx)), y: Math.max(0, current.y + sy) }
        : { ...current, w: Math.max(current.minW, Math.min(cols - current.x, current.w + sx)), h: Math.max(current.minH, current.h + sy) }
    if (goal.x === current.x && goal.y === current.y && goal.w === current.w && goal.h === current.h) continue
    const out = settle(base, goal, cols, mode === 'move' ? ALL_WAYS : [sx ? 'right' : 'down'])
    if (out) return out
  }
  return null
}

/** A Move or Resize with the keyboard: the places when it began and where the window stands now. */
export interface KeySession {
  mode: 'move' | 'size'
  base: Box[]
  current: Box
  result: Placement | null
}

const KEY_WAYS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

/**
 * One key during a keyboard Move or Resize. Enter ends and keeps the places; Escape ends and keeps
 * nothing, so every window stands where it stood when the session began. Other keys are not taken.
 */
export function pressKey(session: KeySession, key: string, shift: boolean, cols: number): { taken: boolean; session: KeySession | null; keep: Box[] | null } {
  if (key === 'Enter') return { taken: true, session: null, keep: session.result?.list ?? null }
  if (key === 'Escape') return { taken: true, session: null, keep: null }
  const way = KEY_WAYS[key]
  if (!way) return { taken: false, session, keep: null }
  const out = keyStep(session.base, session.current, session.mode, way[0], way[1], shift, cols)
  return { taken: true, session: out ? { ...session, current: out.placed, result: out } : session, keep: null }
}

/** Tidy up, once and only when asked: windows slide up and then left until they meet another one. */
export function tidy(list: Box[], cols: number): Box[] {
  const sorted = arrange(list, cols).sort((a, b) => a.y - b.y || a.x - b.x)
  const free = (box: Box) => sorted.every((other) => other.id === box.id || !overlaps(other, box))
  for (const box of sorted) while (box.y > 0 && free({ ...box, y: box.y - 1 })) box.y -= 1
  for (const box of sorted) while (box.x > 0 && free({ ...box, x: box.x - 1 })) box.x -= 1
  return sorted
}

/**
 * The default layout is drawn for `BASE_COLUMNS` (or `fromCols`); on another width it starts scaled to
 * it, once. When a window would get narrower than its least width, nothing is scaled.
 */
export function fitColumns(list: Box[], cols: number, fromCols = BASE_COLUMNS): Box[] {
  if (cols === fromCols) return list.map(copy)
  const next = list.map((box) => {
    const left = Math.round((box.x * cols) / fromCols)
    return { ...box, x: left, w: Math.round(((box.x + box.w) * cols) / fromCols) - left }
  })
  return next.some((box) => box.w < box.minW) ? list.map(copy) : next
}

/** The columns and rows where an edge of the held window meets an edge of another, for guide lines. */
export function guides(list: Box[], held: Rect & { id: string }): { columns: number[]; rows: number[] } {
  const columns = new Set<number>()
  const rows = new Set<number>()
  for (const box of list) {
    if (box.id === held.id) continue
    for (const edge of [held.x, held.x + held.w]) if (edge === box.x || edge === box.x + box.w) columns.add(edge)
    for (const edge of [held.y, held.y + held.h]) if (edge === box.y || edge === box.y + box.h) rows.add(edge)
  }
  return { columns: [...columns].sort((a, b) => a - b), rows: [...rows].sort((a, b) => a - b) }
}
