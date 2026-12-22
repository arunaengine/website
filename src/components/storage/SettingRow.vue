<script setup lang="ts">
// One setting on one line: its icon, its name, what it is set to beside the name and the action at
// the right. On a phone the value stands below the name.
import type { Component } from 'vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'

defineProps<{ label: string; icon?: Component; tone?: TileTone }>()
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-4">
    <slot name="icon"><IconTile v-if="icon" :icon="icon" :tone="tone" size="sm" /></slot>
    <div class="min-w-0 flex-1 basis-24 sm:grid sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:items-center sm:gap-x-6">
      <p class="flex min-w-0 items-center gap-1.5 text-sm font-medium text-foreground"><span class="min-w-0 break-words">{{ label }}</span><slot name="hint" /></p>
      <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5 text-[13px] leading-[18px] text-muted-foreground sm:text-sm sm:leading-5"><slot /></div>
    </div>
    <div v-if="$slots.action" class="flex shrink-0 flex-wrap items-center gap-2"><slot name="action" /></div>
  </div>
</template>
