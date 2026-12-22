<script setup lang="ts">
// A row of tabs above one hairline, or a column beside the content with `side` on Tabs. A page with
// many sections passes them as `picker`: below 1024 px one select stands in for the tabs, and the
// icons of a row wait for a window with room for them.
import { TabsList } from 'radix-vue'
import { computed, inject } from 'vue'
import Select from './Select.vue'
import { TABS_CHOICE } from './tabsChoice'
import { cn } from '@/lib/utils'

const props = defineProps<{ class?: string; ariaLabel?: string; picker?: Array<{ value: string; label: string }> }>()
const choice = inject(TABS_CHOICE, null)
const classes = computed(() =>
  choice?.side?.value
    ? cn('sticky top-20 flex flex-col gap-0.5 text-muted-foreground', props.picker && 'max-lg:hidden', props.class)
    : cn(
        'flex flex-wrap items-center gap-x-5 border-b border-border text-muted-foreground max-sm:gap-x-4 max-sm:has-[>:nth-child(4)]:[&_.tab-icon]:hidden',
        props.picker && 'gap-x-3.5 max-lg:hidden max-[1419px]:gap-x-4 max-[1419px]:[&_.tab-icon]:hidden',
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
