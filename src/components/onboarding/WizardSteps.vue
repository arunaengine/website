<script setup lang="ts">
// Reusable stepper header (aruna#277). Purely presentational and data-driven:
// pass any step labels and the 0-based current index. The device-enrollment
// flow (aruna#271) reuses it as-is with its own labels, so keep it free of
// onboarding-specific copy.
import { Check, TriangleAlert } from '@lucide/vue'

// `missing`: earlier steps, by index, that still lack something; they show a warning instead of a check.
defineProps<{ steps: string[]; current: number; missing?: readonly number[] }>()
</script>

<template>
  <!-- On a phone the numbers stay and only the current step says its name. -->
  <ol class="flex items-center gap-2" aria-label="Progress">
    <li
      v-for="(label, index) in steps"
      :key="index"
      class="flex items-center gap-2 sm:flex-1 sm:last:flex-none"
      :aria-current="index === current ? 'step' : undefined"
    >
      <div class="flex items-center gap-2">
        <span
          :class="[
            'grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold transition-colors',
            index < current && missing?.includes(index)
              ? 'bg-status-warn-ground text-status-warn ring-1 ring-inset ring-status-warn-edge'
              : index < current
              ? 'bg-aruna-royal text-white'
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
            index === current ? 'text-foreground' : 'text-muted-foreground max-sm:sr-only',
          ]"
        >
          {{ label }}
        </span>
      </div>
      <span
        v-if="index < steps.length - 1"
        :class="['hidden h-px flex-1 sm:block', index < current ? 'bg-aruna-royal' : 'bg-border']"
        aria-hidden="true"
      />
    </li>
  </ol>
</template>
