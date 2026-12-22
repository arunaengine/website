<script setup lang="ts">
// The parts of a bar in its order, each with its name and value, so the bar can be read. Three at most,
// of more parts the first two and how many others there are. Each has a line, its value at the right.
import { computed } from 'vue'
import type { Share } from '@/components/ui/ShareBar.vue'

const props = defineProps<{ parts: Share[] }>()
const known = computed(() => props.parts.filter((part) => part.value > 0))
const named = computed(() => known.value.slice(0, known.value.length > 3 ? 2 : 3))
const rest = computed(() => known.value.slice(named.value.length))
const words = (part: Share) => `${part.label}: ${part.text ?? part.value}`
</script>

<template>
  <span v-for="part in named" :key="part.label" class="w-full min-w-0 justify-between" :title="words(part)"><span class="truncate">{{ part.label }}</span><b>{{ part.text ?? part.value }}</b></span>
  <span v-if="rest.length" :title="rest.map(words).join(', ')">{{ rest.length }} more</span>
</template>
