<script setup lang="ts">
// One main fact inside a <dl>: its icon in a column of its own, the label and the value beside it.
// Three to five lead a card; what only experts read waits in TechnicalDetails.
import { computed, type Component } from 'vue'

/** `tone` colors the icon for a state. */
const props = defineProps<{ icon: Component; label: string; tone?: 'ok' | 'warn' | 'failed' | 'muted' }>()
const COLORS = { ok: 'text-status-ok', warn: 'text-status-warn', failed: 'text-status-failed', muted: 'text-muted-foreground' }
const color = computed(() => (props.tone ? COLORS[props.tone] : 'text-tone-neutral'))
</script>

<template>
  <div class="relative min-w-0 pl-8">
    <dt class="type-label"><component :is="icon" class="absolute left-0 top-2.5 size-5" :class="color" aria-hidden="true" />{{ label }}</dt>
    <dd class="mt-0.5 min-w-0 text-[15px] font-medium leading-[22px] text-foreground"><slot /></dd>
  </div>
</template>
