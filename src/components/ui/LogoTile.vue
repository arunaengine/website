<script setup lang="ts">
// The tile of a page, a dialog and an empty place: its left side rises like a band of the logo and
// rounds over. Only these wear the shape; section and row icons keep the plain tile (IconTile).
export type LogoTone = 'neutral' | 'running' | 'ok' | 'warn' | 'failed'

const LOOKS: Record<LogoTone, { text: string; shape: string }> = {
  neutral: { text: 'text-tone-neutral', shape: 'fill-control stroke-tone-neutral-line' },
  running: { text: 'text-status-running', shape: 'fill-status-running-ground stroke-status-running-edge' },
  ok: { text: 'text-status-ok', shape: 'fill-status-ok-ground stroke-status-ok-edge' },
  warn: { text: 'text-status-warn', shape: 'fill-status-warn-ground stroke-status-warn-edge' },
  failed: { text: 'text-status-failed', shape: 'fill-status-failed-ground stroke-status-failed-edge' },
}
withDefaults(defineProps<{ tone?: LogoTone }>(), { tone: 'neutral' })
</script>

<template>
  <span class="relative grid h-10 w-11 shrink-0 place-items-center sm:h-11 sm:w-12" :class="LOOKS[tone].text" aria-hidden="true">
    <svg viewBox="0.5 0.5 48 44" class="absolute inset-0 size-full overflow-visible drop-shadow-[0_1px_1px_rgba(8,33,108,0.07)] dark:drop-shadow-none"><path :class="LOOKS[tone].shape" vector-effect="non-scaling-stroke" d="M1 33Q1 28 5 22L14 9Q19.5 1 28 1H36Q47 1 47 12V32Q47 43 36 43H12Q1 43 1 33Z" /></svg>
    <span class="relative grid translate-x-0.5 translate-y-px place-items-center"><slot /></span>
  </span>
</template>
