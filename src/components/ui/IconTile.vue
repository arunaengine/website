<script setup lang="ts">
// An icon in a tinted square, as stat cards, rows and headings lead with it. The icon decides the
// color (lib/iconTone.ts); a caller passes a tone only for a state or when the subject is another.
import { computed, type Component } from 'vue'
import { iconTone } from '@/lib/iconTone'

export type TileTone = 'royal' | 'aqua' | 'indigo' | 'navy' | 'running' | 'ok' | 'warn' | 'failed' | 'muted' | 'plain'
export type TileSize = 'xs' | 'sm' | 'lg' | 'xl'

const TONES: Record<TileTone, string> = {
  royal: 'border-tone-royal-edge bg-tone-royal-ground text-tone-royal',
  aqua: 'border-tone-aqua-edge bg-tone-aqua-ground text-tone-aqua',
  indigo: 'border-tone-indigo-edge bg-tone-indigo-ground text-tone-indigo',
  navy: 'border-tone-navy-edge bg-tone-navy-ground text-tone-navy',
  running: 'border-status-running-edge bg-status-running-ground text-status-running',
  ok: 'border-status-ok-edge bg-status-ok-ground text-status-ok',
  warn: 'border-status-warn-edge bg-status-warn-ground text-status-warn',
  failed: 'border-status-failed-edge bg-status-failed-ground text-status-failed',
  muted: 'border-border-subtle bg-muted text-muted-foreground',
  plain: 'border-border bg-card text-primary',
}
const SIZES: Record<TileSize, { box: string; icon: string }> = {
  xs: { box: 'size-7 rounded-lg', icon: 'size-4' },
  sm: { box: 'size-8 rounded-lg', icon: 'size-4' },
  lg: { box: 'size-10 rounded-[10px]', icon: 'size-5' },
  xl: { box: 'size-11 rounded-xl sm:size-12', icon: 'size-5 sm:size-6' },
}

const props = withDefaults(defineProps<{ icon: Component; tone?: TileTone; size?: TileSize }>(), { tone: undefined, size: 'lg' })
const look = computed(() => TONES[props.tone ?? iconTone(props.icon) ?? 'navy'])
</script>

<template>
  <span class="grid shrink-0 place-items-center border" :class="[look, SIZES[size].box]" aria-hidden="true">
    <component :is="icon" :class="SIZES[size].icon" />
  </span>
</template>
