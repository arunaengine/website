<script setup lang="ts">
// The values of one place of a chart, beside it. It stands in the page itself, so no card cuts it off.
import { computed, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import type { Slot } from '@/lib/charts/scene'
import { toneOf } from '@/lib/charts/tones'

const props = defineProps<{ slot: Slot; origin: { left: number; top: number }; mark: 'bar' | 'line' }>()

const box = ref<HTMLElement | null>(null)
const { width, height } = useElementSize(box, undefined, { box: 'border-box' })
const GAP = 12
// To the right of its place, or to the left where the window ends.
const place = computed(() => {
  const [x, y] = [props.origin.left + props.slot.tipX, props.origin.top + props.slot.tipY]
  const room = typeof window === 'undefined' ? { width: 1440, height: 900 } : { width: window.innerWidth, height: window.innerHeight }
  const away = GAP + (props.slot.half ?? 0)
  const left = x + away + width.value > room.width - 8 ? x - away - width.value : x + away
  return { left: `${Math.max(8, left)}px`, top: `${Math.min(Math.max(8, y - 8), Math.max(8, room.height - height.value - 8))}px` }
})
</script>

<template>
  <Teleport to="body">
    <div ref="box" class="pointer-events-none fixed z-[var(--z-assistant-modal)] w-max max-w-72 rounded-lg border border-border bg-popover px-3 py-2 text-[13px] leading-5 text-popover-foreground shadow-lg" :style="place" aria-hidden="true" data-chart-tip>
      <p class="break-words text-xs text-muted-foreground">{{ slot.title }}</p>
      <p v-for="(row, index) in slot.rows" :key="index" class="flex items-center gap-2">
        <svg v-if="slot.rows.length > 1" width="14" height="10" class="shrink-0" aria-hidden="true">
          <line v-if="row.tone !== null" x1="1" x2="13" y1="5" y2="5" :stroke-width="mark === 'line' ? 2.5 : 5" :stroke="toneOf(row.tone).color" :stroke-dasharray="mark === 'line' ? toneOf(row.tone).dash || undefined : undefined" />
        </svg>
        <span class="min-w-0 flex-1 break-words text-muted-foreground">{{ row.name }}</span>
        <span class="shrink-0 whitespace-nowrap pl-3 font-semibold tabular-nums">{{ row.text }}</span>
      </p>
    </div>
  </Teleport>
</template>
