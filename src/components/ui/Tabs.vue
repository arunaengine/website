<script setup lang="ts">
import { computed, provide } from 'vue'
import { TabsRoot, type TabsRootProps, useForwardPropsEmits } from 'radix-vue'
import { TABS_CHOICE } from './tabsChoice'

const props = defineProps<TabsRootProps & { class?: string }>()
const emits = defineEmits<{ (e: 'update:modelValue', value: string): void }>()
const forwarded = useForwardPropsEmits(props, emits)
provide(TABS_CHOICE, { value: computed(() => String(props.modelValue ?? '')), set: (value) => emits('update:modelValue', value) })
</script>

<template>
  <TabsRoot v-bind="forwarded" :class="props.class">
    <slot />
  </TabsRoot>
</template>
