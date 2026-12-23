import { describe, expect, it } from 'vitest'
import {
  arrowStep,
  besideWidth,
  canDock,
  clearWidth,
  CORNER,
  DOCK,
  fitDock,
  fitPlace,
  isPhone,
  movePlace,
  readFrame,
  sizePlace,
  START,
  type Edge,
  type Place,
  type View,
} from './windowPlace'

const desk: View = { width: 1440, height: 900 }

/** The four sides in browser coordinates, to see which of them moved. */
function sides(place: Place, view: View) {
  return {
    left: view.width - place.right - place.width,
    top: view.height - place.bottom - place.height,
    right: view.width - place.right,
    bottom: view.height - place.bottom,
  }
}

function inside(place: Place, view: View): boolean {
  const { left, top, right, bottom } = sides(place, view)
  return left >= 0 && top >= 0 && right <= view.width && bottom <= view.height
}

describe('the floating window', () => {
  it('opens in the corner of the button at its full size where there is room', () => {
    expect(fitPlace(START, desk)).toEqual({ right: CORNER, bottom: CORNER, width: 420, height: 640 })
  })

  it('gives up height in a low browser window', () => {
    expect(fitPlace(START, { width: 1280, height: 600 })).toEqual({ right: CORNER, bottom: 8, width: 420, height: 584 })
  })

  it('stays inside the browser however far it is moved', () => {
    for (const [dx, dy] of [[-5000, 0], [5000, 0], [0, -5000], [0, 5000], [-5000, -5000]]) {
      const moved = movePlace(START, dx!, dy!, desk)
      expect(inside(moved, desk)).toBe(true)
      expect([moved.width, moved.height]).toEqual([420, 640])
    }
  })

  it('comes back into a browser window that became smaller', () => {
    const far = movePlace(START, -900, -200, desk)
    const small = { width: 900, height: 620 }
    expect(inside(fitPlace(far, small), small)).toBe(true)
  })

  it('pulls one edge and leaves the opposite side in place', () => {
    const from = movePlace(START, -300, -100, desk)
    const before = sides(from, desk)
    const pulls: Array<[Edge, number, number, Partial<ReturnType<typeof sides>>]> = [
      ['w', -40, 0, { left: before.left - 40 }],
      ['e', 40, 0, { right: before.right + 40 }],
      ['n', 0, -30, { top: before.top - 30 }],
      ['s', 0, 30, { bottom: before.bottom + 30 }],
      ['nw', -40, -30, { left: before.left - 40, top: before.top - 30 }],
      ['se', 40, 30, { right: before.right + 40, bottom: before.bottom + 30 }],
    ]
    for (const [edge, dx, dy, moved] of pulls) {
      expect(sides(sizePlace(from, edge, dx, dy, desk), desk)).toEqual({ ...before, ...moved })
    }
  })

  it('stops at its least size and at the edge of the browser without sliding away', () => {
    const before = sides(START, desk)
    const least = sizePlace(START, 'nw', 5000, 5000, desk)
    expect([least.width, least.height]).toEqual([340, 360])
    expect(sides(least, desk)).toMatchObject({ right: before.right, bottom: before.bottom })
    const most = sizePlace(START, 'nw', -5000, -5000, desk)
    expect(sides(most, desk)).toEqual({ left: 8, top: 8, right: before.right, bottom: before.bottom })
    const narrow = sizePlace(movePlace(START, -300, 0, desk), 'e', -5000, 0, desk)
    expect(narrow.width).toBe(340)
    expect(sides(narrow, desk).left).toBe(sides(movePlace(START, -300, 0, desk), desk).left)
  })

  it('takes steps from the arrow keys only', () => {
    expect(arrowStep('ArrowLeft', false)).toEqual({ dx: -16, dy: 0 })
    expect(arrowStep('ArrowDown', true)).toEqual({ dx: 0, dy: 80 })
    expect(arrowStep('Enter', false)).toBeNull()
  })

  it('fills a phone', () => {
    expect(isPhone({ width: 390, height: 844 })).toBe(true)
    expect(isPhone({ width: 768, height: 1024 })).toBe(false)
  })
})

describe('the docked window', () => {
  it('is offered only where the page keeps its room', () => {
    expect(canDock(desk)).toBe(true)
    expect(canDock({ width: 1366, height: 768 })).toBe(true)
    expect(canDock({ width: 1280, height: 800 })).toBe(false)
  })

  it('never takes the room of the page', () => {
    expect(fitDock(DOCK.start, desk)).toBe(400)
    expect(fitDock(2000, desk)).toBe(416)
    expect(fitDock(2000, { width: 2560, height: 1440 })).toBe(640)
    expect(fitDock(10, desk)).toBe(340)
  })
})

describe('the file transfers', () => {
  it('move beside a window that stands in their corner, and only then', () => {
    expect(clearWidth(START, desk)).toBe(440)
    expect(clearWidth(movePlace(START, -600, 0, desk), desk)).toBe(0)
    // Too narrow for both side by side.
    expect(clearWidth(START, { width: 780, height: 900 })).toBe(0)
  })
})

describe('a dialog of the page', () => {
  it('stands beside a window that would cover it, where the room allows it', () => {
    expect(besideWidth(START, desk)).toBe(440)
    expect(besideWidth(START, { width: 1280, height: 800 })).toBe(440)
    // Nothing would be covered, and too narrow for both side by side.
    expect(besideWidth(START, { width: 1920, height: 1080 })).toBe(0)
    expect(besideWidth(START, { width: 1024, height: 768 })).toBe(0)
  })
})

describe('the stored frame', () => {
  it('reads back what was stored', () => {
    const frame = { place: { right: 40, bottom: 60, width: 500, height: 700 }, docked: true, dock: 420 }
    expect(readFrame(JSON.stringify(frame))).toEqual(frame)
  })

  it('starts plain on nothing, damage and values that are no numbers', () => {
    const plain = { place: null, docked: false, dock: DOCK.start }
    expect(readFrame('')).toEqual(plain)
    expect(readFrame('{')).toEqual(plain)
    expect(readFrame('null')).toEqual(plain)
    expect(readFrame('{"place":{"right":"4","bottom":1,"width":2,"height":3},"docked":"yes","dock":null}')).toEqual(plain)
  })
})
