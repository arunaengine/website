<script setup lang="ts">
// The frame every card of the chat shares: the icon of its kind, its title, one gray fact and its
// buttons in a row, then the content without a frame of its own.
import type { Component } from 'vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'

withDefaults(defineProps<{ icon: Component; title: string; meta?: string; tone?: TileTone }>(), { meta: undefined, tone: undefined })
</script>

<template>
  <section class="surface @container overflow-hidden text-[13px] leading-[18px]" :aria-label="title">
    <header class="flex min-h-11 items-center gap-2.5 py-2 pl-3 pr-2">
      <IconTile :icon="icon" :tone="tone" size="xs" />
      <p class="min-w-0 flex-1 break-words font-semibold text-foreground"><slot name="title">{{ title }}</slot></p>
      <span v-if="meta" class="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground">{{ meta }}</span>
      <div v-if="$slots.actions" class="flex shrink-0 items-center gap-0.5"><slot name="actions" /></div>
    </header>
    <div v-if="$slots.default" class="border-t border-border-subtle"><slot /></div>
    <footer v-if="$slots.footer" class="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle px-3 py-2"><slot name="footer" /></footer>
  </section>
</template>
