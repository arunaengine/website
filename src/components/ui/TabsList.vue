<script setup lang="ts">
// A row of tabs as words above one hairline. A page with many sections passes them as `picker`:
// below 1024 px one select stands in for the row, so the tabs never pile up in lines.
import { TabsList } from 'radix-vue'
import { computed, inject } from 'vue'
import Select from './Select.vue'
import { TABS_CHOICE } from './tabsChoice'
import { cn } from '@/lib/utils'

const props = defineProps<{ class?: string; ariaLabel?: string; picker?: Array<{ value: string; label: string }> }>()
const choice = inject(TABS_CHOICE, null)
const classes = computed(() =>
  cn(
    'flex flex-wrap items-center gap-x-6 border-b border-border-subtle text-muted-foreground',
    props.picker && 'max-lg:hidden',
    props.class,
  ),
)
</script>

<template>
  <Select
    v-if="picker && choice"
    class="lg:hidden"
    :model-value="choice.value.value"
    :options="picker"
    :aria-label="ariaLabel ?? 'Section'"
    @update:model-value="choice.set"
  />
  <TabsList :class="classes" :aria-label="ariaLabel"><slot /></TabsList>
</template>
