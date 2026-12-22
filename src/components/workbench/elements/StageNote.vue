<script setup lang="ts">
// What an element says when it shows no result: its text cannot be read, does not fit, is loading or
// is not known. Never a zero or an empty list in place of an unknown.
import Spinner from '@/components/ui/Spinner.vue'
import type { ElementStage } from '../element'

defineProps<{ stage: Exclude<ElementStage, { stage: 'shown' }>; small?: boolean }>()
const HEADS = { unreadable: 'This expression cannot be read', unfit: 'This does not fit its source', unavailable: 'Not known right now' }
</script>

<template>
  <div v-if="stage.stage === 'loading'" class="px-4 py-3"><Spinner label="Loading" show-label /></div>
  <div v-else class="grid gap-1 px-4 py-3" :data-stage="stage.stage">
    <p :class="small && stage.stage === 'unavailable' ? 'font-display text-2xl font-semibold' : 'text-sm font-semibold'">{{ HEADS[stage.stage] }}</p>
    <p class="text-xs text-muted-foreground">{{ stage.message }}</p>
  </div>
</template>
