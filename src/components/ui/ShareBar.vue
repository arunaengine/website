<script setup lang="ts">
// A thin bar of colored shares, such as the runs by state. The words beside it name every share, so
// the bar itself is hidden from screen readers.
import { computed } from 'vue'

export type ShareTone = 'royal' | 'aqua' | 'indigo' | 'sky' | 'ok' | 'running' | 'warn' | 'failed' | 'muted'
export interface Share {
  label: string
  value: number
  tone: ShareTone
  /** The value as people read it, for the tooltip. */
  text?: string
}

const FILLS: Record<ShareTone, string> = {
  royal: 'bg-aruna-royal dark:bg-aruna-tagline',
  aqua: 'bg-aruna-aqua',
  indigo: 'bg-aruna-indigo dark:bg-indigo-400',
  sky: 'bg-aruna-sky',
  ok: 'bg-status-ok',
  running: 'bg-status-running',
  warn: 'bg-status-warn',
  failed: 'bg-status-failed',
  muted: 'bg-muted-foreground/40',
}

const props = defineProps<{ parts: Share[] }>()
const shown = computed(() => props.parts.filter((part) => part.value > 0))
</script>

<template>
  <div class="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full" :class="shown.length ? '' : 'bg-muted'" aria-hidden="true">
    <span
      v-for="part in shown"
      :key="part.label"
      class="h-full min-w-1 rounded-full"
      :class="FILLS[part.tone]"
      :style="{ flexGrow: part.value, flexBasis: 0 }"
      :title="`${part.label}: ${part.text ?? part.value}`"
    />
  </div>
</template>
