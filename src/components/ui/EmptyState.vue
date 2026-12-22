<script setup lang="ts">
import type { Component } from 'vue'
import { Inbox } from '@lucide/vue'

withDefaults(defineProps<{ title: string; description?: string; compact?: boolean; icon?: Component }>(), { description: undefined, icon: undefined })
</script>

<template>
  <div v-if="compact" class="surface flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
    <p class="flex min-w-0 items-center gap-3 text-sm text-muted-foreground">
      <span class="grid size-8 shrink-0 place-items-center rounded-lg border border-border-subtle bg-muted/60 [&_svg]:size-4" aria-hidden="true"><slot name="icon"><component :is="icon ?? Inbox" /></slot></span>
      <span class="min-w-0">{{ description ? `${/[.!?:]$/.test(title) ? title : `${title}.`} ${description}` : title }}</span>
    </p>
    <div v-if="$slots.default" class="shrink-0"><slot /></div>
  </div>
  <div v-else class="surface relative overflow-hidden px-5 py-12 text-center">
    <div class="empty-ground pointer-events-none absolute inset-0" aria-hidden="true" />
    <div class="relative">
      <span class="mx-auto mb-4 grid size-12 place-items-center rounded-xl border border-aruna-aqua/45 bg-aruna-aqua/20 text-cyan-800 dark:border-aruna-aqua/30 dark:bg-aruna-aqua/10 dark:text-aruna-aqua [&_svg]:size-6" aria-hidden="true">
        <slot name="icon"><component :is="icon ?? Inbox" /></slot>
      </span>
      <p class="type-card-title">{{ title }}</p>
      <p v-if="description" class="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{{ description }}</p>
      <div v-if="$slots.default" class="mt-5 flex justify-center"><slot /></div>
    </div>
  </div>
</template>
