<script setup lang="ts">
// The heading above a card: the icon in a small tile in the color of its kind, the title, an optional info icon whose
// tooltip explains the section, and the section's own actions at the right.
import type { Component } from 'vue'
import { Info } from '@lucide/vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'
import Tooltip from '@/components/ui/Tooltip.vue'

withDefaults(
  defineProps<{ title: string; icon?: Component; tone?: TileTone; info?: string; level?: 2 | 3; id?: string; count?: string }>(),
  { icon: undefined, tone: undefined, info: undefined, level: 2, id: undefined, count: undefined },
)
</script>

<template>
  <div class="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-x-2 gap-y-2 max-sm:not-has-[.page-actions>:nth-child(2)]:not-has-[.page-actions_input]:flex-nowrap sm:gap-x-4">
    <div class="flex min-w-0 items-center gap-2.5">
      <IconTile v-if="icon" :icon="icon" :tone="tone" size="xs" />
      <component :is="`h${level}`" :id="id" class="type-section-title min-w-0 sm:truncate">{{ title }}</component>
      <span v-if="count" class="shrink-0 text-sm tabular-nums text-muted-foreground">{{ count }}</span>
      <Tooltip v-if="info" :label="info">
        <button type="button" class="inline-flex shrink-0 rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :aria-label="`About ${title}`">
          <Info class="size-4" aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
    <div v-if="$slots.actions" class="page-actions flex shrink-0 flex-wrap items-center gap-2 max-sm:has-[input]:w-full">
      <slot name="actions" />
    </div>
  </div>
</template>
