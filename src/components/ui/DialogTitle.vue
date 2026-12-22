<script setup lang="ts">
import { DialogTitle } from 'radix-vue'
import { computed } from 'vue'
import { cn } from '@/lib/utils'

// An icon that leads the title stands in a tinted tile.
const TILE = '[&>svg:first-child]:box-content [&>svg:first-child]:size-4 [&>svg:first-child]:shrink-0 [&>svg:first-child]:rounded-lg [&>svg:first-child]:border [&>svg:first-child]:border-aruna-royal/20 [&>svg:first-child]:bg-aruna-royal/10 [&>svg:first-child]:p-[7px] [&>svg:first-child]:text-primary dark:[&>svg:first-child]:border-aruna-tagline/30 dark:[&>svg:first-child]:bg-aruna-royal/20 has-[>svg:first-child]:flex has-[>svg:first-child]:items-center has-[>svg:first-child]:gap-3'

const props = defineProps<{ class?: string }>()
const classes = computed(() =>
  cn('font-display text-lg font-semibold leading-6 tracking-tight', TILE, props.class),
)
</script>

<template>
  <DialogTitle :class="classes"><slot /></DialogTitle>
</template>
