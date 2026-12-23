<script setup lang="ts">
// The portal's chart at the width it gets: bars, stacked bars, lines, areas, points or the shares of a
// whole. The pointer and the arrow keys read the values of one place, a name in the legend switches
// its series off, and a screen reader gets the numbers as a table.
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import ChartLegend, { type LegendEntry } from '@/components/charts/ChartLegend.vue'
import ChartScene from '@/components/charts/ChartScene.vue'
import ChartTip from '@/components/charts/ChartTip.vue'
import { sceneOf } from '@/lib/charts/draw'
import { chartRows, chartSummary } from '@/lib/charts/numbers'
import { ringParts, shareText } from '@/lib/charts/ring'
import { hasValues, type ChartData } from '@/lib/charts/scene'
import { unitOf, valueText } from '@/lib/charts/units'

const props = defineProps<{ data: ChartData; large?: boolean }>()

const box = ref<HTMLElement | null>(null)
const plot = ref<HTMLElement | null>(null)
const hidden = ref<ReadonlySet<number>>(new Set())
const active = ref<number | null>(null)
const tip = ref<{ left: number; top: number } | null>(null)
watch(() => props.data, () => { hidden.value = new Set(); leave() })

const measured = useElementSize(box)
// Before the card is measured it draws at the width of the panel.
const width = computed(() => Math.floor(measured.width.value) || 328)
const ring = computed(() => props.data.chart === 'pie')
/** From this width on, the parts of a ring stand beside it, else below it. */
const beside = computed(() => width.value >= 400)
const height = computed(() => {
  if (props.large && ring.value && !beside.value) return 224
  if (props.large) return Math.min(ring.value ? 340 : 520, Math.max(260, Math.round((typeof window === 'undefined' ? 900 : window.innerHeight) * 0.5)))
  return ring.value ? (width.value < 480 ? 152 : 188) : width.value < 480 ? 196 : 248
})
const drawable = computed(() => hasValues(props.data))
const scene = computed(() => sceneOf(props.data, { width: width.value, height: height.value, large: Boolean(props.large), hidden: hidden.value }))
const mark = computed(() => (props.data.chart === 'line' || props.data.chart === 'area' ? 'line' : 'bar'))
const slot = computed(() => (active.value === null ? null : (scene.value.slots[active.value] ?? null)))
// A lying bar already names its value; only a shortened name has more to say.
const told = computed(() => Boolean(slot.value && scene.value.find === 'row' && slot.value.rows.length === 1 && !scene.value.texts.some((text) => text.full === slot.value!.title)))

// ---- What the ring says ----
const unit = computed(() => unitOf(props.data.unit))
const parts = computed(() => (ring.value ? ringParts(props.data) : []))
const shownParts = computed(() => parts.value.filter((part) => !hidden.value.has(part.id)))
const total = computed(() => shownParts.value.reduce((sum, part) => sum + part.value, 0))
const center = computed(() => {
  if (!ring.value) return undefined
  const part = active.value === null ? null : shownParts.value[active.value]
  return part ? { value: valueText(part.value, unit.value), caption: shareText(part.value, total.value) } : { value: valueText(total.value, unit.value), caption: 'Total' }
})
const entries = computed<LegendEntry[]>(() => (ring.value
  ? parts.value.map((part) => ({ id: part.id, name: part.name, tone: part.tone, value: valueText(part.value, unit.value), share: hidden.value.has(part.id) ? '' : shareText(part.value, total.value) }))
  : props.data.series.length > 1 ? props.data.series.map((entry, tone) => ({ id: tone, name: entry.name, tone })) : []))
const activeEntry = computed(() => (ring.value && active.value !== null ? (shownParts.value[active.value]?.id ?? null) : null))

function toggle(id: number) {
  const next = new Set(hidden.value)
  if (!next.delete(id)) next.add(id)
  // The last one stays: a chart of nothing says nothing.
  if (next.size < entries.value.length) hidden.value = next
  leave()
}

function pointPart(id: number | null) {
  if (!ring.value) return
  const place = shownParts.value.findIndex((part) => part.id === id)
  active.value = place < 0 ? null : place
}

// ---- Reading one place ----
function show(index: number | null) {
  active.value = index
  const area = plot.value?.getBoundingClientRect?.()
  tip.value = index === null || ring.value || !area ? null : { left: area.left, top: area.top }
}

function leave() {
  show(null)
}

function onMove(event: PointerEvent) {
  const area = plot.value?.getBoundingClientRect()
  if (!area) return
  if (scene.value.find === 'arc') {
    const at = (event.target as Element).getAttribute?.('data-arc')
    show(at === null || at === undefined ? null : Number(at))
    return
  }
  show(slotNear(event.clientX - area.left, event.clientY - area.top))
}

function slotNear(x: number, y: number): number | null {
  const slots = scene.value.slots
  const far = (index: number) => {
    const { tipX, tipY, y: top, height: tall } = slots[index]!
    if (scene.value.find === 'column') return Math.abs(tipX - x)
    return scene.value.find === 'row' ? Math.abs(top + tall / 2 - y) : Math.hypot(tipX - x, tipY - y)
  }
  let best: number | null = null
  for (let index = 0; index < slots.length; index++) if (best === null || far(index) < far(best)) best = index
  return best
}

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
function onKey(event: KeyboardEvent) {
  const last = scene.value.slots.length - 1
  if (last < 0) return
  if (event.key === 'Escape' && active.value !== null) {
    event.stopPropagation()
    leave()
    return
  }
  const step = STEPS[event.key]
  const to = event.key === 'Home' ? 0 : event.key === 'End' ? last : step === undefined ? null : active.value === null ? (step > 0 ? 0 : last) : Math.min(last, Math.max(0, active.value + step))
  if (to === null) return
  event.preventDefault()
  show(to)
}

// The values stand still in the window, so they go as soon as the chat moves below them.
if (typeof window !== 'undefined') {
  window.addEventListener('scroll', leave, { capture: true, passive: true })
  onScopeDispose(() => window.removeEventListener('scroll', leave, { capture: true }))
}

const spoken = computed(() => (slot.value ? `${slot.value.title}: ${slot.value.rows.map((row) => (props.data.series.length > 1 || ring.value ? `${row.name} ${row.text}` : row.text)).join(', ')}` : ''))
const table = computed(() => chartRows(props.data))
const summary = computed(() => chartSummary(props.data))

/** What a picture of the chart takes along: the drawing and its legend as it stands now. */
defineExpose({ picture: () => ({ svg: plot.value?.querySelector('svg') ?? null, beside: ring.value, lines: mark.value === 'line', legend: entries.value.filter((entry) => !hidden.value.has(entry.id)) }) })
</script>

<template>
  <div ref="box" class="min-w-0" data-chart :data-chart-kind="data.chart">
    <p v-if="!drawable" class="py-6 text-center text-muted-foreground" data-chart-empty>No values to draw</p>
    <div v-else :class="ring ? (beside ? 'flex items-center gap-6' : 'space-y-3') : 'space-y-2'">
      <ChartLegend v-if="entries.length && !ring" :entries="entries" :hidden="hidden" :mark="mark" :width="width" @toggle="toggle" />
      <div
        ref="plot"
        class="relative rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-card"
        :class="ring ? 'mx-auto w-fit shrink-0' : ''"
        tabindex="0"
        role="group"
        :aria-label="`${summary} The arrow keys read the values.`"
        @pointermove="onMove"
        @pointerdown="onMove"
        @pointerleave="leave"
        @blur="leave"
        @keydown="onKey"
      >
        <ChartScene :scene="scene" :active="active" :center="center" />
        <span class="sr-only" role="status">{{ spoken }}</span>
      </div>
      <ChartLegend v-if="ring" rows :entries="entries" :hidden="hidden" :active="activeEntry" mark="bar" :width="width" class="w-full" @toggle="toggle" @point="pointPart" />
    </div>
    <ChartTip v-if="tip && slot && !told" :slot="slot" :origin="tip" :mark="mark" />
    <table class="sr-only">
      <caption>{{ data.title }}</caption>
      <thead><tr><th v-for="(name, index) in table.columns" :key="index" scope="col">{{ name }}</th></tr></thead>
      <tbody>
        <tr v-for="(row, index) in table.rows" :key="index"><td v-for="(cell, place) in row" :key="place">{{ cell.text }}</td></tr>
      </tbody>
    </table>
  </div>
</template>
