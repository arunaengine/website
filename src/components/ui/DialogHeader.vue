<script setup lang="ts">
import { computed } from 'vue'
import { cn } from '@/lib/utils'
const props = defineProps<{ class?: string }>()
const classes = computed(() =>
  cn('dialog-head flex flex-col gap-0.5 pr-10 text-left', props.class),
)
</script>
<template>
  <div :class="classes"><slot /></div>
</template>
