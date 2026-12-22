<script setup lang="ts">
// The parts of a bar in its order, each with its name and value, so the bar can be read. Three at most,
// of more parts the first two and how many others there are. A narrow card gives each part a line.
import { computed } from 'vue'
import type { Share } from '@/components/ui/ShareBar.vue'

const props = defineProps<{ parts: Share[] }>()
const known = computed(() => props.parts.filter((part) => part.value > 0))
const named = computed(() => known.value.slice(0, known.value.length > 3 ? 2 : 3))
const rest = computed(() => known.value.slice(named.value.length))
const words = (part: Share) => `${part.label}: ${part.text ?? part.value}`
</script>

<template>
  <span v-for="part in named" :key="part.label" class="min-w-0 max-w-full @max-[17rem]:w-full @max-[17rem]:justify-between" :title="words(part)"><span class="truncate">{{ part.label }}</span><b>{{ part.text ?? part.value }}</b></span>
  <span v-if="rest.length" :title="rest.map(words).join(', ')">{{ rest.length }} more</span>
</template>
