<script setup lang="ts">
import { computed } from 'vue'

/** Shows a long path whole when it fits; otherwise its start shrinks and its end stays readable. */
const props = withDefaults(defineProps<{ text: string; tail?: number }>(), { tail: 18 })
const cut = computed(() => Math.max(0, props.text.length - props.tail))
</script>

<template>
  <span class="inline-flex min-w-0 max-w-full" :title="text"><span class="truncate">{{ text.slice(0, cut) }}</span><span class="shrink-0 whitespace-pre">{{ text.slice(cut) }}</span></span>
</template>
