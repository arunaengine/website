<script setup lang="ts">
import { DialogTitle } from 'radix-vue'
import { computed, type Component } from 'vue'
import { cn } from '@/lib/utils'

/** `icon` leads the title in a tinted tile, red with `danger` for what cannot be taken back. */
const props = defineProps<{ class?: string; icon?: Component; danger?: boolean }>()
const classes = computed(() => cn('dialog-title font-display text-lg font-semibold leading-6 tracking-tight', props.class))
</script>

<template>
  <DialogTitle :class="classes" :data-danger="danger || undefined"><component :is="icon" v-if="icon" aria-hidden="true" /><slot /></DialogTitle>
</template>
