<script setup lang="ts">
import { computed } from 'vue'

/** Shows a long path whole when it fits; otherwise its start shrinks and its end stays readable. */
const props = withDefaults(defineProps<{ text: string; tail?: number }>(), { tail: 18 })
const cut = computed(() => Math.max(0, props.text.length - props.tail))
</script>

<template>
  <span class="block min-w-0 max-w-full overflow-hidden whitespace-nowrap" :title="text"><span class="inline-block truncate align-top" :style="{ maxWidth: `calc(100% - ${text.length - cut}ch)` }">{{ text.slice(0, cut) }}</span>{{ text.slice(cut) }}</span>
</template>
