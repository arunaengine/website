<script setup lang="ts">
// A section without entries as one row: its icon, its name, "None" and what can be done here. From
// the first entry on, the caller shows the usual heading above a card. Rows in a row stand close.
import type { Component } from 'vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'
import InfoHint from '@/components/ui/InfoHint.vue'

withDefaults(defineProps<{ title: string; icon: Component; tone?: TileTone; info?: string; note?: string; id?: string }>(), { tone: undefined, info: undefined, note: 'None', id: undefined })
</script>

<template>
  <section data-section-row class="surface flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3 has-[+[data-section-row]]:mb-3" :aria-labelledby="id">
    <IconTile :icon="icon" :tone="tone" size="sm" />
    <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3">
      <span class="flex min-w-0 items-center gap-2">
        <h3 :id="id" class="type-card-title">{{ title }}</h3>
        <InfoHint v-if="info" :label="info" :name="`About ${title}`" />
      </span>
      <span class="type-secondary">{{ note }}</span>
    </div>
    <div v-if="$slots.actions" class="flex flex-wrap items-center gap-2"><slot name="actions" /></div>
  </section>
</template>
