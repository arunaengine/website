<script setup lang="ts">
// Run on narrow screens, at the same place on every page that starts something: a bar above the
// mobile navigation with the first open field as a way there, or a short note, and the button.
import Button from '@/components/ui/Button.vue'
import { ArrowRight, Play } from '@lucide/vue'

/** `next` is the first open field; `waits` keeps the button pressable while something is missing. */
defineProps<{ next?: string; refused?: boolean; error?: string | null; running?: boolean; waits?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ (e: 'run'): void; (e: 'go'): void }>()
</script>

<template>
  <div class="fixed inset-x-0 bottom-[calc(3.5625rem+max(env(safe-area-inset-bottom),0.5rem))] z-30 flex items-center gap-3 border-t border-border-subtle bg-background py-3 pl-4 pr-20 md:bottom-0 lg:hidden" data-run-bar>
    <span v-if="error" role="alert" class="line-clamp-2 flex-1 text-xs text-destructive" :title="error">{{ error }}</span>
    <button v-else-if="next" type="button" class="flex min-w-0 flex-1 items-center gap-1.5 text-left text-sm font-medium" :class="refused ? 'text-status-failed' : 'text-primary'" @click="emit('go')">
      <span class="truncate">Next: {{ next }}</span><ArrowRight class="size-4 shrink-0" aria-hidden="true" />
    </button>
    <div v-else class="min-w-0 flex-1 text-sm text-muted-foreground"><slot>Ready to run</slot></div>
    <Button class="min-w-28" :aria-disabled="waits ? 'true' : undefined" :disabled="disabled || running" @click="emit('run')">
      <Play class="size-4" /> {{ running ? 'Starting…' : 'Run' }}
    </Button>
  </div>
  <div class="h-20 lg:hidden" aria-hidden="true" />
</template>
