<script setup lang="ts">
// Ways to begin an empty chat that fit the open page, one row to press each.
import { ArrowRight } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'
import { usePageSubject, type Start } from '@/components/assistant/pageSubject'

const { starts } = usePageSubject()
const emit = defineEmits<{ (e: 'begin', start: Start): void }>()
</script>

<template>
  <ul class="grid gap-2" aria-label="Ways to begin">
    <li v-for="start in starts" :key="start.text">
      <button type="button" class="surface surface-link group/start flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left text-sm font-medium text-foreground" @click="emit('begin', start)">
        <IconTile :icon="start.icon" size="xs" />
        <span class="min-w-0 flex-1">{{ start.text }}</span>
        <ArrowRight class="size-4 shrink-0 text-muted-foreground transition-transform group-hover/start:translate-x-0.5 group-hover/start:text-primary" aria-hidden="true" />
      </button>
    </li>
  </ul>
</template>
