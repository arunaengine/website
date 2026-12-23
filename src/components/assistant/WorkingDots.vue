<script setup lang="ts">
// What the assistant does right now, at the end of an answer still being written: a turning ring in the
// column of the tiles, the words, then three dots that cycle. Assistive tech reads the words alone.
import { LoaderCircle } from '@lucide/vue'

const props = withDefaults(defineProps<{ label?: string }>(), { label: 'Working' })
</script>

<template>
  <span role="status" aria-live="polite" class="flex min-h-7 items-center gap-2.5 text-[13px] leading-[18px] text-muted-foreground">
    <span class="grid size-7 shrink-0 place-items-center" aria-hidden="true"><LoaderCircle class="size-4 text-primary motion-safe:animate-spin" /></span>
    <span class="min-w-0 truncate">{{ props.label }}</span>
    <span class="working-dots -ml-2.5" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span>
  </span>
</template>

<style scoped>
.working-dots span {
  opacity: 0.2;
  animation: working-dot 1.2s infinite;
}

.working-dots span:nth-child(2) {
  animation-delay: 0.2s;
}

.working-dots span:nth-child(3) {
  animation-delay: 0.4s;
}

@keyframes working-dot {
  0%, 60%, 100% { opacity: 0.2; }
  30% { opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .working-dots span {
    opacity: 1;
    animation: none;
  }
}
</style>
