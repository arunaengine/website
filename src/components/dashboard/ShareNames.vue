<script setup lang="ts">
// The names of the parts of a bar in its order; the value of each is in the tooltip. Three at most, of
// more parts the first two and how many others there are. A narrow card leaves the names to the bar.
import { computed } from 'vue'
import type { Share } from '@/components/ui/ShareBar.vue'

const props = defineProps<{ parts: Share[] }>()
const known = computed(() => props.parts.filter((part) => part.value > 0))
const named = computed(() => known.value.slice(0, known.value.length > 3 ? 2 : 3))
const rest = computed(() => known.value.slice(named.value.length))
const words = (part: Share) => `${part.label}: ${part.text ?? part.value}`
</script>

<template>
  <span v-for="part in named" :key="part.label" class="whitespace-nowrap @max-[17rem]:hidden!" :title="words(part)">{{ part.label }}</span>
  <span v-if="rest.length" class="whitespace-nowrap @max-[17rem]:hidden!" :title="rest.map(words).join(', ')">{{ rest.length }} more</span>
</template>
