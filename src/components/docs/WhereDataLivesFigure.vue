<script setup lang="ts">
// The "Where your data lives" figure: an upload becomes a copy on one node, and a sync writes a
// second bucket on another. Quiet cards with the icons of the portal and the lines of every graph,
// on its dotted ground. A phone gets the same parts one below the other.
import { Files, HardDrive, MapPinCheck, Package } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'
import { GRAPH_GROUND } from '@/lib/graphGround'

const CARD = 'flex items-center gap-3 rounded-xl border bg-card p-3.5 shadow-[var(--surface-shadow)]'
// The first row; an arrow leads to every card but the first.
const UPLOAD = [
  { icon: Package, title: 'Bucket', text: 'An upload arrives' },
  { icon: HardDrive, title: 'Storage backend', text: 'On this node' },
  { icon: Files, title: 'Copy', text: 'Present, pending or unreachable' },
]
const ROW = 'grid sm:grid-cols-[minmax(0,1fr)_2.75rem_minmax(0,1fr)_2.75rem_minmax(0,1fr)] sm:items-stretch'
</script>

<template>
  <div
    :class="GRAPH_GROUND"
    class="p-5 text-sm sm:p-7"
    role="img"
    aria-label="An upload goes through a storage backend to a copy, a placement policy allows or refuses that copy, and a bucket sync writes a second bucket on another node"
  >
    <p class="mb-3 font-medium text-foreground">Upload to one node</p>
    <div :class="ROW">
      <template v-for="(part, index) in UPLOAD" :key="part.title">
        <span v-if="index" class="grid place-items-center max-sm:h-9">
          <svg viewBox="0 0 44 12" class="h-3 w-full max-sm:hidden" fill="none"><path d="M5 6H32" class="stroke-graph-line" stroke-width="1.75" stroke-linecap="round" /><path d="M31 1.5l9 4.5l-9 4.5Z" class="fill-graph-line" /></svg>
          <svg viewBox="0 0 12 36" class="h-9 sm:hidden" fill="none"><path d="M6 4V25" class="stroke-graph-line" stroke-width="1.75" stroke-linecap="round" /><path d="M1.5 24l4.5 9l4.5-9Z" class="fill-graph-line" /></svg>
        </span>
        <div :class="CARD" class="border-border-subtle sm:flex-col sm:items-start">
          <IconTile :icon="part.icon" size="sm" />
          <span><span class="block font-medium text-foreground">{{ part.title }}</span><span class="block text-[13px] leading-[18px] text-muted-foreground">{{ part.text }}</span></span>
        </div>
      </template>
    </div>
    <!-- The policy only rules on the copy, so its line is dashed and its card stands under that copy at every width. -->
    <div class="mt-1" :class="ROW"><div class="sm:col-start-5">
      <svg viewBox="0 0 12 32" class="mx-auto h-8" fill="none"><path d="M6 30V10" class="stroke-graph-line" stroke-width="1.75" stroke-dasharray="4 4" stroke-linecap="round" /><path d="M1.5 11l4.5-9l4.5 9Z" class="fill-graph-line" /></svg>
      <div :class="CARD" class="mt-1 border-dashed border-graph-line sm:flex-col sm:items-start">
        <IconTile :icon="MapPinCheck" size="sm" />
        <span><span class="block font-medium text-foreground">Placement policy</span><span class="block text-[13px] leading-[18px] text-muted-foreground">Allows or refuses, never adds a copy</span></span>
      </div>
    </div></div>

    <p class="mb-3 mt-8 font-medium text-foreground">Sync to another bucket</p>
    <div class="grid sm:grid-cols-[minmax(0,1fr)_4.5rem_minmax(0,1.6fr)] sm:items-stretch">
      <div :class="CARD" class="border-border-subtle">
        <IconTile :icon="Package" size="sm" />
        <span class="font-medium text-foreground">Bucket A</span>
      </div>
      <span class="grid place-content-center justify-items-center text-[13px] text-muted-foreground max-sm:h-12 max-sm:grid-flow-col max-sm:items-center max-sm:gap-2">
        <span class="sm:-mt-5">Sync</span>
        <svg viewBox="0 0 64 12" class="h-3 w-16 max-sm:hidden" fill="none"><path d="M5 6H52" class="stroke-graph-line" stroke-width="1.75" stroke-linecap="round" /><path d="M51 1.5l9 4.5l-9 4.5Z" class="fill-graph-line" /></svg>
        <svg viewBox="0 0 12 36" class="h-9 sm:hidden" fill="none"><path d="M6 4V25" class="stroke-graph-line" stroke-width="1.75" stroke-linecap="round" /><path d="M1.5 24l4.5 9l4.5-9Z" class="fill-graph-line" /></svg>
      </span>
      <div :class="CARD" class="border-border-subtle">
        <IconTile :icon="Package" size="sm" />
        <span><span class="block font-medium text-foreground">Bucket B on another node</span><span class="block text-[13px] leading-[18px] text-muted-foreground">Owns its copy, under its own name</span></span>
      </div>
    </div>
  </div>
</template>
