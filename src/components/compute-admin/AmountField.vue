<script setup lang="ts" generic="T extends { value: string | number; unit: string; exact?: { bytes: number } }">
// A number with its unit beside it, such as 119.2 MiB/s or 30 min. A rounded figure names its exact
// bytes in the tooltip.
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import { formatNumber } from '@/lib/utils'

const props = defineProps<{
  modelValue: T
  units: Array<{ value: string; label: string }>
  label: string
  placeholder?: string
  disabled?: boolean
}>()
const emit = defineEmits<{ (event: 'update:modelValue', value: T): void }>()
</script>

<template>
  <div class="flex min-w-0 gap-2">
    <Input
      :model-value="modelValue.value"
      type="number"
      min="0"
      step="any"
      class="min-w-0 flex-1 tabular-nums"
      :placeholder="placeholder"
      :title="modelValue.exact ? `Exactly ${formatNumber(modelValue.exact.bytes)} bytes` : undefined"
      :aria-label="label"
      :disabled="disabled"
      @update:model-value="(value: string | number) => emit('update:modelValue', { ...props.modelValue, value })"
    />
    <Select
      :model-value="modelValue.unit"
      :options="units"
      :class="['shrink-0', units.some((unit) => unit.label.length > 3) ? 'w-24' : 'w-20'].join(' ')"
      :aria-label="`${label} unit`"
      :disabled="disabled"
      @update:model-value="(unit: string) => emit('update:modelValue', { ...props.modelValue, unit })"
    />
  </div>
</template>
