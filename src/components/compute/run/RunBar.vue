<script setup lang="ts">
// Run on narrow screens, at the same place on every page that starts something: a bar above the
// mobile navigation with the first open field as a way there, and the button. A `note` is what the
// person should know before Run, open field or not.
import Button from '@/components/ui/Button.vue'
import { ArrowRight, Play } from '@lucide/vue'

/** `next` is the first open field; `waits` keeps the button pressable while something is missing. */
defineProps<{ next?: string; refused?: boolean; error?: string | null; running?: boolean; waits?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ (e: 'run'): void; (e: 'go'): void }>()
</script>

<template>
  <div class="fixed inset-x-0 bottom-[calc(3.5625rem+max(env(safe-area-inset-bottom),0.5rem))] z-30 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border-subtle bg-background py-3 pl-4 pr-20 md:bottom-0 lg:hidden" data-run-bar>
    <div v-if="$slots.note" class="w-full"><slot name="note" /></div>
    <span v-if="error" role="alert" class="line-clamp-2 flex-1 text-xs text-destructive" :title="error">{{ error }}</span>
    <button v-else-if="next" type="button" class="flex min-w-0 flex-1 items-center gap-1.5 text-left text-sm font-medium" :class="refused ? 'text-status-failed' : 'text-primary'" @click="emit('go')">
      <span class="truncate">Next: {{ next }}</span><ArrowRight class="size-4 shrink-0" aria-hidden="true" />
    </button>
    <span v-else class="min-w-0 flex-1 text-sm text-muted-foreground">Ready to run</span>
    <Button class="min-w-28" :aria-disabled="waits ? 'true' : undefined" :disabled="disabled || running" @click="emit('run')">
      <Play class="size-4" /> {{ running ? 'Starting…' : 'Run' }}
    </Button>
  </div>
  <div class="lg:hidden" :class="$slots.note ? 'h-28' : 'h-20'" aria-hidden="true" />
</template>
