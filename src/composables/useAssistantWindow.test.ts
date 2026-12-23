import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFrame, START } from '@/lib/assistant/windowPlace'

const stored = new Map<string, string>()
const variables = new Map<string, string>()
const listeners = new Map<string, Set<(event: unknown) => void>>()
const page = { clientWidth: 1440 }

function storage(map: Map<string, string>) {
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    length: 0,
    key: () => null,
  }
}
const session = new Map<string, string>()

vi.stubGlobal('window', {
  innerHeight: 900,
  localStorage: storage(stored),
  sessionStorage: storage(session),
  addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)),
  removeEventListener: (type: string, listener: (event: unknown) => void) => listeners.get(type)?.delete(listener),
})
vi.stubGlobal('document', {
  documentElement: {
    get clientWidth() { return page.clientWidth },
    style: { setProperty: (name: string, value: string) => variables.set(name, value), removeProperty: (name: string) => variables.delete(name) },
  },
})

const { useAssistantWindow } = await import('./useAssistantWindow')
const { assistantDock, dockedOpen } = await import('./assistantState')

let scope = effectScope()
const mount = () => scope.run(() => useAssistantWindow())!
const send = (type: string, event: Record<string, unknown> = {}) => [...(listeners.get(type) ?? [])].forEach((listener) => listener(event))
const press = (x: number, y: number) => ({ button: 0, clientX: x, clientY: y }) as PointerEvent
const key = (name: string, shiftKey = false) => ({ key: name, shiftKey, preventDefault: vi.fn() }) as unknown as KeyboardEvent
const saved = () => readFrame(stored.get('aruna.assistant.window') ?? '')

beforeEach(() => {
  scope = effectScope()
  page.clientWidth = 1440
  stored.clear()
})
afterEach(() => scope.stop())

describe('the pointer', () => {
  it('moves the window and keeps the place for the next time', () => {
    const win = mount()
    win.pull(press(1100, 300), 'move')
    send('pointermove', { clientX: 900, clientY: 200 })
    expect(win.held.value).toBe('move')
    expect(win.place.value).toEqual({ ...START, right: 220, bottom: 120 })
    expect(saved().place).toBeNull()
    send('pointerup')
    expect(win.held.value).toBeNull()
    expect(saved().place).toEqual({ ...START, right: 220, bottom: 120 })
    expect(mount().place.value.right).toBe(220)
  })

  it('takes a press without a move as no move at all', () => {
    const win = mount()
    win.pull(press(1100, 300), 'move')
    send('pointermove', { clientX: 1101, clientY: 301 })
    send('pointerup')
    expect(win.moved.value).toBe(false)
    expect(stored.size).toBe(0)
  })

  it('puts everything back when it is lost or Escape is pressed meanwhile', () => {
    const win = mount()
    win.pull(press(1100, 300), 'nw')
    send('pointermove', { clientX: 1000, clientY: 200 })
    expect(win.place.value.width).toBe(520)
    expect(win.pressKey(key('Escape'))).toBe(true)
    expect(win.place.value).toEqual(START)
    send('pointermove', { clientX: 900, clientY: 100 })
    expect(win.place.value).toEqual(START)
  })
})

describe('the arrow keys', () => {
  it('move and size it until Enter, and Escape takes that back', () => {
    const win = mount()
    expect(win.pressKey(key('ArrowLeft'))).toBe(false)
    win.startKeys('move')
    expect(win.pressKey(key('ArrowLeft'))).toBe(true)
    expect(win.place.value.right).toBe(36)
    win.pressKey(key('Enter'))
    expect(saved().place?.right).toBe(36)

    win.startKeys('size')
    win.pressKey(key('ArrowLeft', true))
    expect(win.place.value.width).toBe(500)
    // Letters go on into the page.
    expect(win.pressKey(key('a'))).toBe(false)
    win.pressKey(key('Escape'))
    expect(win.place.value.width).toBe(420)
    expect(saved().place?.width).toBe(420)
  })
})

describe('docking', () => {
  it('tells the page how much room is left and comes back after a reload', () => {
    const win = mount()
    expect(variables.get('--assistant-dock')).toBe('0px')
    expect(variables.get('--assistant-clear')).toBe('440px')
    expect(variables.get('--assistant-beside')).toBe('440px')
    win.setDocked(true)
    return Promise.resolve().then(() => {
      expect(win.docked.value).toBe(true)
      expect([variables.get('--assistant-dock'), assistantDock.value]).toEqual(['400px', 400])
      expect(variables.get('--assistant-beside')).toBe('400px')
      expect(dockedOpen()).toBe(true)
      win.stepDock(key('ArrowRight'))
      expect(saved()).toMatchObject({ docked: true, dock: 384 })
      scope.stop()
      expect(variables.has('--assistant-dock')).toBe(false)
      expect(assistantDock.value).toBe(0)
    })
  })

  it('floats while the browser is too narrow and docks again with room', () => {
    stored.set('aruna.assistant.window', JSON.stringify({ place: null, docked: true, dock: 400 }))
    page.clientWidth = 1200
    const win = mount()
    expect([win.dockable.value, win.docked.value]).toEqual([false, false])
    page.clientWidth = 1600
    send('resize')
    expect(win.docked.value).toBe(true)
    page.clientWidth = 600
    send('resize')
    expect([win.phone.value, win.docked.value]).toEqual([true, false])
  })
})
