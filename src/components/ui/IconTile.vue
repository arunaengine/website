<script setup lang="ts">
// An icon in a quiet tile, as stat cards, rows and headings lead with it; the largest size is the
// tile of a page (LogoTile). A caller passes a tone only for a state.
import { computed, type Component } from 'vue'
import { TriangleAlert } from '@lucide/vue'
import LogoTile, { type LogoTone } from '@/components/ui/LogoTile.vue'

export type TileTone = 'neutral' | 'running' | 'ok' | 'warn' | 'failed' | 'muted' | 'plain'
export type TileSize = 'xs' | 'sm' | 'lg' | 'xl'

const TONES: Record<TileTone, string> = {
  neutral: 'border-tone-neutral-edge bg-tone-neutral-ground text-tone-neutral',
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
  xl: { box: '', icon: 'size-5 sm:size-[22px]' },
}

const props = withDefaults(defineProps<{ icon: Component; tone?: TileTone; size?: TileSize }>(), { tone: undefined, size: 'lg' })
const tone = computed(() => props.tone ?? (props.icon === TriangleAlert ? 'warn' : 'neutral'))
const look = computed(() => TONES[tone.value])
const STATES: readonly string[] = ['running', 'ok', 'warn', 'failed']
const state = computed(() => (STATES.includes(tone.value) ? (tone.value as LogoTone) : 'neutral'))
</script>

<template>
  <LogoTile v-if="size === 'xl'" :tone="state"><component :is="icon" :class="SIZES.xl.icon" /></LogoTile>
  <span v-else class="grid shrink-0 place-items-center border" :class="[look, SIZES[size].box]" aria-hidden="true">
    <component :is="icon" :class="SIZES[size].icon" />
  </span>
</template>
