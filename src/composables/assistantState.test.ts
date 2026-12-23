import { beforeEach, describe, expect, it, vi } from 'vitest'

const kept = new Map<string, string>()
vi.stubGlobal('window', {
  sessionStorage: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  },
})
// Each call is the page after a reload of the same tab.
const reload = async () => {
  vi.resetModules()
  return import('./assistantState')
}
beforeEach(() => kept.clear())

describe('the shell state of the assistant', () => {
  it('offers the assistant at once after a reload and follows the providers once they are read', async () => {
    let state = await reload()
    expect(state.assistantOffered.value).toBe(false)
    state.assistantAvailable.value = true
    state.noteOffered(true)

    state = await reload()
    expect([state.assistantAvailable.value, state.assistantOffered.value]).toEqual([false, true])
    state.noteOffered(false)
    expect(state.assistantOffered.value).toBe(false)
    expect((await reload()).assistantOffered.value).toBe(false)
  })
})
