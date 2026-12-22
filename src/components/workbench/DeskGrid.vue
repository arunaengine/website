<script setup lang="ts">
// The Desk of one layout: windows stay where they are put, a held window makes the ones in its way give
// way, and the page grows downward. Pointer and keyboard both drive the rules of grid.ts.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { arrange, aim, columnsFor, DWELL, fitHeights, guides as edgeGuides, INSET, plainAt, pressKey, pullEdges, settle, SIDE_BY_SIDE, stack, STEP, type Box, type Edges, type KeySession, type Placement, type Rect } from './grid'
import { boxOf, unsized, useDeskLayouts } from './layouts'
import DeskWindow from './DeskWindow.vue'
import type { LayoutSpec } from './types'

const props = defineProps<{ layout: LayoutSpec; fresh?: string | null; refreshRevision?: number }>()

// The pointer rests when it stays within a few px; moving on further ends a rest.
const STILL = 6
// Heights that differ by no more than this many steps are drawn alike.
const ONE_LINE = 3
const LEAVE = 24

const desk = useDeskLayouts()
const room = ref<HTMLElement | null>(null)
const surface = ref<HTMLElement | null>(null)
const cols = ref(0)
/** What is left of the room beside the whole steps. */
const spare = ref(0)
const focusedId = ref<string | null>(null)

interface Held {
  /** Counts drags, so a timer of an ended drag does nothing. */
  number: number
  id: string
  mode: 'move' | Edges
  startX: number
  startY: number
  moved: boolean
  base: Box[]
  start: Box
  grabX: number
  grabY: number
  follow: { left: number; top: number } | null
  full: boolean
  spot: { x: number; y: number } | null
  timer: ReturnType<typeof setTimeout> | null
  result: Placement | null
  hint: Rect | null
  last: PointerEvent | null
}
interface Keyed extends KeySession {
  id: string
}
const held = shallowRef<Held | null>(null)
let drags = 0
const keyed = shallowRef<Keyed | null>(null)

// A window that nobody sized is as high as its content; on a phone every window is, one below the other.
const phone = computed(() => cols.value > 0 && cols.value < SIDE_BY_SIDE)
const natural = ref(new Map<string, number>())
function setNatural(id: string, px: number | null) {
  if (natural.value.get(id) === (px ?? undefined)) return
  const next = new Map(natural.value)
  if (px === null) next.delete(id)
  else next.set(id, px)
  natural.value = next
}
// Windows that start in one row and need about the same height end on one line; a shorter one ends
// after its rows.
const heights = computed(() => {
  const rows = new Map<number, number>()
  const own = props.layout.windows.flatMap((spec) => {
    const px = natural.value.get(spec.id)
    if (px === undefined || !(phone.value || unsized(spec))) return []
    const steps = Math.ceil((px + 2 * INSET) / STEP)
    rows.set(spec.y, Math.max(rows.get(spec.y) ?? 0, steps))
    return [{ id: spec.id, y: spec.y, steps }]
  })
  return new Map(own.map(({ id, y, steps }) => [id, phone.value || steps < rows.get(y)! - ONE_LINE ? steps : rows.get(y)!]))
})
const arranged = computed(() => {
  if (!cols.value) return []
  const boxes = props.layout.windows.map(boxOf)
  return fitHeights(phone.value ? stack(boxes, cols.value) : arrange(boxes, cols.value), heights.value)
})
const shown = computed<Box[]>(() => held.value?.result?.list ?? keyed.value?.result?.list ?? arranged.value)
const placeOf = (id: string) => shown.value.find((box) => box.id === id)
const height = computed(() => {
  const bottom = shown.value.reduce((low, box) => Math.max(low, box.y + box.h), 0)
  return (bottom + (phone.value ? 0 : 8)) * STEP
})
const slot = computed(() => (held.value?.mode === 'move' && held.value.moved ? held.value.result?.placed ?? null : null))
const lines = computed(() => {
  const active = held.value?.moved ? held.value.result : keyed.value?.result
  if (!active) return { columns: [], rows: [] }
  const found = edgeGuides(active.list, active.placed)
  return { columns: found.columns.slice(0, 4), rows: found.rows.slice(0, Math.max(0, 4 - found.columns.length)) }
})
const px = (rect: Rect) => ({ left: `${rect.x * STEP + INSET}px`, top: `${rect.y * STEP + INSET}px`, width: `${rect.w * STEP - 2 * INSET + (rect.x + rect.w === cols.value ? spare.value : 0)}px`, height: `${rect.h * STEP - 2 * INSET}px` })

// The Desk is a whole number of steps wide. The windows at its right edge take the rest of the room,
// so the Desk ends where the page ends.
function measure() {
  const width = (room.value?.clientWidth ?? 0) + 2 * INSET
  if (!width) return
  const next = columnsFor(width)
  spare.value = next < SIDE_BY_SIDE ? 0 : width - next * STEP
  if (next !== cols.value) {
    cols.value = next
    desk.setColumns(next)
  }
}
let observer: ResizeObserver | null = null
onMounted(() => {
  measure()
  observer = new ResizeObserver(measure)
  if (room.value) observer.observe(room.value)
  document.addEventListener('keydown', onKey, true)
  document.addEventListener('pointerdown', onOutside, true)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  document.removeEventListener('keydown', onKey, true)
  document.removeEventListener('pointerdown', onOutside, true)
  stopDrag(true)
  endKeys()
})

function grab(event: PointerEvent, id: string, mode: 'move' | Edges) {
  const start = arranged.value.find((box) => box.id === id)
  const host = surface.value
  if (!start || !host) return
  event.preventDefault()
  endKeys()
  const bounds = host.getBoundingClientRect()
  drags += 1
  held.value = {
    number: drags, id, mode, startX: event.clientX, startY: event.clientY, moved: false, base: arranged.value, start,
    grabX: event.clientX - bounds.left - (start.x * STEP + INSET), grabY: event.clientY - bounds.top - (start.y * STEP + INSET),
    follow: null, full: false, spot: null, timer: null, result: null, hint: null, last: null,
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
}

function onMove(event: PointerEvent) {
  const drag = held.value
  if (!drag) return
  const dx = event.clientX - drag.startX
  const dy = event.clientY - drag.startY
  if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return
  drag.moved = true
  drag.last = event
  if (drag.mode === 'move') {
    rest(drag, event)
    follow(drag, event)
  } else drag.result = pullEdges(drag.base, drag.start, drag.mode, Math.round(dx / STEP), Math.round(dy / STEP), cols.value) ?? drag.result
  held.value = { ...drag }
}

// With its own size the held window follows the pointer; with another size it sits in its place.
function follow(drag: Held, event: PointerEvent) {
  const host = surface.value
  if (!host) return
  const bounds = host.getBoundingClientRect()
  const width = drag.start.w * STEP - 2 * INSET
  const left = Math.max(0, Math.min(host.clientWidth - width, event.clientX - bounds.left - drag.grabX))
  const top = Math.max(0, event.clientY - bounds.top - drag.grabY)
  const plain = plainAt(drag.start, left, top, cols.value)
  const cx = Math.max(0, Math.min(cols.value - 1, Math.floor((event.clientX - bounds.left) / STEP)))
  const cy = Math.max(0, Math.floor((event.clientY - bounds.top) / STEP))
  const aimed = aim({ base: drag.base, start: drag.start, plain, cx, cy, full: drag.full }, cols.value)
  drag.full = aimed.full
  drag.result = settle(drag.base, aimed.target, cols.value) ?? drag.result
  const own = drag.result?.placed.w === drag.start.w && drag.result?.placed.h === drag.start.h
  drag.follow = own ? { left, top } : null
  const target = drag.result?.placed ?? aimed.target
  drag.hint = aimed.room && !aimed.press && !drag.full && (aimed.room.w > target.w || aimed.room.h > target.h) ? aimed.room : null
}

// After holding still for a moment the held window takes the whole free room under the pointer.
function rest(drag: Held, event: PointerEvent) {
  const far = drag.spot ? Math.abs(event.clientX - drag.spot.x) + Math.abs(event.clientY - drag.spot.y) : Infinity
  if (drag.full && far > LEAVE) drag.full = false
  if (drag.full || far <= STILL) return
  drag.spot = { x: event.clientX, y: event.clientY }
  if (drag.timer) clearTimeout(drag.timer)
  drag.timer = setTimeout(() => {
    const current = held.value
    if (current?.number !== drag.number || !current.last) return
    current.full = true
    follow(current, current.last)
    held.value = { ...current }
  }, DWELL)
}

function onUp() {
  stopDrag(false)
}
function onCancel() {
  stopDrag(true)
}
function stopDrag(cancel: boolean) {
  const drag = held.value
  window.removeEventListener('pointermove', onMove)
  window.removeEventListener('pointerup', onUp)
  window.removeEventListener('pointercancel', onCancel)
  if (!drag) return
  if (drag.timer) clearTimeout(drag.timer)
  held.value = null
  if (!cancel && drag.moved && drag.result) desk.place(drag.result.list)
}

// Move and Resize from the window's menu: the arrow keys move the window or its right and lower edges.
const keyHint = computed(() => (keyed.value ? `${keyed.value.mode === 'move' ? 'Move' : 'Resize'} with the arrow keys. Shift takes bigger steps. Enter keeps it, Escape puts it back.` : ''))
async function startKeys(id: string, mode: 'move' | 'size') {
  const current = arranged.value.find((box) => box.id === id)
  if (!current) return
  endKeys()
  keyed.value = { id, mode, base: arranged.value, current, result: null }
  await nextTick()
  surface.value?.querySelector<HTMLElement>(`[data-window="${id}"]`)?.focus({ preventScroll: true })
}
function endKeys() {
  const keys = keyed.value
  if (!keys) return
  keyed.value = null
  if (keys.result) desk.place(keys.result.list)
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && held.value) {
    event.preventDefault()
    stopDrag(true)
    return
  }
  const keys = keyed.value
  if (keys) {
    if (event.key === 'Tab') {
      endKeys()
      return
    }
    const out = pressKey(keys, event.key, event.shiftKey, cols.value)
    if (!out.taken) return
    // The focus may rest on the window's menu button, which would open on an arrow key.
    event.preventDefault()
    event.stopImmediatePropagation()
    keyed.value = out.session ? { ...out.session, id: keys.id } : null
    if (out.keep) desk.place(out.keep)
    if (out.session?.result && out.session !== keys) void nextTick(() => surface.value?.querySelector(`[data-window="${keys.id}"]`)?.scrollIntoView({ block: 'nearest' }))
    return
  }
  if (event.key === 'Escape' && focusedId.value) {
    focusedId.value = null
    return
  }
  const target = event.target as HTMLElement | null
  const typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.shiftKey && !typing && desk.canUndo.value) {
    event.preventDefault()
    desk.undo()
  }
}
function onOutside(event: PointerEvent) {
  const keys = keyed.value
  if (keys && !(event.target as Element).closest(`[data-window="${keys.id}"]`)) endKeys()
}

watch(() => props.layout.id, () => {
  stopDrag(true)
  endKeys()
  focusedId.value = null
})
watch(() => props.fresh, async (id) => {
  if (!id) return
  await nextTick()
  surface.value?.querySelector(`[data-window="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
})
</script>

<template>
  <div ref="room" class="relative w-full">
    <div
      ref="surface"
      class="relative"
      :class="held ? 'select-none' : ''"
      :style="phone ? { height: `${height}px` } : { width: `${cols * STEP + spare}px`, height: `${height}px`, marginLeft: `${-INSET}px` }"
      data-desk
      :data-columns="cols"
      :data-holding="held?.full ? 'room' : undefined"
      @focusout="(event: FocusEvent) => keyed && !(event.relatedTarget as Element | null)?.closest?.(`[data-window='${keyed.id}']`) && endKeys()"
    >
      <div v-if="held?.hint" class="desk-room pointer-events-none absolute rounded-xl border border-dashed border-chosen-edge bg-chosen" :style="px(held.hint)" data-room aria-hidden="true" />
      <div v-if="slot" class="pointer-events-none absolute z-[1] rounded-xl border-2 border-dashed border-chosen-edge bg-chosen transition-all duration-100" :style="px(slot)" data-slot aria-hidden="true" />
      <div v-for="at in lines.columns" :key="`c${at}`" class="pointer-events-none absolute top-0 z-[5] h-full w-px bg-primary" :style="{ left: `${at * STEP}px` }" data-guide aria-hidden="true" />
      <div v-for="at in lines.rows" :key="`r${at}`" class="pointer-events-none absolute left-0 z-[5] h-px w-full bg-primary" :style="{ top: `${at * STEP}px` }" data-guide aria-hidden="true" />
      <template v-for="spec in layout.windows" :key="spec.id">
        <DeskWindow
          v-if="placeOf(spec.id)"
          :spec="spec"
          :place="(held?.id === spec.id && held.mode === 'move' && held.moved && !held.follow ? held.result?.placed : null) ?? placeOf(spec.id)!"
          :follow="held?.id === spec.id && held.moved ? held.follow : null"
          :state="held?.id === spec.id && held.moved ? (held.mode === 'move' ? 'held' : 'sizing') : keyed?.id === spec.id ? (keyed.mode === 'move' ? 'held' : 'sizing') : null"
          :focused="focusedId === spec.id"
          :fresh="fresh === spec.id"
          :fixed="phone"
          :spare="placeOf(spec.id)!.x + placeOf(spec.id)!.w === cols ? spare : 0"
          :refresh-revision="refreshRevision"
          @natural="(px) => setNatural(spec.id, px)"
          @grab="(event, mode) => grab(event, spec.id, mode)"
          @keys="(mode) => startKeys(spec.id, mode)"
          @focus="(on) => (focusedId = on ? spec.id : null)"
        />
      </template>
      <p
        v-if="keyed"
        role="status"
        class="absolute z-50 rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
        :style="{ left: `${Math.max(0, (placeOf(keyed.id)?.x ?? 0) * STEP)}px`, top: `${((placeOf(keyed.id)?.y ?? 0) + (placeOf(keyed.id)?.h ?? 0)) * STEP + 6}px` }"
      >
        {{ keyHint }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.desk-room { animation: desk-room-in 0.5s ease-in forwards; opacity: 0; }
@keyframes desk-room-in { to { opacity: 1; } }
</style>
