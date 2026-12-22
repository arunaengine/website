<script setup lang="ts">
// A plain drawing of what each kind of applet looks like, shown until the real page can be drawn.
// It holds no words and no numbers, so nobody takes it for data.
import type { SpecKind } from '@/lib/applets/spec'
import { FileUp, ListFilter, Search } from '@lucide/vue'

/** `small` is the low drawing right below the choice on a phone. */
defineProps<{ kind: SpecKind; small?: boolean }>()

// Two series next to each other, the second in the quiet gray.
const BARS = [[46, 30], [68, 52], [58, 74], [92, 66], [76, 88], [100, 80]] as const
const ROWS = [['w-3/5', 'w-2/5', 'w-1/2'], ['w-2/5', 'w-3/5', 'w-2/5'], ['w-1/2', 'w-1/2', 'w-3/5'], ['w-3/5', 'w-2/5', 'w-2/5'], ['w-2/5', 'w-1/2', 'w-1/2']]
</script>

<template>
  <div :class="small ? 'p-4' : 'p-5'" aria-hidden="true" :data-builder-sketch="kind">
    <!-- A whole app: its pages at the left, an input, a result and rows. -->
    <div v-if="kind === 'app'" class="grid grid-cols-[4.5rem_1fr] gap-4">
      <div class="space-y-3 border-r border-border-subtle pr-3" :class="small ? '' : 'min-h-56'">
        <span class="block h-3 w-4/5 rounded-full bg-border" />
        <span class="block h-5 rounded-md border border-chosen-edge bg-chosen" />
        <span v-for="index in small ? 2 : 4" :key="index" class="block h-2 w-3/5 rounded-full bg-border" />
      </div>
      <div class="space-y-4">
        <div class="flex gap-2"><span class="h-8 flex-1 rounded-md border border-border bg-field" /><span class="h-8 w-16 rounded-md bg-aruna-royal" /></div>
        <div class="grid grid-cols-2 gap-3">
          <div v-for="index in 2" :key="index" class="space-y-2 rounded-lg border border-border-subtle p-3"><span class="block h-1.5 w-2/5 rounded-full bg-border" /><span class="block h-3.5 w-3/5 rounded-full bg-mark-idle" /></div>
        </div>
        <div v-if="!small" class="overflow-hidden rounded-lg border border-border-subtle">
          <div v-for="(row, index) in ROWS.slice(0, 3)" :key="index" class="grid grid-cols-3 gap-4 border-border-subtle px-3 py-2.5 [&:not(:first-child)]:border-t"><span v-for="(width, cell) in row" :key="cell" class="h-2 rounded-full bg-border" :class="width" /></div>
        </div>
      </div>
    </div>

    <div v-else-if="kind === 'chart'" class="space-y-4">
      <div v-if="!small" class="flex items-center justify-between gap-6">
        <span class="h-3 w-2/5 rounded-full bg-border" />
        <span class="flex items-center gap-2"><span class="h-2.5 w-4 rounded-[3px] bg-mark-royal" /><span class="h-2 w-8 rounded-full bg-border" /><span class="ml-2 h-2.5 w-4 rounded-[3px] bg-mark-idle" /><span class="h-2 w-8 rounded-full bg-border" /></span>
      </div>
      <div class="flex gap-3">
        <div class="flex flex-col justify-between py-0.5" :class="small ? 'h-[88px]' : 'h-40'"><span v-for="index in 5" :key="index" class="h-1.5 w-5 rounded-full bg-border" /></div>
        <div class="relative flex flex-1 items-end gap-3 border-b border-l border-border px-3" :class="small ? 'h-[88px]' : 'h-40'">
          <span v-for="index in 4" :key="index" class="absolute inset-x-0 border-t border-border-subtle" :style="{ top: `${(index - 1) * 25}%` }" />
          <span v-for="(pair, index) in BARS" :key="index" class="relative flex h-full flex-1 items-end justify-center gap-0.5">
            <span class="w-1/2 rounded-t-[3px] bg-mark-royal" :style="{ height: `${pair[0] * 0.94}%` }" /><span class="w-1/2 rounded-t-[3px] bg-mark-idle" :style="{ height: `${pair[1] * 0.94}%` }" />
          </span>
        </div>
      </div>
      <div v-if="!small" class="flex gap-3 pl-11 pr-3"><span v-for="(_, index) in BARS" :key="index" class="flex flex-1 justify-center"><span class="h-1.5 w-3/5 rounded-full bg-border" /></span></div>
    </div>

    <div v-else-if="kind === 'table'" class="space-y-4">
      <span v-if="!small" class="block h-3 w-2/5 rounded-full bg-border" />
      <div v-if="!small" class="flex gap-2 text-muted-foreground">
        <span class="flex h-9 flex-1 items-center gap-2 rounded-md border border-border bg-field px-2.5"><Search class="size-4" /><span class="h-2 w-16 rounded-full bg-border" /></span>
        <span class="flex h-9 items-center gap-2 rounded-md border border-border bg-field px-2.5"><ListFilter class="size-4" /><span class="h-2 w-10 rounded-full bg-border" /></span>
      </div>
      <div class="overflow-hidden rounded-lg border border-border-subtle">
        <div class="grid grid-cols-3 gap-4 bg-tone-neutral-ground px-4 py-3"><span v-for="index in 3" :key="index" class="h-2 w-1/2 rounded-full bg-mark-royal" /></div>
        <div v-for="(row, index) in small ? ROWS.slice(0, 2) : ROWS" :key="index" class="grid grid-cols-3 gap-4 border-t border-border-subtle px-4 py-3"><span v-for="(width, cell) in row" :key="cell" class="h-2 rounded-full bg-border" :class="width" /></div>
      </div>
    </div>

    <div v-else class="space-y-4">
      <span v-if="!small" class="block h-3 w-2/5 rounded-full bg-border" />
      <div v-for="index in small ? 0 : 2" :key="index" class="space-y-2"><div class="h-2 w-20 rounded-full bg-border" /><div class="h-9 rounded-md border border-border bg-field" /></div>
      <div class="grid h-[88px] place-items-center rounded-lg border border-dashed border-tone-neutral-edge bg-tone-neutral-ground text-tone-neutral"><FileUp class="size-7" /></div>
      <div v-if="!small" class="ml-auto h-9 w-28 rounded-md bg-aruna-royal" />
    </div>
  </div>
</template>
