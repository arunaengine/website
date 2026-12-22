<script setup lang="ts">
// A quiet blue strip that says what to do first or next, with the one or two ways to do it.
import type { Component } from 'vue'
import IconTile from '@/components/ui/IconTile.vue'

defineProps<{ icon: Component; title: string; text?: string }>()
</script>

<template>
  <div class="surface surface-guide flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4" data-next-step>
    <IconTile :icon="icon" tone="royal" size="sm" />
    <p class="min-w-0 flex-1 basis-56 text-[13px] leading-[18px]"><span class="block text-sm font-medium text-foreground">{{ title }}</span><span v-if="text" class="text-muted-foreground">{{ text }}</span></p>
    <div v-if="$slots.default" class="flex flex-wrap items-center gap-2"><slot /></div>
  </div>
</template>
