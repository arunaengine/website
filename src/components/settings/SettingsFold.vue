<script setup lang="ts">
// One part of a long form as a named row with its values of now; it opens for editing.
import { ref, type Component } from 'vue'
import { ChevronDown } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'
import InfoHint from '@/components/ui/InfoHint.vue'

const props = defineProps<{ title: string; icon: Component; summary?: string; info?: string; startOpen?: boolean }>()
const open = ref(props.startOpen)
</script>

<template>
  <details class="group/fold" :open="open" @toggle="open = ($event.target as HTMLDetailsElement).open">
    <summary class="flex min-h-14 cursor-pointer list-none items-center gap-3 px-5 py-3 hover:bg-muted/40">
      <slot name="icon"><IconTile :icon="icon" size="sm" /></slot>
      <span class="min-w-0 flex-1">
        <span class="flex items-center gap-1.5"><span class="text-sm font-medium text-foreground">{{ title }}</span><InfoHint v-if="info" :label="info" :name="`About ${title}`" /></span>
        <span v-if="summary" class="block type-secondary group-open/fold:hidden">{{ summary }}</span>
      </span>
      <ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform group-open/fold:rotate-180" aria-hidden="true" />
    </summary>
    <div class="border-t border-border-subtle"><slot /></div>
  </details>
</template>
