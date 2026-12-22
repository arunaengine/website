<script setup lang="ts">
// The buttons of the open tab, at the right end of the page's tab row (TabRow). Without such a row,
// or with `here`, they stand above the content.
import { inject } from 'vue'
import { TAB_ACTIONS } from './tabActions'

defineProps<{ here?: boolean }>()
const place = inject(TAB_ACTIONS, null)
</script>

<template>
  <Teleport v-if="place && !here" :to="place"><slot /></Teleport>
  <div v-else class="page-actions flex flex-wrap items-center justify-end gap-2"><slot /></div>
</template>
