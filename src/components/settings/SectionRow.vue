<script setup lang="ts">
// A section as one row: its icon, its name, "None" or its state in a column of its own, and what can be
// done here. A form in the default slot opens below the row; rows that follow each other are one card.
import type { Component } from 'vue'
import IconTile from '@/components/ui/IconTile.vue'
import InfoHint from '@/components/ui/InfoHint.vue'

withDefaults(defineProps<{ title: string; icon: Component; info?: string; note?: string; id?: string }>(), { info: undefined, note: 'None', id: undefined })
</script>

<template>
  <section data-section-row class="surface flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3 has-[+[data-section-row]]:mb-0 has-[+[data-section-row]]:rounded-b-none has-[+[data-section-row]]:border-b-0 [[data-section-row]+&]:rounded-t-none" :aria-labelledby="id">
    <IconTile :icon="icon" size="sm" />
    <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 sm:grid sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:gap-x-6">
      <!-- The info icon keeps to the last word, also where the name breaks into two lines. -->
      <span class="min-w-0 text-sm font-medium text-foreground"><h3 :id="id" class="inline">{{ title }}</h3><span v-if="info" class="whitespace-nowrap">&nbsp;&nbsp;<InfoHint :label="info" :name="`About ${title}`" /></span></span>
      <span class="type-secondary">{{ note }}</span>
    </div>
    <div v-if="$slots.actions" class="flex flex-wrap items-center gap-2"><slot name="actions" /></div>
    <div v-if="$slots.default" class="-mx-5 -mb-3 mt-1 w-[calc(100%+2.5rem)] border-t border-border-subtle empty:hidden has-[>.hidden:only-child]:hidden"><slot /></div>
  </section>
</template>
