import { describe, expect, it } from 'vitest'
import { aim, arrange, columnsFor, firstFree, fitColumns, fitHeights, guides, isValid, keyStep, overlaps, pressKey, pullEdges, room, settle, stack, tidy, type Box } from './grid'

const box = (id: string, x: number, y: number, w: number, h: number, minW = 4, minH = 3): Box => ({ id, x, y, w, h, minW, minH })
const at = (list: Box[], id: string) => list.find((entry) => entry.id === id)!
const place = (entry: Box) => [entry.x, entry.y, entry.w, entry.h]

describe('grid basics', () => {
  it('counts windows that only touch as apart', () => {
    expect(overlaps(box('a', 0, 0, 4, 4), box('b', 4, 0, 4, 4))).toBe(false)
    expect(overlaps(box('a', 0, 0, 4, 4), box('b', 3, 3, 4, 4))).toBe(true)
  })

  it('gives a phone the columns that fit, at least eight', () => {
    expect(columnsFor(370)).toBe(15)
    expect(columnsFor(100)).toBe(8)
    expect(columnsFor(1152)).toBe(48)
  })

  it('gives a wide Desk more columns than the default layout is drawn for', () => {
    expect(columnsFor(1440)).toBe(60)
    expect(columnsFor(1920)).toBe(80)
  })

  it('finds the first free place from the top', () => {
    const list = [box('a', 0, 0, 10, 5), box('b', 14, 0, 10, 5)]
    expect(firstFree(list, 4, 3, 24)).toEqual({ x: 10, y: 0, w: 4, h: 3 })
    expect(firstFree(list, 6, 3, 24)).toEqual({ x: 0, y: 5, w: 6, h: 3 })
  })
})

describe('arrange on a narrow Desk', () => {
  const overview = [box('files', 0, 0, 28, 15, 14, 11), box('start', 28, 0, 20, 15, 12, 8), box('runs', 0, 15, 28, 13, 14, 6), box('latest', 28, 15, 20, 13, 14, 6)]

  it('leaves an arrangement that fits as it is', () => {
    expect(arrange(overview, 48)).toEqual(overview)
  })

  it('stacks the windows that do not fit below, in their order, as wide as the Desk', () => {
    const shown = arrange(overview, 16)
    expect(shown.map((entry) => entry.id)).toEqual(['files', 'start', 'runs', 'latest'])
    expect(shown.map(place)).toEqual([[0, 0, 16, 15], [0, 15, 16, 15], [0, 30, 16, 13], [0, 43, 16, 13]])
  })
})

describe('windows as high as their content', () => {
  const overview = [box('files', 0, 0, 28, 14, 14, 11), box('start', 28, 0, 20, 14, 12, 8), box('runs', 0, 15, 28, 17, 14, 6), box('latest', 28, 14, 20, 17, 14, 6)]

  it('lets the windows below follow and keeps the free rows between two windows', () => {
    const shown = fitHeights(overview, new Map([['files', 8], ['start', 18], ['latest', 5]]))
    expect(shown.map(place)).toEqual([[0, 0, 28, 8], [28, 0, 20, 18], [0, 9, 28, 17], [28, 18, 20, 5]])
    expect(isValid(shown, 48)).toBe(true)
  })

  it('stacks every window over the whole width of a phone', () => {
    const shown = fitHeights(stack(overview, 15), new Map([['files', 6]]))
    expect(shown.map(place)).toEqual([[0, 0, 15, 6], [0, 6, 15, 14], [0, 20, 15, 17], [0, 37, 15, 17]])
  })
})

describe('dropping a window', () => {
  it('keeps the white space when the window lands in free room', () => {
    const base = [box('a', 0, 0, 8, 6), box('b', 30, 0, 8, 6)]
    const out = settle(base, { ...at(base, 'a'), x: 14, y: 2 }, 48)!
    expect(place(out.placed)).toEqual([14, 2, 8, 6])
    expect(place(at(out.list, 'b'))).toEqual([30, 0, 8, 6])
  })

  it('shrinks the window in the way first, on the side that faces the held one', () => {
    const base = [box('h', 0, 10, 6, 6), box('b', 12, 0, 12, 6, 6, 4)]
    const out = settle(base, { ...at(base, 'h'), x: 10, y: 0 }, 48)!
    expect(place(out.placed)).toEqual([10, 0, 6, 6])
    expect(place(at(out.list, 'b'))).toEqual([16, 0, 8, 6])
  })

  it('moves the window in the way only when shrinking is not enough', () => {
    const base = [box('h', 0, 10, 6, 6), box('b', 12, 0, 6, 6, 6, 6), box('far', 40, 20, 6, 6)]
    const out = settle(base, { ...at(base, 'h'), x: 10, y: 0 }, 48)!
    expect(place(at(out.list, 'b'))).toEqual([16, 0, 6, 6])
    expect(place(at(out.list, 'far'))).toEqual([40, 20, 6, 6])
  })

  it('passes the push on to the next window in the same direction', () => {
    const base = [box('wall', 0, 0, 10, 6, 10, 6), box('h', 0, 30, 6, 20), box('b', 12, 0, 6, 6, 6, 6), box('c', 18, 0, 6, 6, 6, 6)]
    const out = settle(base, { ...at(base, 'h'), x: 10, y: 0 }, 48)!
    expect(place(at(out.list, 'b'))).toEqual([16, 0, 6, 6])
    expect(place(at(out.list, 'c'))).toEqual([22, 0, 6, 6])
    expect(isValid(out.list, 48)).toBe(true)
  })

  it('slips into a gap next to the pointer when that moves less than pushing', () => {
    const base = [box('h', 0, 20, 8, 6), box('b', 10, 0, 10, 6, 10, 6)]
    const out = settle(base, { ...at(base, 'h'), x: 3, y: 0 }, 48)!
    expect(place(out.placed)).toEqual([2, 0, 8, 6])
    expect(place(at(out.list, 'b'))).toEqual([10, 0, 10, 6])
  })

  it('never pushes a window past the right edge of the Desk', () => {
    const base = [box('h', 0, 10, 6, 6), box('b', 18, 0, 6, 6, 6, 6)]
    const out = settle(base, { ...at(base, 'h'), x: 16, y: 0 }, 24)!
    expect(isValid(out.list, 24)).toBe(true)
    expect(at(out.list, 'b').x + at(out.list, 'b').w).toBeLessThanOrEqual(24)
  })
})

describe('pulling an edge', () => {
  it('presses only in its own direction and shrinks the neighbor', () => {
    const base = [box('a', 0, 0, 10, 6), box('b', 10, 0, 10, 6, 4, 3), box('below', 0, 6, 10, 6)]
    const out = pullEdges(base, at(base, 'a'), 'e', 4, 0, 48)!
    expect(place(out.placed)).toEqual([0, 0, 14, 6])
    expect(place(at(out.list, 'b'))).toEqual([14, 0, 6, 6])
    expect(place(at(out.list, 'below'))).toEqual([0, 6, 10, 6])
  })

  it('stops a step earlier where the neighbor cannot give way', () => {
    const base = [box('a', 0, 0, 10, 6), box('b', 12, 0, 12, 6, 12, 6)]
    const out = pullEdges(base, at(base, 'a'), 'e', 6, 0, 24)!
    expect(place(out.placed)).toEqual([0, 0, 12, 6])
    expect(place(at(out.list, 'b'))).toEqual([12, 0, 12, 6])
  })

  it('never makes a window smaller than its least size', () => {
    const base = [box('a', 0, 0, 10, 6, 6, 4)]
    expect(place(pullEdges(base, at(base, 'a'), 'w', 8, 0, 48)!.placed)).toEqual([4, 0, 6, 6])
    expect(place(pullEdges(base, at(base, 'a'), 'n', 0, 9, 48)!.placed)).toEqual([0, 2, 10, 4])
  })

  it('pulls a corner in both directions', () => {
    const base = [box('a', 2, 2, 10, 6)]
    expect(place(pullEdges(base, at(base, 'a'), 'se', 3, 2, 48)!.placed)).toEqual([2, 2, 13, 8])
    expect(place(pullEdges(base, at(base, 'a'), 'nw', -2, -2, 48)!.placed)).toEqual([0, 0, 12, 8])
  })

  it('pulls the bottom edge down without limit, pressing the window below', () => {
    const base = [box('a', 0, 0, 10, 6), box('b', 0, 6, 10, 6, 10, 6)]
    const out = pullEdges(base, at(base, 'a'), 's', 0, 5, 48)!
    expect(place(out.placed)).toEqual([0, 0, 10, 11])
    expect(place(at(out.list, 'b'))).toEqual([0, 11, 10, 6])
  })
})

describe('aiming a drag', () => {
  const base = [box('h', 0, 0, 8, 6, 6, 4), box('left', 10, 0, 6, 10), box('right', 26, 0, 6, 10)]
  const start = at(base, 'h')

  it('takes the plain place when it fits into the free room', () => {
    const got = aim({ base, start, plain: { x: 17, y: 1, w: 8, h: 6 }, cx: 18, cy: 1, full: false }, 48)
    expect(place(got.target)).toEqual([17, 1, 8, 6])
  })

  it('keeps the window inside the room it sticks out of and shrinks it to fit', () => {
    const got = aim({ base, start, plain: { x: 19, y: 1, w: 8, h: 6 }, cx: 20, cy: 1, full: false }, 48)
    expect(place(got.target)).toEqual([18, 1, 8, 6])
    const narrow = aim({ base: [start, box('left', 10, 0, 6, 10), box('right', 22, 0, 6, 10)], start, plain: { x: 17, y: 1, w: 8, h: 6 }, cx: 18, cy: 1, full: false }, 48)
    expect(place(narrow.target)).toEqual([16, 1, 6, 6])
  })

  it('takes the whole free room after holding still', () => {
    const got = aim({ base, start, plain: { x: 17, y: 1, w: 8, h: 6 }, cx: 18, cy: 1, full: true }, 48)
    expect(got.full).toBe(true)
    expect(place(got.target)).toEqual([16, 0, 10, 10])
  })

  it('does not grow when the cell under the pointer is taken', () => {
    const got = aim({ base, start, plain: { x: 9, y: 0, w: 8, h: 6 }, cx: 11, cy: 0, full: true }, 48)
    expect(got.full).toBe(false)
    expect(got.room).toBeNull()
    expect(place(got.target)).toEqual([9, 0, 8, 6])
  })

  it('gives room below the last window the height of the held one', () => {
    expect(room(base, 'h', 3, 12, start, 48)).toEqual({ x: 0, y: 10, w: 48, h: 6 })
  })
})

describe('keyboard steps', () => {
  const base = [box('a', 0, 0, 8, 6), box('b', 20, 0, 8, 6, 8, 6)]

  it('moves one step, or four with Shift', () => {
    expect(place(keyStep(base, at(base, 'a'), 'move', 1, 0, false, 48)!.placed)).toEqual([1, 0, 8, 6])
    expect(place(keyStep(base, at(base, 'a'), 'move', 0, 1, true, 48)!.placed)).toEqual([0, 4, 8, 6])
  })

  it('pushes the neighbor as a drag does', () => {
    const near = [box('a', 11, 0, 8, 6), box('b', 20, 0, 8, 6, 8, 6)]
    const out = keyStep(near, at(near, 'a'), 'move', 1, 0, true, 48)!
    expect(place(out.placed)).toEqual([15, 0, 8, 6])
    expect(isValid(out.list, 48)).toBe(true)
  })

  it('sizes from the right and lower edges and refuses what cannot change', () => {
    expect(place(keyStep(base, at(base, 'a'), 'size', 0, 1, false, 48)!.placed)).toEqual([0, 0, 8, 7])
    expect(keyStep(base, at(base, 'a'), 'move', -1, 0, false, 48)).toBeNull()
    expect(keyStep([box('a', 0, 0, 4, 3)], box('a', 0, 0, 4, 3), 'size', -1, 0, false, 48)).toBeNull()
  })
})

describe('keyboard sessions', () => {
  const near = [box('a', 11, 0, 8, 6), box('b', 20, 0, 8, 6, 8, 6)]
  const start = () => ({ mode: 'move' as const, base: near, current: at(near, 'a'), result: null })

  it('takes the arrow keys and keeps the places on Enter', () => {
    const moved = pressKey(start(), 'ArrowRight', true, 48)
    expect(moved.taken).toBe(true)
    expect(place(moved.session!.current)).toEqual([15, 0, 8, 6])
    const down = pressKey(moved.session!, 'ArrowDown', false, 48)
    expect(place(down.session!.current)).toEqual([15, 1, 8, 6])
    const kept = pressKey(down.session!, 'Enter', false, 48)
    expect(kept.session).toBeNull()
    expect(kept.keep).toEqual(down.session!.result!.list)
  })

  it('puts the window and the neighbor it pushed back on Escape', () => {
    const moved = pressKey(start(), 'ArrowRight', true, 48)
    expect(place(at(moved.session!.result!.list, 'b'))).not.toEqual([20, 0, 8, 6])
    const back = pressKey(moved.session!, 'Escape', false, 48)
    expect(back).toEqual({ taken: true, session: null, keep: null })
    expect(near.map(place)).toEqual([[11, 0, 8, 6], [20, 0, 8, 6]])
  })

  it('leaves other keys to the page', () => {
    const session = start()
    expect(pressKey(session, 'a', false, 48)).toEqual({ taken: false, session, keep: null })
  })
})

describe('tidy, fit and guides', () => {
  it('slides windows up and then left until they meet another one', () => {
    const out = tidy([box('a', 3, 4, 6, 4), box('b', 20, 9, 6, 4)], 48)
    expect(out.map(place)).toEqual([[0, 0, 6, 4], [6, 0, 6, 4]])
  })

  it('scales the default layout to the Desk once, unless a window would get too narrow', () => {
    const list = [box('a', 0, 0, 28, 6, 14, 4), box('b', 28, 0, 20, 6, 12, 4)]
    expect(fitColumns(list, 40).map(place)).toEqual([[0, 0, 23, 6], [23, 0, 17, 6]])
    expect(fitColumns(list, 20).map(place)).toEqual(list.map(place))
  })

  it('scales a layout from the width it was stored for', () => {
    const list = [box('a', 0, 0, 41, 6, 14, 4), box('b', 41, 0, 29, 6, 12, 4)]
    expect(fitColumns(list, 48, 70).map(place)).toEqual([[0, 0, 28, 6], [28, 0, 20, 6]])
    expect(fitColumns(list, 70, 70).map(place)).toEqual(list.map(place))
  })

  it('names the lines where edges meet', () => {
    const list = [box('a', 0, 0, 10, 6), box('b', 10, 8, 6, 6)]
    expect(guides(list, { id: 'h', x: 10, y: 0, w: 6, h: 8 })).toEqual({ columns: [10, 16], rows: [0, 8] })
  })
})
