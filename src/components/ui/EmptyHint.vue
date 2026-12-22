<script setup lang="ts">
// An empty place inside a card or a window: an icon tile, what is missing, what it is for and the
// next step. EmptyState is the same as a card of its own.
import type { Component } from 'vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'

withDefaults(defineProps<{ icon: Component; title: string; description?: string; tone?: TileTone }>(), { description: undefined, tone: undefined })
</script>

<template>
  <div class="flex flex-col items-center px-5 py-8 text-center">
    <IconTile :icon="icon" :tone="tone" />
    <p class="mt-3 text-sm font-medium text-foreground">{{ title }}</p>
    <p v-if="description" class="mt-1 max-w-sm text-[13px] leading-[18px] text-muted-foreground">{{ description }}</p>
    <div v-if="$slots.default" class="mt-4 flex flex-wrap justify-center gap-2"><slot /></div>
  </div>
</template>
