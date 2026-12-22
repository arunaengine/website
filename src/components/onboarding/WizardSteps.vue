<script setup lang="ts">
// The steps of a form as one cut bar, one part per step (aruna#277): done, open, lacking something or
// still ahead. Purely presentational: pass any step labels and the 0-based current index. The device
// enrollment (aruna#271) and every builder reuse it with their own labels, so keep it free of their copy.
import { Check, TriangleAlert } from '@lucide/vue'

// `missing`: earlier steps, by index, that still lack something; they show a warning instead of a check.
// `pickable`: an earlier step opens on a click.
const props = defineProps<{ steps: string[]; current: number; missing?: readonly number[]; pickable?: boolean }>()
const emit = defineEmits<{ (e: 'pick', index: number): void }>()

const lacks = (index: number) => index < props.current && Boolean(props.missing?.includes(index))
const picks = (index: number) => Boolean(props.pickable) && index < props.current
const look = (index: number) => (lacks(index) ? 'bg-mark-warn' : index < props.current ? 'bg-mark-ok' : index === props.current ? 'border-[1.5px] border-mark-royal bg-chosen' : 'bg-mark-track')
</script>

<template>
  <div>
    <ol class="grid gap-1 px-0.5" :style="{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }" aria-label="Progress">
      <li v-for="(label, index) in steps" :key="index" class="min-w-0" :aria-current="index === current ? 'step' : undefined">
        <component
          :is="picks(index) ? 'button' : 'div'"
          :type="picks(index) ? 'button' : undefined"
          class="block w-full rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4"
          :class="picks(index) ? 'hover:underline' : ''"
          @click="picks(index) && emit('pick', index)"
        >
          <span class="bar-cut block h-2" :class="look(index)" aria-hidden="true" />
          <span class="mt-2 flex items-center gap-1.5 text-[13px] leading-[18px] max-sm:sr-only" :class="index === current ? 'font-medium text-foreground' : 'text-muted-foreground'">
            <TriangleAlert v-if="lacks(index)" class="size-3.5 shrink-0 text-status-warn" aria-hidden="true" />
            <Check v-else-if="index < current" class="size-3.5 shrink-0 text-status-ok" aria-hidden="true" />
            <span v-if="lacks(index)" class="sr-only">Something is missing in this step</span>
            {{ label }}
          </span>
        </component>
      </li>
    </ol>
    <!-- A phone has room for one name: the open step, after its number. -->
    <p v-if="steps[current]" class="mt-2 text-[13px] leading-[18px] text-muted-foreground sm:hidden" aria-hidden="true">{{ current + 1 }} of {{ steps.length }}<span class="ml-2 font-medium text-foreground">{{ steps[current] }}</span></p>
  </div>
</template>
