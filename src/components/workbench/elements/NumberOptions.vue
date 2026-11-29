<script setup lang="ts">
// The Number's one option: the sentence under the number, which a card without a title always shows.
import type { ElementSettings } from '../element'

defineProps<{ settings: ElementSettings }>()
const emit = defineEmits<{ change: [patch: Record<string, unknown>] }>()
</script>

<template>
  <label class="flex items-center gap-2 text-sm">
    <input type="checkbox" class="size-4 accent-primary" :checked="settings.caption === true" data-field="caption" @change="emit('change', { caption: ($event.target as HTMLInputElement).checked })" />
    Show what it counts under the number, also with a title
  </label>
</template>
