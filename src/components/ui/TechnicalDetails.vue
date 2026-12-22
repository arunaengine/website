<script setup lang="ts">
// A closed row at the foot of a card for what only experts read, such as IDs, addresses and commands.
import { ChevronDown } from '@lucide/vue'

withDefaults(defineProps<{ label?: string }>(), { label: 'Technical details' })
</script>

<template>
  <details class="group/tech border-t border-border-subtle">
    <summary class="flex cursor-pointer list-none items-center gap-1.5 px-5 py-3 text-sm font-medium text-foreground hover:bg-muted/40">
      <span class="flex-1">{{ label }}</span><ChevronDown class="size-4 transition-transform group-open/tech:rotate-180" aria-hidden="true" />
    </summary>
    <div class="space-y-5 px-5 pb-5 pt-1"><slot /></div>
  </details>
</template>
