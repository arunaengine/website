<script setup lang="ts">
// A Select over a loaded list. A short list shows as it is; a longer one is searched and paged in
// memory, so a menu never renders every option. The chosen option stays on every page.
import { computed, toRef } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import { useLocalPicker } from '@/composables/usePicker'
import { formatCount } from '@/lib/formatCount'
import { cn } from '@/lib/utils'

interface Option {
  value: string
  label: string
}

const props = withDefaults(
  defineProps<{
    modelValue?: string
    options: Option[]
    ariaLabel?: string
    placeholder?: string
    class?: string
    disabled?: boolean
    invalid?: 'error' | 'warning'
    /** Visible prefix inside the trigger, as on a filter control. */
    label?: string
    /** Options per page; a list up to this long shows without a search. */
    size?: number
  }>(),
  { size: 10 },
)
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>()

const picker = useLocalPicker(toRef(props, 'options'), (option) => option.label, props.size)
const long = computed(() => props.options.length > props.size)
const shown = computed(() => {
  const page = picker.items.value
  const chosen = props.options.find((option) => option.value === props.modelValue)
  return chosen && !page.includes(chosen) ? [chosen, ...page] : page
})
</script>

<template>
  <Select
    v-if="!long"
    :model-value="modelValue"
    :options="options"
    :placeholder="placeholder"
    :aria-label="ariaLabel"
    :class="props.class"
    :disabled="disabled"
    :invalid="invalid"
    :label="label"
    @update:model-value="(value: string) => emit('update:modelValue', value)"
  />
  <div v-else :class="cn('space-y-1', props.class)">
    <Input v-model="picker.query.value" type="search" class="h-8 text-xs" placeholder="Find" :aria-label="`Find in ${ariaLabel ?? placeholder ?? 'the list'}`" :disabled="disabled" />
    <Select
      :model-value="modelValue"
      :options="shown"
      :placeholder="placeholder"
      :aria-label="ariaLabel"
      :disabled="disabled"
      :invalid="invalid"
      :label="label"
      @update:model-value="(value: string) => emit('update:modelValue', value)"
    />
    <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span class="tabular-nums">{{ picker.total.value ? `Page ${picker.page.value} of ${formatCount(picker.pages.value)}, ${formatCount(picker.total.value)} found` : 'Nothing found' }}</span>
      <span v-if="picker.pages.value > 1" class="flex gap-1">
        <Button variant="outline" size="sm" class="h-6 px-2 text-xs" :disabled="!picker.hasPrevious.value" @click="picker.previousPage()">Previous</Button>
        <Button variant="outline" size="sm" class="h-6 px-2 text-xs" :disabled="!picker.hasNext.value" @click="picker.nextPage()">Next</Button>
      </span>
    </div>
  </div>
</template>
