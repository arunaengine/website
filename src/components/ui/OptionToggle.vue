<script setup lang="ts">
// The portal's segmented control for a small set of choices: a muted track holding one button
// per option, the picked one on the card background. The option labels name what each shows,
// so the control needs no caption of its own. `iconOnly` keeps the label as the button's name.
import type { Component } from 'vue'
import Button from '@/components/ui/Button.vue'
import { cn } from '@/lib/utils'

export interface ToggleOption {
  value: string
  label: string
  icon?: Component
  /** A quiet count after the label, such as the files in a dataset. */
  count?: number
  /** For a choice that only some widths offer. */
  class?: string
}

const props = withDefaults(
  defineProps<{ modelValue: string; options: ToggleOption[]; ariaLabel?: string; class?: string; iconOnly?: boolean }>(),
  { ariaLabel: undefined, class: undefined, iconOnly: false },
)
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>()

function select(value: string) {
  if (value !== props.modelValue) emit('update:modelValue', value)
}
</script>

<template>
  <div
    :class="cn('inline-flex max-w-full flex-wrap gap-0.5 rounded-lg border border-border-subtle bg-muted p-0.5', props.class)"
    role="group"
    :aria-label="ariaLabel"
  >
    <Button
      v-for="option in options"
      :key="option.value"
      type="button"
      size="sm"
      variant="ghost"
      :class="cn('h-[26px]', iconOnly && 'w-8 px-0', modelValue === option.value
        ? 'bg-card text-foreground shadow-sm hover:bg-card hover:text-foreground dark:bg-white/10 dark:hover:bg-white/10 [&>svg]:text-primary'
        : 'text-muted-foreground hover:bg-transparent hover:text-foreground', option.class)"
      :aria-pressed="modelValue === option.value"
      :aria-label="iconOnly ? option.label : undefined"
      :title="iconOnly ? option.label : undefined"
      @click="select(option.value)"
    >
      <component :is="option.icon" v-if="option.icon" class="h-3.5 w-3.5" />
      <template v-if="!iconOnly">{{ option.label }}</template>
      <span v-if="option.count" class="tabular-nums text-muted-foreground">{{ option.count.toLocaleString('en-US') }}</span>
    </Button>
  </div>
</template>
