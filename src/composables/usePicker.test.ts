import { effectScope, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useLocalPicker, useRemotePicker } from './usePicker'

type Row = { id: string }
const rows = (...ids: string[]) => ids.map((id) => ({ id }))

describe('remote picker', () => {
  it('walks past empty pages that name a next page and keeps Previous working', async () => {
    const pages: Record<string, { items: Row[]; next: string | null }> = {
      '': { items: rows('a'), next: 'c1' },
      c1: { items: [], next: 'c2' },
      c2: { items: rows('b'), next: null },
    }
    const fetchPage = vi.fn(async (_query: string, cursor: string | null) => pages[cursor ?? ''])
    const picker = useRemotePicker<Row>({ fetchPage, key: (row) => row.id })

    await picker.search('x')
    await picker.nextPage()
    expect(picker.items.value).toEqual(rows('b'))
    expect([picker.page.value, picker.hasNext.value]).toEqual([2, false])
    await picker.previousPage()
    expect(picker.items.value).toEqual(rows('a'))
  })

  it('offers Next while every item of a page is excluded', async () => {
    const fetchPage = vi.fn(async (_query: string, cursor: string | null) => (cursor ? { items: rows('free'), next: null } : { items: rows('m1', 'm2'), next: 'c1' }))
    const picker = useRemotePicker<Row>({ fetchPage, key: (row) => row.id, exclude: (row) => row.id.startsWith('m') })

    await picker.search('x')
    expect([picker.items.value, picker.excluded.value, picker.hasNext.value]).toEqual([[], 2, true])
    await picker.nextPage()
    expect(picker.items.value).toEqual(rows('free'))
  })

  it('drops the answer of a replaced query and cancels its read', async () => {
    let first: (page: { items: Row[]; next: null }) => void = () => {}
    const signals: AbortSignal[] = []
    const fetchPage = vi.fn((query: string, _cursor: string | null, signal: AbortSignal) => {
      signals.push(signal)
      return query === 'old' ? new Promise<{ items: Row[]; next: null }>((resolve) => (first = resolve)) : Promise.resolve({ items: rows('new'), next: null })
    })
    const picker = useRemotePicker<Row>({ fetchPage, key: (row) => row.id })

    const old = picker.search('old')
    await picker.search('new')
    first({ items: rows('stale'), next: null })
    await old
    expect(picker.items.value).toEqual(rows('new'))
    expect(signals[0]!.aborted).toBe(true)
  })

  it('keeps the chosen item by identity on another page and forgets it for another scope', async () => {
    const scope = ref('g1')
    const effects = effectScope()
    const picker = effects.run(() => useRemotePicker<Row>({
      fetchPage: async (_query, cursor) => (cursor ? { items: rows('b'), next: null } : { items: rows('a'), next: 'c1' }),
      key: (row) => row.id,
      scope: () => scope.value,
    }))!
    await picker.search('x')
    picker.choose({ id: 'a' })
    await picker.nextPage()
    expect(picker.isSelected({ id: 'a' })).toBe(true)
    scope.value = 'g2'
    await Promise.resolve()
    expect(picker.selected.value).toBeNull()
    effects.stop()
  })
})

describe('local picker', () => {
  it('searches and pages a loaded list without showing every item', () => {
    const source = ref(Array.from({ length: 25 }, (_, index) => `run ${index + 1}`))
    const picker = useLocalPicker(source, (item) => item)

    expect([picker.items.value.length, picker.pages.value]).toEqual([10, 3])
    picker.nextPage()
    expect(picker.items.value[0]).toBe('run 11')
    picker.query.value = 'run 2'
    expect(picker.total.value).toBe(8)
  })
})
