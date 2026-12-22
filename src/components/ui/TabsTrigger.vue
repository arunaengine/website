<script setup lang="ts">
import { TabsTrigger, type TabsTriggerProps, useForwardProps } from 'radix-vue'
import { computed } from 'vue'
import { cn } from '@/lib/utils'

const props = defineProps<TabsTriggerProps & { class?: string }>()
const forwarded = useForwardProps(props)
const classes = computed(() =>
  cn(
    '-mb-px inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-t-sm border-b-2 border-transparent text-sm font-medium transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:border-primary data-[state=active]:text-foreground disabled:pointer-events-none disabled:opacity-50',
    props.class,
  ),
)
</script>

<template>
  <TabsTrigger v-bind="forwarded" :class="classes"><slot /></TabsTrigger>
</template>
