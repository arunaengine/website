<script setup lang="ts">
// The List's options for runs: the counts of the states as chips above the rows, and the steps of a run.
import { computed } from 'vue'
import { readText, type ElementSettings } from '../element'
import { RUN_SOURCES } from './list'

const props = defineProps<{ settings: ElementSettings }>()
const emit = defineEmits<{ change: [patch: Record<string, unknown>] }>()

const runs = computed(() => {
  const read = readText(String(props.settings.expr ?? ''))
  return read.model !== null && RUN_SOURCES.includes(read.model.from)
})
</script>

<template>
  <div v-if="runs" class="grid gap-2">
    <label class="flex items-center gap-2 text-sm">
      <input type="checkbox" class="size-4 accent-primary" :checked="settings.counts === true" data-field="counts" @change="emit('change', { counts: ($event.target as HTMLInputElement).checked })" />
      Counts of the states above the rows
    </label>
    <label class="flex items-center gap-2 text-sm">
      <input type="checkbox" class="size-4 accent-primary" :checked="settings.steps === true" data-field="steps" @change="emit('change', { steps: ($event.target as HTMLInputElement).checked })" />
      Steps of workflow runs in progress
    </label>
  </div>
  <p v-else class="text-sm text-muted-foreground">A List of runs can show the counts of their states and their steps.</p>
</template>
