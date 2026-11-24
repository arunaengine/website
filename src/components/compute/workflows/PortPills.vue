<script setup lang="ts">
// The pills of one port: its EDAM formats, a kind other than a file, and a list or a pair.
import { computed } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import type { PortView } from './nodeData'

const props = defineProps<{ port: PortView }>()
const formats = computed(() => props.port.formatLabels.slice(0, 2))
const more = computed(() => props.port.formatLabels.length - formats.value.length)
</script>

<template>
  <span class="flex shrink-0 items-center gap-1">
    <Badge v-for="label in formats" :key="label" variant="outline" size="sm" :title="port.formats.join(', ')">{{ label }}</Badge>
    <Badge v-if="more > 0" variant="outline" size="sm" :title="port.formats.join(', ')">+{{ more }}</Badge>
    <Badge v-if="port.kindLabel !== 'file'" variant="secondary" size="sm">{{ port.kindLabel }}</Badge>
    <Badge v-if="port.cardinality !== 'one'" variant="sky" size="sm">{{ port.cardinality }}</Badge>
  </span>
</template>
