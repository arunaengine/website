<script setup lang="ts">
// The ports along one edge of a card on the canvas: each its name and the dot a wire is drawn from.
// What a port takes shows in its tooltip and in the settings of the card.
import { computed } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { handleIn, handleOut, type PortView } from './nodeData'

const props = defineProps<{ ports: readonly PortView[]; side: 'left' | 'right' | 'top' | 'bottom'; connectable: boolean }>()
const POSITIONS = { left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom }
const reads = computed(() => props.side === 'left' || props.side === 'top')
const LOOKS = {
  left: { list: 'min-w-0', port: 'pl-3' },
  right: { list: 'ml-auto min-w-0 text-right', port: 'pr-3' },
  top: { list: 'flex justify-around px-1', port: 'min-w-0 h-6! pt-1.5' },
  bottom: { list: 'flex justify-around px-1', port: 'min-w-0 h-6! pb-1.5' },
}
const takes = (port: PortView) => [port.name, ...port.formatLabels, ...(port.kindLabel === 'file' ? [] : [port.kindLabel]), ...(port.cardinality === 'one' ? [] : [port.cardinality])].join(', ')
</script>

<template>
  <ul v-if="ports.length" :class="LOOKS[side].list" :aria-label="reads ? 'Inputs' : 'Outputs'">
    <li v-for="port in ports" :key="port.name" class="relative h-5 text-[11px] leading-5" :class="LOOKS[side].port" :title="takes(port)">
      <Handle :id="reads ? handleIn(port.name) : handleOut(port.name)" :type="reads ? 'target' : 'source'" :position="POSITIONS[side]" :connectable="connectable" />
      <span class="block truncate font-mono text-muted-foreground">{{ port.name }}</span>
    </li>
  </ul>
</template>
