<script setup lang="ts">
// The paths a command line or a script text names, each with what covers it.
// An unassigned path carries the one action that would cover it.
import type { RunPathCheck } from '@/lib/runPaths'

defineProps<{ label: string; checks: RunPathCheck[]; canMountScript?: boolean }>()
const emit = defineEmits<{
  (e: 'capture', path: string): void
  (e: 'add-input', path: string): void
  (e: 'mount-script', path: string): void
}>()
</script>

<template>
  <div v-if="checks.length" class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
    <span>{{ label }}</span>
    <span
      v-for="check in checks"
      :key="check.path"
      :class="[
        'inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-1 font-mono text-xs text-foreground',
        check.fix ? 'rounded-xl border border-destructive bg-status-failed-ground py-0.5 pl-2 pr-1' : '',
      ]"
    >
      <span class="min-w-0 [overflow-wrap:anywhere]">{{ check.path }}</span>
      <span class="whitespace-nowrap font-sans text-xs" :class="check.fix ? 'text-destructive' : 'text-muted-foreground'">{{ check.label }}</span>
      <button
        v-if="check.fix === 'capture'"
        type="button"
        class="shrink-0 whitespace-nowrap rounded-full border border-border bg-control px-2 font-sans text-xs font-medium text-foreground hover:border-chosen-edge"
        @click="emit('capture', check.path)"
      >
        Capture
      </button>
      <button
        v-else-if="check.fix === 'input'"
        type="button"
        class="shrink-0 whitespace-nowrap rounded-full border border-border bg-control px-2 font-sans text-xs font-medium text-foreground hover:border-chosen-edge"
        @click="emit('add-input', check.path)"
      >
        Add input
      </button>
      <button
        v-if="check.fix && canMountScript && !check.path.endsWith('/')"
        type="button"
        class="shrink-0 whitespace-nowrap rounded-full border border-border bg-control px-2 font-sans text-xs font-medium text-foreground hover:border-chosen-edge"
        @click="emit('mount-script', check.path)"
      >
        Mount script here
      </button>
    </span>
  </div>
</template>
