import { describe, expect, it, vi } from 'vitest'
import { everyPage } from './workflows'

describe('every page of a cursor listing', () => {
  it('reads on past the first hundred until the node sends no cursor', async () => {
    const read = vi.fn(async (cursor: string | undefined) =>
      cursor ? { items: [101], next_cursor: null } : { items: Array.from({ length: 100 }, (_, index) => index + 1), next_cursor: 'c2' })

    const all = await everyPage(read)

    expect(all.items).toHaveLength(101)
    expect(all.items.at(-1)).toBe(101)
    expect(read.mock.calls.map(([cursor]) => cursor)).toEqual([undefined, 'c2'])
  })

  it('refuses a cursor the node answers twice', async () => {
    await expect(everyPage(async () => ({ items: [], next_cursor: 'same' }))).rejects.toThrow('same page twice')
  })
})
