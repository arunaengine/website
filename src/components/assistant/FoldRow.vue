<script setup lang="ts">
// A quiet line of the chat that opens what it stands for: what the assistant looked at, a row of
// changes, a background update. Its icon stands in the column of the tiles.
import { ChevronDown } from '@lucide/vue'

defineProps<{ open: boolean; label: string }>()
defineEmits<{ (e: 'toggle'): void }>()
</script>

<template>
  <button
    type="button"
    class="flex min-h-7 w-full items-center gap-2.5 rounded-md text-left text-[13px] leading-[18px] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    :aria-expanded="open"
    @click="$emit('toggle')"
  >
    <span class="grid size-7 shrink-0 place-items-center"><slot name="icon" /></span>
    <span class="min-w-0" :class="open ? 'break-words' : 'truncate'" :title="label">{{ label }}</span>
    <ChevronDown class="-ml-1 size-3.5 shrink-0 transition-transform" :class="open ? 'rotate-180' : ''" aria-hidden="true" />
    <span class="ml-auto flex shrink-0 items-center gap-1 empty:hidden"><slot /></span>
  </button>
</template>
