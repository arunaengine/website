<script setup lang="ts">
// Ways to begin an empty chat, one row to press each: its icon, what it asks and an arrow.
import type { Component } from 'vue'
import { ArrowRight } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'

defineProps<{ starts: ReadonlyArray<{ text: string; icon: Component }> }>()
const emit = defineEmits<{ (e: 'pick', index: number): void }>()
</script>

<template>
  <ul class="grid gap-2" aria-label="Ways to begin">
    <li v-for="(start, index) in starts" :key="start.text">
      <button type="button" class="surface surface-link group/start flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left text-sm font-medium text-foreground" @click="emit('pick', index)">
        <IconTile :icon="start.icon" size="xs" />
        <span class="min-w-0 flex-1">{{ start.text }}</span>
        <ArrowRight class="size-4 shrink-0 text-muted-foreground transition-transform group-hover/start:translate-x-0.5 group-hover/start:text-primary" aria-hidden="true" />
      </button>
    </li>
  </ul>
</template>
