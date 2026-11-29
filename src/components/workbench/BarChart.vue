<script setup lang="ts">
// Bars of a Chart window, one per row: the label on the left, the bar, and its value written at its end,
// so every value reads without a pointer. Drawn in pixels at the width it gets; it grows downward.
import { computed } from 'vue'
import { truncateMiddle } from '@/lib/utils'
import { GRAY, TONES, tickText, ticksOf, type Plot } from './elements/plot'

const props = defineProps<{ plot: Plot; width: number; label: string }>()

/** The height of one bar's row, and the room under the bars for the ticks and the axis name. */
const ROW = 28
const FOOT = 44
const height = computed(() => props.plot.marks.length * ROW + FOOT)
const names = computed(() => props.plot.marks.map((mark) => String(mark.x) || 'No value'))
const left = computed(() => Math.min(props.width * 0.4, Math.max(56, ...names.value.map((text) => text.length * 6.6 + 16))))
// A label longer than its room shortens in the middle, so it never runs out of the chart.
const labels = computed(() => {
  const room = Math.max(6, Math.floor((left.value - 16) / 6.6))
  return names.value.map((text) => (text.length <= room ? text : truncateMiddle(text, Math.ceil((room - 1) / 2), Math.floor((room - 1) / 2))))
})
const right = computed(() => Math.min(props.width * 0.25, Math.max(36, ...props.plot.marks.map((mark) => mark.text.length * 6.6 + 14))))
const axis = computed(() => {
  const values = props.plot.marks.map((mark) => mark.y / props.plot.y.divide)
  return ticksOf(Math.min(...values), Math.max(...values), true, values.every(Number.isInteger))
})
const scale = (value: number) => {
  const { min, max } = axis.value
  return left.value + ((value / props.plot.y.divide - min) / (max - min)) * Math.max(props.width - left.value - right.value, 10)
}
const zero = computed(() => scale(0))
const bars = computed(() => props.plot.marks.map((mark, index) => {
  const at = scale(mark.y)
  return { key: index, y: index * ROW + ROW / 2, x: Math.min(zero.value, at), width: Math.max(Math.abs(at - zero.value), 3), end: Math.max(at, zero.value), fill: mark.tone === null ? GRAY : TONES[mark.tone] }
}))
</script>

<template>
  <svg :width="width" :height="height" :viewBox="`0 0 ${width} ${height}`" role="img" :aria-label="label" class="block text-[11px]" data-bars>
    <g v-for="tick in axis.ticks" :key="tick">
      <line :x1="scale(tick * plot.y.divide)" :x2="scale(tick * plot.y.divide)" y1="0" :y2="height - FOOT + 4" class="stroke-border" stroke-width="1" />
      <text :x="scale(tick * plot.y.divide)" :y="height - FOOT + 18" text-anchor="middle" class="fill-muted-foreground tabular-nums">{{ tickText(tick) }}</text>
    </g>
    <g v-for="(bar, index) in bars" :key="bar.key" data-bar>
      <text :x="left - 8" :y="bar.y + 4" text-anchor="end" class="fill-foreground" data-bar-label>{{ labels[index] }}</text>
      <rect :x="bar.x" :y="bar.y - 7" :width="bar.width" height="14" rx="3" :style="{ fill: bar.fill }" />
      <text :x="bar.end + 6" :y="bar.y + 4" class="fill-foreground tabular-nums" data-bar-value>{{ plot.marks[index]!.text }}</text>
    </g>
    <text :x="(left + width - right) / 2" :y="height - 6" text-anchor="middle" class="fill-muted-foreground" data-axis="x">{{ plot.y.name }}</text>
  </svg>
</template>
