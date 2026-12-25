<script setup lang="ts">
import {
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectPortal,
  SelectContent,
  SelectViewport,
  SelectItem,
  SelectItemText,
  SelectItemIndicator,
  SelectIcon,
  type SelectRootProps,
  useForwardPropsEmits,
} from 'radix-vue'
import { Check, ChevronDown } from '@lucide/vue'
import { computed, type Component } from 'vue'
import IconTile from '@/components/ui/IconTile.vue'
import { cn } from '@/lib/utils'

interface Option {
  value: string
  label: string
  /** Leads the option, and as a tile the trigger, where the select chooses a section. */
  icon?: Component
}

const props = defineProps<
  SelectRootProps & {
    options: Option[]
    placeholder?: string
    class?: string
    invalid?: 'error' | 'warning'
    // Accessible name for the trigger; without it the combobox is announced
    // only by its selected value.
    ariaLabel?: string
    // Visible prefix inside the trigger ("State: All") for filter controls.
    label?: string
    /** Set inside the assistant panel, which floats above the modal layer. */
    raised?: boolean
  }
>()
const emits = defineEmits<{ (e: 'update:modelValue', v: string): void; (e: 'update:open', v: boolean): void }>()
const forwarded = useForwardPropsEmits(props, emits)
// radix-vue refuses an empty item value, so callers that offer '' as "nothing
// selected" get a private stand-in that is translated back on every update.
// Without such an option '' stays as it is, which is what shows the placeholder.
const emptyValue = '\u0000empty'
const hasEmptyOption = computed(() => props.options.some((option) => option.value === ''))
const itemValue = (value: string) => (value === '' && hasEmptyOption.value ? emptyValue : value)
// Only the root's own props go to it: inside a form it hands the rest to a native <select>.
const rootProps = computed(() => {
  const { options: _options, placeholder: _placeholder, class: _class, invalid: _invalid, ariaLabel: _ariaLabel, label: _label, raised: _raised, ...root } = forwarded.value
  return {
    ...root,
    modelValue: props.modelValue === '' && hasEmptyOption.value ? emptyValue : props.modelValue,
    'onUpdate:modelValue': (value: string) => emits('update:modelValue', value === emptyValue ? '' : value),
  }
})
const chosenIcon = computed(() => props.options.find((option) => option.value === props.modelValue)?.icon)
const triggerClasses = computed(() =>
  cn(
    'flex h-9 w-full items-center justify-between gap-2 whitespace-nowrap rounded-md border border-input bg-field px-3 py-2 text-sm shadow-sm ring-offset-background data-[placeholder]:text-muted-foreground focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring',
    // With its label inside it is a filter and looks like the buttons beside it.
    props.label && 'border-border bg-control shadow-[var(--control-shadow)]',
    props.invalid === 'error' && 'border-destructive focus:border-destructive focus:ring-destructive',
    props.invalid === 'warning' && 'border-mark-warn focus:border-status-warn focus:ring-status-warn',
    props.class,
  ),
)
</script>

<template>
  <SelectRoot v-bind="rootProps">
    <SelectTrigger :class="triggerClasses" :aria-label="props.ariaLabel">
      <span class="flex min-w-0 items-center" :class="chosenIcon ? 'gap-2.5' : 'gap-1.5'">
        <IconTile v-if="chosenIcon" :icon="chosenIcon" size="xs" />
        <span v-if="props.label" class="shrink-0 text-muted-foreground">{{ props.label }}:</span>
        <span class="truncate"><SelectValue :placeholder="placeholder" /></span>
      </span>
      <SelectIcon class="shrink-0"><ChevronDown class="h-4 w-4 opacity-60" /></SelectIcon>
    </SelectTrigger>
    <SelectPortal>
      <SelectContent
        position="popper"
        :side-offset="4"
        :class="props.raised ? 'z-[var(--z-assistant-modal)]' : 'z-50'"
        class="relative max-h-96 min-w-[10rem] max-w-[min(32rem,calc(100vw-2rem))] overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
      >
        <SelectViewport class="p-1">
          <SelectItem
            v-for="o in options"
            :key="o.value"
            :value="itemValue(o.value)"
            :title="o.label"
            class="relative flex w-full cursor-default select-none items-center rounded-sm py-1.5 pl-8 pr-2 text-sm outline-none focus:bg-muted data-[state=checked]:bg-muted"
          >
            <span class="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
              <SelectItemIndicator><Check class="h-3.5 w-3.5" /></SelectItemIndicator>
            </span>
            <component :is="o.icon" v-if="o.icon" class="mr-2 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <SelectItemText class="truncate">{{ o.label }}</SelectItemText>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>
