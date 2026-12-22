<script setup lang="ts">
// Reusable stepper header (aruna#277). Purely presentational and data-driven:
// pass any step labels and the 0-based current index. The device-enrollment
// flow (aruna#271) reuses it as-is with its own labels, so keep it free of
// onboarding-specific copy.
import PathSign from '@/components/ui/PathSign.vue'
import { Check, TriangleAlert } from '@lucide/vue'

// `missing`: earlier steps, by index, that still lack something; they show a warning instead of a check.
// `pickable`: an earlier step opens on a click.
defineProps<{ steps: string[]; current: number; missing?: readonly number[]; pickable?: boolean }>()
const emit = defineEmits<{ (e: 'pick', index: number): void }>()
</script>

<template>
  <!-- On a phone the numbers stay; only the current step and one that lacks something say their name. -->
  <ol class="flex flex-wrap items-center gap-x-2 gap-y-3 sm:gap-x-3" aria-label="Progress">
    <li
      v-for="(label, index) in steps"
      :key="index"
      class="flex items-center gap-2 sm:gap-3"
      :aria-current="index === current ? 'step' : undefined"
    >
      <component
        :is="pickable && index < current ? 'button' : 'div'"
        :type="pickable && index < current ? 'button' : undefined"
        class="flex items-center gap-2 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :class="pickable && index < current ? 'hover:underline' : ''"
        @click="pickable && index < current && emit('pick', index)"
      >
        <span
          :class="[
            'grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold transition-colors',
            index < current && missing?.includes(index)
              ? 'bg-status-warn-ground text-status-warn ring-1 ring-inset ring-status-warn-edge'
              : index < current
              ? 'bg-status-ok-ground text-status-ok ring-1 ring-inset ring-status-ok-edge'
              : index === current
                ? 'bg-chosen text-primary ring-2 ring-inset ring-chosen-edge'
                : 'bg-muted text-muted-foreground',
          ]"
        >
          <template v-if="index < current && missing?.includes(index)"><TriangleAlert class="h-3.5 w-3.5" aria-hidden="true" /><span class="sr-only">Something is missing in this step</span></template>
          <Check v-else-if="index < current" class="h-3.5 w-3.5" />
          <template v-else>{{ index + 1 }}</template>
        </span>
        <span
          :class="[
            'whitespace-nowrap text-xs font-medium',
            index === current ? 'text-foreground' : ['text-muted-foreground', index < current && missing?.includes(index) ? '' : 'max-sm:sr-only'],
          ]"
        >
          {{ label }}
        </span>
      </component>
      <PathSign v-if="index < steps.length - 1" class="text-muted-foreground max-sm:hidden" />
    </li>
  </ol>
</template>
