<script setup lang="ts">
// A stat card: the label with a small tinted icon, the figure with its unit and a line of facts in
// words (each number in <b>). With `to` the whole card opens that page; `stacked` puts the facts
// in a column, and an action slot adds a button below them.
import type { Component } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { Info } from '@lucide/vue'
import type { TileTone } from '@/components/ui/IconTile.vue'
import Tooltip from '@/components/ui/Tooltip.vue'

withDefaults(defineProps<{ label: string; icon: Component; tone?: TileTone; info?: string; to?: RouteLocationRaw; stacked?: boolean }>(), {
  tone: 'royal',
  info: undefined,
  to: undefined,
})

const TONES: Record<TileTone, string> = {
  royal: 'text-primary',
  aqua: 'text-aruna-navy dark:text-aruna-aqua',
  sky: 'text-sky-700 dark:text-aruna-aqua',
  ok: 'text-status-ok',
  warn: 'text-status-warn',
  failed: 'text-status-failed',
  muted: 'text-muted-foreground',
}
</script>

<template>
  <component
    :is="to ? RouterLink : 'div'"
    :to="to"
    class="flex h-full min-w-0 flex-col gap-1 rounded-xl border border-border-subtle bg-card p-4 text-card-foreground transition-colors"
    :class="to ? 'hover:border-primary/40' : ''"
  >
    <p class="type-label flex items-center gap-2">
      <component :is="icon" class="size-4 shrink-0" :class="TONES[tone]" aria-hidden="true" />
      <slot name="label">{{ label }}</slot>
      <Tooltip v-if="info" :label="info">
        <span class="inline-flex text-muted-foreground" tabindex="0" :aria-label="info"><Info class="size-3.5" aria-hidden="true" /></span>
      </Tooltip>
    </p>
    <p class="mt-1 flex flex-wrap items-baseline gap-x-2">
      <span class="type-number max-sm:text-xl"><slot name="value" /></span>
      <span v-if="$slots.unit" class="text-sm text-muted-foreground"><slot name="unit" /></span>
    </p>
    <div
      v-if="$slots.default"
      class="flex gap-x-4 gap-y-0.5 type-secondary [&_b]:whitespace-nowrap [&_b]:font-medium [&_b]:text-foreground [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1.5 [&_svg]:size-3.5 [&_svg]:shrink-0"
      :class="stacked ? 'flex-col' : 'flex-wrap'"
    >
      <slot />
    </div>
    <div v-if="$slots.action" class="mt-auto flex pt-2"><slot name="action" /></div>
  </component>
</template>
