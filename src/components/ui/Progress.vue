<script setup lang="ts">
import { computed } from 'vue'
import { cn } from '@/lib/utils'

const props = withDefaults(
  defineProps<{
    value?: number
    max?: number
    class?: string
    barClass?: string
    /** From these shares on a meter warns; the progress of work names none. */
    warn?: number
    critical?: number
    indeterminate?: boolean
    label?: string
  }>(),
  { value: 0, max: 100, warn: Infinity, critical: Infinity },
)

const clamped = computed(() => Math.max(0, Math.min(props.max, props.value ?? 0)))
const pct = computed(() => (clamped.value / props.max) * 100)
const tone = computed(() => {
  if (pct.value >= props.critical) return 'bg-status-failed'
  if (pct.value >= props.warn) return 'bg-status-warn'
  return 'bg-aruna-gradient'
})
</script>

<template>
  <div
    role="progressbar"
    :aria-valuemin="0"
    :aria-valuemax="max"
    :aria-valuenow="props.indeterminate ? undefined : clamped"
    :aria-label="label"
    :class="cn('relative h-2 w-full overflow-hidden rounded-full bg-muted', props.class)"
  >
    <div
      class="h-full transition-[width] duration-700"
      :class="cn(tone, props.indeterminate && 'animate-pulse', props.barClass)"
      :style="{ width: props.indeterminate ? '35%' : `${pct}%` }"
    />
  </div>
</template>
