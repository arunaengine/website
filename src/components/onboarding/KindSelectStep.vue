<script setup lang="ts">
// Reusable radio-card selector (aruna#277). Every option (including all trust
// copy and badges) arrives as data, so the device-enrollment flow (aruna#271)
// reuses it with its own single "User device" option set. No onboarding copy or
// API calls live here.
import { computed, ref, type Component, type ComponentPublicInstance } from 'vue'
import { AlertTriangle } from '@lucide/vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'
import Notice from '@/components/ui/Notice.vue'

export interface KindOption {
  value: string
  title: string
  description: string
  icon?: Component
  tone?: TileTone
  badgeLabel?: string
  // Amber trust note rendered under the card.
  warning?: string
}

const props = defineProps<{ options: KindOption[]; modelValue: string | null; disabled?: boolean }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>()

const buttons = ref<(HTMLButtonElement | null)[]>([])
function setButtonRef(el: Element | ComponentPublicInstance | null, index: number) {
  buttons.value[index] = el as HTMLButtonElement | null
}

const selectedIndex = computed(() => props.options.findIndex((o) => o.value === props.modelValue))

function select(value: string) {
  if (props.disabled) return
  emit('update:modelValue', value)
}

// Roving-focus arrow navigation: move selection and focus together, wrapping;
// standard radiogroup keyboard behaviour.
function onKey(event: KeyboardEvent, index: number) {
  if (props.disabled) return
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault()
    select(props.options[index].value)
    return
  }
  const count = props.options.length
  let next = -1
  if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % count
  else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (index - 1 + count) % count
  if (next < 0) return
  event.preventDefault()
  select(props.options[next].value)
  buttons.value[next]?.focus()
}

// The selected card holds tabindex 0; when nothing is selected the first card is
// the tab stop.
function tabindexFor(index: number): number {
  if (selectedIndex.value === -1) return index === 0 ? 0 : -1
  return index === selectedIndex.value ? 0 : -1
}
</script>

<template>
  <div role="radiogroup" class="grid gap-3" :class="options.length === 2 ? 'md:grid-cols-2' : ''">
    <div v-for="(option, index) in options" :key="option.value">
      <button
        :ref="(el) => setButtonRef(el, index)"
        type="button"
        role="radio"
        :aria-checked="option.value === modelValue"
        :tabindex="tabindexFor(index)"
        :disabled="disabled"
        :class="[
          'flex h-full w-full items-center gap-4 rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
          option.value === modelValue
            ? 'surface surface-chosen'
            : 'surface hover:border-primary/50',
        ]"
        @click="select(option.value)"
        @keydown="onKey($event, index)"
      >
        <span
          :class="[
            'grid h-5 w-5 shrink-0 place-items-center rounded-full border',
            option.value === modelValue ? 'border-primary' : 'border-muted-foreground/50',
          ]"
          aria-hidden="true"
        >
          <span v-if="option.value === modelValue" class="h-2.5 w-2.5 rounded-full bg-primary" />
        </span>
        <IconTile v-if="option.icon" :icon="option.icon" :tone="option.tone" />
        <span class="min-w-0 flex-1">
          <span class="flex flex-wrap items-center gap-2">
            <span class="type-card-title">{{ option.title }}</span>
            <span v-if="option.badgeLabel" class="text-xs text-muted-foreground">{{ option.badgeLabel }}</span>
          </span>
          <span class="mt-0.5 block text-[13px] leading-[18px] text-muted-foreground">{{ option.description }}</span>
        </span>
      </button>
      <Notice v-if="option.warning" tone="warning" class="mt-1.5 flex items-start gap-2 text-xs" :icon="false">
        <AlertTriangle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>{{ option.warning }}</span>
      </Notice>
    </div>
  </div>
</template>
