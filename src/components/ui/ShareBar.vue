<script setup lang="ts">
// A thin bar of colored shares, such as the runs by state. The words beside it name every share, so
// the bar itself is hidden from screen readers.
import { computed } from 'vue'

export type ShareTone = 'royal' | 'aqua' | 'indigo' | 'sky' | 'navy' | 'ok' | 'running' | 'active' | 'warn' | 'failed' | 'muted'
export interface Share {
  /** Tells parts of one name apart, such as two groups. */
  id?: string
  label: string
  value: number
  tone: ShareTone
  /** The value as people read it, for the tooltip. */
  text?: string
}

const FILLS: Record<ShareTone, string> = {
  royal: 'bg-mark-royal',
  aqua: 'bg-mark-aqua',
  indigo: 'bg-mark-indigo',
  sky: 'bg-mark-sky',
  navy: 'bg-mark-navy',
  ok: 'bg-mark-ok',
  running: 'bg-mark-sky',
  // A step at work is outlined, so it never looks finished.
  active: 'border-[1.5px] border-mark-royal bg-chosen',
  warn: 'bg-mark-warn',
  failed: 'bg-mark-failed',
  muted: 'bg-mark-idle',
}

const props = defineProps<{ parts: Share[] }>()
const shown = computed(() => props.parts.filter((part) => part.value > 0))
</script>

<template>
  <div class="flex h-2 gap-[3px] px-0.5" :class="shown.length ? '' : 'bar-cut mx-0.5 bg-mark-track'" aria-hidden="true">
    <span
      v-for="part in shown"
      :key="part.id ?? part.label"
      class="bar-cut h-full min-w-1"
      :class="FILLS[part.tone]"
      :style="{ flexGrow: part.value, flexBasis: 0 }"
      :title="`${part.label}: ${part.text ?? part.value}`"
    />
  </div>
</template>
