// Many seeded sequences of drags, edge pulls and keyboard steps on random layouts, each checked for the
// rules that must always hold, independent of the fixed cases in grid.test.ts.
import { describe, expect, it } from 'vitest'
import { aim, firstFree, keyStep, overlaps, pullEdges, settle, tidy, type Box, type Edges, type Placement, type Rect } from './grid'

const SEQUENCES = 3000
const STEPS = 12

// mulberry32: a small 32 bit generator, so every failure names a seed that repeats it.
function generator(seed: number) {
  let state = seed
  return (n: number) => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n)
  }
}

type Random = ReturnType<typeof generator>

function randomLayout(rnd: Random, cols: number): Box[] {
  const list: Box[] = []
  const count = 1 + rnd(9)
  for (let i = 0; i < count; i += 1) {
    const minW = 4 + rnd(Math.min(cols, 14) - 3)
    const minH = 3 + rnd(8)
    const w = Math.min(cols, minW + rnd(12))
    const h = minH + rnd(10)
    const wanted = { x: rnd(cols - w + 1), y: rnd(30), w, h }
    const spot = list.every((other) => !overlaps(other, wanted)) ? wanted : firstFree(list, w, h, cols)
    list.push({ id: `w${i}`, ...spot, minW, minH })
  }
  return list
}

function hull(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h

/** The broken rules of one result, as sentences; empty when every rule holds. */
function broken(before: Box[], after: Box[], held: string, cols: number): string[] {
  const out: string[] = []
  for (let i = 0; i < after.length; i += 1) {
    const box = after[i]
    if (box.x < 0 || box.y < 0 || box.x + box.w > cols) out.push(`${box.id} leaves the grid`)
    if (box.w < box.minW || box.h < box.minH) out.push(`${box.id} is below its least size`)
    for (let k = i + 1; k < after.length; k += 1) if (overlaps(box, after[k])) out.push(`${box.id} overlaps ${after[k].id}`)
  }
  if (after.length !== before.length) out.push('a window was lost or added')
  // A window that changed lay in the way: under the held window's new place, or where another changed window went.
  const changed = after.filter((box) => !same(box, before.find((old) => old.id === box.id)!))
  for (const box of changed) {
    if (box.id === held) continue
    const old = before.find((entry) => entry.id === box.id)!
    const reasons = changed.filter((other) => other.id !== box.id).map((other) => (other.id === held ? other : hull(before.find((entry) => entry.id === other.id)!, other)))
    if (!reasons.some((reason) => overlaps(old, reason))) out.push(`${box.id} moved though it was not in the way`)
  }
  return out
}

interface Step {
  kind: string
  result: Placement | null
  /** Where the held window had to end, when that is known: the aimed place, or a slip of at most two steps. */
  goal: Rect | null
  slip: boolean
}

function randomStep(rnd: Random, list: Box[], cols: number): Step & { held: string } {
  const start = list[rnd(list.length)]
  const kind = ['drag', 'drag', 'edge', 'keys'][rnd(4)]
  if (kind === 'drag') {
    let result: Placement | null = null
    let goal: Rect | null = null
    for (let moment = 0, moments = 1 + rnd(4); moment < moments; moment += 1) {
      const w = Math.min(start.w, cols)
      const plain = { x: rnd(cols - w + 1), y: Math.max(0, start.y + rnd(31) - 15), w, h: start.h }
      const target = aim({ base: list, start, plain, cx: plain.x + rnd(plain.w), cy: plain.y, full: moment === moments - 1 && rnd(4) === 0 }, cols).target
      const out = settle(list, target, cols)
      if (out) {
        result = out
        goal = target
      }
    }
    return { held: start.id, kind, result, goal, slip: true }
  }
  if (kind === 'edge') {
    const edges = (['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as Edges[])[rnd(8)]
    return { held: start.id, kind, result: pullEdges(list, start, edges, rnd(31) - 15, rnd(21) - 10, cols), goal: null, slip: false }
  }
  let current = start
  let result: Placement | null = null
  const mode = rnd(2) ? 'move' : 'size'
  for (let press = 0, presses = 1 + rnd(6); press < presses; press += 1) {
    const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]][rnd(4)]
    const out = keyStep(list, current, mode, dx, dy, rnd(3) === 0, cols)
    if (out) {
      result = out
      current = out.placed
    }
  }
  return { held: start.id, kind, result, goal: null, slip: false }
}

describe('placement rules on random layouts', () => {
  it(`hold for ${SEQUENCES} seeded sequences of ${STEPS} changes`, () => {
    const failures: string[] = []
    let changes = 0
    for (let seed = 1; seed <= SEQUENCES && failures.length < 5; seed += 1) {
      const rnd = generator(seed)
      const cols = 16 + rnd(49)
      let list = randomLayout(rnd, cols)
      expect(broken(list, list, '', cols), `seed ${seed} starts broken`).toEqual([])
      for (let step = 0; step < STEPS; step += 1) {
        const move = randomStep(rnd, list, cols)
        if (!move.result) continue
        const next = move.result.list
        const problems = broken(list, next, move.held, cols)
        const placed = next.find((entry) => entry.id === move.held)!
        if (move.goal) {
          const near = Math.abs(placed.x - move.goal.x) <= 2 && Math.abs(placed.y - move.goal.y) <= 2
          if (placed.w !== move.goal.w || placed.h !== move.goal.h || !(same(placed, move.goal) || (move.slip && near))) problems.push(`${move.held} did not end where it was dropped`)
        }
        if (problems.length) failures.push(`seed ${seed}, step ${step} (${move.kind}): ${problems.join('; ')}`)
        list = next.map((entry) => ({ ...entry }))
        changes += 1
      }
      const tidied = tidy(list, cols)
      if (broken(list, tidied, '', cols).some((problem) => !problem.includes('not in the way'))) failures.push(`seed ${seed}: tidy broke a rule`)
    }
    expect(failures).toEqual([])
    expect(changes).toBeGreaterThan(SEQUENCES * 4)
  })
})
