<script setup lang="ts">
import { computed, useAttrs } from 'vue'
import { cn } from '@/lib/utils'
import { useVModel } from '@vueuse/core'

const props = defineProps<{
  class?: string
  modelValue?: string | number
  defaultValue?: string | number
  invalid?: 'error' | 'warning'
}>()
const emits = defineEmits<{ (e: 'update:modelValue', value: string | number): void }>()
const modelValue = useVModel(props, 'modelValue', emits, {
  passive: true,
  defaultValue: props.defaultValue,
})

// A field that finds something wears a magnifier, unless its caller already draws an icon.
const attrs = useAttrs()
const finds = computed(() =>
  (attrs.type === 'search' || /^(Find|Search|Name, ID)\b/.test(String(attrs.placeholder ?? ''))) && !/\bpl-/.test(props.class ?? ''))

const classes = computed(() =>
  cn(
    'flex h-9 w-full rounded-md border border-input bg-field px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
    props.invalid === 'error' &&
      'border-destructive focus-visible:border-destructive focus-visible:ring-destructive',
    props.invalid === 'warning' &&
      'border-status-warn/70 focus-visible:border-status-warn focus-visible:ring-status-warn',
    props.class,
    finds.value && 'field-search',
  ),
)
</script>

<template>
  <input v-model="modelValue" :class="classes" />
</template>
