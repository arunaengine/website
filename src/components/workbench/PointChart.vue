<script setup lang="ts">
// Points of a Chart window: a number or a date across, a number upward, colored by a column or a
// condition. Drawn in pixels at the size it gets; a few points carry their name beside them.
import { computed } from 'vue'
import { truncateMiddle } from '@/lib/utils'
import { GRAY, TONES, dateTicks, tickText, ticksOf, type Plot } from './elements/plot'

const props = withDefaults(defineProps<{ plot: Plot; width: number; height: number; label: string; ticks?: boolean }>(), { ticks: true })

// Without tick labels only the names of the axes take room at the edges.
const LEFT = computed(() => (props.ticks ? 54 : 24))
const RIGHT = 16
const TOP = 10
const BOTTOM = computed(() => (props.ticks ? 42 : 22))
/** Up to this many points carry their name. */
const NAMED = 12

const xs = computed(() => props.plot.marks.map((mark) => (mark.x as number) / props.plot.x.divide))
const ys = computed(() => props.plot.marks.map((mark) => mark.y / props.plot.y.divide))
const across = computed(() => {
  const low = Math.min(...xs.value)
  const high = Math.max(...xs.value)
  if (props.plot.x.kind === 'date') return dateTicks(low, high)
  return { ...ticksOf(low, high, false, xs.value.every(Number.isInteger)), text: tickText }
})
const upward = computed(() => ticksOf(Math.min(...ys.value), Math.max(...ys.value), false, ys.value.every(Number.isInteger)))
const inner = computed(() => ({ width: Math.max(props.width - LEFT.value - RIGHT, 20), height: Math.max(props.height - TOP - BOTTOM.value, 20) }))
const sx = (value: number) => LEFT.value + ((value - across.value.min) / (across.value.max - across.value.min || 1)) * inner.value.width
const sy = (value: number) => TOP + (1 - (value - upward.value.min) / (upward.value.max - upward.value.min || 1)) * inner.value.height
const named = computed(() => props.plot.marks.length <= NAMED)
// Gray points first, so the colored ones lie on top. A name that would cover another one is left out.
const points = computed(() => {
  const placed: Array<{ left: number; right: number; top: number }> = []
  return props.plot.marks
    .map((mark, index) => {
      const cx = sx(xs.value[index]!)
      const cy = sy(ys.value[index]!)
      const name = truncateMiddle(mark.name, 12, 8)
      const start = cx < (LEFT.value + props.width) / 2
      const box = { left: start ? cx + 9 : cx - 9 - name.length * 6, right: start ? cx + 9 + name.length * 6 : cx - 9, top: cy - 8 }
      const free = Boolean(name) && box.left >= 0 && box.right <= props.width && placed.every((other) => box.right < other.left || box.left > other.right || Math.abs(box.top - other.top) >= 13)
      if (free) placed.push(box)
      return { key: index, cx, cy, tone: mark.tone, name: free ? name : '', start }
    })
    .sort((a, b) => (a.tone === null ? -1 : 0) - (b.tone === null ? -1 : 0))
})
// The outer ticks of a time axis keep inside the chart.
const anchor = (at: number) => (sx(at) < LEFT.value + 24 ? 'start' : sx(at) > props.width - RIGHT - 24 ? 'end' : 'middle')
const fill = (tone: number | null) => (tone === null ? GRAY : TONES[tone])
</script>

<template>
  <svg :width="width" :height="height" :viewBox="`0 0 ${width} ${height}`" role="img" :aria-label="label" class="block text-[11px]" data-points>
    <g v-for="tick in upward.ticks" :key="`y${tick}`">
      <line :x1="LEFT" :x2="width - RIGHT" :y1="sy(tick)" :y2="sy(tick)" class="stroke-border" stroke-width="1" />
      <text v-if="ticks" :x="LEFT - 8" :y="sy(tick) + 4" text-anchor="end" class="fill-muted-foreground tabular-nums">{{ tickText(tick) }}</text>
    </g>
    <text v-for="tick in ticks ? across.ticks : []" :key="`x${tick}`" :x="sx(tick)" :y="height - BOTTOM + 16" :text-anchor="anchor(tick)" class="fill-muted-foreground tabular-nums">{{ across.text(tick) }}</text>
    <line v-if="plot.x.kind === 'number' && across.min < 0 && across.max > 0" :x1="sx(0)" :x2="sx(0)" :y1="TOP" :y2="height - BOTTOM" class="stroke-muted-foreground" stroke-dasharray="3 3" stroke-width="1" />
    <g v-if="named">
      <g v-for="point in points" :key="point.key" data-point>
        <circle :cx="point.cx" :cy="point.cy" r="5" :style="{ fill: fill(point.tone) }" class="stroke-card" stroke-width="2" />
        <text v-if="point.name" :x="point.cx + (point.start ? 9 : -9)" :y="point.cy + 4" :text-anchor="point.start ? 'start' : 'end'" class="fill-foreground">{{ point.name }}</text>
      </g>
    </g>
    <g v-else>
      <circle v-for="point in points" :key="point.key" :cx="point.cx" :cy="point.cy" r="2.4" :style="{ fill: fill(point.tone) }" :fill-opacity="point.tone === null ? 1 : 0.85" data-point :data-tone="point.tone ?? 'none'" />
    </g>
    <text :x="LEFT + inner.width / 2" :y="height - 6" text-anchor="middle" class="fill-muted-foreground" data-axis="x">{{ plot.x.name }}</text>
    <text :transform="`translate(12 ${TOP + inner.height / 2}) rotate(-90)`" text-anchor="middle" class="fill-muted-foreground" data-axis="y">{{ plot.y.name }}</text>
  </svg>
</template>
