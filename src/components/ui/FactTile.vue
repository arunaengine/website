<script setup lang="ts">
// One main fact inside a <dl>: its icon in a tinted tile, the label and the value beside it. Three
// to five lead a card; what only experts read waits in TechnicalDetails.
import type { Component } from 'vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'
import { iconTone } from '@/lib/iconTone'

defineProps<{ icon: Component; label: string; tone?: TileTone }>()
</script>

<template>
  <div class="relative min-h-9 min-w-0 pl-11">
    <dt class="type-label"><IconTile :icon="icon" :tone="tone ?? iconTone(icon) ?? 'royal'" size="sm" class="absolute left-0 top-0.5" />{{ label }}</dt>
    <dd class="mt-0.5 min-w-0 text-[15px] font-medium leading-[22px] text-foreground"><slot /></dd>
  </div>
</template>
