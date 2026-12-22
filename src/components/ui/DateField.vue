<script setup lang="ts">
// A date in words, "8 Sep 2026", that no reader mistakes for another day. With the focus it is the
// browser's own date field, so typing and the calendar work as everywhere.
import { computed, ref } from 'vue'
import { CalendarDays } from '@lucide/vue'
import Input from '@/components/ui/Input.vue'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ modelValue?: string; invalid?: 'error' | 'warning'; class?: string }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void; (e: 'blur'): void }>()

const root = ref<HTMLElement | null>(null)
const words = computed(() => {
  const day = props.modelValue?.slice(0, 10) ?? ''
  const date = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00Z`) : null
  return date && !Number.isNaN(date.getTime())
    ? `${date.getUTCDate()} ${date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${date.getUTCFullYear()}`
    : ''
})

// The whole field opens the calendar; a browser without the call keeps its own small button.
function open() {
  const input = root.value?.querySelector('input')
  try {
    input?.showPicker?.()
  } catch {
    input?.focus()
  }
}
</script>

<template>
  <span ref="root" class="group/date relative block" :class="props.class" @click="open">
    <Input
      v-bind="$attrs"
      type="date"
      class="opacity-0 focus:opacity-100"
      :model-value="modelValue"
      :invalid="invalid"
      @blur="emit('blur')"
      @update:model-value="(value: string | number) => emit('update:modelValue', String(value))"
    />
    <span
      class="pointer-events-none absolute inset-0 flex items-center justify-between rounded-md border bg-field px-3 text-sm shadow-sm group-focus-within/date:hidden"
      :class="[words ? 'text-foreground' : 'text-muted-foreground', invalid === 'error' ? 'border-destructive' : invalid === 'warning' ? 'border-status-warn/70' : 'border-input']"
      aria-hidden="true"
    >
      {{ words || 'Choose a date' }} <CalendarDays class="size-4 text-muted-foreground" />
    </span>
  </span>
</template>
