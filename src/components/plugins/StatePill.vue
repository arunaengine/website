<script setup lang="ts">
// The state of a plugin, an install, a run or a work as the shared StatusPill; a fine state is green
// with a check, as TasksPanel shows a finished run.
import { CircleCheck } from '@lucide/vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import type { StateWord } from '@/lib/plugins/words'

defineProps<{ word: StateWord }>()
</script>

<template>
  <StatusPill v-if="word.tone === 'done'" :state="word.label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
  <StatusPill v-else :state="word.label" :tone="word.tone" />
</template>
