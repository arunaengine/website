<script setup lang="ts">
// Two texts as one list of lines: removed ones red with a minus, added ones green with a plus.
import { computed } from 'vue'
import { diffRows, foldRows, type DiffRow } from '@/lib/assistant/diffRows'

const props = defineProps<{ before: string; after: string; folded?: boolean; most?: number }>()

const rows = computed(() => {
  const all = diffRows(props.before, props.after)
  return (props.folded ? foldRows(all) : all).slice(0, props.most ?? Infinity)
})
const LOOK: Record<DiffRow['kind'], string> = { add: 'bg-status-ok-ground', remove: 'bg-status-failed-ground', same: '', fold: 'bg-muted/50' }
const INK: Record<DiffRow['kind'], string> = { add: 'text-status-ok', remove: 'text-status-failed', same: 'text-muted-foreground', fold: 'text-muted-foreground' }
const PART: Partial<Record<DiffRow['kind'], string>> = { add: 'rounded-sm bg-status-ok-edge', remove: 'rounded-sm bg-status-failed-edge' }
const SIGN: Record<DiffRow['kind'], string> = { add: '+', remove: '-', same: '', fold: '' }
</script>

<template>
  <div class="py-1 font-mono text-[12.5px] leading-5" data-diff>
    <div v-for="(row, index) in rows" :key="index" class="grid grid-cols-[2.25rem_2.25rem_1.25rem_minmax(0,1fr)] @max-md:grid-cols-[2.25rem_1.25rem_minmax(0,1fr)]" :class="LOOK[row.kind]" :data-line="row.kind">
      <p v-if="row.kind === 'fold'" class="col-span-full px-3 py-0.5 text-center font-sans text-xs text-muted-foreground">{{ row.count }} unchanged lines</p>
      <template v-else>
        <span class="select-none pr-2 text-right tabular-nums text-muted-foreground/70 @max-md:hidden" aria-hidden="true">{{ row.before }}</span>
        <span class="select-none pr-2 text-right tabular-nums text-muted-foreground/70" aria-hidden="true">{{ row.after ?? '' }}<span v-if="row.after === null" class="@md:hidden">{{ row.before }}</span></span>
        <span class="select-none text-center font-semibold" :class="INK[row.kind]"><span class="sr-only">{{ row.kind === 'add' ? 'Added' : row.kind === 'remove' ? 'Removed' : '' }}</span><span aria-hidden="true">{{ SIGN[row.kind] }}</span></span>
        <span class="whitespace-pre-wrap pr-3 [overflow-wrap:anywhere]" :class="row.kind === 'same' ? 'text-foreground/70' : 'text-foreground'"><span v-for="(piece, place) in row.pieces" :key="place" :class="piece.changed ? PART[row.kind] : ''">{{ piece.text }}</span></span>
      </template>
    </div>
  </div>
</template>
