<script setup lang="ts">
// The filter over a list: one part per choice with its count, the picked one in the blue of every
// chosen thing. A phone shows more than three choices as one menu.
import { computed } from 'vue'
import Select from '@/components/ui/Select.vue'

export interface FilterChipOption {
  value: string
  label: string
  count?: number
}

const props = withDefaults(defineProps<{ options: FilterChipOption[]; modelValue: string; ariaLabel?: string; label?: string }>(), { ariaLabel: undefined, label: 'Show' })
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>()

// Only the choices that hold something.
const shown = computed(() => props.options.filter((option) => option.count !== 0 || option.value === props.modelValue))
const menu = computed(() => shown.value.length > 3)
const menuOptions = computed(() => shown.value.map((option) => ({ value: option.value, label: option.count === undefined ? option.label : `${option.label} ${option.count.toLocaleString('en-US')}` })))

function select(value: string) {
  if (value !== props.modelValue) emit('update:modelValue', value)
}
</script>

<template>
  <div class="min-w-0" role="group" :aria-label="ariaLabel">
    <Select v-if="menu" class="h-8 w-auto gap-2 text-xs sm:hidden" :model-value="modelValue" :options="menuOptions" :label="label" :aria-label="ariaLabel" @update:model-value="select" />
    <div class="flex w-fit max-w-full flex-wrap gap-0.5 rounded-lg border border-border-subtle bg-muted p-0.5" :class="menu ? 'max-sm:hidden' : ''">
      <button
        v-for="option in shown"
        :key="option.value"
        type="button"
        :aria-pressed="option.value === modelValue"
        class="inline-flex h-[26px] items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :class="option.value === modelValue ? 'bg-chosen text-foreground ring-1 ring-inset ring-chosen-edge' : 'text-muted-foreground hover:text-foreground'"
        @click="select(option.value)"
      >
        {{ option.label }}
        <span v-if="option.count !== undefined" class="tabular-nums text-muted-foreground">{{ option.count.toLocaleString('en-US') }}</span>
      </button>
    </div>
  </div>
</template>
