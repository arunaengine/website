<script setup lang="ts">
// The rows of a CSV or TSV file, read like any other table of the chat.
import { computed } from 'vue'
import Papa from 'papaparse'
import TableRows from '@/components/assistant/cards/TableRows.vue'
import { formatCount } from '@/lib/formatCount'

const props = defineProps<{ text: string; delimiter?: string; large?: boolean }>()
const emit = defineEmits<{ (e: 'enlarge'): void }>()

const MOST = 2000

const lines = computed(() => Papa.parse<string[]>(props.text, { delimiter: props.delimiter || '', skipEmptyLines: 'greedy' }).data)
</script>

<template>
  <TableRows :columns="lines[0] ?? []" :rows="lines.slice(1, 1 + MOST)" :large="large" @enlarge="emit('enlarge')" />
  <p v-if="lines.length - 1 > MOST" class="px-3 py-2 text-xs text-muted-foreground">The first {{ formatCount(MOST) }} of {{ formatCount(lines.length - 1) }} rows</p>
</template>
