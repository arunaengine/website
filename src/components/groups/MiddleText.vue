<script setup lang="ts">
// A path or address in mono on one line. Where it does not fit it is cut once in the middle, at a whole
// letter so that no gap is left, and its last part stays.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ text: string; end?: number }>(), { end: 14 })
const at = computed(() => Math.max(0, props.text.length - props.end))
</script>

<template>
  <span class="flex min-w-0 max-w-full" :title="text"><span class="truncate" :style="{ maxWidth: `calc(round(down, 100% - ${text.length - at - 0.1}ch, 1ch) + 0.2ch)` }">{{ text.slice(0, at) }}</span><span class="shrink-0 whitespace-pre">{{ text.slice(at) }}</span></span>
</template>
