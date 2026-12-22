<script setup lang="ts">
// The core idea, drawn: data and metadata become a dataset, and datasets form a graph. Each part
// opens its glossary entry. A phone gets the same parts one below the other.
import { FileJson2, Files, Plus, Tag } from '@lucide/vue'
import { RouterLink } from 'vue-router'
import IconTile from '@/components/ui/IconTile.vue'

function glossaryLink(anchor: string) {
  return { name: 'docs', params: { topic: 'glossary' }, hash: `#${anchor}` }
}
const PARTS = [
  { anchor: 'data', title: 'Data', text: 'your files', icon: Files },
  { anchor: 'metadata', title: 'Metadata', text: 'the description', icon: Tag },
]
</script>

<template>
  <div>
    <div class="px-8 py-8 max-sm:hidden">
      <svg viewBox="0 0 720 208" role="img" aria-labelledby="docs-map-title" class="h-auto w-full font-sans">
        <title id="docs-map-title">
          Data plus metadata become a dataset, stored as an RO-Crate, and every dataset joins a graph you
          can query, validate, and share.
        </title>
        <!-- data chip -->
        <RouterLink v-slot="{ href, navigate }" :to="glossaryLink('data')" custom>
          <a :href="href" role="link" aria-label="Data: open glossary entry" class="group/gnode cursor-pointer" @click="navigate">
            <title>Data: open glossary entry</title>
            <rect x="20" y="34" width="152" height="52" rx="10" class="fill-card stroke-border transition-colors group-hover/gnode:stroke-primary" stroke-width="1.5" />
            <rect x="30" y="44" width="30" height="32" rx="8" class="fill-tone-royal-ground stroke-tone-royal-edge" />
            <path
              d="M39 50 h8 l5 5 v15 h-13 z M47 50 v5 h5"
              fill="none"
              class="stroke-tone-royal"
              stroke-width="1.5"
              stroke-linejoin="round"
            />
            <text x="71" y="57" font-size="13" font-weight="600" class="fill-foreground transition-colors group-hover/gnode:fill-primary">Data</text>
            <text x="71" y="73" font-size="10.5" class="fill-muted-foreground">your files</text>
          </a>
        </RouterLink>
        <!-- plus -->
        <circle cx="96" cy="104" r="11" class="fill-primary/10" />
        <path d="M96 99 v10 M91 104 h10" class="stroke-primary" stroke-width="1.5" stroke-linecap="round" />
        <!-- metadata chip -->
        <RouterLink v-slot="{ href, navigate }" :to="glossaryLink('metadata')" custom>
          <a :href="href" role="link" aria-label="Metadata: open glossary entry" class="group/gnode cursor-pointer" @click="navigate">
            <title>Metadata: open glossary entry</title>
            <rect x="20" y="122" width="152" height="52" rx="10" class="fill-card stroke-border transition-colors group-hover/gnode:stroke-primary" stroke-width="1.5" />
            <rect x="30" y="132" width="32" height="32" rx="8" class="fill-tone-aqua-ground stroke-tone-aqua-edge" />
            <path
              d="M37 149 l9 -9 h10 v10 l-9 9 z"
              fill="none"
              class="stroke-tone-aqua"
              stroke-width="1.5"
              stroke-linejoin="round"
            />
            <circle cx="52.5" cy="143.5" r="1.5" class="fill-tone-aqua" />
            <text x="73" y="145" font-size="13" font-weight="600" class="fill-foreground transition-colors group-hover/gnode:fill-primary">Metadata</text>
            <text x="73" y="161" font-size="10.5" class="fill-muted-foreground">the description</text>
          </a>
        </RouterLink>
        <!-- converging connectors -->
        <path d="M172 60 C 218 60 224 104 264 104" fill="none" class="stroke-primary" stroke-width="1.5" />
        <path d="M172 148 C 218 148 224 104 264 104" fill="none" class="stroke-primary" stroke-width="1.5" />
        <path d="M258 98 l8 6 l-8 6" fill="none" class="stroke-primary" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        <!-- dataset -->
        <RouterLink v-slot="{ href, navigate }" :to="glossaryLink('dataset')" custom>
          <a :href="href" role="link" aria-label="Dataset: open glossary entry" class="group/gnode cursor-pointer" @click="navigate">
            <title>Dataset: open glossary entry</title>
            <rect x="272" y="68" width="184" height="72" rx="12" class="fill-tone-aqua-ground stroke-tone-aqua transition-[stroke-width] group-hover/gnode:[stroke-width:2.5]" stroke-width="1.5" />
            <path
              d="M294 90 h13 l7 7 v21 h-20 z M307 90 v7 h7 M299 104 h10 M299 111 h10"
              fill="none"
              class="stroke-tone-aqua"
              stroke-width="1.5"
              stroke-linejoin="round"
            />
            <text x="326" y="100" font-size="14" font-weight="600" class="fill-foreground">Dataset</text>
            <text x="326" y="117" font-size="10.5" class="fill-muted-foreground">one RO-Crate bundle</text>
          </a>
        </RouterLink>
        <!-- arrow to the graph -->
        <path d="M456 104 H 508" fill="none" class="stroke-primary" stroke-width="1.5" />
        <path d="M502 98 l8 6 l-8 6" fill="none" class="stroke-primary" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        <!-- graph -->
        <RouterLink v-slot="{ href, navigate }" :to="glossaryLink('graph')" custom>
          <a :href="href" role="link" aria-label="Graph: open glossary entry" class="group/gnode cursor-pointer" @click="navigate">
            <title>Graph: open glossary entry</title>
            <g class="stroke-tone-aqua" stroke-width="1.5">
              <path d="M597 96 L 556 56" />
              <path d="M597 96 L 664 62" />
              <path d="M597 96 L 549 140" />
              <path d="M597 96 L 657 142" />
              <path d="M556 56 L 664 62" />
            </g>
            <circle cx="597" cy="96" r="9" class="fill-tone-aqua" />
            <circle cx="556" cy="56" r="6" class="fill-card stroke-tone-aqua" stroke-width="1.5" />
            <circle cx="664" cy="62" r="6" class="fill-card stroke-tone-aqua" stroke-width="1.5" />
            <circle cx="549" cy="140" r="6" class="fill-card stroke-tone-aqua" stroke-width="1.5" />
            <circle cx="657" cy="142" r="6" class="fill-card stroke-tone-aqua" stroke-width="1.5" />
            <text x="606" y="178" font-size="13" font-weight="600" text-anchor="middle" class="fill-foreground transition-colors group-hover/gnode:fill-primary">A graph</text>
            <text x="606" y="195" font-size="10.5" text-anchor="middle" class="fill-muted-foreground">
              query, validate, share
            </text>
          </a>
        </RouterLink>
      </svg>
    </div>

    <div class="p-5 text-sm sm:hidden">
      <div class="relative grid grid-cols-2 gap-6">
        <RouterLink v-for="part in PARTS" :key="part.anchor" :to="glossaryLink(part.anchor)" class="surface-link flex flex-col items-start gap-2 rounded-xl border border-border bg-card p-3">
          <IconTile :icon="part.icon" size="sm" />
          <span><span class="block font-semibold text-foreground">{{ part.title }}</span><span class="text-xs text-muted-foreground">{{ part.text }}</span></span>
        </RouterLink>
        <span class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-primary"><Plus class="size-4" aria-hidden="true" /></span>
      </div>
      <svg viewBox="0 0 300 44" preserveAspectRatio="none" class="h-11 w-full" fill="none" aria-hidden="true">
        <path d="M70 2 C 70 26 150 14 150 38 M230 2 C 230 26 150 14 150 38 M144 32 l6 7 l6 -7" class="stroke-primary" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <RouterLink :to="glossaryLink('dataset')" class="surface-link flex items-center gap-3 rounded-xl border border-tone-aqua bg-tone-aqua-ground p-3">
        <IconTile :icon="FileJson2" />
        <span><span class="block font-semibold text-foreground">Dataset</span><span class="text-xs text-muted-foreground">one RO-Crate bundle</span></span>
      </RouterLink>
      <svg viewBox="0 0 300 36" class="h-9 w-full" fill="none" aria-hidden="true">
        <path d="M150 3 V31 M144 25 l6 7 l6 -7" class="stroke-primary" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <RouterLink :to="glossaryLink('graph')" class="surface-link flex items-center gap-4 rounded-xl border border-border bg-card p-3">
        <svg viewBox="0 0 132 100" class="h-16 shrink-0" aria-hidden="true">
          <path d="M58 48 L17 8 M58 48 L125 14 M58 48 L10 92 M58 48 L118 94 M17 8 L125 14" class="stroke-tone-aqua" stroke-width="2" />
          <circle cx="58" cy="48" r="9" class="fill-tone-aqua" />
          <circle v-for="[x, y] in [[17, 8], [125, 14], [10, 92], [118, 94]]" :key="`${x}`" :cx="x" :cy="y" r="6" class="fill-card stroke-tone-aqua" stroke-width="2" />
        </svg>
        <span><span class="block font-semibold text-foreground">A graph</span><span class="text-xs text-muted-foreground">query, validate, share</span></span>
      </RouterLink>
    </div>
  </div>
</template>
