<script setup lang="ts">
// The tab row of a page: the tabs, and at the right end the buttons of the open tab (TabActions).
// Where both do not fit side by side, the buttons go below the line.
import { inject, onBeforeUnmount, onMounted, ref } from 'vue'
import { TAB_ACTIONS } from './tabActions'

const place = inject(TAB_ACTIONS, ref(null))
const end = ref<HTMLElement | null>(null)
onMounted(() => (place.value = end.value))
onBeforeUnmount(() => (place.value = null))
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-6 gap-y-4 xl:flex-nowrap xl:border-b xl:border-border">
    <div class="min-w-0 flex-1 max-xl:basis-full xl:[&_[role=tablist]]:border-b-0"><slot /></div>
    <div ref="end" class="page-actions flex min-w-0 flex-wrap items-center justify-end gap-2 empty:hidden max-xl:w-full xl:shrink-0" />
  </div>
</template>
