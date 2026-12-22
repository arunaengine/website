<script setup lang="ts">
// The tile of a page, a dialog and an empty place, larger and brighter than the tile of a section or
// a row (IconTile).
export type PageTone = 'neutral' | 'running' | 'ok' | 'warn' | 'failed'

const LOOKS: Record<PageTone, string> = {
  neutral: 'border-tone-neutral-line bg-control text-tone-neutral',
  running: 'border-status-running-edge bg-status-running-ground text-status-running',
  ok: 'border-status-ok-edge bg-status-ok-ground text-status-ok',
  warn: 'border-status-warn-edge bg-status-warn-ground text-status-warn',
  failed: 'border-status-failed-edge bg-status-failed-ground text-status-failed',
}
withDefaults(defineProps<{ tone?: PageTone }>(), { tone: 'neutral' })
</script>

<template>
  <span class="grid size-10 shrink-0 place-items-center rounded-xl border shadow-sm sm:size-11 dark:shadow-none" :class="LOOKS[tone]" aria-hidden="true"><slot /></span>
</template>
