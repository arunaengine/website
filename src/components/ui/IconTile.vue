<script setup lang="ts">
// An icon in a tinted square, as stat cards, rows and the group switcher lead with it. One tone per
// kind of thing: royal for data, aqua for datasets, indigo for runs, sky for people, green for nodes.
import type { Component } from 'vue'

export type TileTone = 'royal' | 'aqua' | 'sky' | 'indigo' | 'ok' | 'warn' | 'failed' | 'muted' | 'plain'
export type TileSize = 'xs' | 'sm' | 'lg' | 'xl'

const TONES: Record<TileTone, string> = {
  royal: 'border-aruna-royal/20 bg-aruna-royal/10 text-primary dark:border-aruna-tagline/30 dark:bg-aruna-royal/20',
  aqua: 'border-aruna-aqua/45 bg-aruna-aqua/20 text-cyan-800 dark:border-aruna-aqua/30 dark:bg-aruna-aqua/10 dark:text-aruna-aqua',
  sky: 'border-aruna-sky/30 bg-aruna-sky/10 text-sky-700 dark:bg-aruna-sky/15 dark:text-aruna-sky',
  indigo: 'border-aruna-indigo/20 bg-aruna-indigo/10 text-aruna-indigo dark:border-indigo-400/30 dark:bg-aruna-indigo/25 dark:text-indigo-300',
  ok: 'border-status-ok/25 bg-status-ok/10 text-status-ok',
  warn: 'border-status-warn/25 bg-status-warn/10 text-status-warn',
  failed: 'border-status-failed/25 bg-status-failed/10 text-status-failed',
  muted: 'border-border-subtle bg-muted text-muted-foreground',
  plain: 'border-border bg-card text-primary dark:bg-white/[0.03]',
}
const SIZES: Record<TileSize, { box: string; icon: string }> = {
  xs: { box: 'size-7 rounded-lg', icon: 'size-4' },
  sm: { box: 'size-8 rounded-lg', icon: 'size-4' },
  lg: { box: 'size-10 rounded-[10px]', icon: 'size-5' },
  xl: { box: 'size-11 rounded-xl sm:size-12', icon: 'size-5 sm:size-6' },
}

withDefaults(defineProps<{ icon: Component; tone?: TileTone; size?: TileSize }>(), { tone: 'royal', size: 'lg' })
</script>

<template>
  <span class="grid shrink-0 place-items-center border" :class="[TONES[tone], SIZES[size].box]" aria-hidden="true">
    <component :is="icon" :class="SIZES[size].icon" />
  </span>
</template>
