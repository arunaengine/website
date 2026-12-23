<script setup lang="ts">
// The names of what a chart draws, each with the mark it is drawn in. Pressing one switches it off
// and on; the parts of a ring stand as rows with their value and their share.
import { toneOf } from '@/lib/charts/tones'
import { fitText } from '@/lib/charts/words'

export interface LegendEntry {
  id: number
  name: string
  tone: number
  value?: string
  share?: string
}

/** `width`: the px of the chart, within which a long name shortens in the middle, as names often differ only at their end. */
const props = defineProps<{ entries: LegendEntry[]; hidden: ReadonlySet<number>; mark: 'bar' | 'line'; width: number; rows?: boolean; active?: number | null }>()
const emit = defineEmits<{ (e: 'toggle', id: number): void; (e: 'point', id: number | null): void }>()
const shown = (name: string) => (props.rows ? name : fitText(name, props.width - 36, 13))
</script>

<template>
  <ul :class="rows ? 'min-w-0 flex-1' : '-mx-1.5 flex flex-wrap gap-x-1'" data-legend>
    <li v-for="entry in entries" :key="entry.id" :class="rows ? 'border-b border-border-subtle last:border-b-0' : ''">
      <button
        type="button"
        class="flex items-center gap-2 rounded-md px-1.5 text-left text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :class="[rows ? 'min-h-8 w-full py-1' : 'h-7 max-w-full', active === entry.id ? 'bg-muted' : '']"
        :aria-pressed="!hidden.has(entry.id)"
        :title="hidden.has(entry.id) ? `Show ${entry.name}` : `Hide ${entry.name}`"
        :data-series="entry.name"
        @click="emit('toggle', entry.id)"
        @pointerenter="emit('point', entry.id)"
        @pointerleave="emit('point', null)"
      >
        <svg :width="mark === 'line' ? 18 : 10" height="10" class="shrink-0" aria-hidden="true">
          <line v-if="mark === 'line'" x1="1" x2="17" y1="5" y2="5" stroke-width="2.5" stroke-linecap="round" :stroke-dasharray="toneOf(entry.tone).dash || undefined" :stroke="hidden.has(entry.id) ? 'var(--mark-track)' : toneOf(entry.tone).color" />
          <rect v-else x="0.75" y="0.75" width="8.5" height="8.5" rx="2" stroke-width="1.5" :stroke="hidden.has(entry.id) ? 'var(--mark-idle)' : toneOf(entry.tone).color" :fill="hidden.has(entry.id) ? 'none' : toneOf(entry.tone).color" :fill-opacity="toneOf(entry.tone).striped ? 0.35 : 1" />
        </svg>
        <span class="min-w-0 break-words" :class="[rows ? 'flex-1' : 'truncate', hidden.has(entry.id) ? 'text-muted-foreground line-through' : '']">{{ shown(entry.name) }}</span>
        <span v-if="entry.value" class="shrink-0 whitespace-nowrap font-medium tabular-nums" :class="hidden.has(entry.id) ? 'text-muted-foreground' : ''">{{ entry.value }}</span>
        <span v-if="entry.share !== undefined" class="w-10 shrink-0 text-right tabular-nums text-muted-foreground">{{ entry.share }}</span>
      </button>
    </li>
  </ul>
</template>
