<script setup lang="ts">
// A small drawing of a ready-made window for Add to Desk: how the window looks, with the icon and
// the state colors of what it shows. Its figures are an example, so screen readers skip it.
import type { Component } from 'vue'
import { AppWindow, CircleCheck, CircleX, GitBranch, LoaderCircle, Workflow } from '@lucide/vue'
import type { Sketch } from './ready'

defineProps<{ sketch: Sketch }>()

const NUMBERS: Partial<Record<Sketch, { icon: Component; figure: string; look: string }>> = {
  failed: { icon: CircleX, figure: '2', look: 'border-status-failed-edge bg-status-failed-ground text-status-failed' },
  running: { icon: LoaderCircle, figure: '5', look: 'border-status-running-edge bg-status-running-ground text-status-running' },
  live: { icon: AppWindow, figure: '3', look: 'border-status-ok-edge bg-status-ok-ground text-status-ok' },
}
const STATES = [
  { icon: CircleCheck, look: 'text-status-ok', wide: 'w-14' },
  { icon: LoaderCircle, look: 'text-status-running', wide: 'w-10' },
  { icon: CircleX, look: 'text-status-failed', wide: 'w-12' },
]
const LISTS: Partial<Record<Sketch, Component>> = { workflows: GitBranch, applets: AppWindow }
const BARS = [
  { height: 'h-9', fill: 'bg-mark-ok' },
  { height: 'h-6', fill: 'bg-mark-sky' },
  { height: 'h-3.5', fill: 'bg-mark-idle' },
  { height: 'h-2.5', fill: 'bg-mark-failed' },
]
const POINTS = [[8, 27], [20, 20], [31, 25], [43, 12], [55, 18], [66, 8], [78, 14], [92, 9]] as const
</script>

<template>
  <span class="grid h-[52px] w-32 max-w-full place-items-center rounded-md border border-border-subtle bg-card px-2.5 shadow-[var(--control-shadow)]" aria-hidden="true" :data-sketch="sketch">
    <span v-if="NUMBERS[sketch]" class="flex items-center gap-2.5">
      <span class="grid size-7 place-items-center rounded-lg border" :class="NUMBERS[sketch]!.look"><component :is="NUMBERS[sketch]!.icon" class="size-4" /></span>
      <span class="font-display text-2xl font-semibold leading-none tracking-tight text-foreground">{{ NUMBERS[sketch]!.figure }}</span>
    </span>

    <span v-else-if="sketch === 'bars'" class="flex h-10 w-full items-end justify-center gap-2.5 border-b border-border">
      <span v-for="bar in BARS" :key="bar.fill" class="w-4 rounded-t-[3px]" :class="[bar.height, bar.fill]" />
    </span>

    <svg v-else-if="sketch === 'points'" viewBox="0 0 100 36" class="h-10 w-full text-border" preserveAspectRatio="xMidYMid meet">
      <path d="M2 1V34H98" fill="none" stroke="currentColor" stroke-width="1.5" />
      <circle v-for="([x, y], index) in POINTS" :key="index" :cx="x" :cy="y" r="2.8" :fill="index === 3 ? 'var(--mark-failed)' : 'var(--mark-indigo)'" />
    </svg>

    <span v-else-if="sketch === 'table'" class="grid w-full gap-1.5">
      <span class="flex gap-2"><span class="h-1.5 w-10 rounded-full bg-mark-indigo" /><span class="h-1.5 w-6 rounded-full bg-mark-indigo" /><span class="h-1.5 flex-1 rounded-full bg-mark-indigo" /></span>
      <span v-for="row in 2" :key="row" class="flex gap-2 border-t border-border-subtle pt-1.5"><span class="h-1 w-10 rounded-full bg-border" /><span class="h-1 w-6 rounded-full bg-border" /><span class="h-1 flex-1 rounded-full bg-border" /></span>
    </span>

    <span v-else class="grid w-full gap-1">
      <span v-for="row in STATES" :key="row.wide" class="flex items-center gap-1.5">
        <component :is="sketch === 'runs' ? Workflow : LISTS[sketch]" class="size-3 shrink-0 text-tone-indigo" />
        <span class="h-1.5 rounded-full bg-border" :class="row.wide" />
        <component :is="row.icon" v-if="sketch === 'runs'" class="ml-auto size-3 shrink-0" :class="row.look" />
        <span v-else class="ml-auto h-2 w-5 rounded-full" :class="sketch === 'applets' ? 'bg-mark-ok' : 'bg-mark-royal'" />
      </span>
    </span>
  </span>
</template>
