import { describe, expect, it } from 'vitest'
import { peekLines, type PeekLine } from './peekLines'

const said = (lines: PeekLine[]) => lines.map((line) => (line.kind === 'fold' ? `${line.count} ${line.of}` : `${line.kind} ${line.text}`))
const text = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => `l${from + at}`).join('\n')

describe('peekLines', () => {
  it('numbers the first lines and counts the rest', () => {
    const peek = peekLines({ text: `${text(1, 6)}\n` }, 4)
    expect(peek.lines.map((line) => (line.kind === 'fold' ? null : line.number))).toEqual([1, 2, 3, 4])
    expect(peek).toMatchObject({ hidden: 2, compared: false })
  })

  it('shows only the changed places of a compared text with a line around each', () => {
    const before = text(1, 9)
    const peek = peekLines({ before, text: before.replace('l5', 'new') })
    expect(said(peek.lines)).toEqual(['3 same', 'same l4', 'remove l5', 'add new', 'same l6', '3 same'])
    expect(peek).toMatchObject({ hidden: 0, compared: true })
  })

  it('shows what comes beside what goes when the whole text is replaced', () => {
    const peek = peekLines({ before: text(1, 40), text: text(101, 110) }, 6)
    expect(said(peek.lines)).toEqual(['remove l1', 'remove l2', '38 remove', 'add l101', 'add l102', '8 add'])
    expect(peek.hidden).toBe(46)
  })

  it('finds nothing changed in the same text', () => {
    expect(said(peekLines({ before: 'a\nb', text: 'a\nb\n' }).lines)).toEqual(['2 same'])
  })

  it('bounds one endless line and leaves out a comparison that would take too long', () => {
    const long = peekLines({ text: 'x'.repeat(300_000) })
    expect(long.lines[0]).toMatchObject({ text: 'x'.repeat(100_000) })
    expect(peekLines({ before: text(1, 3000), text: text(1, 3000) }).compared).toBe(false)
  })
})
