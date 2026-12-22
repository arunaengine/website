<script setup lang="ts">
import { DialogTitle } from 'radix-vue'
import { computed, type Component } from 'vue'
import LogoTile from '@/components/ui/LogoTile.vue'
import { cn } from '@/lib/utils'

/** `icon` leads the title in the tile of a page, red with `danger` for what cannot be taken back. */
const props = defineProps<{ class?: string; icon?: Component; danger?: boolean }>()
const classes = computed(() => cn('dialog-title font-display text-lg font-medium leading-6 text-title', props.class))
</script>

<template>
  <DialogTitle :class="classes"><LogoTile v-if="icon" class="dialog-tile" :tone="danger ? 'failed' : 'neutral'"><component :is="icon" class="size-5" aria-hidden="true" /></LogoTile><slot /></DialogTitle>
</template>
