<script setup lang="ts">
// A small drawing of a ready-made window for Add to Desk. It says how the window looks, not what it
// holds, so it shows no value of the group.
import type { WindowKind } from './types'

defineProps<{ kind: WindowKind; points?: boolean }>()

const BARS = [
  { height: 30, fill: 'var(--mark-ok)' },
  { height: 21, fill: 'var(--mark-sky)' },
  { height: 14, fill: 'var(--mark-warn)' },
  { height: 9, fill: 'var(--mark-failed)' },
]
const POINTS = [[8, 26], [20, 19], [31, 24], [43, 12], [55, 17], [66, 7], [78, 14], [90, 9]] as const
</script>

<template>
  <svg viewBox="0 0 100 40" class="h-10 w-full text-tone-indigo" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <text v-if="kind === 'number'" x="50" y="30" text-anchor="middle" class="fill-current font-display text-[28px] font-semibold tracking-tight">123</text>

    <g v-else-if="kind === 'chart' && points">
      <path d="M2 1V37H98" fill="none" stroke="currentColor" stroke-opacity="0.35" />
      <circle v-for="([x, y], index) in POINTS" :key="index" :cx="x" :cy="y" r="2.6" :fill="index === 3 ? 'var(--mark-failed)' : 'currentColor'" />
    </g>

    <g v-else-if="kind === 'chart'">
      <path d="M2 38H98" fill="none" stroke="currentColor" stroke-opacity="0.35" />
      <rect v-for="(bar, index) in BARS" :key="index" :x="8 + index * 23" :y="37 - bar.height" width="15" :height="bar.height" rx="1.5" :fill="bar.fill" />
    </g>

    <g v-else-if="kind === 'table'" fill="currentColor">
      <rect x="2" y="2" width="96" height="9" rx="2" fill-opacity="0.3" />
      <g v-for="row in 3" :key="row" fill-opacity="0.45">
        <rect x="6" :y="6 + row * 9" width="30" height="3" rx="1.5" /><rect x="44" :y="6 + row * 9" width="18" height="3" rx="1.5" /><rect x="70" :y="6 + row * 9" width="24" height="3" rx="1.5" />
      </g>
    </g>

    <g v-else fill="currentColor">
      <g v-for="row in 3" :key="row">
        <rect x="4" :y="row * 13 - 11" width="9" height="9" rx="2.5" fill-opacity="0.75" /><rect x="19" :y="row * 13 - 8.5" :width="[44, 34, 50][row - 1]" height="4" rx="2" fill-opacity="0.4" /><rect x="80" :y="row * 13 - 9" width="16" height="5" rx="2.5" fill-opacity="0.25" />
      </g>
    </g>
  </svg>
</template>
