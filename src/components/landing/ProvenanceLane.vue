<script setup lang="ts">
import type { Component } from 'vue'
import IconTile from '@/components/ui/IconTile.vue'

export interface LaneStep {
  icon: Component
  name: string
  note: string
  /** The step that ran, drawn as the chosen card. */
  run?: boolean
}

defineProps<{
  label: string
  steps: LaneStep[]
  /** Fade-in delay of the first step in milliseconds; each next step waits 70 ms more. */
  delay?: number
}>()
</script>

<template>
  <div>
    <p class="mb-2 type-label">{{ label }}</p>
    <div class="lane">
      <template v-for="(step, index) in steps" :key="step.name">
        <svg v-if="index" class="arrow" viewBox="0 0 30 10" aria-hidden="true"><path d="M2 5H22" /><path class="tip" d="M22 2 28 5 22 8Z" /></svg>
        <div class="lstep" :class="{ 'surface-chosen': step.run }" :style="delay === undefined ? undefined : { animationDelay: `${delay + index * 70}ms` }">
          <IconTile :icon="step.icon" size="xs" /><div><b>{{ step.name }}</b><small>{{ step.note }}</small></div>
        </div>
      </template>
    </div>
  </div>
</template>
