<script setup lang="ts">
// What one port takes in plain words: its EDAM formats, a kind other than a file, and a list or a pair.
import { computed } from 'vue'
import type { PortView } from './nodeData'

const props = defineProps<{ port: PortView; lead?: string }>()
const formats = computed(() => props.port.formatLabels.slice(0, 2))
const more = computed(() => props.port.formatLabels.length - formats.value.length)
const words = computed(() => [
  ...(props.lead ? [props.lead] : []),
  ...formats.value,
  ...(more.value > 0 ? [`+${more.value}`] : []),
  ...(props.port.kindLabel !== 'file' ? [props.port.kindLabel] : []),
  ...(props.port.cardinality !== 'one' ? [props.port.cardinality] : []),
].join(', '))
</script>

<template>
  <span class="text-muted-foreground" :class="lead ? '' : 'shrink-0'" :title="port.formats.join(', ') || undefined">{{ words }}</span>
</template>
