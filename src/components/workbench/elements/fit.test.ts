import { describe, expect, it } from 'vitest'
import { cardsThatFit, fitNumber, missingLines, rowsThatFit, rowsWithFoot, type NumberParts } from './fit'

const parts = (over: Partial<NumberParts> = {}): NumberParts => ({ value: 36, line: 32, shortLine: 32, leastLine: 16, guard: true, sentence: 32, gap: 4, padding: 16, ...over })

describe('what a Number shows in its room', () => {
  it('shows everything where there is room', () => {
    expect(fitNumber(200, parts())).toEqual({ line: 'full', sentence: true, scroll: false })
  })

  it('drops the sentence first, then shortens the line, and keeps the value and a guarding line', () => {
    // value 36 + line 32 + sentence 32 + 2 gaps + padding = 124
    expect(fitNumber(123, parts())).toEqual({ line: 'full', sentence: false, scroll: false })
    expect(fitNumber(87, parts({ shortLine: 16 }))).toEqual({ line: 'short', sentence: false, scroll: false })
    expect(fitNumber(87, parts())).toEqual({ line: 'least', sentence: false, scroll: false })
    expect(fitNumber(72, parts())).toEqual({ line: 'least', sentence: false, scroll: false })
    expect(fitNumber(71, parts())).toEqual({ line: 'least', sentence: false, scroll: true })
  })

  it('lets a line that guards nothing go before it scrolls', () => {
    expect(fitNumber(60, parts({ guard: false }))).toEqual({ line: null, sentence: false, scroll: false })
    expect(fitNumber(51, parts({ guard: false }))).toEqual({ line: null, sentence: false, scroll: true })
  })

  it('never shows less than the value, for any room and any parts (2,000 cases)', () => {
    let seed = 3
    const next = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    for (let n = 0; n < 2000; n++) {
      const given = parts({ line: next() < 0.3 ? null : 16 + Math.floor(next() * 40), sentence: next() < 0.3 ? null : 16 + Math.floor(next() * 50), guard: next() < 0.5 })
      given.shortLine = given.line === null ? null : Math.min(given.line, 32)
      given.leastLine = given.line === null ? null : Math.min(given.line, 16)
      const room = Math.floor(next() * 200)
      const fit = fitNumber(room, given)
      const line = fit.line === 'full' ? given.line : fit.line === 'short' ? given.shortLine : fit.line === 'least' ? given.leastLine : null
      const shown = given.padding + given.value + (line === null ? 0 : line + given.gap) + (fit.sentence ? given.sentence! + given.gap : 0)
      if (!fit.scroll) expect(shown).toBeLessThanOrEqual(room)
      if (given.guard && given.line !== null) expect(fit.line).not.toBeNull()
      if (fit.sentence) expect(fit.line === null ? given.line === null : fit.line === 'full').toBe(true)
    }
  })
})

describe('the rows of a Table that fit', () => {
  it('counts the rows whose lower edge is in the room, at least one', () => {
    expect(rowsThatFit(100, [33, 66, 99, 132])).toEqual({ rows: 3, scroll: false })
    expect(rowsThatFit(500, [33, 66])).toEqual({ rows: 2, scroll: false })
    expect(rowsThatFit(20, [33, 66])).toEqual({ rows: 1, scroll: true })
    expect(rowsThatFit(20, [])).toEqual({ rows: 0, scroll: false })
  })
})

describe('the line of nodes that did not answer', () => {
  it('names every node, and the first one in its short form', () => {
    expect(missingLines(['Marburg storage'])).toEqual({ full: 'Marburg storage did not answer.', short: 'Marburg storage did not answer.', least: 'Marburg storage' })
    expect(missingLines(['A', 'B', 'C'])).toEqual({ full: 'A, B and C did not answer.', short: 'A and 2 more did not answer.', least: 'A and 2 more' })
  })
})

describe('a cut list with its foot', () => {
  it('keeps room for the line that says how many rows show', () => {
    const bottoms = [50, 100, 150, 200]
    expect(rowsWithFoot(160, bottoms, 32)).toEqual({ rows: 2, scroll: false })
    expect(rowsWithFoot(200, bottoms, 32)).toEqual({ rows: 4, scroll: false })
    expect(rowsWithFoot(160, bottoms, 0)).toEqual({ rows: 3, scroll: false })
  })
})

describe('the Create window', () => {
  const card = { width: 192, height: 54 }
  it('shows every card that fits and leaves room for the line that counts the rest', () => {
    expect(cardsThatFit(420, 200, card, 8, 24, 4)).toBe(4)
    expect(cardsThatFit(420, 116, card, 8, 24, 4)).toBe(4)
    expect(cardsThatFit(420, 100, card, 8, 24, 4)).toBe(2)
    expect(cardsThatFit(200, 116, card, 8, 24, 4)).toBe(1)
    expect(cardsThatFit(200, 148, card, 8, 24, 4)).toBe(2)
    expect(cardsThatFit(200, 30, card, 8, 24, 4)).toBe(1)
  })
})
