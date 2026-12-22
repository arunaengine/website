import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Grid from './grid'
import type { LayoutSpec } from './types'

const canUndo = ref(false)
const desk = { setColumns: vi.fn(), place: vi.fn(), undo: vi.fn(), canUndo }
// The document's key listener and the room's resize callback, as the Desk registers them.
let keyListener: ((event: KeyboardEvent) => void) | null = null
let resized: (() => void) | null = null

const Window = defineComponent({
  props: { spec: Object, place: Object, state: String, focused: Boolean },
  emits: ['grab', 'keys', 'focus'],
  setup: (props, { emit }) => () => h('article', {
    'data-window-stub': (props.spec as { id: string }).id,
    'data-place': JSON.stringify(props.place),
    'data-state': props.state ?? '',
    'data-focused': String(props.focused),
    onKeys: (mode: string) => emit('keys', mode),
    onFocus: (on: boolean) => emit('focus', on),
  }),
})

const DeskGrid = compileClientComponent(new URL('./DeskGrid.vue', import.meta.url), {
  vue: VueRuntime,
  './grid': Grid,
  './layouts': {
    boxOf: (spec: { id: string; x: number; y: number; w: number; h: number }) => ({ id: spec.id, x: spec.x, y: spec.y, w: spec.w, h: spec.h, minW: 2, minH: 2 }),
    unsized: (spec: { h: number }) => spec.h === 6,
    useDeskLayouts: () => desk,
  },
  './DeskWindow.vue': moduleDefault(Window),
})

const windowSpec = (id: string, x: number, y: number) => ({ id, kind: 'note' as const, title: null, x, y, w: 8, h: 6, settings: {} })
const layout = (windows = [windowSpec('a', 0, 0), windowSpec('b', 10, 0)]): LayoutSpec => ({ id: 'reef', name: 'Reef', windows })
const placeOf = (root: HostNode, id: string) => JSON.parse(String(element(root, (node) => node.props['data-window-stub'] === id).props['data-place']))
const press = (key: string, extra: Partial<KeyboardEvent> = {}) => {
  const event = { key, shiftKey: false, ctrlKey: false, metaKey: false, target: null, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(), ...extra }
  keyListener!(event as unknown as KeyboardEvent)
  return event
}

async function mount(spec = layout()) {
  const mounted = await mountApp(DeskGrid, { props: { layout: spec } })
  // The host tree has no layout: the room gets a width and the surface a query, as a page would give.
  const surface = element(mounted.root, (node) => node.props['data-desk'] !== undefined)
  Object.assign(surface, { querySelector: () => null })
  Object.assign(surface.parent!, { clientWidth: 50 * Grid.STEP - 2 * Grid.INSET })
  resized!()
  await flush()
  return mounted
}

beforeEach(() => {
  canUndo.value = false
  for (const action of [desk.setColumns, desk.place, desk.undo]) action.mockClear()
  vi.stubGlobal('document', {
    addEventListener: (type: string, listener: (event: KeyboardEvent) => void) => { if (type === 'keydown') keyListener = listener },
    removeEventListener: () => {},
  })
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resized = callback }
    observe() {}
    disconnect() {}
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  keyListener = null
  resized = null
})

describe('the Desk grid', () => {
  it('is as many steps wide as the room holds and places each window where it was put', async () => {
    const mounted = await mount()
    expect(desk.setColumns).toHaveBeenLastCalledWith(50)
    expect(element(mounted.root, (node) => node.props['data-desk'] !== undefined).props['data-columns']).toBe(50)
    expect(placeOf(mounted.root, 'a')).toMatchObject({ x: 0, y: 0, w: 8, h: 6 })
    expect(placeOf(mounted.root, 'b')).toMatchObject({ x: 10, y: 0, w: 8, h: 6 })
    mounted.app.unmount()
  })

  it('moves a window with the arrow keys and keeps the place on Enter', async () => {
    const mounted = await mount()
    const stub = element(mounted.root, (node) => node.props['data-window-stub'] === 'a')
    ;(stub.props.onKeys as (mode: string) => void)('move')
    await flush()
    expect(content(mounted.root)).toContain('Move with the arrow keys. Shift takes bigger steps. Enter keeps it, Escape puts it back.')
    expect(element(mounted.root, (node) => node.props['data-window-stub'] === 'a').props['data-state']).toBe('held')

    const step = press('ArrowDown')
    await flush()
    expect(step.preventDefault).toHaveBeenCalled()
    expect(placeOf(mounted.root, 'a').y).toBeGreaterThan(0)
    expect(desk.place).not.toHaveBeenCalled()

    press('Enter')
    await flush()
    expect(desk.place).toHaveBeenCalledOnce()
    expect(desk.place.mock.calls[0]![0].find((box: { id: string }) => box.id === 'a').y).toBeGreaterThan(0)
    expect(content(mounted.root)).not.toContain('with the arrow keys')
    mounted.app.unmount()
  })

  it('puts a window back on Escape and keeps nothing', async () => {
    const mounted = await mount()
    ;(element(mounted.root, (node) => node.props['data-window-stub'] === 'b').props.onKeys as (mode: string) => void)('size')
    await flush()
    expect(content(mounted.root)).toContain('Resize with the arrow keys.')
    press('ArrowRight')
    await flush()
    expect(placeOf(mounted.root, 'b').w).toBe(9)
    press('Escape')
    await flush()
    expect(placeOf(mounted.root, 'b')).toMatchObject({ x: 10, w: 8 })
    expect(desk.place).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('undoes with Ctrl+Z only when there is something to undo and nobody types', async () => {
    const mounted = await mount()
    press('z', { ctrlKey: true })
    expect(desk.undo).not.toHaveBeenCalled()
    canUndo.value = true
    press('z', { ctrlKey: true, target: { isContentEditable: false, tagName: 'INPUT' } as unknown as EventTarget })
    expect(desk.undo).not.toHaveBeenCalled()
    press('z', { metaKey: true, target: { isContentEditable: false, tagName: 'DIV' } as unknown as EventTarget })
    expect(desk.undo).toHaveBeenCalledOnce()
    press('z', { ctrlKey: true, shiftKey: true })
    expect(desk.undo).toHaveBeenCalledOnce()
    mounted.app.unmount()
  })

  it('lets Escape take the focus off a window', async () => {
    const mounted = await mount()
    ;(element(mounted.root, (node) => node.props['data-window-stub'] === 'a').props.onFocus as (on: boolean) => void)(true)
    await flush()
    expect(nodes(mounted.root).filter((node) => node.props['data-focused'] === 'true').map((node) => node.props['data-window-stub'])).toEqual(['a'])
    press('Escape')
    await flush()
    expect(nodes(mounted.root).some((node) => node.props['data-focused'] === 'true')).toBe(false)
    mounted.app.unmount()
  })
})
