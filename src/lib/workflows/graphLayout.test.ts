import { describe, expect, it } from 'vitest'
import { GAPS, layGraph, portCard, smallCard, wireKey, wirePath, type Direction, type GraphWire } from './graphLayout'

const CARD = { width: 200, height: 56 }
const sizeOf = () => CARD
const chain = (count: number) => {
  const ids = Array.from({ length: count }, (_, index) => `step${index}`)
  return { ids, wires: ids.slice(1).map((to, index): GraphWire => ({ from: ids[index]!, to })) }
}

describe('the reading direction of a workflow graph', () => {
  it('stays one row while that fits, or while the canvas is not measured', () => {
    const { ids, wires } = chain(4)
    for (const room of [0, 4 * CARD.width + 3 * GAPS.right.layer]) {
      const { direction, places } = layGraph(ids, wires, sizeOf, room)
      expect(direction).toBe('right')
      expect(new Set(ids.map((id) => places[id]!.y)).size).toBe(1)
      expect(ids.map((id) => places[id]!.x)).toEqual([0, 248, 496, 744])
    }
  })

  it('runs straight down when the row does not fit, each step below the one before', () => {
    const { ids, wires } = chain(5)
    const { direction, places } = layGraph(ids, wires, sizeOf, 700)
    expect(direction).toBe('down')
    expect(new Set(ids.map((id) => places[id]!.x)).size).toBe(1)
    expect(ids.map((id) => places[id]!.y)).toEqual([0, 1, 2, 3, 4].map((step) => step * (CARD.height + GAPS.down.layer)))
  })

  it('never puts a step before its producer, in either direction', () => {
    const wires = [['reads', 'trim'], ['trim', 'check'], ['trim', 'trimmed'], ['check', 'report'], ['trim', 'report'], ['report', 'page']].map(([from, to]) => ({ from: from!, to: to! }))
    const ids = [...new Set(wires.flatMap(({ from, to }) => [from, to]))]
    for (const [room, along] of [[0, 'x'], [450, 'y']] as const) {
      const { places } = layGraph(ids, wires, sizeOf, room)
      for (const { from, to } of wires) expect(places[to]![along], `${from} to ${to}`).toBeGreaterThan(places[from]![along])
    }
  })

  it('keeps the direction of cards a person moved', () => {
    const { ids, wires } = chain(5)
    expect(layGraph(ids, wires, sizeOf, 300, 'right').direction).toBe('right')
    expect(layGraph(ids, wires, sizeOf, 3000, 'down').direction).toBe('down')
  })
})

describe('the room of the cards', () => {
  const apart = (ids: string[], direction: Direction, places: Record<string, { x: number; y: number }>, size: (id: string, direction: Direction) => { width: number; height: number }) => {
    for (const left of ids) for (const right of ids) {
      if (left >= right) continue
      const [a, b, one, two] = [places[left]!, places[right]!, size(left, direction), size(right, direction)]
      expect(a.x + one.width <= b.x || b.x + two.width <= a.x || a.y + one.height <= b.y || b.y + two.height <= a.y, `${left} and ${right}`).toBe(true)
    }
  }

  it('keeps tool cards with many ports apart from their neighbors', () => {
    const ids = ['input', 'fastp', 'fastqc', 'output']
    const size = (id: string, direction: Direction) => (id.startsWith('fast') ? portCard(id, ['reads'], ['trimmed', 'html', 'json'], direction, 0) : smallCard(id, 0))
    for (const only of ['right', 'down'] as const) apart(ids, only, layGraph(ids, [{ from: 'input', to: 'fastp' }], size, 0, only).places, size)
  })

  it('breaks a layer wider than the canvas into lines that fit', () => {
    const inputs = Array.from({ length: 7 }, (_, index) => `input${index}`)
    const ids = [...inputs, 'align', 'count', 'plot', 'report']
    const wires = [...inputs.map((from) => ({ from, to: 'align' })), { from: 'align', to: 'count' }, { from: 'count', to: 'plot' }, { from: 'plot', to: 'report' }]
    const { direction, places } = layGraph(ids, wires, sizeOf, 700)
    expect(direction).toBe('down')
    apart(ids, direction, places, sizeOf)
    const left = Math.min(...ids.map((id) => places[id]!.x))
    expect(Math.max(...ids.map((id) => places[id]!.x + CARD.width)) - left).toBeLessThanOrEqual(700)
  })

  it('draws a fork as a fork on every phone, and never leads a wire through a card it does not belong to', () => {
    const wires = [['reads', 'trim'], ['trim', 'check'], ['trim', 'trimmed'], ['trim', 'stats'], ['check', 'report'], ['report', 'page']].map(([from, to]) => ({ from: from!, to: to! }))
    const ids = [...new Set(wires.flatMap(({ from, to }) => [from, to]))]
    for (const room of [302, 317, 332, 356]) {
      const size = (id: string, direction: Direction) => (['trim', 'check', 'report'].includes(id) ? portCard(id, ['reads'], id === 'trim' ? ['trimmed', 'html'] : ['report'], direction, room) : smallCard(id, room))
      const { places, bends } = layGraph(ids, wires, size, room)
      expect(places.check!.y, `${room} wide`).toBe(places.trimmed!.y)
      for (const { from, to } of wires) {
        const ends = [from, to].map((id, end) => ({ x: places[id]!.x + size(id, 'down').width / 2, y: places[id]!.y + (end ? 0 : size(id, 'down').height) }))
        const line = [ends[0]!, ...(bends[wireKey(from, to)] ?? []), ends[1]!]
        for (const id of ids) {
          if (id === from || id === to) continue
          const [box, { width, height }] = [places[id]!, size(id, 'down')]
          const through = line.slice(1).some((next, index) => Array.from({ length: 21 }, (_, step) => step / 20).some((part) => {
            const [x, y] = [line[index]!.x + (next.x - line[index]!.x) * part, line[index]!.y + (next.y - line[index]!.y) * part]
            return x > box.x && x < box.x + width && y > box.y && y < box.y + height
          }))
          expect(through, `${from} to ${to} through ${id} at ${room}`).toBe(false)
        }
      }
    }
  })

  it('leads a wire past the cards between its ends', () => {
    const wires = [{ from: 'trim', to: 'check' }, { from: 'check', to: 'report' }, { from: 'trim', to: 'report' }]
    const { places, bends } = layGraph(['trim', 'check', 'report'], wires, sizeOf)
    expect(Object.keys(bends)).toEqual([wireKey('trim', 'report')])
    const [enters, leaves] = bends[wireKey('trim', 'report')]!
    expect(enters!.x).toBeLessThanOrEqual(places.check!.x)
    expect(leaves!.x).toBeGreaterThanOrEqual(places.check!.x + CARD.width)
    expect(enters!.y < places.check!.y || enters!.y > places.check!.y + CARD.height).toBe(true)
  })

  it('draws a wire between aligned cards as a straight line', () => {
    expect(wirePath([{ x: 0, y: 10 }, { x: 40, y: 10 }], 'right')).toBe('M0 10C20 10 20 10 40 10')
    expect(wirePath([{ x: 5, y: 0 }, { x: 5, y: 40 }], 'down')).toBe('M5 0C5 20 5 20 5 40')
  })
})
