<script setup lang="ts">
// The core idea, drawn: data and metadata become a dataset, and datasets form a graph. Each part
// opens its glossary entry. A phone gets the same parts one below the other.
import { FileJson2, Files, Plus, Tag } from '@lucide/vue'
import { RouterLink } from 'vue-router'
import IconTile from '@/components/ui/IconTile.vue'
import { GRAPH_GROUND } from '@/lib/graphGround'

function glossaryLink(anchor: string) {
  return { name: 'docs', params: { topic: 'glossary' }, hash: `#${anchor}` }
}
const PARTS = [
  { anchor: 'data', title: 'Data', text: 'Your files', icon: Files },
  { anchor: 'metadata', title: 'Metadata', text: 'The description', icon: Tag },
]
const CARD = 'surface-link flex items-center gap-3 rounded-xl border bg-card p-3.5 shadow-[var(--surface-shadow)]'
// The neighbors of the dataset in the middle of the graph, each with the bend of its line.
const NEIGHBORS = [[17, 8, 44, 22], [125, 14, 88, 24], [10, 92, 30, 62], [118, 94, 98, 64]] as const
</script>

<template>
  <div :class="GRAPH_GROUND" class="p-5 text-sm sm:px-8 sm:py-10">
    <p class="sr-only">Data plus metadata become a dataset, stored as an RO-Crate, and every dataset joins a graph you can query, validate, and share.</p>
    <div class="mx-auto grid max-w-4xl sm:grid-cols-[minmax(0,1fr)_4.5rem_minmax(0,1.1fr)_3.5rem_minmax(0,1.1fr)] sm:items-center">
      <div class="relative grid grid-cols-2 gap-6 sm:grid-cols-1 sm:gap-9">
        <RouterLink v-for="part in PARTS" :key="part.anchor" :to="glossaryLink(part.anchor)" :class="CARD" class="border-border-subtle max-sm:flex-col max-sm:items-start max-sm:gap-2">
          <IconTile :icon="part.icon" size="sm" />
          <span><span class="block font-medium text-foreground">{{ part.title }}</span><span class="text-[13px] text-muted-foreground">{{ part.text }}</span></span>
        </RouterLink>
        <span class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-muted-foreground"><Plus class="size-4" aria-hidden="true" /></span>
      </div>

      <svg viewBox="0 0 72 160" preserveAspectRatio="none" class="h-40 w-full max-sm:hidden" fill="none" aria-hidden="true">
        <path d="M2 32 C 38 32 34 80 64 80 M2 128 C 38 128 34 80 64 80 M58 74 l7 6 l-7 6" class="stroke-mark-idle" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <svg viewBox="0 0 300 44" preserveAspectRatio="none" class="h-11 w-full sm:hidden" fill="none" aria-hidden="true">
        <path d="M70 2 C 70 26 150 14 150 38 M230 2 C 230 26 150 14 150 38 M144 32 l6 7 l6 -7" class="stroke-mark-idle" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
      </svg>

      <RouterLink :to="glossaryLink('dataset')" :class="CARD" class="border-border-subtle sm:py-6">
        <IconTile :icon="FileJson2" />
        <span><span class="type-card-title block">Dataset</span><span class="text-[13px] text-muted-foreground">One RO-Crate bundle</span></span>
      </RouterLink>

      <svg viewBox="0 0 56 20" class="h-5 w-full max-sm:hidden" fill="none" aria-hidden="true">
        <path d="M2 10 H48 M42 4 l7 6 l-7 6" class="stroke-mark-idle" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <svg viewBox="0 0 300 36" class="h-9 w-full sm:hidden" fill="none" aria-hidden="true">
        <path d="M150 3 V31 M144 25 l6 7 l6 -7" class="stroke-mark-idle" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
      </svg>

      <RouterLink :to="glossaryLink('graph')" :class="CARD" class="gap-4 border-border-subtle sm:flex-col sm:py-5 sm:text-center">
        <svg viewBox="0 -2 132 104" class="h-16 shrink-0 sm:h-20" aria-hidden="true">
          <path v-for="[x, y, bendX, bendY] in NEIGHBORS" :key="`${x}`" :d="`M62 50 Q${bendX} ${bendY} ${x} ${y}`" class="stroke-mark-idle" stroke-width="1.75" fill="none" />
          <path d="M17 8 Q71 -4 125 14" class="stroke-mark-idle" stroke-width="1.75" fill="none" />
          <circle cx="62" cy="50" r="9" class="fill-mark-royal" />
          <circle v-for="[x, y] in NEIGHBORS" :key="`${x}`" :cx="x" :cy="y" r="6" class="fill-card stroke-mark-idle" stroke-width="1.75" />
        </svg>
        <span><span class="block font-medium text-foreground">Graph</span><span class="text-[13px] text-muted-foreground">Query, validate, share</span></span>
      </RouterLink>
    </div>
  </div>
</template>
