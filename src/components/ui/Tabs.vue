<script setup lang="ts">
// Tabs over their content. `side` puts the list beside the content from 1024 px on, for a page with
// many sections such as the settings: the first child is the list, the others share the second column.
import { computed, provide } from 'vue'
import { TabsRoot, type TabsRootProps, useForwardPropsEmits } from 'radix-vue'
import { TABS_CHOICE } from './tabsChoice'
import { cn } from '@/lib/utils'

const props = defineProps<TabsRootProps & { class?: string; side?: boolean }>()
const emits = defineEmits<{ (e: 'update:modelValue', value: string): void }>()
const rootProps = computed(() => {
  const { class: _class, side, ...rest } = props
  return side ? { ...rest, orientation: 'vertical' as const } : rest
})
const forwarded = useForwardPropsEmits(rootProps, emits)
const classes = computed(() =>
  cn(props.side && 'lg:grid lg:grid-cols-[15.75rem_minmax(0,1fr)] lg:items-start lg:[&>*:not(:first-child)]:[--page-start:1.5rem] lg:[&>*]:col-start-2 lg:[&>*]:row-start-1 lg:[&>*:first-child]:col-start-1', props.class),
)
provide(TABS_CHOICE, {
  value: computed(() => String(props.modelValue ?? '')),
  set: (value) => emits('update:modelValue', value),
  side: computed(() => Boolean(props.side)),
})
</script>

<template>
  <TabsRoot v-bind="forwarded" :class="classes">
    <slot />
  </TabsRoot>
</template>
