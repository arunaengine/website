<script setup lang="ts">
// An empty place says what is missing, what would be here and what to do next. `compact` is the row
// for a card or a small section, `bare` drops its surface inside a card that already is one.
import type { Component } from 'vue'
import { Inbox } from '@lucide/vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'
import LogoTile from '@/components/ui/LogoTile.vue'

withDefaults(defineProps<{ title: string; description?: string; compact?: boolean; bare?: boolean; icon?: Component; tone?: TileTone }>(), { description: undefined, icon: undefined, tone: undefined })

const TILE = 'grid shrink-0 place-items-center border border-tone-royal-edge bg-tone-royal-ground text-tone-royal'
</script>

<template>
  <div v-if="compact" class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4" :class="bare ? '' : 'surface'">
    <div class="flex min-w-0 flex-1 basis-64 items-center gap-3">
      <span v-if="$slots.icon" class="size-8 rounded-lg [&_svg]:size-4" :class="TILE" aria-hidden="true"><slot name="icon" /></span>
      <IconTile v-else :icon="icon ?? Inbox" :tone="tone ?? (icon ? undefined : 'royal')" size="sm" />
      <div class="min-w-0">
        <p class="text-sm font-medium text-foreground">{{ title }}</p>
        <p v-if="description" class="text-[13px] leading-[18px] text-muted-foreground">{{ description }}</p>
      </div>
    </div>
    <div v-if="$slots.default" class="shrink-0"><slot /></div>
  </div>
  <div v-else class="relative overflow-hidden px-5 py-12 text-center" :class="bare ? 'grid place-items-center' : 'surface'">
    <div class="empty-ground pointer-events-none absolute inset-0" aria-hidden="true" />
    <div class="relative">
      <LogoTile v-if="$slots.icon" class="mx-auto mb-4 [&_svg]:size-[22px]"><slot name="icon" /></LogoTile>
      <IconTile v-else :icon="icon ?? Inbox" :tone="tone ?? (icon ? undefined : 'royal')" size="xl" class="mx-auto mb-4" />
      <p class="type-card-title">{{ title }}</p>
      <p v-if="description" class="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{{ description }}</p>
      <div v-if="$slots.default" class="mt-5 flex justify-center"><slot /></div>
    </div>
  </div>
</template>
