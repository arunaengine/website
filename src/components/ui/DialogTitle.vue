<script setup lang="ts">
import { DialogTitle } from 'radix-vue'
import { computed, type Component } from 'vue'
import { iconTone } from '@/lib/iconTone'
import { cn } from '@/lib/utils'

/** `icon` leads the title in a tile of its color, red with `danger` for what cannot be taken back. */
const props = defineProps<{ class?: string; icon?: Component; danger?: boolean }>()
const classes = computed(() => cn('dialog-title font-display text-lg font-semibold leading-6 tracking-tight', props.class))
</script>

<template>
  <DialogTitle :class="classes" :data-danger="danger || undefined" :data-tone="(!danger && icon && (iconTone(icon) ?? 'navy')) || undefined"><component :is="icon" v-if="icon" aria-hidden="true" /><slot /></DialogTitle>
</template>
