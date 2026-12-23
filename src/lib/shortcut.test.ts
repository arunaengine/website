import { afterEach, describe, expect, it, vi } from 'vitest'

async function on(platform: string) {
  vi.resetModules()
  vi.stubGlobal('navigator', { platform, userAgent: '' })
  return import('./shortcut')
}
const press = (keys: Partial<KeyboardEvent>) => ({ altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, ...keys }) as KeyboardEvent

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('shortcuts', () => {
  it('take Ctrl on a PC and Command on a Mac, and are named so', async () => {
    const pc = await on('Linux x86_64')
    expect(pc.shortcutName('J')).toBe('Ctrl J')
    expect(pc.isShortcut(press({ key: 'j', ctrlKey: true }), 'J')).toBe(true)
    expect(pc.isShortcut(press({ key: 'j', metaKey: true }), 'J')).toBe(false)

    const mac = await on('MacIntel')
    expect(mac.shortcutName('J')).toBe('⌘J')
    expect(mac.isShortcut(press({ key: 'j', metaKey: true }), 'J')).toBe(true)
    expect(mac.isShortcut(press({ key: 'j', ctrlKey: true }), 'J')).toBe(false)
  })

  it('leave the same letter with Shift or Alt to others', async () => {
    const { isShortcut } = await on('Linux x86_64')
    expect(isShortcut(press({ key: 'J', ctrlKey: true, shiftKey: true }), 'J')).toBe(false)
    expect(isShortcut(press({ key: 'j', ctrlKey: true, altKey: true }), 'J')).toBe(false)
    expect(isShortcut(press({ key: 'j' }), 'J')).toBe(false)
  })
})
