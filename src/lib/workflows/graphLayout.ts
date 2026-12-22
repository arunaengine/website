// Places the cards of a workflow graph: left to right while one row fits the canvas, else straight
// down, so every graph reads in one direction and no wire runs back over it.
import dagre from 'dagre'

export type Direction = 'right' | 'down'

export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

/** The size of a card, which follows the direction when its ports change sides. */
export type SizeOf = (id: string, direction: Direction) => Size

export interface GraphLayout {
  direction: Direction
  places: Record<string, Point>
  /** Where a wire that passes other cards runs, by `wireKey`. */
  bends: Record<string, Point[]>
}

export interface GraphWire {
  from: string
  to: string
}

/** The gap between two layers and between two cards of one layer. */
export const GAPS: Record<Direction, { layer: number; card: number }> = {
  right: { layer: 48, card: 24 },
  down: { layer: 44, card: 24 },
}

export const wireKey = (from: string, to: string) => `${from}->${to}`

/**
 * Lays a graph out for a canvas `room` units wide; without a room it stays one row. `only` keeps
 * the direction of cards a person has moved.
 */
export function layGraph(ids: readonly string[], wires: readonly GraphWire[], sizeOf: SizeOf, room = 0, only?: Direction): GraphLayout {
  const row = placeCards(ids, wires, sizeOf, 'right')
  if (only === 'right' || (!only && (!room || row.width <= room))) return row.layout
  const column = placeCards(ids, wires, sizeOf, 'down')
  return !room || column.width <= room ? column.layout : wrapLayers(ids, wires, column.layout, sizeOf, room)
}

/** A wire through its bends; every stretch leaves and arrives along the reading direction. */
export function wirePath(points: readonly Point[], direction: Direction): string {
  let at = points[0]!
  let path = `M${at.x} ${at.y}`
  for (const next of points.slice(1)) {
    const half = direction === 'right' ? (next.x - at.x) / 2 : (next.y - at.y) / 2
    path += direction === 'right'
      ? `C${at.x + half} ${at.y} ${next.x - half} ${next.y} ${next.x} ${next.y}`
      : `C${at.x} ${at.y + half} ${next.x} ${next.y - half} ${next.x} ${next.y}`
    at = next
  }
  return path
}

// ── The sizes of the cards ───────────────────────────────────────────────────

const HEAD = 58
const LINE = 20
const PORT = 20
/** The width of one letter of a port name, and of a card's name with some room to wrap. */
const PORT_LETTER = 7.2
const NAME_LETTER = 7.9
const WIDEST = 400

/** On a phone two cards stand beside each other at full size, so a fork reads as a fork. */
export const cardWidth = (room: number) => (room && room < 480 ? Math.max(120, Math.min(156, Math.floor((room - GAPS.down.card) / 2))) : 200)

/** A card with a name and one line below it; a long name takes a second line. */
export function smallCard(name: string, room: number, extra = 0): Size {
  const width = cardWidth(room)
  return { width, height: HEAD + extra + (name.length * NAME_LETTER > width - 66 ? LINE : 0) }
}

/** A card that names its ports: at its sides, or at its top and bottom edge. */
export function portCard(name: string, inputs: readonly string[], outputs: readonly string[], direction: Direction, room: number, extra = 0): Size {
  const letters = (names: readonly string[]) => Math.max(0, ...names.map((port) => port.length))
  const inLine = (names: readonly string[]) => names.reduce((sum, port) => sum + port.length * PORT_LETTER + 10, 0)
  const wanted = direction === 'right' ? (letters(inputs) + letters(outputs)) * PORT_LETTER + 44 : Math.max(inLine(inputs), inLine(outputs))
  const width = Math.round(Math.max(cardWidth(room), Math.min(wanted, WIDEST, room || WIDEST)))
  const ports = direction === 'right' ? Math.max(inputs.length, outputs.length) * PORT + 9 : (inputs.length ? PORT : 0) + (outputs.length ? PORT : 0) - 4
  return { width, height: smallCard(name, room, extra).height + ports }
}

/** A card that says in a sentence of its own what it does, such as a trigger or a later step. */
export function lineCard(line: string, warning = ''): Size {
  const lines = (text: string) => Math.ceil(text.length / 36)
  return { width: 240, height: HEAD + 6 + 16 * lines(line) + (warning ? 14 + 16 * lines(warning) : 0) }
}

/** The conditions grow with their rows, and with the choice whether all or one must hold. */
export function conditionsCard(rows: number, mode: boolean): Size {
  return { width: rows ? 260 : 200, height: HEAD + 26 + 66 * rows + (mode ? 42 : 0) }
}

// ── The two directions ───────────────────────────────────────────────────────

function placeCards(ids: readonly string[], wires: readonly GraphWire[], sizeOf: SizeOf, direction: Direction): { layout: GraphLayout; width: number } {
  const right = direction === 'right'
  const gaps = GAPS[direction]
  const graph = new dagre.graphlib.Graph()
  graph.setGraph({ rankdir: right ? 'LR' : 'TB', ranksep: gaps.layer, nodesep: gaps.card, edgesep: gaps.card })
  graph.setDefaultEdgeLabel(() => ({}))
  const known = new Set(ids)
  for (const id of ids) graph.setNode(id, { ...sizeOf(id, direction) })
  for (const wire of wires) if (known.has(wire.from) && known.has(wire.to)) graph.setEdge(wire.from, wire.to)
  dagre.layout(graph)
  const places: Record<string, Point> = {}
  // Each layer as the band its cards take along the reading direction.
  const layers = new Map<number, number>()
  const along = (point: Point) => Math.round(right ? point.x : point.y)
  for (const id of ids) {
    const card = graph.node(id)
    places[id] = { x: Math.round(card.x - card.width / 2), y: Math.round(card.y - card.height / 2) }
    layers.set(along(card), Math.max(layers.get(along(card)) ?? 0, (right ? card.width : card.height) / 2))
  }
  const bends: Record<string, Point[]> = {}
  for (const { v, w } of graph.edges()) {
    const [start, end] = [along(graph.node(v)), along(graph.node(w))]
    const passed = (graph.edge(v, w).points as Point[]).filter((point) => layers.has(along(point)) && along(point) > start && along(point) < end)
    if (!passed.length) continue
    bends[wireKey(v, w)] = passed.flatMap((point) => {
      const half = layers.get(along(point))!
      return right ? [{ x: point.x - half, y: point.y }, { x: point.x + half, y: point.y }] : [{ x: point.x, y: point.y - half }, { x: point.x, y: point.y + half }]
    })
  }
  return { layout: { direction, places, bends }, width: graph.graph().width ?? 0 }
}

/** Breaks each layer wider than the canvas into lines and centers them below each other. */
function wrapLayers(ids: readonly string[], wires: readonly GraphWire[], laid: GraphLayout, sizeOf: SizeOf, room: number): GraphLayout {
  const gaps = GAPS.down
  const layers = new Map<number, string[]>()
  for (const id of ids) {
    const middle = Math.round(laid.places[id]!.y + sizeOf(id, 'down').height / 2)
    layers.set(middle, [...(layers.get(middle) ?? []), id])
  }
  const places: Record<string, Point> = {}
  const rows: Row[] = []
  let top = 0
  for (const [, cards] of [...layers].sort(([left], [right]) => left - right)) {
    const lines: string[][] = []
    let used = Infinity
    for (const id of cards.sort((left, right) => laid.places[left]!.x - laid.places[right]!.x)) {
      const { width } = sizeOf(id, 'down')
      if (used + gaps.card + width > room) {
        lines.push([])
        used = -gaps.card
      }
      lines.at(-1)!.push(id)
      used += gaps.card + width
    }
    for (const line of lines) {
      const sizes = line.map((id) => sizeOf(id, 'down'))
      let left = -(sizes.reduce((sum, size) => sum + size.width, 0) + gaps.card * (line.length - 1)) / 2
      const height = Math.max(...sizes.map((size) => size.height))
      const lanes = [left - gaps.card / 2, ...sizes.map((size, index) => left + sizes.slice(0, index + 1).reduce((sum, { width }) => sum + width + gaps.card, 0) - gaps.card / 2)]
      rows.push({ cards: line, top, bottom: top + height, lanes })
      line.forEach((id, index) => {
        places[id] = { x: Math.round(left), y: top }
        left += sizes[index]!.width + gaps.card
      })
      top += height + gaps.layer
    }
  }
  return { direction: 'down', places, bends: passing(rows, wires, (id) => places[id]!.x + sizeOf(id, 'down').width / 2) }
}

interface Row {
  cards: string[]
  top: number
  bottom: number
  /** Where a wire passes this row: beside its cards and between them. */
  lanes: number[]
}

/** Leads each wire past the rows between its ends, through the lane nearest to where it comes from. */
function passing(rows: readonly Row[], wires: readonly GraphWire[], middle: (id: string) => number): Record<string, Point[]> {
  const rowOf = (id: string) => rows.findIndex((row) => row.cards.includes(id))
  const bends: Record<string, Point[]> = {}
  for (const { from, to } of wires) {
    const [start, end] = [rowOf(from), rowOf(to)]
    if (start < 0 || end - start < 2) continue
    let x = middle(from)
    bends[wireKey(from, to)] = rows.slice(start + 1, end).flatMap(({ top, bottom, lanes }) => {
      x = lanes.reduce((best, lane) => (Math.abs(lane - x) < Math.abs(best - x) ? lane : best))
      return [{ x, y: top }, { x, y: bottom }]
    })
  }
  return bends
}
