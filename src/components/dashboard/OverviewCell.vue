<script setup lang="ts">
// A stat card: the label with its icon tile, the figure with its unit and a line of facts in words
// (each number in <b>). `parts` draws a bar of colored shares above the facts. With `to` the whole
// card opens that page; `chosen` marks the card whose list shows below, so such cards have no arrow. `stacked` puts the facts in a column, an action slot adds a button below.
import type { Component } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { ArrowRight, Info } from '@lucide/vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'
import ShareBar, { type Share } from '@/components/ui/ShareBar.vue'
import Tooltip from '@/components/ui/Tooltip.vue'

withDefaults(
  defineProps<{ label: string; icon: Component; tone?: TileTone; info?: string; to?: RouteLocationRaw; stacked?: boolean; parts?: Share[]; chosen?: boolean }>(),
  { tone: undefined, info: undefined, to: undefined, parts: undefined, chosen: undefined },
)
</script>

<template>
  <component
    :is="to ? RouterLink : 'div'"
    :to="to"
    class="surface group/cell flex h-full min-w-0 flex-col p-4 text-card-foreground sm:p-5"
    :class="[to ? 'surface-link' : '', chosen ? 'surface-chosen' : '']"
    :aria-current="chosen ? 'true' : undefined"
  >
    <div class="flex items-start justify-between gap-2">
      <div class="min-w-0">
        <p class="flex items-center gap-1.5 text-[13px] font-medium leading-[18px] text-muted-foreground">
          <slot name="label">{{ label }}</slot>
          <Tooltip v-if="info" :label="info">
            <span class="inline-flex text-muted-foreground" tabindex="0" :aria-label="info"><Info class="size-3.5" aria-hidden="true" /></span>
          </Tooltip>
        </p>
        <p class="mt-2 flex flex-wrap items-baseline gap-x-2">
          <span class="type-number max-sm:text-2xl"><slot name="value" /></span>
          <span v-if="$slots.unit" class="text-sm text-muted-foreground"><slot name="unit" /></span>
        </p>
      </div>
      <IconTile :icon="icon" :tone="tone" class="max-sm:size-8" />
    </div>
    <ShareBar v-if="parts?.length" :parts="parts" class="mt-3" />
    <!-- Without a bar or a line of facts the arrow moves up beside the figure, so no empty line is left. -->
    <div v-if="$slots.default || (to && chosen === undefined)" class="flex grow items-end justify-between gap-2 pt-3" :class="parts?.length ? '' : 'has-[>div:empty]:-mt-3 has-[>div:empty]:pt-0'">
      <div
        class="flex min-w-0 gap-x-4 gap-y-0.5 self-start type-secondary [&_b]:whitespace-nowrap [&_b]:font-medium [&_b]:text-foreground [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1.5 [&_svg]:size-3.5 [&_svg]:shrink-0"
        :class="stacked ? 'flex-col' : 'flex-wrap'"
      >
        <slot />
      </div>
      <ArrowRight v-if="to && chosen === undefined" class="size-4 shrink-0 text-muted-foreground transition-transform group-hover/cell:translate-x-0.5 group-hover/cell:text-primary" aria-hidden="true" />
    </div>
    <div v-if="$slots.action" class="mt-auto flex pt-3"><slot name="action" /></div>
  </component>
</template>
