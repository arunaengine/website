<script setup lang="ts">
// One tab: its icon and its word. Beside the content it is a row with the icon in a tinted tile.
import { iconTone } from '@/lib/iconTone'
import { TabsTrigger, type TabsTriggerProps } from 'radix-vue'
import { computed, inject, type Component } from 'vue'
import IconTile, { type TileTone } from './IconTile.vue'
import { TABS_CHOICE } from './tabsChoice'
import { cn } from '@/lib/utils'

const props = defineProps<TabsTriggerProps & { class?: string; icon?: Component; tone?: TileTone }>()
const side = inject(TABS_CHOICE, null)?.side
const FOCUS = 'transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:text-foreground disabled:pointer-events-none disabled:opacity-50'
const classes = computed(() =>
  cn(
    'group/tab relative inline-flex items-center whitespace-nowrap text-sm font-medium',
    FOCUS,
    side?.value
      ? 'w-full gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-foreground/[0.04] data-[state=active]:nav-current data-[state=active]:font-semibold'
      : '-mb-px h-11 gap-2 rounded-t-md after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full data-[state=active]:after:bg-aruna-gradient',
    props.class,
  ),
)
</script>

<template>
  <TabsTrigger :value="value" :disabled="disabled" :as-child="asChild" :as="as" :class="classes">
    <IconTile v-if="icon && side" :icon="icon" :tone="tone ?? iconTone(icon) ?? 'royal'" size="xs" />
    <component :is="icon" v-else-if="icon" class="tab-icon size-4 shrink-0 group-data-[state=active]/tab:text-primary" aria-hidden="true" />
    <slot />
  </TabsTrigger>
</template>
