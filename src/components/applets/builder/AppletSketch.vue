<script setup lang="ts">
// A plain drawing of what each kind of applet looks like, shown until the real page can be drawn.
// It holds no words and no numbers, so nobody takes it for data.
import type { SpecKind } from '@/lib/applets/spec'
import { FileUp } from '@lucide/vue'

defineProps<{ kind: SpecKind | null }>()

const BARS = [38, 62, 48, 84, 70, 100, 56]
const ROWS = [['w-3/5', 'w-2/5', 'w-1/2'], ['w-2/5', 'w-3/5', 'w-2/5'], ['w-1/2', 'w-1/2', 'w-3/5'], ['w-3/5', 'w-2/5', 'w-2/5'], ['w-2/5', 'w-1/2', 'w-1/2']]
</script>

<template>
  <div class="space-y-5 p-5 sm:p-6" aria-hidden="true" :data-builder-sketch="kind ?? 'none'">
    <div class="h-3 w-2/5 rounded-full bg-foreground/15" />

    <div v-if="kind === 'chart'" class="space-y-2">
      <div class="flex h-44 items-end gap-3 border-b border-l border-border px-3">
        <span v-for="(height, index) in BARS" :key="index" class="flex-1 rounded-t-[3px] bg-mark-indigo" :class="index === 5 ? '' : 'opacity-45'" :style="{ height: `${height * 0.92}%` }" />
      </div>
      <div class="flex gap-3 px-3"><span v-for="(_, index) in BARS" :key="index" class="h-1.5 flex-1 rounded-full bg-foreground/10" /></div>
    </div>

    <div v-else-if="kind === 'table'" class="space-y-3">
      <div class="flex gap-2"><span class="h-8 flex-1 rounded-md border border-border bg-field" /><span class="h-8 w-20 rounded-md border border-border bg-field" /></div>
      <div class="overflow-hidden rounded-lg border border-border-subtle">
        <div class="grid grid-cols-3 gap-4 bg-tone-indigo-ground px-4 py-3"><span v-for="index in 3" :key="index" class="h-2 w-1/2 rounded-full bg-mark-indigo opacity-60" /></div>
        <div v-for="(row, index) in ROWS" :key="index" class="grid grid-cols-3 gap-4 border-t border-border-subtle px-4 py-3"><span v-for="(width, cell) in row" :key="cell" class="h-2 rounded-full bg-foreground/10" :class="width" /></div>
      </div>
    </div>

    <div v-else-if="kind === 'form'" class="space-y-4">
      <div v-for="index in 2" :key="index" class="space-y-2"><div class="h-2 w-20 rounded-full bg-foreground/10" /><div class="h-8 rounded-md border border-border bg-field" /></div>
      <div class="grid h-24 place-items-center rounded-lg border border-dashed border-tone-indigo-edge bg-tone-indigo-ground/60 text-tone-indigo"><FileUp class="size-5" /></div>
      <div class="ml-auto h-8 w-24 rounded-md bg-aruna-royal opacity-80" />
    </div>

    <div v-else class="space-y-4">
      <div class="grid grid-cols-3 gap-3"><span v-for="index in 3" :key="index" class="h-16 rounded-lg border border-border-subtle bg-muted/60" /></div>
      <div class="h-28 rounded-lg border border-border-subtle bg-muted/60" />
      <div class="space-y-2"><div class="h-2 w-4/5 rounded-full bg-foreground/10" /><div class="h-2 w-3/5 rounded-full bg-foreground/10" /></div>
    </div>
  </div>
</template>
