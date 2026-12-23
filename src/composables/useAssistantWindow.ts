// The frame of the assistant window: where a person put it, how large, and whether it is docked. The
// choice is kept in this browser. While it is open, CSS variables hold the room it takes beside the
// page (`--assistant-dock`), a dialog of it (`--assistant-beside`) and the transfers (`--assistant-clear`).
import { computed, onScopeDispose, ref, shallowRef, watchEffect } from 'vue'
import { readStored, storeValue } from './aruna/state'
import { assistantDock, noteDocked } from './assistantState'
import {
  arrowStep,
  besideWidth,
  canDock,
  clearWidth,
  fitDock,
  fitPlace,
  isPhone,
  movePlace,
  readFrame,
  sizePlace,
  START,
  type Edge,
  type Frame,
  type Place,
  type View,
} from '@/lib/assistant/windowPlace'

const FRAME_KEY = 'aruna.assistant.window'

function readView(): View {
  // Without the scrollbar of the page, as the window is placed beside it.
  return { width: document.documentElement.clientWidth, height: window.innerHeight }
}

export function useAssistantWindow() {
  const view = ref<View>(readView())
  const frame = shallowRef<Frame>(readFrame(readStored(FRAME_KEY)))
  /** What the pointer or the arrow keys hold now; stored once it is let go. */
  const held = ref<'move' | Edge | 'dock' | null>(null)
  const keyed = ref<'move' | 'size' | null>(null)
  let before: Frame = frame.value

  const phone = computed(() => isPhone(view.value))
  const dockable = computed(() => canDock(view.value))
  const docked = computed(() => !phone.value && dockable.value && frame.value.docked)
  const place = computed<Place>(() => fitPlace(frame.value.place ?? START, view.value))
  const dockWidth = computed(() => fitDock(frame.value.dock, view.value))
  const moved = computed(() => frame.value.place !== null)

  function store() {
    storeValue(FRAME_KEY, JSON.stringify(frame.value))
  }

  function setDocked(on: boolean) {
    frame.value = { ...frame.value, docked: on }
    store()
  }

  /** Puts a moved or sized window back into its corner at its first size. */
  function resetPlace() {
    frame.value = { ...frame.value, place: null }
    store()
  }

  // Follows the pointer until it is let go; Escape or a lost pointer puts everything back.
  function pull(event: PointerEvent, what: 'move' | Edge | 'dock') {
    if (event.button) return
    view.value = readView()
    endKeys()
    const start = { x: event.clientX, y: event.clientY, place: place.value, dock: dockWidth.value }
    before = frame.value
    const follow = (now: PointerEvent) => {
      const dx = now.clientX - start.x
      const dy = now.clientY - start.y
      // A press that does not move is a click.
      if (!held.value && Math.abs(dx) + Math.abs(dy) < 4) return
      held.value = what
      if (what === 'dock') frame.value = { ...frame.value, dock: fitDock(start.dock - dx, view.value) }
      else frame.value = { ...frame.value, place: what === 'move' ? movePlace(start.place, dx, dy, view.value) : sizePlace(start.place, what, dx, dy, view.value) }
    }
    const end = (keep: boolean) => {
      stopPull = null
      window.removeEventListener('pointermove', follow)
      window.removeEventListener('pointerup', drop)
      window.removeEventListener('pointercancel', cancel)
      if (!held.value) return
      held.value = null
      if (keep) store()
      else frame.value = before
    }
    const drop = () => end(true)
    const cancel = () => end(false)
    stopPull = cancel
    window.addEventListener('pointermove', follow)
    window.addEventListener('pointerup', drop)
    window.addEventListener('pointercancel', cancel)
  }
  let stopPull: (() => void) | null = null

  /** Moves or sizes the window with the arrow keys, as the windows on the Desk do it. */
  function startKeys(mode: 'move' | 'size') {
    before = frame.value
    keyed.value = mode
  }

  function endKeys(keep = true) {
    if (!keyed.value) return
    keyed.value = null
    if (keep) store()
    else frame.value = before
  }

  /** Takes a key that belongs to the window; true when it did, so nothing else acts on it. */
  function pressKey(event: KeyboardEvent): boolean {
    if (event.key === 'Escape' && held.value) {
      stopPull?.()
      return true
    }
    if (!keyed.value) return false
    if (event.key === 'Enter' || event.key === 'Escape') {
      endKeys(event.key === 'Enter')
      return true
    }
    const step = arrowStep(event.key, event.shiftKey)
    if (!step) return false
    frame.value = {
      ...frame.value,
      place: keyed.value === 'move'
        ? movePlace(place.value, step.dx, step.dy, view.value)
        // The upper left corner follows the key, as the window usually stands in the lower right one.
        : sizePlace(place.value, 'nw', step.dx, step.dy, view.value),
    }
    return true
  }

  /** Pulls the edge of a docked window with the arrow keys. */
  function stepDock(event: KeyboardEvent) {
    const step = arrowStep(event.key, event.shiftKey)
    if (!step?.dx) return
    event.preventDefault()
    frame.value = { ...frame.value, dock: fitDock(dockWidth.value - step.dx, view.value) }
    store()
  }

  const onResize = () => (view.value = readView())
  window.addEventListener('resize', onResize)
  const root = document.documentElement.style
  watchEffect(() => {
    const clear = docked.value ? dockWidth.value : phone.value ? 0 : clearWidth(place.value, view.value)
    assistantDock.value = docked.value ? dockWidth.value : 0
    root.setProperty('--assistant-dock', `${assistantDock.value}px`)
    // A window that a person moved or sized stands where they want it, so a dialog keeps the middle.
    root.setProperty('--assistant-beside', `${docked.value ? dockWidth.value : phone.value || moved.value ? 0 : besideWidth(place.value, view.value)}px`)
    root.setProperty('--assistant-clear', `${clear}px`)
    noteDocked(docked.value)
  })
  onScopeDispose(() => {
    window.removeEventListener('resize', onResize)
    stopPull?.()
    assistantDock.value = 0
    root.removeProperty('--assistant-dock')
    root.removeProperty('--assistant-beside')
    root.removeProperty('--assistant-clear')
  })

  return { phone, dockable, docked, place, dockWidth, moved, held, keyed, setDocked, resetPlace, pull, startKeys, endKeys, pressKey, stepDock }
}
