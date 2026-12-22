<script setup lang="ts">
// A closed row at the foot of a card for what only experts read, such as IDs, addresses and commands.
import { ChevronRight } from '@lucide/vue'

withDefaults(defineProps<{ label?: string }>(), { label: 'Technical details' })
</script>

<template>
  <details class="group/tech border-t border-border-subtle">
    <summary class="flex cursor-pointer list-none items-center gap-1.5 px-5 py-3 text-[13px] font-medium text-muted-foreground hover:text-foreground">
      <ChevronRight class="size-4 transition-transform group-open/tech:rotate-90" aria-hidden="true" />{{ label }}
    </summary>
    <div class="space-y-5 px-5 pb-5 pt-1"><slot /></div>
  </details>
</template>
